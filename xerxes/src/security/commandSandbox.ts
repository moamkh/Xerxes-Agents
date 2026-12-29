// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { statSync } from 'node:fs'

import {
  bindWindowsDockerSandbox,
  WINDOWS_DOCKER_CLI_ENV,
  WINDOWS_DOCKER_EXECUTABLE,
  WINDOWS_DOCKER_HOST,
  WINDOWS_DOCKER_PROBE_TIMEOUT_MS,
  windowsDockerProbeArgs,
} from './windowsCommandSandbox.js'

export type CommandSandboxRunner = 'bubblewrap' | 'docker-desktop'

export interface CommandSandboxPolicy {
  readonly workspaceFolder: string
  readonly writable: readonly string[]
  readonly readOnlyFolders: readonly string[]
  readonly readOnlyFiles: readonly string[]
  readonly tempFolder: string
}

export interface BoundCommandSandbox {
  readonly runner: CommandSandboxRunner
  readonly wrap: (argv: readonly string[], cwd?: string) => string[]
  readonly env: Readonly<Record<string, string>>
  readonly isolateEnv?: boolean
}

export interface CommandSandbox {
  readonly runner: CommandSandboxRunner
  bind(policy: CommandSandboxPolicy): BoundCommandSandbox
}

export interface CommandSandboxProbeOptions {
  readonly env?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
}

export interface CommandSandboxHost {
  readonly platform: NodeJS.Platform
  readonly isFile?: (path: string) => boolean
  which(command: string): string | null
  run(argv: readonly string[], options?: CommandSandboxProbeOptions): Promise<number>
}

const sandboxEnv = (policy: CommandSandboxPolicy): Readonly<Record<string, string>> =>
  Object.freeze({ TMPDIR: policy.tempFolder, MPLCONFIGDIR: policy.tempFolder, XDG_CACHE_HOME: policy.tempFolder })

export function bubblewrapArgs(policy: CommandSandboxPolicy, argv: readonly string[]): string[] {
  return [
    '--die-with-parent', '--unshare-net', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc',
    ...policy.writable.flatMap(p => ['--bind', p, p]),
    ...policy.readOnlyFolders.flatMap(p => ['--ro-bind-try', p, p]),
    ...policy.readOnlyFiles.flatMap(p => ['--ro-bind', p, p]),
    '--', ...argv,
  ]
}

export const SYSTEM_SANDBOX_HOST: CommandSandboxHost = {
  platform: process.platform,
  isFile: path => { try { return statSync(path).isFile() } catch { return false } },
  which: command => Bun.which(command),
  run: async (argv, options) => Bun.spawn([...argv], {
    stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', windowsHide: true,
    ...(options?.env === undefined ? {} : { env: { ...options.env } }),
    ...(options?.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
  }).exited,
}

export async function findCommandSandbox(
  host: CommandSandboxHost = SYSTEM_SANDBOX_HOST,
): Promise<{ readonly sandbox: CommandSandbox; readonly reason?: undefined } | { readonly sandbox?: undefined; readonly reason: string }> {
  if (host.platform === 'linux') {
    const path = host.which('bwrap')
    if (path === null) return { reason: 'bubblewrap (bwrap) is not installed; install it to run commands without asking' }
    const code = await host.run([path, '--ro-bind', '/', '/', '--unshare-net', '--die-with-parent', '--', '/bin/true'])
    return code === 0
      ? { sandbox: { runner: 'bubblewrap', bind: policy => ({ runner: 'bubblewrap', env: sandboxEnv(policy), wrap: argv => [path, ...bubblewrapArgs(policy, argv)] }) } }
      : { reason: `bubblewrap could not start a command (exit ${code}); unprivileged user namespaces may be disabled` }
  }
  if (host.platform === 'win32') {
    const present = host.isFile?.(WINDOWS_DOCKER_EXECUTABLE) ?? host.which(WINDOWS_DOCKER_EXECUTABLE) === WINDOWS_DOCKER_EXECUTABLE
    if (!present) return { reason: `Docker Desktop is not installed at ${WINDOWS_DOCKER_EXECUTABLE}` }
    try {
      const code = await host.run(
        [WINDOWS_DOCKER_EXECUTABLE, ...windowsDockerProbeArgs()],
        { timeoutMs: WINDOWS_DOCKER_PROBE_TIMEOUT_MS, env: WINDOWS_DOCKER_CLI_ENV },
      )
      return code === 0
        ? { sandbox: { runner: 'docker-desktop', bind: bindWindowsDockerSandbox } }
        : { reason: `Docker Desktop Linux engine or the pinned sandbox image is unavailable on ${WINDOWS_DOCKER_HOST} (exit ${code})` }
    } catch {
      return { reason: `Docker Desktop Linux engine could not be probed on ${WINDOWS_DOCKER_HOST}` }
    }
  }
  return { reason: `no command sandbox is supported on ${host.platform}` }
}
