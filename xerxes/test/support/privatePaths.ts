// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect } from 'bun:test'
import { lstatSync } from 'node:fs'
import { chmod } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { windowsPrivate } from '../../src/security/windowsPrivate.js'

export function expectPrivate(path: string, mode = 0o600): void {
  if (process.platform === 'win32') expect(windowsPrivate(path)).toBeTrue()
  else expect(lstatSync(path).mode & 0o777).toBe(mode)
}

export async function makeFixtureReadable(path: string): Promise<void> {
  if (process.platform !== 'win32') return chmod(path, 0o644)
  const rel = relative(tmpdir(), path)
  if (isAbsolute(rel) || rel.startsWith('..') || !rel.includes(sep) || !windowsPrivate(path)) throw new Error('Expected a private test file')
  const result = Bun.spawnSync([join(process.env.SystemRoot!, 'System32', 'icacls.exe'), path, '/grant', '*S-1-1-0:(R)'], { windowsHide: true })
  expect(result.exitCode).toBe(0)
  expect(windowsPrivate(path)).toBeFalse()
}
