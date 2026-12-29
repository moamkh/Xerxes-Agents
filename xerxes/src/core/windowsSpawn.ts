// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { createRequire } from 'node:module'
import { win32 } from 'node:path'
import { XerxesError } from './errors.js'
import { isWindows } from './hostPlatform.js'

const BATCH_EXTENSIONS = ['.cmd', '.bat'] as const
const UNREPRESENTABLE_IN_CMD = /[%\r\n\0]/

export class WindowsSpawnError extends XerxesError {}

export interface SpawnPlan {
  readonly argv: string[]
  readonly windowsVerbatimArguments?: true
}

/** Only for scripts already authorized for shell execution. Pair with windowsVerbatimArguments. */
export function windowsShellScript(command: string): string[] {
  const cmd = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  return [cmd, '/d', '/s', '/c', '"' + command + '"']
}

function openWindowsJobs() {
  // The desktop also imports the launch planner. Resolve FFI only for Windows Bun execution.
  const { dlopen, FFIType } = createRequire(import.meta.url)('bun:ffi') as typeof import('bun:ffi')
  const p = FFIType.ptr, u = FFIType.u32, i = FFIType.i32
  return dlopen('kernel32.dll', {
    CreateJobObjectW: { args: [p, p], returns: p },
    OpenProcess: { args: [u, i, u], returns: p },
    AssignProcessToJobObject: { args: [p, p], returns: i },
    TerminateJobObject: { args: [p, u], returns: i },
    CloseHandle: { args: [p], returns: i },
  }).symbols
}

let jobs: ReturnType<typeof openWindowsJobs> | undefined

/** Keep an unnamed job until both pipes drain. cmd can exit first and leave
 * a descendant holding the pipes, at which point its PID is no longer usable.
 * On hosts that disallow nested jobs, retain the existing tree-stop fallback.
 */
function windowsCommandJob() {
  if (process.platform !== 'win32') return undefined
  try {
    const api = jobs ??= openWindowsJobs()
    const job = api.CreateJobObjectW(null, null)
    if (!job) return undefined
    let attached = false
    return {
      attach(pid: number) {
        const handle = api.OpenProcess(0x0100 | 0x0001, 0, pid) // PROCESS_SET_QUOTA | PROCESS_TERMINATE
        if (!handle) return
        try { attached = api.AssignProcessToJobObject(job, handle) !== 0 }
        finally { api.CloseHandle(handle) }
      },
      terminate: () => attached && api.TerminateJobObject(job, 1) !== 0,
      close: () => { api.CloseHandle(job) },
    }
  } catch { return undefined }
}

export function spawnInWindowsJob<T extends { readonly pid: number }>(start: () => T) {
  const job = windowsCommandJob()
  try {
    const proc = start()
    job?.attach(proc.pid)
    return { proc, job }
  } catch (error) {
    job?.close()
    throw error
  }
}

/** Stop only a still-running child we own, including its Windows command interpreter's descendants. */
export function stopWindowsCommand(child: { readonly pid: number; readonly exitCode: number | null; kill(): void }): void {
  if (process.platform !== 'win32' || child.exitCode !== null || child.pid <= 0) return
  const path = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  const result = Bun.spawnSync([path, '/PID', String(child.pid), '/T', '/F'], {
    stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', windowsHide: true, timeout: 2000,
  })
  if (result.exitCode !== 0 && child.exitCode === null) child.kill()
}

export interface PlanSpawnOptions {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly platform?: NodeJS.Platform
  readonly which?: (command: string) => string | null
}

export const isBatchScript = (resolvedPath: string): boolean => {
  const lowered = resolvedPath.toLowerCase()
  return BATCH_EXTENSIONS.some(ext => lowered.endsWith(ext))
}

function quoteForCmd(argument: string): string {
  if (UNREPRESENTABLE_IN_CMD.test(argument)) {
    throw new WindowsSpawnError('argument cannot be passed to a Windows .cmd/.bat command safely: it contains a percent sign, newline, or null byte', { argument })
  }
  return `"${argument.replaceAll('"', '""')}"`
}

export function planSpawn(command: string, args: readonly string[] = [], options: PlanSpawnOptions = {}): SpawnPlan {
  const platform = options.platform ?? process.platform
  if (!isWindows(platform)) return { argv: [command, ...args] }
  const resolved = (options.which ?? (name => Bun.which(name)))(command) ?? command
  if (!isBatchScript(resolved)) return { argv: [resolved, ...args] }
  const comspec = (options.env ?? process.env).COMSPEC?.trim() || 'cmd.exe'
  return { argv: [comspec, '/d', '/s', '/c', `"${[resolved, ...args].map(quoteForCmd).join(' ')}"`], windowsVerbatimArguments: true }
}
