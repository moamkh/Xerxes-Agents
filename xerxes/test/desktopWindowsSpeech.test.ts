// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams, SpawnOptions } from 'node:child_process'

import { desktopDictation } from '../src/desktop/main/voice.js'
import {
  runWindowsPowerShell, WindowsSpeech, windowsPowerShellPath, windowsSpeechArguments,
  type SpawnWindowsSpeech,
} from '../src/desktop/main/windowsSpeech.js'

interface FakeProcess {
  readonly child: ChildProcessWithoutNullStreams
  readonly input: Promise<Record<string, unknown>>
  readonly killed: () => boolean
  readonly respond: (value: unknown, code?: number) => void
}

function fakeProcess(): FakeProcess {
  const events = new EventEmitter(), stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough()
  let killed = false, input = ''
  const request = Promise.withResolvers<Record<string, unknown>>()
  stdin.on('data', chunk => { input += chunk.toString('utf8') })
  stdin.on('end', () => request.resolve(JSON.parse(input) as Record<string, unknown>))
  const child = Object.assign(events, {
    stdin, stdout, stderr,
    kill() { killed = true; return true },
  }) as unknown as ChildProcessWithoutNullStreams
  return {
    child, input: request.promise, killed: () => killed,
    respond(value, code = 0) {
      stdout.end(JSON.stringify(value))
      setImmediate(() => events.emit('close', code, null))
    },
  }
}

function launch(fake: FakeProcess, seen?: { command: string; args: readonly string[]; options: SpawnOptions }): SpawnWindowsSpeech {
  return (command, args, options) => {
    if (seen) { seen.command = command; seen.args = args; seen.options = options }
    return fake.child
  }
}

test('PowerShell launch is absolute, hidden, noninteractive and uses a static UTF16LE script', () => {
  const args = windowsSpeechArguments(), script = Buffer.from(args[3]!, 'base64').toString('utf16le')
  expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand'])
  expect(windowsPowerShellPath('D:\\Windows')).toBe('D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  for (const api of ['SetInputToAudioStream', 'DictationGrammar', 'Choices', 'SetOutputToAudioStream', 'SpeechSynthesizer']) expect(script).toContain(api)
  expect(script).toContain('$result.Confidence -lt 0.6')
  expect(script).not.toContain('SetInputToDefaultAudioDevice')
  expect(script).not.toContain('Invoke-Expression')
  expect(script).not.toContain('SetOutputToDefaultAudioDevice')
})

test('stdin is the only input channel and stdout must be bounded JSON', async () => {
  const fake = fakeProcess(), seen = {} as { command: string; args: readonly string[]; options: SpawnOptions }
  const hostile = `\"; Invoke-Expression 'never'`
  const pending = runWindowsPowerShell({ action: 'synthesize', text: hostile }, {
    systemRoot: 'C:\\Windows', spawn: launch(fake, seen), maxOutputBytes: 1024,
  })
  expect(await fake.input).toEqual({ action: 'synthesize', text: hostile })
  expect(seen.command).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  expect(seen.options.windowsHide).toBe(true)
  expect(seen.options.shell).toBe(false)
  expect(seen.options.env).toEqual({ SystemRoot: 'C:\\Windows' })
  expect(seen.args.join(' ')).not.toContain(hostile)
  fake.respond({ ok: true, sampleRate: 24000, audio: '' })
  expect((await pending).sampleRate).toBe(24000)
})

test('recognition reports installed capabilities and wake rejects silence or low confidence', async () => {
  const statusProcess = fakeProcess(), speech = new WindowsSpeech({ systemRoot: 'C:\\Windows', spawn: () => statusProcess.child })
  const status = speech.status()
  await statusProcess.input
  statusProcess.respond({ ok: true, recognizers: [{ culture: 'en-US', name: 'English' }], voices: [] })
  expect(await status).toEqual({ recognition: true, synthesis: false, cultures: ['en-US'], voices: [] })

  for (const [confidence, expected] of [[0.4, ''], [0.9, 'Hey Xerxes']] as const) {
    const process = fakeProcess(), local = new WindowsSpeech({ systemRoot: 'C:\\Windows', spawn: () => process.child })
    const heard = local.recognizeWake(new Uint8Array([1, 0, 2, 0]), 'Xerxes', new AbortController().signal)
    expect(await process.input).toMatchObject({ action: 'wake', name: 'Xerxes', audio: 'AQACAA==' })
    process.respond({ ok: true, text: 'Hey Xerxes', confidence })
    expect(await heard).toBe(expected)
  }
})

test('missing recognizers and voices are reported as unavailable', async () => {
  const process = fakeProcess(), speech = new WindowsSpeech({ systemRoot: 'C:\\Windows', spawn: () => process.child })
  const status = speech.status()
  await process.input
  process.respond({ ok: true, recognizers: [], voices: [] })
  expect(await status).toEqual({ recognition: false, synthesis: false, cultures: [], voices: [] })
})

test('batch dictation returns text and synthesis returns normalized float PCM', async () => {
  const transcribeProcess = fakeProcess(), synthProcess = fakeProcess(), processes = [transcribeProcess, synthProcess]
  const speech = new WindowsSpeech({ systemRoot: 'C:\\Windows', spawn: () => processes.shift()!.child })
  const dictated = speech.transcribe(new Uint8Array([1, 0, 2, 0]), 'en-US', new AbortController().signal)
  expect(await transcribeProcess.input).toMatchObject({ action: 'transcribe', language: 'en-US', audio: 'AQACAA==' })
  transcribeProcess.respond({ ok: true, text: '  Local dictation. ' })
  expect(await dictated).toBe('Local dictation.')

  const rendered = speech.synthesize('Ready.')
  expect(await synthProcess.input).toEqual({ action: 'synthesize', text: 'Ready.' })
  const audio = Buffer.alloc(4)
  audio.writeInt16LE(-32768, 0); audio.writeInt16LE(32767, 2)
  synthProcess.respond({ ok: true, sampleRate: 24000, audio: audio.toString('base64') })
  const result = await rendered
  expect(result?.sampleRate).toBe(24000)
  expect(result?.samples).toEqual(new Float32Array([-1, 32767 / 32768]))
})

test('abort kills the helper and oversized output is refused', async () => {
  const aborted = fakeProcess(), controller = new AbortController()
  const pending = runWindowsPowerShell({ action: 'status' }, { systemRoot: 'C:\\Windows', spawn: launch(aborted) }, controller.signal)
  await aborted.input; controller.abort()
  await expect(pending).rejects.toThrow('stopped')
  expect(aborted.killed()).toBe(true)

  const oversized = fakeProcess()
  const bounded = runWindowsPowerShell({ action: 'status' }, { systemRoot: 'C:\\Windows', spawn: launch(oversized), maxOutputBytes: 4 })
  await oversized.input
  oversized.respond({ ok: true, text: 'too large' })
  await expect(bounded).rejects.toThrow('size limit')
  expect(oversized.killed()).toBe(true)
})

test('Windows dictation uses only its injected local engine and preserves Apple dispatch', async () => {
  const signal = new AbortController().signal, bytes = new Uint8Array([1, 0])
  const apple = async (): Promise<string> => { throw new Error('Apple must not run') }
  const windows = {
    async check(value: unknown, abort: AbortSignal) { expect(value).toBe('en-US'); expect(abort).toBe(signal); return true as const },
    async transcribe(audio: Uint8Array, value: unknown, abort: AbortSignal) {
      expect(audio).toBe(bytes); expect(value).toBe('en-US'); expect(abort).toBe(signal); return 'Windows text'
    },
  }
  expect(await desktopDictation('check', { engine: 'windows', language: 'en-US' }, signal, {}, null, apple, null, windows)).toBe(true)
  expect(await desktopDictation('transcribe', { engine: 'windows', language: 'en-US', mediaType: 'audio/pcm', bytes }, signal, {}, null, apple, null, windows)).toBe('Windows text')
  await expect(desktopDictation('check', { engine: 'windows' }, signal, {}, null, apple)).rejects.toThrow('installed speech recognition language')
  expect(await desktopDictation('transcribe', { engine: 'apple', language: '', mediaType: 'audio/pcm', bytes }, signal, {}, '/apple', async () => 'Apple text')).toBe('Apple text')
})
