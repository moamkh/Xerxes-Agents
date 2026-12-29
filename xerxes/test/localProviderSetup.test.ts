// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AGY_TERMS_URL, cliSearchDirectories, ensureLocalProviderClis, findLocalCliBinary, installLocalAgyCli, probeLocalProviderClis } from '../src/desktop/main/localProviderSetup.js'
import { withTempDir } from './support/tempWorkspace.js'

async function writeCliFixture(path: string, platform: NodeJS.Platform): Promise<void> {
  await writeFile(path, platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n')
  if (platform !== 'win32') await chmod(path, 0o755)
}

test('a CLI installed in ~/.bun/bin or ~/.local/bin counts even when PATH omits it', () => withTempDir(async home => {
  const platform = process.platform, environment = platform === 'win32' ? { Path: 'C:\\nonexistent' } : { PATH: '/nonexistent' }
  expect(await probeLocalProviderClis(environment, home)).toEqual({ claude: false, codex: false, agy: false })
  await Promise.all([mkdir(join(home, '.bun', 'bin'), { recursive: true }), mkdir(join(home, '.local', 'bin'), { recursive: true })])
  await Promise.all([
    writeCliFixture(join(home, '.bun', 'bin', platform === 'win32' ? 'claude.exe' : 'claude'), platform),
    writeCliFixture(join(home, '.local', 'bin', platform === 'win32' ? 'agy.cmd' : 'agy'), platform),
  ])
  expect(await probeLocalProviderClis(environment, home)).toEqual({ claude: true, codex: false, agy: true })
  expect(cliSearchDirectories(home)[0]).toBe(join(home, '.bun', 'bin'))
  expect(cliSearchDirectories(home)[1]).toBe(join(home, '.local', 'bin'))
}, 'local-cli-home-'))

test('Windows discovery supports Path, spaces, executable extensions, and USERPROFILE fallback bins', () => withTempDir(async root => {
  const home = join(root, 'User Home'), claudeDir = join(root, 'Provider Tools', 'Claude Bin'), codexDir = join(root, 'Provider Tools', 'Codex Bin')
  const agyDir = join(home, '.bun', 'bin')
  await Promise.all([mkdir(claudeDir, { recursive: true }), mkdir(codexDir, { recursive: true }), mkdir(agyDir, { recursive: true })])
  await Promise.all([
    writeCliFixture(join(claudeDir, 'claude.exe'), 'win32'), writeCliFixture(join(codexDir, 'codex.cmd'), 'win32'),
    writeCliFixture(join(codexDir, 'bun.exe'), 'win32'), writeCliFixture(join(agyDir, 'agy.bat'), 'win32'),
  ])
  const environment = { USERPROFILE: home, Path: [claudeDir, codexDir].join(';') }
  expect(await probeLocalProviderClis(environment, undefined, 'win32')).toEqual({ claude: true, codex: true, agy: true })
  expect(await findLocalCliBinary('bun', environment, home, 'win32')).toBe(join(codexDir, 'bun.exe'))
}, 'local-cli-win32-'))

test('Windows discovery ignores empty directories and extensionless or non-file entries', () => withTempDir(async root => {
  const home = join(root, 'home'), bin = join(root, 'bin'), empty = join(root, 'empty')
  await Promise.all([mkdir(bin, { recursive: true }), mkdir(empty, { recursive: true }), mkdir(join(bin, 'claude.exe'), { recursive: true })])
  await Promise.all([writeCliFixture(join(bin, 'codex'), 'win32'), writeCliFixture(join(bin, 'agy.txt'), 'win32')])
  const environment = { USERPROFILE: home, Path: [empty, bin].join(';') }
  expect(await probeLocalProviderClis(environment, undefined, 'win32')).toEqual({ claude: false, codex: false, agy: false })
  const windowsDirectories = cliSearchDirectories(home, 'win32')
  expect(windowsDirectories).toEqual([
    join(home, '.bun', 'bin'), join(home, '.local', 'bin'), join(home, '.claude', 'local'), join(home, '.gemini', 'antigravity', 'bin'),
  ])
  expect(cliSearchDirectories(home, 'darwin')).toEqual([...windowsDirectories, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])
}, 'local-cli-win32-invalid-'))

test('only missing automatic CLIs (claude, codex) are installed by default; agy is strictly opt-in', async () => {
  const installed: string[] = [], status = { claude: false, codex: true, agy: false }
  const after = await ensureLocalProviderClis({ probe: async () => ({ ...status }), install: async n => { installed.push(n); status[n] = true } })
  expect(installed).toEqual(['claude']); expect(after).toEqual({ claude: true, codex: true, agy: false })
  installed.length = 0
  await expect(ensureLocalProviderClis({ probe: async () => ({ claude: false, codex: false, agy: false }), install: async n => { installed.push(n); throw new Error('network down') } })).rejects.toThrow('did not finish')
  expect(installed).toEqual(['claude', 'codex'])
})

test('explicit installLocalAgyCli installs agy with Terms notice and verifies PATH', async () => {
  const installed: string[] = [], progress: string[] = [], status = { claude: false, codex: false, agy: false }
  const after = await installLocalAgyCli({ probe: async () => ({ ...status }), install: async n => { installed.push(n); status[n] = true }, onProgress: m => progress.push(m) })
  expect(installed).toEqual(['agy']); expect(after).toEqual({ claude: false, codex: false, agy: true })
  expect(progress.join('\n')).toContain(AGY_TERMS_URL)
  await expect(installLocalAgyCli({ probe: async () => ({ claude: false, codex: false, agy: false }), install: async () => {} })).rejects.toThrow(AGY_TERMS_URL)
})

test('an already-complete computer installs nothing', async () => {
  const installed: string[] = []
  expect(await ensureLocalProviderClis({ probe: async () => ({ claude: true, codex: true, agy: true }), install: async n => { installed.push(n) } })).toEqual({ claude: true, codex: true, agy: true })
  expect(installed).toEqual([])
})
