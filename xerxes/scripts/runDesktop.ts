// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition: launches only the packaged Windows x64 desktop.

import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('The packaged desktop requires Windows x64.')
}

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const executable = join((await import('./packageDesktopWindows.js')).windowsBundle, 'Xerxes Agents.exe')
const desktop = Bun.spawn([executable], {
  cwd: packageDirectory,
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
})
process.exitCode = await desktop.exited
