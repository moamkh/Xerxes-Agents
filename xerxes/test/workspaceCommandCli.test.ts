// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { withTempDir } from './support/tempWorkspace.js'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function runCli(args: string[]) {
  const cwd = args[args.indexOf('--working-dir') + 1]!
  const child = Bun.spawn({ cmd: [process.execPath, join(rootDir, 'src', 'cli.ts'), ...args], cwd: rootDir, env: { ...process.env, XERXES_HOME: join(cwd, '.test-home') }, windowsHide: true, stdout: 'pipe', stderr: 'pipe' })
  const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (exitCode !== 0) throw new Error('Workspace CLI failed: ' + stderr.slice(0, 300))
  return { exitCode, stdout, stderr }
}

test('xerxes workspace CLI manages a local workspace end-to-end', async () => {
  await withTempDir(async dir => {
    expect((await runCli(['workspace', 'create', '--id', 'cli-ws', '--working-dir', dir])).exitCode).toBe(0)
    expect((await runCli(['workspace', 'write', '--id', 'cli-ws', '--path', 'note.txt', '--content', 'hello workspace', '--working-dir', dir])).exitCode).toBe(0)
    const read = await runCli(['workspace', 'read', '--id', 'cli-ws', '--path', 'note.txt', '--working-dir', dir])
    expect(read.exitCode).toBe(0)
    expect(read.stdout).toContain('hello workspace')
    const command = process.platform === 'win32'
      ? [process.execPath, '-e', 'process.stdout.write(await Bun.file("note.txt").text())']
      : ['cat', 'note.txt']
    const exec = await runCli(['workspace', 'exec', '--id', 'cli-ws', '--working-dir', dir, '--', ...command])
    expect(exec.exitCode).toBe(0)
    expect(exec.stdout).toContain('hello workspace')
  }, 'xerxes-workspace-cli-')
})

test('workspace exec passes flags to the command after --', async () => {
  await withTempDir(async dir => {
    await runCli(['workspace', 'create', '--id', 'flag-ws', '--working-dir', dir])
    await Bun.write(join(dir, 'note.txt'), 'hello')
    const command = process.platform === 'win32'
      ? [process.execPath, '-e', 'const [flag, count, file] = Bun.argv.slice(-3); if (flag !== "-n" || count !== "1") process.exit(9); process.stdout.write((await Bun.file(file).text()).split(/\\r?\\n/)[0])', '--', '-n', '1', 'note.txt']
      : ['head', '-n', '1', 'note.txt']
    const exec = await runCli(['workspace', 'exec', '--id', 'flag-ws', '--working-dir', dir, '--', ...command])
    expect(exec.exitCode).toBe(0)
    expect(exec.stdout).toContain('hello')
  }, 'xerxes-workspace-cli-flags-')
})
