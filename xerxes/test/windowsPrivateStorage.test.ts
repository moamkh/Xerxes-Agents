// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { statSync } from 'node:fs'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { atomicWriteText, atomicWriteTextSync } from '../src/core/atomicFs.js'
import { protectNewWindowsPath, windowsPrivate } from '../src/security/windowsPrivate.js'
import { makeFixtureReadable } from './support/privatePaths.js'
import { withTempDir } from './support/tempWorkspace.js'

test('Windows private storage belongs to the interactive account even on an elevated runner', () => withTempDir(async root => {
  const parent = join(root, 'private')
  await mkdir(parent)
  protectNewWindowsPath(parent, true)
  const file = join(parent, 'settings.json')
  const options = { mode: 0o600, beforeWrite: protectNewWindowsPath }
  atomicWriteTextSync(file, 'original', options)
  expect(windowsPrivate(file)).toBeTrue()
  await atomicWriteText(file, 'replacement', options)
  expect(windowsPrivate(parent)).toBeTrue()
  expect(windowsPrivate(file)).toBeTrue()
  const shell = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const check = Bun.spawnSync([shell, '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $current=[Security.Principal.WindowsIdentity]::GetCurrent().User; " +
    "foreach($p in $env:QA_FOLDER,$env:QA_FILE){$acl=[IO.File]::GetAccessControl($p); " +
    "if(!$acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $current){exit 1}}",
  ], { env: { ...process.env, QA_FOLDER: parent, QA_FILE: file }, windowsHide: true })
  expect(check.exitCode).toBe(0)
  await makeFixtureReadable(file)
  expect(windowsPrivate(file)).toBeFalse()
}))

test('failed protection never publishes the temporary file or replaces the old settings', () => withTempDir(async root => {
  const path = join(root, 'state')
  atomicWriteTextSync(path, 'old', { beforeWrite: protectNewWindowsPath })
  const beforeWrite = (temp: string) => {
    expect(statSync(temp).size).toBe(0)
    throw new Error('protection failed')
  }
  expect(() => atomicWriteTextSync(path, 'new', { beforeWrite })).toThrow('protection failed')
  await expect(atomicWriteText(path, 'new', { beforeWrite })).rejects.toThrow('protection failed')
  expect(await readFile(path, 'utf8')).toBe('old')
  expect(await readdir(root)).toEqual(['state'])
}))

test('desktop and CLI agree on private storage and reject broader read access', () => withTempDir(async root => {
  // Electron has no Bun global. Exercise that branch with real Windows system tools.
  const source = await Bun.file(join(import.meta.dir, '../src/security/windowsPrivate.ts')).text()
  const desktop = new Bun.Transpiler({ loader: 'ts', define: { Bun: 'undefined' } })
  const script = join(root, 'desktop.mjs')
  await Bun.write(script, desktop.transformSync(source))
  const storage: typeof import('../src/security/windowsPrivate.js') = await import(pathToFileURL(script).href)
  const dir = join(root, 'desktop profile')
  await mkdir(dir)
  storage.protectNewWindowsPath(dir, true)
  expect(windowsPrivate(dir)).toBeTrue()
  const file = join(dir, 'settings.json')
  atomicWriteTextSync(file, 'private', { beforeWrite: storage.protectNewWindowsPath })
  expect(windowsPrivate(file)).toBeTrue()
  expect(storage.windowsPrivate(file)).toBeTrue()
  await makeFixtureReadable(file)
  expect(storage.windowsPrivate(file)).toBeFalse()
}), 60000)
