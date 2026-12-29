// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition. Exercise the PowerShell installer with disposable paths and offline Git fixtures.

import { expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { runTestGit, withTempDir } from './support/tempWorkspace.js'

const ROOT = resolve(import.meta.dir, '../..')
const INSTALLER = join(ROOT, 'scripts', 'install.ps1')
const FORK = 'https://github.com/moamkh/Xerxes-Agents.git'

async function invoke(root: string, command: string, installer = INSTALLER) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(?:GIT_|XERXES_)/i.test(key)))
  const child = Bun.spawn(['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-Command', "$ErrorActionPreference='Stop'; . $env:FIXTURE_INSTALLER; " + command], {
    cwd: root, windowsHide: true, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    env: { ...env, XERXES_INSTALLER_SOURCE_ONLY: '1', XERXES_SKIP_BUN_INSTALL: '1',
      FIXTURE_INSTALLER: installer, FIXTURE_ROOT: root, GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
      USERPROFILE: root, LOCALAPPDATA: root, NO_COLOR: '1' },
  })
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code, out: out.trim(), err: err.trim() }
}

test('PowerShell installer defaults to the Windows fork and resolves local source without updating Git', () => withTempDir(async root => {
  const source = await readFile(INSTALLER, 'utf8')
  expect(source).toContain("$RepositoryUrl = '" + FORK + "'")
  expect(source).toContain("$RepositoryBranch = 'windows'")
  expect(source).not.toContain('XERXES_REPOSITORY_URL')
  expect(source).toContain('pull --ff-only --no-tags origin $RepositoryBranch')
  expect(source).toContain('clone --depth 1 --single-branch --branch $RepositoryBranch')
  expect(source).toContain('bun install --frozen-lockfile')
  expect(source).not.toMatch(/install\.sh|erfanzar\/Xerxes-Agents|\bpush\s+origin/)
  const result = await invoke(root, 'Write-Output $InstallDirectory; Write-Output $BinDirectory; Resolve-Source')
  expect(result.code, result.err).toBe(0)
  expect(result.out.split(/\r?\n/)).toEqual([join(root, '.xerxes-windows'), join(root, 'Xerxes-Windows', 'bin'), ROOT])
  const explicit = await invoke(root, '$env:XERXES_SOURCE_DIRECTORY=$env:FIXTURE_ROOT; Resolve-Source')
  expect(explicit.code, explicit.err).toBe(0)
  expect(explicit.out).toBe(root)
}))

test('CLI and ACP launchers use distinct prefixes, preserve special paths and forward arguments', () => withTempDir(async root => {
  const bin = join(root, 'test launchers')
  const src = join(root, 'workspace 100%')
  await mkdir(join(src, 'xerxes', 'dist'), { recursive: true })
  await writeFile(join(src, 'xerxes', 'dist', 'cli.js'), 'console.log(JSON.stringify(process.argv.slice(2)))')
  const result = await invoke(root, [
    "$BinDirectory=Join-Path $env:FIXTURE_ROOT 'test launchers'",
    '$script:ResolvedBinDirectory=Initialize-BinDirectory',
    "$source=Join-Path $env:FIXTURE_ROOT 'workspace 100%'",
    "Write-Launcher -SourceRoot $source -LauncherName 'xerxes'",
    "Write-Launcher -SourceRoot $source -LauncherName 'xerxes-acp' -CommandPrefix 'acp'",
    "& (Join-Path $BinDirectory 'xerxes.cmd') --help 'a b'",
    "& (Join-Path $BinDirectory 'xerxes-acp.cmd') --project-dir .",
  ].join('; '))
  expect(result.code, result.err).toBe(0)
  expect(result.out).toContain('["--help","a b"]')
  expect(result.out).toContain('["acp","--project-dir","."]')
  for (const name of ['xerxes.cmd', 'xerxes-acp.cmd']) {
    const script = await readFile(join(bin, name), 'utf8')
    expect(script.startsWith('@echo off')).toBeTrue()
    expect(script).toContain('setlocal DisableDelayedExpansion')
    expect(script).toContain('workspace 100%%')
    expect(script).toContain('exit /b %_XERXES_EXIT%')
  }
}))

test('installer rejects nonabsolute or PATH-breaking launcher paths and invalid launch prefixes', () => withTempDir(async root => {
  const invalid = await invoke(root, [
    "$paths = @('relative', ($env:FIXTURE_ROOT + ';bad'), ($env:FIXTURE_ROOT + [char]10))",
    'foreach ($path in $paths) { $BinDirectory = $path; try { Initialize-BinDirectory } catch { Write-Output $_.Exception.Message } }',
    "try { Write-Launcher -SourceRoot $env:FIXTURE_ROOT -LauncherName 'unsafe' -CommandPrefix 'bad' } catch { Write-Output $_.Exception.Message }",
  ].join('; '))
  expect(invalid.code, invalid.err).toBe(0)
  for (const phrase of ['absolute path', 'semicolon', 'control characters', 'unsupported launcher command prefix']) {
    expect(invalid.out).toContain(phrase)
  }
}))

test('managed Windows sources clone only windows and fast-forward only a clean matching checkout', () => withTempDir(async root => {
  const fixture = join(root, 'installer', 'install.ps1')
  const origin = join(root, 'fixture origin')
  const managed = join(root, '.xerxes-windows')
  await mkdir(join(root, 'installer'))
  await mkdir(join(origin, 'xerxes'), { recursive: true })
  await runTestGit(origin, ['init', '-b', 'windows'])
  for (const path of ['package.json', 'bun.lock', 'xerxes/package.json']) await writeFile(join(origin, path), '{}')
  await runTestGit(origin, ['add', '.'])
  await runTestGit(origin, ['commit', '-m', 'fixture'])
  await runTestGit(origin, ['branch', 'main'])
  // Replace only the repository address in this isolated copy. The process allows file transport only.
  const source = await readFile(INSTALLER, 'utf8')
  await writeFile(fixture, source.replace(FORK, pathToFileURL(origin).href))
  const update = () => invoke(root, 'Resolve-Source', fixture)
  const cloned = await update()
  expect(cloned.code, cloned.err).toBe(0)
  expect(cloned.out.split(/\r?\n/).at(-1)).toBe(managed)
  expect((await runTestGit(managed, ['branch', '--show-current'])).trim()).toBe('windows')
  await writeFile(join(origin, 'new.txt'), 'updated')
  await runTestGit(origin, ['add', 'new.txt'])
  await runTestGit(origin, ['commit', '-m', 'update'])
  const advanced = await update()
  expect(advanced.code, advanced.err).toBe(0)
  expect(await readFile(join(managed, 'new.txt'), 'utf8')).toBe('updated')
  await writeFile(join(managed, 'new.txt'), 'local')
  expect((await update()).err).toContain('local changes')
  expect(await readFile(join(managed, 'new.txt'), 'utf8')).toBe('local')
  await runTestGit(managed, ['add', 'new.txt'])
  await runTestGit(managed, ['commit', '-m', 'local change'])
  await writeFile(join(origin, 'new.txt'), 'upstream')
  await runTestGit(origin, ['add', 'new.txt'])
  await runTestGit(origin, ['commit', '-m', 'diverging change'])
  expect((await update()).err).toContain('cannot be fast-forwarded')
  expect(await readFile(join(managed, 'new.txt'), 'utf8')).toBe('local')
  await runTestGit(managed, ['switch', '-c', 'old'])
  expect((await update()).err).toContain('expected windows')
  await runTestGit(managed, ['remote', 'set-url', 'origin', 'https://example.invalid/unrelated.git'])
  expect((await update()).err).toContain('origin does not match')
}), 30_000)
