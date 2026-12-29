// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'

import { ToolRegistry } from '../src/executors/toolRegistry.js'
import { PtySessionManager } from '../src/operators/pty.js'
import { registerPtyTools } from '../src/tools/ptyTools.js'
import type { JsonObject, ToolCall } from '../src/types/toolCalls.js'
import { withTempDir } from './support/tempWorkspace.js'

const call = (name: string, args: JsonObject): ToolCall => ({ id: crypto.randomUUID(), type: 'function', function: { name, arguments: args } })
const OWNER = { metadata: {}, sessionId: 'session-a' }
const OTHER = { metadata: {}, sessionId: 'session-b' }
const unwrap = <T>(s: string): T => JSON.parse(s) as T

const withPty = (fn: (mgr: PtySessionManager, reg: ToolRegistry) => Promise<void>) =>
  withTempDir(async root => {
    const mgr = new PtySessionManager({ workspaceRoot: root })
    const reg = new ToolRegistry()
    registerPtyTools(reg, mgr)
    try { await fn(mgr, reg) } finally { await mgr.closeAll() }
  }, 'xerxes-pty-tools-')

test('pty_open keeps a shell alive and pty_write runs further commands on it', () =>
  withPty(async (_mgr, reg) => {
    const windows = process.platform === 'win32'
    const command = windows ? 'set XERXES_MARK=alive&& cmd.exe /d' : 'export XERXES_MARK=alive; exec bash'
    const { sessionId } = unwrap<{ sessionId: string }>(await reg.execute(call('pty_open', { command }), OWNER))
    expect(sessionId.startsWith('pty_')).toBe(true)
    const chars = windows ? 'echo mark-%XERXES_MARK%\r' : 'echo mark-$XERXES_MARK\n'
    const written = unwrap<{ stdout: string; running: boolean }>(await reg.execute(call('pty_write', { session_id: sessionId, chars, yield_time_ms: 2_000 }), OWNER))
    // ConPTY can send the echoed input and the command result in separate reads.
    // Poll with empty input so the command runs only once.
    let output = written.stdout
    for (let poll = 0; !output.includes('mark-alive') && poll < 6; poll++) {
      const next = unwrap<{ stdout: string; running: boolean }>(await reg.execute(call('pty_write', { session_id: sessionId, chars: '', yield_time_ms: 500 }), OWNER))
      expect(next.running).toBe(true)
      output += next.stdout
    }
    expect(output).toContain('mark-alive')
    expect(written.running).toBe(true)
    expect(unwrap<{ sessions: { sessionId: string }[] }>(await reg.execute(call('pty_list', {}), OWNER)).sessions.map(s => s.sessionId)).toContain(sessionId)
    expect(unwrap<{ closed: boolean }>(await reg.execute(call('pty_close', { session_id: sessionId }), OWNER)).closed).toBe(true)
    expect(unwrap<{ sessions: unknown[] }>(await reg.execute(call('pty_list', {}), OWNER)).sessions).toHaveLength(0)
  }), 20_000)

test('pty sessions are owner-scoped: another session cannot see, write, or close them', () =>
  withPty(async (_mgr, reg) => {
    const command = process.platform === 'win32' ? 'powershell.exe -NoLogo -NoProfile -Command "Start-Sleep -Seconds 30"' : 'exec sleep 30'
    const { sessionId } = unwrap<{ sessionId: string }>(await reg.execute(call('pty_open', { command }), OWNER))
    expect(unwrap<{ sessions: unknown[] }>(await reg.execute(call('pty_list', {}), OTHER)).sessions).toHaveLength(0)
    await expect(reg.execute(call('pty_write', { session_id: sessionId, chars: '' }), OTHER)).rejects.toThrow(/PTY session not found/)
    await expect(reg.execute(call('pty_close', { session_id: sessionId }), OTHER)).rejects.toThrow(/PTY session not found/)
  }), 20_000)

test("disposeOwner closes only that owner's sessions at teardown", () =>
  withPty(async mgr => {
    const command = process.platform === 'win32' ? 'powershell.exe -NoLogo -NoProfile -Command "Start-Sleep -Seconds 30"' : 'exec sleep 30'
    const a = await mgr.createSession(command, { ownerSessionId: 'session-a' })
    const b = await mgr.createSession(command, { ownerSessionId: 'session-b' })
    await mgr.disposeOwner('session-a')
    expect(mgr.listForOwner('session-a')).toHaveLength(0)
    expect(mgr.listForOwner('session-b').map(s => s.sessionId)).toEqual([b.sessionId])
    await mgr.disposeAll()
    expect(mgr.listSessions()).toHaveLength(0)
    void a
  }), 20_000)

test('closing an interactive shell is prompt: it hangs up instead of waiting out a SIGTERM the shell ignores', async () => {
  const mgr = new PtySessionManager({ maxPendingOutputChars: 100_000 })
  const command = process.platform === 'win32' ? 'echo ready-7\r' : 'echo ready-$((3+4))\r'
  try {
    const opened = await mgr.createSession('', { yieldTimeMs: 200 })
    let seen = opened.stdout
    for (let i = 0; i < 40 && !seen.includes('ready-7'); i += 1) {
      seen += (await mgr.write(opened.sessionId, { chars: i === 0 ? command : '', yieldTimeMs: 150 })).stdout
    }
    expect(seen).toContain('ready-7')
    const started = performance.now(), closed = await mgr.close(opened.sessionId)
    expect(closed.closed).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(closed.exitCode).not.toBe(137)
  } finally { await mgr.closeAll() }
}, 20_000)

test('the shell owns its terminal: a resize reaches it and Ctrl-C stops the running command', async () => {
  const windows = process.platform === 'win32'
  const mgr = new PtySessionManager({ maxPendingOutputChars: 200_000 })
  const drain = async (id: string, chars: string, until: RegExp, tries = 40): Promise<string> => {
    let seen = ''
    for (let i = 0; i < tries && !until.test(seen); i += 1) {
      seen += (await mgr.writeForOwner('owner', id, { chars: i === 0 ? chars : '', yieldTimeMs: 150 })).stdout
    }
    return seen
  }
  try {
    const opened = await mgr.createSession(windows ? 'powershell.exe -NoLogo -NoProfile' : '', { ownerSessionId: 'owner', cols: 80, rows: 24, yieldTimeMs: 300 })
    await drain(opened.sessionId, windows ? 'Write-Output "up-2"\r' : 'echo up-$((1+1))\r', /up-2/)
    mgr.resizeForOwner('owner', opened.sessionId, 150, 40)
    await Bun.sleep(300)
    const columns = windows ? 'Write-Output "cols-$($Host.UI.RawUI.BufferSize.Width)"\r' : 'echo cols-$COLUMNS\r'
    expect(await drain(opened.sessionId, columns, /cols-\d+/)).toMatch(/cols-150/)
    const sleeping = windows ? 'Start-Sleep -Seconds 30; Write-Output "NOT-INTERRUPTED"\r' : 'sleep 30 && echo NOT-INTERRUPTED\r'
    await drain(opened.sessionId, sleeping, windows ? /Start-Sleep/ : /sleep 30/, 3)
    for (let i = 0; i < 40 && mgr.isAtPrompt(opened.sessionId); i += 1) await Bun.sleep(25)
    expect(mgr.isAtPrompt(opened.sessionId)).toBe(false)
    let after = ''
    if (windows) await mgr.writeForOwner('owner', opened.sessionId, { chars: '\x03', yieldTimeMs: 300 })
    else after += await drain(opened.sessionId, '\x03', /\^C/, 5)
    const alive = windows ? 'Write-Output "alive-4"\r' : 'echo status-$? alive-$((2+2))\r'
    after += await drain(opened.sessionId, alive, /alive-4\r?\n/)
    if (windows) expect(after).toContain('alive-4')
    else expect(after).toMatch(/status-130 alive-4\r?\n/)
    expect(after).not.toContain('NOT-INTERRUPTED')
    if (!windows) expect(mgr.isAtPrompt(opened.sessionId)).toBe(true)
  } finally { await mgr.closeAll() }
}, 20_000)
