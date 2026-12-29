// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { copyFile, mkdir, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { remoteProbeCommand } from '../src/desktop/main/remote.js'
import { withTempDir } from './support/tempWorkspace.js'

const runProbe = async (home: string, program: string) => {
  let shell = '/bin/sh'
  let env: Record<string, string | undefined> = { HOME: home, PATH: '/usr/bin:/bin' }
  if (process.platform === 'win32') {
    const git = Bun.which('git'), candidate = git ? resolve(dirname(git), '../usr/bin/sh.exe') : undefined
    if (candidate && await Bun.file(candidate).exists()) shell = candidate
    else {
      const sh = Bun.which('sh')
      if (!sh) throw new Error('Windows remote probe tests require Git Bash: git with usr/bin/sh.exe or sh on PATH.')
      shell = sh
    }
    env = { HOME: home, PATH: dirname(shell), SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP }
  }
  const child = Bun.spawn([shell, '-c', remoteProbeCommand(program)], { env, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { code, stdout }
}

test('a host without Bun answers XERXES_REMOTE_MISSING instead of failing with 127', () => withTempDir(async home => {
  const res = await runProbe(home, "console.log('XERXES_REMOTE_ALIVE')")
  expect(res.code).toBe(0); expect(res.stdout.trim().split('\n')).toEqual(['XERXES_REMOTE_MISSING'])
}, 'remote-probe-nobun-'))

test('a host with Bun in ~/.bun/bin runs the probe program, including quotes in it', () => withTempDir(async home => {
  await mkdir(join(home, '.bun', 'bin'), { recursive: true })
  if (process.platform === 'win32') await copyFile(process.execPath, join(home, '.bun', 'bin', 'bun.exe'))
  else await symlink(process.execPath, join(home, '.bun', 'bin', 'bun'))
  const res = await runProbe(home, "console.log('XERXES_REMOTE_ALIVE', \"it's\")")
  expect(res.code).toBe(0); expect(res.stdout.trim()).toBe("XERXES_REMOTE_ALIVE it's")
}, 'remote-probe-bun-'))
