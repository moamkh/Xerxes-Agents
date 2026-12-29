// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWriteText, atomicWriteTextSync } from '../src/core/atomicFs.js'
import { protectNewWindowsPath, windowsPrivate } from '../src/security/windowsPrivate.js'
import { makeFixtureReadable } from './support/privatePaths.js'
import { withTempDir } from './support/tempWorkspace.js'

test('Windows private storage belongs to the interactive account even on an elevated runner', () => withTempDir(async root => {
  const parent = join(root, 'private')
  await mkdir(parent)
  protectNewWindowsPath(parent, true)
  const file = join(parent, 'settings.json')
  const options = { mode: 0o600, beforeRename: protectNewWindowsPath }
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
  atomicWriteTextSync(path, 'old', { beforeRename: protectNewWindowsPath })
  const beforeRename = () => { throw new Error('protection failed') }
  expect(() => atomicWriteTextSync(path, 'new', { beforeRename })).toThrow('protection failed')
  await expect(atomicWriteText(path, 'new', { beforeRename })).rejects.toThrow('protection failed')
  expect(await readFile(path, 'utf8')).toBe('old')
  expect(await readdir(root)).toEqual(['state'])
}))
