// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Exercise native executable lookup and stdio without a shell or a network install. */
export async function compileWindowsFixture(dir: string, name: 'agy' | 'git', source: string): Promise<string> {
  const file = join(dir, name + '.cs'), exe = join(dir, name + '.exe')
  await writeFile(file, source)
  const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const result = Bun.spawnSync([compiler, '/nologo', '/target:exe', '/out:' + exe, file], { windowsHide: true })
  if (result.exitCode !== 0) throw new Error('Could not compile ' + name + ' fixture: ' + result.stderr.toString() + result.stdout.toString())
  return exe
}
