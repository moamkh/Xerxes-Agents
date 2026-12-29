// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

/**
 * Test preload: every run gets a throwaway Xerxes home.
 *
 * A runtime built without an explicit directory falls back to the real
 * `~/.xerxes`. Two runner tests did exactly that, and every suite run left
 * fixture sessions ("Hello from the real loop.") in the developer's live
 * sidebar. Pointing XERXES_HOME at a temp directory for the whole process
 * makes forgetting a directory harmless instead of polluting real state.
 * A test that needs the unset default passes its own environment.
 */

import { afterEach, beforeEach } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Hosted Windows sets TEMP to an 8.3 alias. Git, file URLs and daemon RPCs
// report long paths, so use the same canonical root for fixtures and children.
if (process.platform === 'win32') {
  const temp = realpathSync.native(tmpdir())
  process.env.TEMP = temp
  process.env.TMP = temp
}

const home = mkdtempSync(join(tmpdir(), 'xerxes-test-home-'))
process.env.XERXES_HOME = home
// Choosing Claude Code installs it when missing; a test must never reach the
// network or the developer's Bun globals. Installer tests inject their runner.
process.env.XERXES_AUTO_INSTALL_CLAUDE_CODE = '0'
process.env.XERXES_AUTO_INSTALL_CODEX = '0'
// A daemon started by a test (and its children) would otherwise run the
// developer's `claude update` at every start.
process.env.XERXES_CLAUDE_CODE_AUTOUPDATE = '0'
process.on('exit', () => { rmSync(home, { recursive: true, force: true }) })

// Bun 1.3.14 on Windows can stall when only unref'd timers remain.
const windowsKeepalives: ReturnType<typeof setInterval>[] = []
if (process.platform === 'win32') {
  beforeEach(() => {
    windowsKeepalives.push(setInterval(() => {}, 10))
  })
  afterEach(() => {
    const keepalive = windowsKeepalives.pop()
    if (keepalive !== undefined) clearInterval(keepalive)
  })
}
