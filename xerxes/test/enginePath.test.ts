// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'

import { engineSearchPath, whichEngine } from '../src/local/enginePath.js'
import { withTempDir } from './support/tempWorkspace.js'

test("an app opened from Finder still finds engines in the installers' folders", () => withTempDir(async home => {
  const systemPath = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const finder = { HOME: home, PATH: systemPath.join(delimiter) }
  expect(engineSearchPath(finder).split(delimiter)).toEqual([...systemPath, '/opt/homebrew/bin', '/usr/local/bin', join(home, '.local', 'bin'), join(home, '.lmstudio', 'bin')])
  expect(engineSearchPath({ HOME: home, PATH: ['/opt/homebrew/bin', '/usr/bin'].join(delimiter) }).split(delimiter).filter(d => d === '/opt/homebrew/bin')).toHaveLength(1)
  const bin = join(home, '.local', 'bin'), executable = process.platform === 'win32' ? 'mlx_lm.server.exe' : 'mlx_lm.server'
  await mkdir(bin, { recursive: true }); await writeFile(join(bin, executable), '#!/bin/sh\n')
  if (process.platform !== 'win32') await chmod(join(bin, executable), 0o755)
  expect(whichEngine(executable, finder)).toBe(join(bin, executable))
  expect(whichEngine('no-such-engine-binary', finder)).toBeUndefined()
}, 'xerxes-engine-path-'))
