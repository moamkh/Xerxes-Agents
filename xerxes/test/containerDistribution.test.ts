// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { join, resolve } from 'node:path'

import { expect, test } from 'bun:test'

const ROOT = resolve(import.meta.dir, '../..')
const readText = (rel: string) => Bun.file(join(ROOT, rel)).text()

test('Windows distributes the native host without a Linux daemon image', async () => {
  for (const file of ['Dockerfile', 'docker-compose.yml', 'packaging/runtime/package.json', 'packaging/runtime/bun.lock']) {
    expect(await Bun.file(join(ROOT, file)).exists()).toBe(false)
  }
  const cli = await readText('xerxes/src/cli.ts')
  expect(cli).toContain("if (process.platform !== 'win32')")
})

test('Docker Desktop is reserved for isolated commands on the Windows host', async () => {
  const sandbox = await readText('xerxes/src/security/windowsCommandSandbox.ts')
  expect(sandbox).toContain('npipe:////./pipe/dockerDesktopLinuxEngine')
  expect(sandbox).toMatch(/node@sha256:[0-9a-f]{64}/)
  expect(sandbox).toContain("'--pull=never'")
  expect(sandbox).toContain("'--network', 'none', '--read-only'")
  expect(sandbox).toContain('target=${CONTAINER_WORKSPACE},readonly')
})

test('Windows CI checks the host without handing container secrets to the workflow', async () => {
  const wf = await readText('.github/workflows/bun-ci.yml')
  expect(wf).toContain('runs-on: windows-latest')
  for (const stage of ['check', 'test:runtime', 'test:ui', '--cwd xerxes test:mobile', 'build']) {
    expect(wf).toContain('run: bun run ' + stage)
  }
  expect(wf).not.toContain('XERXES_DAEMON_TOKEN')
  expect(wf).not.toContain('docker compose up')
})
