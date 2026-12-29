// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

import { engineSearchPath, whichEngine } from '../src/local/enginePath.js'
import { withTempDir } from './support/tempWorkspace.js'

test("a Windows app opened from Explorer still finds engines in the installers' folders", () => withTempDir(async home => {
  const systemPath = [join(home, 'system'), join(home, 'programs')]
  const desktop = { USERPROFILE: home, Path: systemPath.join(delimiter) }
  expect(engineSearchPath(desktop).split(delimiter)).toEqual([...systemPath, join(home, '.local', 'bin'), join(home, '.lmstudio', 'bin')])
  expect(engineSearchPath({ HOME: home, PATH: [join(home, '.local', 'bin'), '/usr/bin'].join(delimiter) }).split(delimiter).filter(d => d === join(home, '.local', 'bin'))).toHaveLength(1)
  const bin = join(home, '.local', 'bin'), executable = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
  await mkdir(bin, { recursive: true }); await writeFile(join(bin, executable), '#!/bin/sh\n')
  if (process.platform !== 'win32') await chmod(join(bin, executable), 0o755)
  expect(whichEngine(executable, desktop)).toBe(join(bin, executable))
  expect(whichEngine('no-such-engine-binary', desktop)).toBeUndefined()
}, 'xerxes-engine-path-'))
