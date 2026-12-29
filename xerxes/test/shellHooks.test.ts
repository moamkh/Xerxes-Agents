// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { removeTestDirectory } from './support/tempWorkspace.js'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { HookRunner } from '../src/extensions/hooks.js'
import {
  loadShellHookConfigSync,
  parseShellHookConfig,
  registerShellHooks,
} from '../src/extensions/shellHooks.js'

const scratchDirs: string[] = []

afterEach(async () => {
  for (const dir of scratchDirs.splice(0)) {
    await removeTestDirectory(dir)
  }
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'xerxes-shell-hooks-'))
  scratchDirs.push(dir)
  return dir
}

describe('parseShellHookConfig', () => {
  test('accepts native point names and Claude Code event aliases', () => {
    const parsed = parseShellHookConfig({
      PreToolUse: [{ command: 'guard.sh', matcher: 'Bash|exec_command' }],
      on_turn_start: [{ command: 'echo hi', timeout_ms: 5000 }],
      SessionStart: [{ command: 'boot.sh' }],
    }, 'test')

    expect(parsed.tool_permission_check?.length).toBe(1)
    expect(parsed.tool_permission_check?.[0]?.matcher).toBe('Bash|exec_command')
    expect(parsed.on_turn_start?.[0]?.timeout_ms).toBe(5000)
    expect(parsed.on_session_start?.[0]?.command).toBe('boot.sh')
  })

  test('rejects unknown events and malformed entries loudly', () => {
    expect(() => parseShellHookConfig({ Nonsense: [{ command: 'x' }] }, 'test')).toThrow(/unknown hook event/)
    expect(() => parseShellHookConfig({ on_turn_start: 'oops' }, 'test')).toThrow(/must be a list/)
    expect(() => parseShellHookConfig({ on_turn_start: [{}] }, 'test')).toThrow(/command/)
    expect(() => parseShellHookConfig({ on_turn_start: [{ command: 'x', matcher: '(' }] }, 'test')).toThrow()
    expect(() => parseShellHookConfig({ on_turn_start: [{ command: 'x', timeout_ms: -1 }] }, 'test')).toThrow(/timeout_ms/)
  })
})

describe('loadShellHookConfigSync', () => {
  test('loads user hooks; workspace hooks only when trusted', () => {
    const home = scratch()
    const workspace = scratch()
    writeFileSync(join(home, 'config.yaml'), 'hooks:\n  on_turn_end:\n    - command: user.sh\n')
    writeFileSync(join(workspace, 'xerxes.yaml'), 'hooks:\n  on_turn_end:\n    - command: workspace.sh\n')

    const untrusted = loadShellHookConfigSync({ allowWorkspace: false, home, workspaceRoot: workspace })
    expect(untrusted.errors).toEqual([])
    expect(untrusted.hooks.on_turn_end?.map(spec => spec.command)).toEqual(['user.sh'])

    const trusted = loadShellHookConfigSync({ allowWorkspace: true, home, workspaceRoot: workspace })
    expect(trusted.hooks.on_turn_end?.map(spec => spec.command)).toEqual(['user.sh', 'workspace.sh'])
  })

  test('malformed hooks sections report errors and are skipped', () => {
    const home = scratch()
    writeFileSync(join(home, 'config.yaml'), 'hooks:\n  on_turn_end: nope\n')
    const loaded = loadShellHookConfigSync({ allowWorkspace: false, home })
    expect(loaded.errors.length).toBe(1)
    expect(loaded.hooks.on_turn_end).toBeUndefined()
  })
})

describe('shell hook execution', () => {
  test('observer hooks receive the payload as JSON on stdin', async () => {
    const dir = scratch()
    const marker = join(dir, 'payload.json')
    const runner = new HookRunner()
    registerShellHooks(runner, parseShellHookConfig({
      on_turn_start: [{ command: process.platform === 'win32'
        ? `powershell.exe -NoLogo -NoProfile -Command "[IO.File]::WriteAllText('${marker.replaceAll("'", "''")}', [Console]::In.ReadToEnd())"`
        : `cat > ${JSON.stringify(marker)}` }],
    }, 'test'), { cwd: dir })

    await runner.run('on_turn_start', { session_id: 'abc', model: 'm' })
    const payload = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>
    expect(payload.hook_point).toBe('on_turn_start')
    expect(payload.session_id).toBe('abc')
  })

  test('permission hook: exit 2 denies with stderr as the reason; exit 0 allows', async () => {
    const runner = new HookRunner()
    registerShellHooks(runner, parseShellHookConfig({
      PreToolUse: [
        { command: process.platform === 'win32'
          ? 'powershell.exe -NoLogo -NoProfile -Command "$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json; if ($payload.arguments.command -match \'danger\') { [Console]::Error.Write(\'blocked dangerous call\'); exit 2 }; exit 0"'
          : 'grep -q danger && { echo "blocked dangerous call" >&2; exit 2; } || exit 0' },
      ],
    }, 'test'), { cwd: scratch() })

    const allowed = await runner.run('tool_permission_check', { arguments: { command: 'ls' }, toolName: 'exec_command' })
    expect(allowed).toEqual([{ allow: true, source: 'shell_hook' }])

    const denied = await runner.run('tool_permission_check', { arguments: { command: 'danger zone' }, toolName: 'exec_command' })
    expect(denied).toEqual([{ allow: false, reason: 'blocked dangerous call', source: 'shell_hook' }])
  })

  test('permission hook fails closed on crash', async () => {
    const runner = new HookRunner()
    registerShellHooks(runner, parseShellHookConfig({
      PreToolUse: [{ command: 'exit 42' }],
    }, 'test'), { cwd: scratch() })

    const results = await runner.run('tool_permission_check', { arguments: {}, toolName: 'exec_command' })
    expect(results).toEqual([
      expect.objectContaining({ allow: false, reason: expect.stringContaining('exited 42') }),
    ])
  })

  test('mutation hooks replace the threaded value from stdout JSON', async () => {
    const runner = new HookRunner()
    registerShellHooks(runner, parseShellHookConfig({
      before_tool_call: [{ command: process.platform === 'win32'
        ? 'powershell.exe -NoLogo -NoProfile -Command "[Console]::Write((@{arguments=@{path=\'/safe\'}} | ConvertTo-Json -Compress))"'
        : 'printf \'{"arguments":{"path":"/safe"}}\'' }],
    }, 'test'), { cwd: scratch() })

    const mutated = await runner.run('before_tool_call', { arguments: { path: '/etc' }, toolName: 'ReadFile' })
    expect(mutated).toEqual({ path: '/safe' })
  })

  test('matchers gate tool hooks by name', async () => {
    const dir = scratch()
    const marker = join(dir, 'ran')
    const runner = new HookRunner()
    registerShellHooks(runner, parseShellHookConfig({
      after_tool_call: [{ command: process.platform === 'win32' ? `echo ran> "${marker}"` : `touch ${marker}`, matcher: '^exec_command$' }],
    }, 'test'), { cwd: dir })

    await runner.run('after_tool_call', { result: 'x', toolName: 'ReadFile' })
    await runner.run('after_tool_call', { result: 'x', toolName: 'exec_command' })
    const { existsSync } = await import('node:fs')
    expect(existsSync(marker)).toBe(true)
  })
})

describe('native hook deadlines', () => {
  test('permission hooks that ignore TERM are killed and fail closed within a bounded deadline', async () => {
    const dir = scratch()
    const runner = new HookRunner()
    const windows = process.platform === 'win32'
    const pidPath = join(dir, 'hook.pid')
    const lockPath = join(dir, 'hook.lock')
    const command = windows
      ? `powershell.exe -NoLogo -NoProfile -Command "$guard = [IO.File]::Open('${lockPath.replaceAll("'", "''")}', 'CreateNew', 'ReadWrite', 'None'); [IO.File]::WriteAllText('${pidPath.replaceAll("'", "''")}', [string]$PID); Start-Sleep -Seconds 15; $guard.Dispose()"`
      : "echo $$ > hook.pid; trap '' TERM; while :; do sleep 1; done"
    const deadline = windows ? 1600 : 50
    registerShellHooks(runner, parseShellHookConfig({ PreToolUse: [{ command, timeout_ms: deadline }] }, 'test'), { cwd: dir })
    const started = Date.now()
    const results = await runner.run('tool_permission_check', { toolName: 'ReadFile' })
    expect(results).toEqual([expect.objectContaining({ allow: false, reason: expect.stringContaining(`timed out after ${deadline}ms`) })])
    expect(Date.now() - started).toBeLessThan(deadline + 2000)
    const pid = Number(readFileSync(pidPath, 'utf8').trim())
    expect(pid).toBeGreaterThan(0)
    // The exclusive handle belongs to this exact PowerShell invocation.
    // Once Windows releases it the process has exited, even if its PID is reused.
    for (let i = 0; i < (windows ? 150 : 50); i++) {
      if (windows) {
        try { readFileSync(lockPath); return }
        catch (error) {
          if (!['EBUSY', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
        }
      } else {
        try { process.kill(pid, 0) } catch { return }
      }
      await Bun.sleep(10)
    }
    throw new Error('Timed-out hook process survived SIGKILL')
  })

  test('a successful shell leaving an inherited pipe open still times out and cannot allow the tool', async () => {
    const runner = new HookRunner()
    const command = process.platform === 'win32'
      ? 'start /b powershell.exe -NoLogo -NoProfile -Command "Start-Sleep -Milliseconds 400" & echo {"allow":true}'
      : "sleep 30 & printf '{\"allow\":true}'; exit 0"
    registerShellHooks(runner, parseShellHookConfig({ PreToolUse: [{ command, timeout_ms: 50 }] }, 'test'), { cwd: scratch() })
    const started = Date.now()
    expect(await runner.run('tool_permission_check', { toolName: 'ReadFile' })).toEqual([
      expect.objectContaining({ allow: false, reason: expect.stringContaining('timed out') }),
    ])
    expect(Date.now() - started).toBeLessThan(2000)
  })

  test.skipIf(process.platform !== 'win32')('a timed-out shell cannot leave a start /b child alive after the shell exits', async () => {
    const dir = scratch()
    const runner = new HookRunner()
    const lockPath = join(dir, 'child.lock')
    const readyPath = join(dir, 'child.ready')
    const childCommand = `$guard = [IO.File]::Open('${lockPath.replaceAll("'", "''")}', 'CreateNew', 'ReadWrite', 'None'); [IO.File]::WriteAllText('${readyPath.replaceAll("'", "''")}', [string]$PID); Start-Sleep -Seconds 12; $guard.Dispose()`
    const readinessCommand = `$until = [DateTime]::UtcNow.AddSeconds(6); while ([DateTime]::UtcNow -lt $until -and -not [IO.File]::Exists('${readyPath.replaceAll("'", "''")}')) { Start-Sleep -Milliseconds 10 }`
    const command = `start /b powershell.exe -NoLogo -NoProfile -Command "${childCommand}" & powershell.exe -NoLogo -NoProfile -Command "${readinessCommand}" & exit 0`
    const deadline = 3200
    registerShellHooks(runner, parseShellHookConfig({ PreToolUse: [{ command, timeout_ms: deadline }] }, 'test'), { cwd: dir })

    const results = await runner.run('tool_permission_check', { toolName: 'ReadFile' })
    expect(results).toEqual([expect.objectContaining({ allow: false, reason: expect.stringContaining(`timed out after ${deadline}ms`) })])
    expect(Number(readFileSync(readyPath, 'utf8').trim())).toBeGreaterThan(0)
    for (let i = 0; i < 150; i++) {
      try { readFileSync(lockPath); return }
      catch (error) {
        if (!['EBUSY', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      }
      await Bun.sleep(10)
    }
    throw new Error('Timed-out start /b child retained its exclusive handle')
  }, 10000)

  test('a hook that ignores stdin does not raise an unhandled EPIPE for a large payload', async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown) => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      const runner = new HookRunner()
      const command = process.platform === 'win32' ? 'exit 0' : 'true'
      registerShellHooks(runner, parseShellHookConfig({ PostToolUse: [{ command }] }, 'test'), { cwd: scratch() })
      for (let attempt = 0; attempt < 3; attempt++) {
        await runner.run('after_tool_call', { toolName: 'exec_command', result: 'x'.repeat(2_000_000) })
      }
      await Bun.sleep(100)
      expect(rejections).toEqual([])
    } finally { process.off('unhandledRejection', onRejection) }
  })
})
