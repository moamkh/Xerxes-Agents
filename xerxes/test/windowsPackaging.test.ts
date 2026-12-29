// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VSCODE_TARGET, manifest } from '../scripts/buildVscode.js'
import { copySpeechEngine } from '../scripts/speechEngine.js'
import { assertPackageTarget } from '../scripts/packageDesktopWindows.js'

const markerName = '.xerxes-windows-package'
const markerContent = 'Xerxes Agents'

async function withTempDir(body: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'xerxes-windows-packaging-'))
  try {
    await body(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('accepts a missing package directory', () => withTempDir(async root => {
  await expect(assertPackageTarget(join(root, 'missing'))).resolves.toBeUndefined()
}))

test('accepts a directory with the exact ownership marker', () => withTempDir(async root => {
  const target = join(root, 'package')
  await mkdir(target)
  await writeFile(join(target, markerName), markerContent, 'utf8')
  await expect(assertPackageTarget(target)).resolves.toBeUndefined()
}))

test('rejects a regular file as the package target', () => withTempDir(async root => {
  const target = join(root, 'package')
  await writeFile(target, markerContent, 'utf8')
  await expect(assertPackageTarget(target)).rejects.toThrow()
}))

test('rejects a directory without an ownership marker', () => withTempDir(async root => {
  const target = join(root, 'package')
  await mkdir(target)
  await expect(assertPackageTarget(target)).rejects.toThrow()
}))

test('rejects ownership markers without exact UTF-8 content', () => withTempDir(async root => {
  const invalidContents = ['', 'Xerxes Agents\n', 'Xerxes Agents ', ' Xerxes Agents', 'xerxes agents']
  for (const [index, content] of invalidContents.entries()) {
    const target = join(root, `package-${index}`)
    await mkdir(target)
    await writeFile(join(target, markerName), content, 'utf8')
    await expect(assertPackageTarget(target)).rejects.toThrow()
  }
}))

test('rejects POSIX symlinks or Windows junctions as package targets', () => withTempDir(async root => {
  const ownedTarget = join(root, 'owned')
  const linkTarget = join(root, 'package')
  const danglingLink = join(root, 'dangling')
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  await mkdir(ownedTarget)
  await writeFile(join(ownedTarget, markerName), markerContent, 'utf8')
  await symlink(ownedTarget, linkTarget, linkType)
  await symlink(join(root, 'missing'), danglingLink, linkType)
  await expect(assertPackageTarget(linkTarget)).rejects.toThrow()
  await expect(assertPackageTarget(danglingLink)).rejects.toThrow()
}))

test('VSIX carries a Windows-only target and the independent publisher identity', () => {
  expect(VSCODE_TARGET).toBe('win32-x64')
  const metadata = manifest('1.2.3')
  expect(metadata).toMatchObject({
    publisher: 'moamkh',
    version: '1.2.3',
    homepage: 'https://github.com/moamkh/Xerxes-Agents',
    repository: { type: 'git', url: 'https://github.com/moamkh/Xerxes-Agents' },
  })
  expect(JSON.stringify(metadata)).not.toContain('cmd+alt+x')
})

test('unsupported platforms cannot load a bundled speech engine or target the Windows VSIX', () => withTempDir(async root => {
  for (const target of ['win32-arm64', 'darwin-x64', 'linux-x64']) {
    expect(await copySpeechEngine(root, target)).toBeFalse()
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, '../scripts/buildVscode.ts'), '--target', target], { windowsHide: true })
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr.toString()).toContain('requires Windows x64')
  }
}))
