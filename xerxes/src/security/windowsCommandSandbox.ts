// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { win32 } from 'node:path'

import { ValidationError } from '../core/errors.js'
import type { BoundCommandSandbox, CommandSandboxPolicy } from './commandSandbox.js'

export const WINDOWS_DOCKER_EXECUTABLE = String.raw`C:\Program Files\Docker\Docker\resources\bin\docker.exe`
export const WINDOWS_DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine'
export const WINDOWS_DOCKER_IMAGE = 'node@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914'
// First turns share this check, even when no command is requested. A stalled
// engine must fail closed promptly. This does not limit actual sandbox commands.
export const WINDOWS_DOCKER_PROBE_TIMEOUT_MS = 2_500
export const WINDOWS_DOCKER_CLI_ENV: Readonly<Record<string, string>> = Object.freeze({ SystemRoot: String.raw`C:\Windows` })

const CONTAINER_WORKSPACE = '/workspace'
const CONTAINER_LIFETIME_SECONDS = '120'

export interface WindowsPathInfo {
  readonly directory: boolean
  readonly reparsePoint: boolean
}

export interface WindowsDockerPathHost {
  readonly home: string
  canonical(path: string): string
  children(path: string): readonly string[]
  inspect(path: string): WindowsPathInfo
}

export const SYSTEM_WINDOWS_DOCKER_PATH_HOST: WindowsDockerPathHost = {
  home: homedir(),
  canonical: path => realpathSync(path),
  children: path => readdirSync(path).map(name => win32.join(path, name)),
  inspect: path => {
    const info = lstatSync(path)
    return { directory: info.isDirectory(), reparsePoint: info.isSymbolicLink() }
  },
}

function refuse(path: string, message: string): never {
  throw new ValidationError('workdir', message, path)
}

function safeAbsolute(path: string, allowFilesystemRoot = false): string {
  if (!/^[a-z]:[\\/][^:]*$/i.test(path) || !win32.isAbsolute(path) || path.startsWith('\\\\') || path.startsWith('//')) refuse(path, 'must be a local absolute Windows path, not a UNC or device path')
  if (/[\0\r\n,"']/.test(path)) refuse(path, 'contains a character that is not safe for a Docker bind mount')
  const normalized = win32.normalize(path)
  if (!allowFilesystemRoot && win32.dirname(normalized) === normalized) refuse(path, 'must not be a filesystem root')
  return normalized
}

function within(root: string, candidate: string): boolean {
  const rel = win32.relative(root, candidate)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${win32.sep}`) && !win32.isAbsolute(rel))
}

function assertWorkspaceTree(root: string, host: WindowsDockerPathHost): void {
  let remaining = 250_000
  const pending = [root]
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const info = host.inspect(current)
    if (info.reparsePoint) refuse(current, 'must not contain a reparse point')
    if (!info.directory) refuse(current, 'workspace and working directory must be directories')
    for (const child of host.children(current)) {
      if (--remaining < 0) refuse(root, 'exceeds the sandbox inspection limit of 250000 entries')
      const childInfo = host.inspect(child)
      if (childInfo.reparsePoint) refuse(child, 'must not contain a reparse point')
      if (childInfo.directory) pending.push(child)
    }
  }
}

function containerPaths(
  workspaceFolder: string,
  cwd: string,
  host: WindowsDockerPathHost,
): { readonly workspace: string; readonly workdir: string } {
  const requestedRoot = safeAbsolute(workspaceFolder)
  const requestedCwd = safeAbsolute(cwd)
  if (!within(requestedRoot, requestedCwd)) refuse(cwd, 'must stay inside the workspace')
  const cwdInfo = host.inspect(requestedCwd)
  if (cwdInfo.reparsePoint || !cwdInfo.directory) refuse(cwd, 'must be a directory without reparse points')

  const root = safeAbsolute(host.canonical(requestedRoot))
  const canonicalCwd = safeAbsolute(host.canonical(requestedCwd))
  const home = safeAbsolute(host.canonical(host.home), true)
  if (within(root, home)) refuse(workspaceFolder, 'must not mount the host home directory or one of its ancestors')
  if (!within(root, canonicalCwd)) refuse(cwd, 'resolves outside the workspace')
  assertWorkspaceTree(requestedRoot, host)
  const nested = win32.relative(root, canonicalCwd)
  return {
    workspace: root,
    workdir: nested === '' ? CONTAINER_WORKSPACE : `${CONTAINER_WORKSPACE}/${nested.split(win32.sep).join('/')}`,
  }
}

function dockerIsolationArgs(): string[] {
  return [
    '--host', WINDOWS_DOCKER_HOST,
    'run', '--pull=never', '--rm', '--interactive', '--network', 'none', '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '--pids-limit', '128', '--memory', '512m', '--cpus', '1', '--user', '65534:65534',
  ]
}

export function windowsDockerProbeArgs(): string[] {
  return [
    ...dockerIsolationArgs(),
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m,uid=65534,gid=65534',
    '--workdir', '/tmp', '--entrypoint', '/bin/busybox',
    WINDOWS_DOCKER_IMAGE, 'timeout', '-s', 'KILL', '5', 'true',
  ]
}

export function windowsDockerArgs(
  policy: CommandSandboxPolicy,
  argv: readonly string[],
  cwd: string,
  host: WindowsDockerPathHost = SYSTEM_WINDOWS_DOCKER_PATH_HOST,
): string[] {
  if (argv.length === 0) throw new ValidationError('cmd', 'must not be empty')
  const paths = containerPaths(policy.workspaceFolder, cwd, host)
  return [
    ...dockerIsolationArgs(),
    '--mount', `type=bind,source=${paths.workspace},target=${CONTAINER_WORKSPACE},readonly`,
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m,uid=65534,gid=65534',
    '--workdir', paths.workdir,
    '--entrypoint', '/bin/busybox',
    WINDOWS_DOCKER_IMAGE, 'timeout', '-s', 'KILL', CONTAINER_LIFETIME_SECONDS,
    ...argv,
  ]
}

export function bindWindowsDockerSandbox(policy: CommandSandboxPolicy): BoundCommandSandbox {
  return {
    runner: 'docker-desktop',
    env: WINDOWS_DOCKER_CLI_ENV,
    isolateEnv: true,
    wrap: (argv, cwd) => {
      if (cwd === undefined) throw new ValidationError('workdir', 'is required by the Windows Docker sandbox')
      return [WINDOWS_DOCKER_EXECUTABLE, ...windowsDockerArgs(policy, argv, cwd)]
    },
  }
}
