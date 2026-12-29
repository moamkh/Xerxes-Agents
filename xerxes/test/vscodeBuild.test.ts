// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'

import { PACKAGE_DIR, REPO_ROOT } from '../scripts/buildCommon.js'

test('CommonJS extension host uses the installed module URL without embedding the checkout', async () => {
  // Use the CLI's module resolver rather than Bun's test-runner resolver.
  const build = Bun.spawn([process.execPath, '-e', `
    import { buildExtensionHost } from './scripts/buildVscode.ts'
    process.stdout.write(await (await buildExtensionHost()).text())
  `], { cwd: PACKAGE_DIR, windowsHide: true, stdout: 'pipe', stderr: 'inherit' })
  const [text, exitCode] = await Promise.all([new Response(build.stdout).text(), build.exited])
  expect(exitCode).toBe(0)
  expect(text.includes(REPO_ROOT)).toBe(false)
  expect(text.includes('file:///')).toBe(false)
  expect(/__xerxesExtensionModuleUrl\s*=\s*require\(["']node:url["']\)\.pathToFileURL\(__filename\)\.href/.test(text)).toBe(true)
  expect(/fileURLToPath\(\s*__xerxesExtensionModuleUrl\s*\)/.test(text)).toBe(true)
})

test('Classic chat bundle parses without module-only import.meta syntax', async () => {
  const build = Bun.spawn([process.execPath, '-e', `
    import { buildChatView } from './scripts/buildVscode.ts'
    const code = await (await buildChatView('0.0.0-test', 'test')).text()
    // Bun's vm.Script accepts import.meta here. Function compiles in classic script context without running the view.
    new Function(code)
  `], { cwd: PACKAGE_DIR, windowsHide: true, stdout: 'ignore', stderr: 'inherit' })
  expect(await build.exited).toBe(0)
})
