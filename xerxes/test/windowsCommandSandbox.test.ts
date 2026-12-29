// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

import {
  findCommandSandbox,
  type BoundCommandSandbox,
  type CommandSandboxHost,
  type CommandSandboxPolicy,
  type CommandSandboxProbeOptions,
} from '../src/security/commandSandbox.js'
import {
  WINDOWS_DOCKER_CLI_ENV,
  WINDOWS_DOCKER_EXECUTABLE,
  WINDOWS_DOCKER_HOST,
  WINDOWS_DOCKER_IMAGE,
  WINDOWS_DOCKER_PROBE_TIMEOUT_MS,
  windowsDockerArgs,
  windowsDockerProbeArgs,
  type WindowsDockerPathHost,
} from '../src/security/windowsCommandSandbox.js'
import { BackgroundCommandManager } from '../src/tools/backgroundCommands.js'
import { executeCommand } from '../src/tools/processTools.js'
import { withEnv, withTempWorkspace } from './support/tempWorkspace.js'

const ROOT = String.raw`C:\Work\project`
const NESTED = String.raw`C:\Work\project\src\deep`

const policy = (workspaceFolder = ROOT): CommandSandboxPolicy => ({
  workspaceFolder, writable: [workspaceFolder], readOnlyFolders: [], readOnlyFiles: [], tempFolder: String.raw`C:\Temp\run`,
})

const pathHost = (overrides: Partial<WindowsDockerPathHost> = {}): WindowsDockerPathHost => ({
  home: String.raw`C:\Users\alice`,
  canonical: path => path,
  children: () => [],
  inspect: () => ({ directory: true, reparsePoint: false }),
  ...overrides,
})

test('Windows discovery trusts only the fixed executable and probes an isolated local container', async () => {
  const probes: Array<readonly [readonly string[], CommandSandboxProbeOptions | undefined]> = []
  const host: CommandSandboxHost = {
    platform: 'win32',
    isFile: path => path === WINDOWS_DOCKER_EXECUTABLE,
    which: () => { throw new Error('PATH discovery must not be used') },
    run: async (argv, options) => { probes.push([argv, options]); return 0 },
  }
  const found = await findCommandSandbox(host)
  expect(found.sandbox?.runner).toBe('docker-desktop')
  expect(probes).toHaveLength(1)
  expect(probes[0]?.[0]).toEqual([WINDOWS_DOCKER_EXECUTABLE, ...windowsDockerProbeArgs()])
  expect(probes[0]?.[1]).toEqual({ timeoutMs: WINDOWS_DOCKER_PROBE_TIMEOUT_MS, env: WINDOWS_DOCKER_CLI_ENV })
  expect(WINDOWS_DOCKER_PROBE_TIMEOUT_MS).toBeLessThanOrEqual(3_000)
  const timedOut = await findCommandSandbox({ ...host, run: async () => 143 })
  expect(timedOut.sandbox).toBeUndefined()
  expect(timedOut.reason).toContain('unavailable')
  const probe = probes[0]?.[0] ?? []
  expect(probe.slice(0, 5)).toEqual([WINDOWS_DOCKER_EXECUTABLE, '--host', WINDOWS_DOCKER_HOST, 'run', '--pull=never'])
  expect(probe.slice(-6)).toEqual([WINDOWS_DOCKER_IMAGE, 'timeout', '-s', 'KILL', '5', 'true'])
  expect(probe).toContain('--network')
  expect(probe).toContain('none')
  expect(probe).not.toContain('--mount')
  const bound = found.sandbox?.bind(policy())
  expect(bound?.isolateEnv).toBe(true)
  expect(bound?.env).toEqual(WINDOWS_DOCKER_CLI_ENV)
})

test('Windows discovery fails closed when the trusted executable or local engine is unavailable', async () => {
  const missing: CommandSandboxHost = {
    platform: 'win32', isFile: () => false, which: () => String.raw`C:\untrusted\docker.exe`,
    run: async () => { throw new Error('must not probe') },
  }
  expect((await findCommandSandbox(missing)).reason).toContain(WINDOWS_DOCKER_EXECUTABLE)
  const offline: CommandSandboxHost = {
    platform: 'win32', isFile: () => true, which: () => null, run: async () => 1,
  }
  expect((await findCommandSandbox(offline)).reason).toContain(WINDOWS_DOCKER_HOST)
})

test('Docker argv pins every isolation constraint and passes user arguments literally', () => {
  const args = windowsDockerArgs(policy(), ['node', 'script.js', 'a b', ';', '$HOME'], NESTED, pathHost())
  expect(args).toEqual([
    '--host', WINDOWS_DOCKER_HOST,
    'run', '--pull=never', '--rm', '--interactive', '--network', 'none', '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '--pids-limit', '128', '--memory', '512m', '--cpus', '1', '--user', '65534:65534',
    '--mount', String.raw`type=bind,source=C:\Work\project,target=/workspace,readonly`,
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m,uid=65534,gid=65534',
    '--workdir', '/workspace/src/deep', '--entrypoint', '/bin/busybox',
    WINDOWS_DOCKER_IMAGE, 'timeout', '-s', 'KILL', '120',
    'node', 'script.js', 'a b', ';', '$HOME',
  ])
  expect(args).not.toContain('--env')
  expect(args).not.toContain('--env-file')
  expect(args.filter(arg => arg === '--mount')).toHaveLength(1)
  const rootArgs = windowsDockerArgs(policy(), ['node'], ROOT, pathHost())
  expect(rootArgs[rootArgs.indexOf('--workdir') + 1]).toBe('/workspace')
})

const invalidPaths: Array<readonly [string, string, string]> = [
  ['filesystem root', 'C:\\', NESTED],
  ['UNC root', String.raw`\\server\share\project`, NESTED],
  ['relative root', 'Work/project', NESTED],
  ['comma root', String.raw`C:\Work\project,bad`, String.raw`C:\Work\project,bad\src`],
  ['quote root', String.raw`C:\Work\project"bad`, String.raw`C:\Work\project"bad\src`],
  ['comma cwd', ROOT, String.raw`C:\Work\project\src,bad`],
  ['quote cwd', ROOT, String.raw`C:\Work\project\src'bad`],
  ['outside cwd', ROOT, String.raw`C:\Other\project`],
  ['relative cwd', ROOT, 'src'],
  ['host home', String.raw`C:\Users\alice`, String.raw`C:\Users\alice\project`],
  ['home ancestor', String.raw`C:\Users`, String.raw`C:\Users\alice\project`],
]

test.each(invalidPaths)('Docker mount validation rejects %s', (_name, root, cwd) => {
  expect(() => windowsDockerArgs(policy(root), ['node'], cwd, pathHost())).toThrow()
})

test('Docker mount validation rejects reparse points at the root, cwd, or a descendant', () => {
  const link = String.raw`C:\Work\project\linked`
  for (const target of [ROOT, NESTED, link]) {
    const host = pathHost({
      children: path => path === ROOT ? [link] : [],
      inspect: path => ({ directory: path !== link, reparsePoint: path === target }),
    })
    expect(() => windowsDockerArgs(policy(), ['node'], NESTED, host)).toThrow(/reparse/)
  }
})

test('foreground and background routes thread nested cwd and isolate the Docker CLI environment', async () => {
  await withEnv({ DOCKER_HOST: 'tcp://invalid.example:2375', DOCKER_CONTEXT: 'untrusted', DOCKER_CONFIG: String.raw`C:\untrusted` }, async () => {
    await withTempWorkspace(async ({ dir, paths }) => {
      await mkdir(join(dir, 'nested'))
      const seenCwd: Array<string | undefined> = []
      const sandbox: BoundCommandSandbox = {
        runner: 'docker-desktop', env: WINDOWS_DOCKER_CLI_ENV, isolateEnv: true,
        wrap: (_argv, cwd) => {
          seenCwd.push(cwd)
          return [process.execPath, '-e', 'console.log(JSON.stringify(Object.keys(process.env).filter(key => key.startsWith("DOCKER_"))))']
        },
      }
      const foreground = await executeCommand(
        { cmd: 'not-executed', workdir: 'nested' }, paths, undefined, undefined, undefined, undefined, sandbox,
      )
      expect('stdout' in foreground ? JSON.parse(foreground.stdout) : null).toEqual([])

      const background = new BackgroundCommandManager()
      try {
        const started = await executeCommand(
          { cmd: 'not-executed', workdir: 'nested', run_in_background: true },
          paths, undefined, background, undefined, 'owner', sandbox,
        )
        if (!('procId' in started)) throw new Error('background command did not start')
        const checked = await background.checkForOwner('owner', started.procId, 1_000, 5_000)
        expect(JSON.parse(checked.stdout)).toEqual([])
      } finally { await background.disposeAll() }
      const nested = await paths.resolve('nested')
      expect(seenCwd).toEqual([nested, nested])
    }, 'xerxes-win-sandbox-')
  })
})
