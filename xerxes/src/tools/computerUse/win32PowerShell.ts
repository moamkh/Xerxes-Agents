// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

import { errorMessage } from '../../core/parse.js'
import type { JsonObject } from '../../types/toolCalls.js'
import { ComputerUseUnavailableError } from './backend.js'
import { windowsInputActivity } from './win32InputSafety.js'
import { WINDOWS_COMPUTER_USE_SCRIPT, WINDOWS_NATIVE_SOURCE } from './win32Script.js'

type Environment = Readonly<Record<string, string | undefined>>

export interface WindowsComputerUseRunner {
  isAvailable(): boolean | Promise<boolean>
  run(request: JsonObject, signal?: AbortSignal): Promise<unknown>
  stop?(): void | Promise<void>
}

export interface WindowsChildProcess {
  readonly stdout: ReadableStream<Uint8Array>
  readonly stderr: ReadableStream<Uint8Array>
  readonly exited: Promise<number>
  kill(): void
}

export interface WindowsPowerShellRunnerOptions {
  readonly path?: string
  readonly environment?: Environment
  readonly fileExists?: (path: string) => boolean
  readonly spawn?: (path: string, args: readonly string[], input: string, systemRoot: string) => WindowsChildProcess
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
}

export function resolveWindowsPowerShellPath(environment: Environment = process.env): { readonly path: string; readonly systemRoot: string } {
  const systemRoot = win32.normalize(environment.SystemRoot ?? environment.windir ?? 'C:\\Windows')
  if (!win32.isAbsolute(systemRoot) || systemRoot.includes('\0') || systemRoot !== win32.normalize(systemRoot)) {
    throw new ComputerUseUnavailableError('Windows SystemRoot is not a trusted absolute path')
  }
  return { systemRoot, path: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') }
}

export function windowsPowerShellArguments(): readonly string[] {
  // UTF-16 base64 would exceed the CreateProcessW command line limit. The script
  // is a literal argv value, and all runtime data stays on stdin.
  return ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_COMPUTER_USE_SCRIPT]
}

export function windowsPowerShellProcessOptions(input: string, systemRoot: string) {
  return {
    stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe', windowsHide: true,
    env: { XERXES_WINDOWS_NATIVE_SOURCE: WINDOWS_NATIVE_SOURCE, SystemRoot: systemRoot, windir: systemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, PATH: win32.join(systemRoot, 'System32') },
  } as const
}

class OutputLimit extends Error {}

async function readBounded(stream: ReadableStream<Uint8Array>, limit: number, overflow: () => void): Promise<Uint8Array> {
  const reader = stream.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      size += value.byteLength
      if (size > limit) { overflow(); throw new OutputLimit() }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
  return result
}

/** One-shot, hidden PowerShell 5.1 processes with a fixed encoded program and bounded JSON stdio. */
export class WindowsPowerShellComputerUseRunner implements WindowsComputerUseRunner {
  private readonly path: string
  private readonly systemRoot: string
  private readonly fileExists: (path: string) => boolean
  private readonly spawnProcess: NonNullable<WindowsPowerShellRunnerOptions['spawn']>
  private readonly timeoutMs: number
  private readonly maxOutputBytes: number
  private closed = new AbortController()

  constructor(options: WindowsPowerShellRunnerOptions = {}) {
    const resolved = options.path === undefined ? resolveWindowsPowerShellPath(options.environment) : { path: options.path, systemRoot: win32.dirname(win32.dirname(win32.dirname(win32.dirname(options.path)))) }
    if (!win32.isAbsolute(resolved.path) || resolved.path.includes('\0') || win32.basename(resolved.path).toLowerCase() !== 'powershell.exe') {
      throw new ComputerUseUnavailableError('Windows computer use requires an absolute PowerShell 5.1 executable path')
    }
    this.path = resolved.path; this.systemRoot = resolved.systemRoot
    this.fileExists = options.fileExists ?? existsSync
    this.spawnProcess = options.spawn ?? ((path, args, input, systemRoot) => Bun.spawn([path, ...args], windowsPowerShellProcessOptions(input, systemRoot)) as unknown as WindowsChildProcess)
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.maxOutputBytes = options.maxOutputBytes ?? 40 * 1024 * 1024
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 120_000) throw new ComputerUseUnavailableError('Windows PowerShell timeout must be between 1 and 120000ms')
    if (!Number.isSafeInteger(this.maxOutputBytes) || this.maxOutputBytes < 1024 || this.maxOutputBytes > 40 * 1024 * 1024) throw new ComputerUseUnavailableError('Windows PowerShell output bound is invalid')
  }

  isAvailable(): boolean {
    if (this.closed.signal.aborted) return false
    try { return this.fileExists(this.path) } catch { return false }
  }

  // Revoking consent ends outstanding calls. A later owner opt-in can reuse the session.
  async stop(): Promise<void> { this.closed.abort(); this.closed = new AbortController() }

  async run(request: JsonObject, signal?: AbortSignal): Promise<unknown> {
    if (this.closed.signal.aborted) throw new ComputerUseUnavailableError('Windows computer-use helper is closed; no action was retried')
    signal?.throwIfAborted()
    // A PowerShell launch and the second UIA walk can outlast an owner's intervention.
    // Send only the timestamp, rechecked immediately before the native pattern is invoked.
    const action = request.operation === 'action' && process.platform === 'win32'
    const input = JSON.stringify(action ? { ...request, expectedActivity: windowsInputActivity() } : request)
    const args = windowsPowerShellArguments()
    let child: WindowsChildProcess
    try { child = this.spawnProcess(this.path, args, input, this.systemRoot) }
    catch (error) { throw new ComputerUseUnavailableError(`Could not start Windows PowerShell 5.1: ${errorMessage(error)}`, error) }
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanups: (() => void)[] = []
    const kill = (): void => { try { child.kill() } catch { /* already exited */ } }
    const work = async (): Promise<unknown> => {
      const [stdout, , exitCode] = await Promise.all([
        readBounded(child.stdout, this.maxOutputBytes, kill), readBounded(child.stderr, 16 * 1024, kill), child.exited,
      ])
      if (exitCode !== 0) throw new ComputerUseUnavailableError(`Windows UI Automation helper exited with code ${exitCode}; outcome may be uncertain and was not retried`)
      const text = new TextDecoder('utf-8', { fatal: true }).decode(stdout)
      let reply: unknown
      try { reply = JSON.parse(text) } catch { throw new ComputerUseUnavailableError('Windows UI Automation helper returned invalid JSON; no action was retried') }
      return reply
    }
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          const fail = (message: string): void => { kill(); reject(new ComputerUseUnavailableError(`${message}; outcome may be uncertain, capture again; no action was retried`)) }
          timer = setTimeout(() => fail(`Windows UI Automation timed out after ${this.timeoutMs}ms`), this.timeoutMs)
          timer.unref?.()
          for (const [sig, message] of [[signal, 'Windows UI Automation call cancelled'], [this.closed.signal, 'Windows UI Automation helper closed']] as const) {
            if (!sig) continue
            const onAbort = (): void => fail(message)
            sig.addEventListener('abort', onAbort, { once: true })
            cleanups.push(() => sig.removeEventListener('abort', onAbort))
            if (sig.aborted) onAbort()
          }
        }),
      ])
    } catch (error) {
      kill()
      if (error instanceof OutputLimit) throw new ComputerUseUnavailableError('Windows UI Automation helper output exceeded its bound; no action was retried')
      if (error instanceof ComputerUseUnavailableError) throw error
      throw new ComputerUseUnavailableError(`Windows UI Automation helper failed: ${errorMessage(error)}; outcome may be uncertain`, error)
    } finally {
      clearTimeout(timer)
      for (const cleanup of cleanups) cleanup()
    }
  }
}
