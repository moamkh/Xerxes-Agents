// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'

import { agentsHome, agentsSubdirFor, xerxesHome, xerxesSubdirFor } from '../src/core/paths.js'

test('core home helpers honor default, blank, and tilde XERXES_HOME values without creating paths', () => {
  const def = join(homedir(), '.xerxes'), notCreated = join(tmpdir(), 'xerxes-core-path-parity-' + crypto.randomUUID())
  for (const [env, want] of [[{}, def], [{ XERXES_HOME: '' }, def], [{ XERXES_HOME: '   ' }, def], [{ XERXES_HOME: '~' }, homedir()], [{ XERXES_HOME: '~/custom-xerxes' }, join(homedir(), 'custom-xerxes')], [{ XERXES_HOME: notCreated }, notCreated]] as const) {
    expect(xerxesHome(env)).toBe(want)
  }
  expect(existsSync(notCreated)).toBe(false)
})

test('core subdirectory helpers retain independent Xerxes and agents homes', () => {
  const xerxes = resolve('/tmp/custom-xerxes'), home = resolve('/tmp/home')
  expect(xerxesSubdirFor({ XERXES_HOME: xerxes })).toBe(xerxes)
  expect(xerxesSubdirFor({ XERXES_HOME: xerxes }, 'daemon', 'logs')).toBe(join(xerxes, 'daemon', 'logs'))
  expect(agentsHome(home)).toBe(join(home, '.agents'))
  expect(agentsSubdirFor(home, 'skills')).toBe(join(home, '.agents', 'skills'))
})
