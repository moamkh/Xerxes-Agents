// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { win32 } from 'node:path'

export const WINDOWS_PCM_LIMIT = 16_000 * 2 * 301
export const WINDOWS_WAKE_PCM_LIMIT = 16_000 * 2 * 4
const WINDOWS_WAKE_CONFIDENCE = 0.6
const SYNTHESIS_RATE = 24_000
const SYNTHESIS_LIMIT = SYNTHESIS_RATE * 2 * 90

const POWERSHELL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Write-Result($Value) {
    [Console]::Out.Write((ConvertTo-Json $Value -Depth 5 -Compress))
}

function Select-Recognizer($Requested) {
    $installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
    if ($installed.Count -eq 0) {
        throw 'No installed Windows speech recognizer. Install a speech language in Windows Settings > Time & language > Speech, then restart Xerxes.'
    }
    $selected = $null
    if (-not [string]::IsNullOrWhiteSpace($Requested)) {
        $selected = $installed | Where-Object { $_.Culture.Name -ieq $Requested } | Select-Object -First 1
        if ($null -eq $selected) {
            $base = ([string]$Requested).Split('-')[0]
            $selected = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -ieq $base } | Select-Object -First 1
        }
        if ($null -eq $selected) {
            throw "Windows Speech for $Requested is not installed. Choose an installed language or install it in Windows Settings > Time & language > Speech."
        }
    } else {
        $current = [System.Globalization.CultureInfo]::CurrentCulture.Name
        $selected = $installed | Where-Object { $_.Culture.Name -ieq $current } | Select-Object -First 1
        if ($null -eq $selected) { $selected = $installed[0] }
    }
    return $selected
}

function New-Recognizer($Requested) {
    $info = Select-Recognizer $Requested
    return [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
}

function Read-Pcm($Limit) {
    $bytes = [System.Convert]::FromBase64String([string]$request.audio)
    if ($bytes.Length -eq 0 -or $bytes.Length % 2 -ne 0 -or $bytes.Length -gt $Limit) {
        throw 'Invalid microphone audio.'
    }
    return ,$bytes
}

function Get-Status {
    $recognizers = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | ForEach-Object {
        [ordered]@{ culture = $_.Culture.Name; name = $_.Description }
    })
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
        $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {
            [ordered]@{ culture = $_.VoiceInfo.Culture.Name; name = $_.VoiceInfo.Name }
        })
    } finally { $synth.Dispose() }
    Write-Result ([ordered]@{ ok = $true; recognizers = $recognizers; voices = $voices })
}

try {
    [void](Add-Type -AssemblyName System.Speech)
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    switch ([string]$request.action) {
        'status' { Get-Status; break }
        'check' {
            $engine = New-Recognizer ([string]$request.language)
            try {
                Write-Result ([ordered]@{ ok = $true; culture = $engine.RecognizerInfo.Culture.Name })
            } finally { $engine.Dispose() }
            break
        }
        { $_ -eq 'transcribe' -or $_ -eq 'wake' } {
            $limit = if ($request.action -eq 'wake') { 128000 } else { 9632000 }
            $pcm = Read-Pcm $limit
            $engine = New-Recognizer $(if ($request.action -eq 'wake') { '' } else { [string]$request.language })
            $stream = [System.IO.MemoryStream]::new($pcm)
            try {
                $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
                    16000,
                    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
                    [System.Speech.AudioFormat.AudioChannel]::Mono)
                $engine.SetInputToAudioStream($stream, $format)
                if ($request.action -eq 'transcribe') {
                    $grammar = [System.Speech.Recognition.DictationGrammar]::new()
                } else {
                    $phrases = switch ([string]$request.name) {
                        'Artemis' { @('Artemis', 'Hey Artemis'); break }
                        'Xerxes' { @('Xerxes', 'Hey Xerxes'); break }
                        default { @('Artemis', 'Hey Artemis', 'Xerxes', 'Hey Xerxes') }
                    }
                    $choices = [System.Speech.Recognition.Choices]::new([string[]]$phrases)
                    $builder = [System.Speech.Recognition.GrammarBuilder]::new($choices)
                    $builder.Culture = $engine.RecognizerInfo.Culture
                    $grammar = [System.Speech.Recognition.Grammar]::new($builder)
                }
                $engine.LoadGrammar($grammar)
                $result = $engine.Recognize()
                if ($request.action -eq 'wake') {
                    if ($null -eq $result -or $result.Confidence -lt 0.6 -or [string]::IsNullOrWhiteSpace($result.Text)) {
                        Write-Result ([ordered]@{ ok = $true; text = ''; confidence = 0 })
                    } else {
                        Write-Result ([ordered]@{ ok = $true; text = $result.Text; confidence = $result.Confidence })
                    }
                } else {
                    $text = if ($null -eq $result) { '' } else { $result.Text }
                    Write-Result ([ordered]@{ ok = $true; text = $text })
                }
            } finally {
                $stream.Dispose()
                $engine.Dispose()
            }
            break
        }
        'synthesize' {
            $text = [string]$request.text
            if ([string]::IsNullOrWhiteSpace($text) -or $text.Length -gt 300) { throw 'Invalid speech text.' }
            $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
            $stream = [System.IO.MemoryStream]::new()
            try {
                $installed = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled })
                if ($installed.Count -eq 0) {
                    throw 'No installed Windows Speech voice. Install a speech language with voice support in Windows Settings > Time & language > Speech.'
                }
                $current = [System.Globalization.CultureInfo]::CurrentCulture.Name
                $voice = $installed | Where-Object { $_.VoiceInfo.Culture.Name -ieq $current } | Select-Object -First 1
                if ($null -eq $voice) {
                    $voice = $installed | Where-Object { $_.VoiceInfo.Culture.Name -ieq 'en-US' } | Select-Object -First 1
                }
                if ($null -eq $voice) { $voice = $installed[0] }
                $synth.SelectVoice($voice.VoiceInfo.Name)
                $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
                    24000,
                    [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
                    [System.Speech.AudioFormat.AudioChannel]::Mono)
                $synth.SetOutputToAudioStream($stream, $format)
                $synth.Speak($text)
                $synth.SetOutputToNull()
                $audio = $stream.ToArray()
                if ($audio.Length -eq 0 -or $audio.Length -gt 4320000) { throw 'Windows Speech returned invalid audio.' }
                Write-Result ([ordered]@{
                    ok = $true
                    sampleRate = 24000
                    audio = [System.Convert]::ToBase64String($audio)
                })
            } finally {
                $stream.Dispose()
                $synth.Dispose()
            }
            break
        }
        default { throw 'Unknown Windows Speech operation.' }
    }
} catch {
    Write-Result ([ordered]@{ ok = $false; error = $_.Exception.Message })
    exit 0
}
`

export type SpawnWindowsSpeech = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcessWithoutNullStreams

export interface WindowsPowerShellOptions {
  readonly executable?: string
  readonly systemRoot?: string
  readonly spawn?: SpawnWindowsSpeech
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
}

export interface WindowsSpeechStatus {
  readonly recognition: boolean
  readonly synthesis: boolean
  readonly cultures: readonly string[]
  readonly voices: readonly string[]
  readonly error?: string
}

export interface WindowsAudio {
  readonly samples: Float32Array
  readonly sampleRate: number
}

const launch: SpawnWindowsSpeech = (command, args, options) => spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] })

export function windowsPowerShellPath(systemRoot: string | undefined = process.env.SystemRoot): string {
  return win32.join(systemRoot && win32.isAbsolute(systemRoot) ? systemRoot : 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

export function windowsSpeechArguments(): readonly string[] {
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(POWERSHELL_SCRIPT, 'utf16le').toString('base64')]
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Windows Speech returned an invalid response.')
  return value as Record<string, unknown>
}

function resultRecord(stdout: Buffer, stderr: string): Record<string, unknown> {
  const result = record(JSON.parse(stdout.toString('utf8')))
  if (result.ok === false) throw new Error(typeof result.error === 'string' ? result.error.slice(0, 600) : 'Windows Speech failed.')
  if (result.ok !== true) throw new Error(stderr.trim().slice(-600) || 'Windows Speech returned an invalid response.')
  return result
}

export async function runWindowsPowerShell(request: Record<string, unknown>, options: WindowsPowerShellOptions = {}, signal?: AbortSignal): Promise<Record<string, unknown>> {
  signal?.throwIfAborted()
  const input = JSON.stringify(request)
  if (Buffer.byteLength(input, 'utf8') > 14 * 1024 * 1024) throw new Error('Windows Speech request is too large.')
  const root = options.systemRoot ?? process.env.SystemRoot
  const executable = options.executable ?? windowsPowerShellPath(root)
  if (!win32.isAbsolute(executable)) throw new Error('Windows PowerShell must use an absolute system path.')
  const child = (options.spawn ?? launch)(executable, windowsSpeechArguments(), {
    windowsHide: true,
    shell: false,
    env: { SystemRoot: root && win32.isAbsolute(root) ? root : 'C:\\Windows' },
  })
  const maxOutput = options.maxOutputBytes ?? 8 * 1024 * 1024
  return new Promise((resolve, reject) => {
    const output: Buffer[] = [], errors: Buffer[] = []
    let outputBytes = 0, errorBytes = 0, settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      child.stdin.removeListener('error', stdinFailed)
      child.stdout.removeListener('error', failed)
      child.stderr.removeListener('error', failed)
    }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true; cleanup()
      if (error) { child.kill('SIGKILL'); reject(error) }
    }
    const fail = (message: string): void => finish(new Error(message))
    const failed = (): void => fail('Windows Speech pipe failed.')
    const stdinFailed = (error: NodeJS.ErrnoException): void => { if (error.code !== 'EPIPE') finish(error) }
    const abort = (): void => fail('Windows Speech stopped.')
    const timer = setTimeout(() => fail('Windows Speech timed out.'), options.timeoutMs ?? 30_000)
    timer.unref?.()
    signal?.addEventListener('abort', abort, { once: true })
    child.once('error', error => finish(error))
    child.stdin.once('error', stdinFailed)
    child.stdout.once('error', failed)
    child.stderr.once('error', failed)
    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.length
      if (outputBytes > maxOutput) { fail('Windows Speech response exceeded its size limit.'); return }
      output.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      errorBytes += chunk.length
      if (errorBytes > 64 * 1024) { fail('Windows Speech error output exceeded its size limit.'); return }
      errors.push(chunk)
    })
    child.once('close', code => {
      if (settled) return
      if (code !== 0) { fail(Buffer.concat(errors).toString('utf8').trim().slice(-600) || 'Windows Speech could not start.'); return }
      try {
        const result = resultRecord(Buffer.concat(output), Buffer.concat(errors).toString('utf8'))
        settled = true; cleanup(); resolve(result)
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))) }
    })
    child.stdin.end(input, 'utf8')
  })
}

function pcm(value: unknown, limit: number): Uint8Array {
  if (!(value instanceof Uint8Array) || !value.length || value.length % 2 || value.length > limit) throw new Error('Invalid microphone audio.')
  return value
}

function language(value: unknown): string {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/u.test(value)) throw new Error('Invalid dictation language.')
  return value
}

function textOf(result: Record<string, unknown>): string {
  if (typeof result.text !== 'string' || result.text.length > 128 * 1024) throw new Error('Windows Speech returned invalid text.')
  return result.text.trim()
}

function unavailable(error: unknown): WindowsSpeechStatus {
  return {
    recognition: false, synthesis: false, cultures: [], voices: [],
    error: (error instanceof Error ? error.message : String(error)).slice(0, 600),
  }
}

export class WindowsSpeech {
  private cached: { readonly status: WindowsSpeechStatus; readonly until: number } | undefined
  private inspection: Promise<WindowsSpeechStatus> | undefined

  constructor(private readonly options: WindowsPowerShellOptions = {}) {}

  async status(): Promise<WindowsSpeechStatus> {
    if (this.cached && Date.now() < this.cached.until) return this.cached.status
    this.inspection ??= this.inspect().finally(() => { this.inspection = undefined })
    const status = await this.inspection
    this.cached = { status, until: Date.now() + 15_000 }
    return status
  }

  async check(value: unknown, signal: AbortSignal): Promise<true> {
    await this.run({ action: 'check', language: language(value) }, 15_000, signal)
    return true
  }

  async transcribe(bytes: Uint8Array, value: unknown, signal: AbortSignal): Promise<string> {
    const audio = pcm(bytes, WINDOWS_PCM_LIMIT)
    const result = await this.run({ action: 'transcribe', language: language(value), audio: Buffer.from(audio).toString('base64') }, 120_000, signal)
    return textOf(result)
  }

  async recognizeWake(bytes: Uint8Array, name: unknown, signal: AbortSignal): Promise<string> {
    const audio = pcm(bytes, WINDOWS_WAKE_PCM_LIMIT)
    const selected = name === 'Artemis' || name === 'Xerxes' ? name : 'both'
    const result = await this.run({ action: 'wake', name: selected, audio: Buffer.from(audio).toString('base64') }, 10_000, signal)
    if (typeof result.confidence !== 'number' || result.confidence < WINDOWS_WAKE_CONFIDENCE) return ''
    return textOf(result)
  }

  async synthesize(value: unknown, signal?: AbortSignal): Promise<WindowsAudio | null> {
    if (typeof value !== 'string' || !value.trim() || value.length > 300) return null
    try {
      const result = await this.run({ action: 'synthesize', text: value }, 30_000, signal)
      if (result.sampleRate !== SYNTHESIS_RATE || typeof result.audio !== 'string') return null
      const audio = Buffer.from(result.audio, 'base64')
      if (!audio.length || audio.length % 2 || audio.length > SYNTHESIS_LIMIT) return null
      const samples = new Float32Array(audio.length / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = audio.readInt16LE(i * 2) / 32768
      return { samples, sampleRate: SYNTHESIS_RATE }
    } catch { return null }
  }

  private async inspect(): Promise<WindowsSpeechStatus> {
    try {
      const result = await this.run({ action: 'status' }, 15_000)
      const recognizers = Array.isArray(result.recognizers) ? result.recognizers : []
      const voices = Array.isArray(result.voices) ? result.voices : []
      const cultures = recognizers.map(row => record(row)).map(row => typeof row.culture === 'string' ? row.culture : '').filter(Boolean).slice(0, 64)
      const names = voices.map(row => record(row)).map(row => typeof row.name === 'string' ? row.name : '').filter(Boolean).slice(0, 64)
      return { recognition: cultures.length > 0, synthesis: names.length > 0, cultures, voices: names }
    } catch (error) { return unavailable(error) }
  }

  private run(request: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    return runWindowsPowerShell(request, { ...this.options, timeoutMs }, signal)
  }
}
