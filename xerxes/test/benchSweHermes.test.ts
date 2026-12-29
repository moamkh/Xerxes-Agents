// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createHermesAdapter, createXerxesAdapter, PROXY_DUMMY_KEY, XERXES_BENCH_PROFILE, type AdapterRunContext } from '../bench/swe/adapters.js'
import { parseHermesStream } from '../bench/swe/hermesStream.js'
import type { CommandResult } from '../bench/swe/types.js'

const withTemp = async (fn: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'bench-hermes-'))
  try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

const ctxIn = (dir: string, extra: Partial<AdapterRunContext> = {}): AdapterRunContext => ({
  runId: 'r', workspaceDir: join(dir, 'ws'), homeDir: join(dir, 'home'), promptFile: join(dir, 'prompt.md'), promptText: 'fix the bug',
  proxyBaseUrl: 'http://127.0.0.1:9/r/r', provider: 'openai', model: 'qwen/qwen3-4b-2507', maxCalls: 40, timeoutMs: 30_000, ...extra,
})

const lines = (...records: Record<string, unknown>[]): string => records.map(r => JSON.stringify({ ...r, timestamp: 1 })).join('\n')
const run = (stdout: string, over: Partial<CommandResult> = {}): CommandResult => ({ exitCode: 0, stdout, stderr: '', timedOut: false, wallMs: 1, ...over })
const tokens = { input: 200, output: 40, total: 240, cache_read: 5, cache_write: 0 }

// Recorded from a live Hermes v1.0.6 probe against a scripted upstream (tool call, then text).
const LIVE_TOOL_RUN = [
  '{"type": "system", "subtype": "init", "model": "m-test", "session_id": "", "timestamp": 1797527014399}',
  '{"type": "tool_use", "name": "terminal", "tool_call_id": "c1", "input": {"command": "cat a.txt"}, "timestamp": 1797527021539}',
  '{"type": "tool_result", "name": "terminal", "tool_call_id": "c1", "output": "{\\"output\\": \\"hello\\", \\"exit_code\\": 0, \\"error\\": null}", "duration_ms": 112, "is_error": false, "timestamp": 1797527021651}',
  '{"type": "text", "text": "\\n\\nDONE", "timestamp": 1797527021670}',
  '{"type": "result", "session_id": "local-bf55", "exit_code": 0, "text": "DONE", "tokens": {"input": 200, "output": 40, "total": 240, "cache_read": 0, "cache_write": 0}, "duration_ms": 7359, "timestamp": 1797527021758}',
].join('\n')

const LIVE_MAX_TURNS_TEXT = "I ran out of steps for this turn (2 tool calls) before finishing, and couldn't produce a summary. Send `continue` to keep going, or raise `max_iterations` in your config."

test('parser: live completed run with a tool call', () => {
  const trace = parseHermesStream(run(LIVE_TOOL_RUN))
  expect(trace).toMatchObject({
    outcome: 'completed', finalText: 'DONE', sessionId: 'local-bf55', sawResult: true,
    toolCalls: [{ name: 'terminal', ok: true, durationMs: 112 }],
    usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 0 },
  })
})

test('parser: tool errors, unmatched tool_use, usage, streamed-text fallback', () => {
  const stdout = lines(
    { type: 'system', subtype: 'init', model: 'm', session_id: '' },
    { type: 'tool_use', name: 'patch', tool_call_id: 'a' },
    { type: 'tool_result', name: 'patch', tool_call_id: 'a', output: 'boom', duration_ms: 7, is_error: true },
    { type: 'tool_use', name: 'read_file' },
    { type: 'tool_result', name: 'read_file', output: 'ok', duration_ms: 3, is_error: false },
    { type: 'tool_use', name: 'terminal', tool_call_id: 'z' },
  )
  const trace = parseHermesStream(run(stdout, { exitCode: 137 }))
  expect(trace.outcome).toBe('error')
  expect(trace.sawResult).toBeFalse()
  expect(trace.toolCalls).toEqual([{ name: 'patch', ok: false, durationMs: 7 }, { name: 'read_file', ok: true, durationMs: 3 }, { name: 'terminal', ok: false }])

  const withResult = parseHermesStream(run(lines({ type: 'text', text: 'hel' }, { type: 'text', text: 'lo' }, { type: 'result', exit_code: 0, text: '', tokens })))
  expect(withResult).toMatchObject({ outcome: 'completed', finalText: 'hello', usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 5 } })
})

test('parser: outcomes partial (max turns), error, interrupted, timeout', () => {
  expect(parseHermesStream(run(lines({ type: 'result', exit_code: 1, text: LIVE_MAX_TURNS_TEXT, tokens }), { exitCode: 1 })).outcome).toBe('partial')
  expect(parseHermesStream(run(lines({ type: 'result', exit_code: 1, text: '', error: 'credentials or agent init failed', tokens }), { exitCode: 1 }))).toMatchObject({ outcome: 'error', error: 'credentials or agent init failed' })
  expect(parseHermesStream(run(lines({ type: 'result', exit_code: 130, text: '', error: 'Interrupted', tokens }), { exitCode: 130 })).outcome).toBe('interrupted')
  expect(parseHermesStream(run(lines({ type: 'system', subtype: 'init' }), { exitCode: 124, timedOut: true })).outcome).toBe('timeout')
  expect(parseHermesStream(run('not json\n', { exitCode: 2 })).outcome).toBe('error')
})

test('Windows refuses real Hermes executables before writing a profile or returning a launch command', () => withTemp(async dir => {
  const accountHome = join(dir, 'account')
  for (const adapter of [createHermesAdapter({ accountHome }), createHermesAdapter({ accountHome, executable: process.execPath })]) {
    expect(adapter.confirmed).toBeFalse()
    await expect(adapter.prepare(ctxIn(dir))).rejects.toThrow('refusing to run unsandboxed')
    await expect(adapter.prepare(ctxIn(dir, { homeDir: accountHome }))).rejects.toThrow('hermes isolation')
    await expect(adapter.prepare(ctxIn(dir, { provider: 'anthropic' }))).rejects.toThrow('openai')
  }
  await expect(stat(join(dir, 'home'))).rejects.toThrow()
  await expect(stat(accountHome)).rejects.toThrow()
}))

test('offline Hermes fixture keeps its prompt, gateway configuration and writes inside a private profile', () => withTemp(async dir => {
  const accountHome = join(dir, 'account'), home = join(dir, 'home'), hermes = join(home, '.hermes')
  await mkdir(join(accountHome, '.hermes'), { recursive: true })
  await mkdir(join(dir, 'ws'))
  await writeFile(join(dir, 'prompt.md'), 'offline fixture')
  const adapter = createHermesAdapter({ accountHome, argvTemplate: [
    process.execPath, '-e', [
      'const env = process.env',
      'await Bun.write(env.HERMES_HOME + "/state.db", "fixture")',
      'console.log(JSON.stringify([env.HOME,env.USERPROFILE,env.HERMES_HOME,await Bun.file(process.argv[1]).text()]))',
    ].join(';'), '{prompt_file}', '{model}', '{base_url}',
  ] })
  expect(adapter.confirmed).toBeFalse()
  const prepared = await adapter.prepare(ctxIn(dir, { contextWindow: 65_536 }))
  if (!prepared.env) throw new Error('Missing private Hermes environment')
  const base = 'http://127.0.0.1:9/r/r/v1'
  expect(prepared.argv.slice(-3)).toEqual([join(dir, 'prompt.md'), 'qwen/qwen3-4b-2507', base])
  expect(prepared.argv).not.toContain('fix the bug')
  expect(prepared.env).toMatchObject({ HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, HERMES_HOME: hermes, OPENAI_BASE_URL: base })
  expect(Object.entries(prepared.env).filter(([k]) => /API_KEY/.test(k))).toEqual([['OPENAI_API_KEY', PROXY_DUMMY_KEY]])
  expect(Object.keys(prepared.env).some(k => /^GIT_/.test(k))).toBeFalse()
  const child = Bun.spawn([...prepared.argv], { cwd: prepared.cwd, env: prepared.env, windowsHide: true, stdout: 'pipe' })
  const output = await new Response(child.stdout).text()
  expect(await child.exited).toBe(0)
  expect(JSON.parse(output)).toEqual([home, home, hermes, 'offline fixture'])
  expect(await readFile(join(hermes, 'state.db'), 'utf8')).toBe('fixture')
  await expect(stat(join(accountHome, '.hermes', 'state.db'))).rejects.toThrow()
  const yaml = await readFile(join(hermes, 'config.yaml'), 'utf8')
  expect(yaml).toContain('  default: "qwen/qwen3-4b-2507"\n  provider: custom\n')
  expect(yaml).toContain(`  base_url: "${base}"\n  context_length: 65536\n`)
  expect(yaml).toContain('gateway:\n  unmanaged_idle_exit_seconds: 5\n')
  expect(yaml).toContain('  title_generation:\n    model_upgrade_enabled: false\n')
  expect(yaml).not.toMatch(/toolsets|skills|platforms|cron/)
  expect(adapter.parse(run(LIVE_TOOL_RUN))).toMatchObject({ outcome: 'completed', finalText: 'DONE' })
  await adapter.prepare(ctxIn(dir))
  expect(await readFile(join(hermes, 'config.yaml'), 'utf8')).not.toContain('context_length')
}))

test('offline fixture rejects the real account profile and its Hermes data, including case aliases', () => withTemp(async dir => {
  const accountHome = join(dir, 'account')
  const adapter = createHermesAdapter({ accountHome, argvTemplate: ['fixture'] })
  for (const homeDir of [accountHome, join(accountHome, '.hermes'), join(accountHome, '.HERMES', 'x')]) {
    await expect(adapter.prepare(ctxIn(dir, { homeDir }))).rejects.toThrow('hermes isolation')
  }
  await expect(stat(accountHome)).rejects.toThrow()
}))

test('xerxes adapter passes --context-window through a private profiles.json, and only when set', async () => withTemp(async dir => {
  const adapter = createXerxesAdapter({ cliPath: '/x/cli.ts', bunExecutable: '/b/bun' })
  await adapter.prepare(ctxIn(dir))
  await expect(stat(join(dir, 'home', 'profiles.json'))).rejects.toThrow()
  await adapter.prepare(ctxIn(dir, { contextWindow: 65_536 }))
  const doc = JSON.parse(await readFile(join(dir, 'home', 'profiles.json'), 'utf8'))
  expect(doc.active).toBe(XERXES_BENCH_PROFILE)
  expect(doc.profiles[XERXES_BENCH_PROFILE]).toMatchObject({
    provider: 'openai', base_url: 'http://127.0.0.1:9/r/r/v1', api_key: PROXY_DUMMY_KEY, model: 'qwen/qwen3-4b-2507',
    sampling: {}, model_overrides: { 'qwen/qwen3-4b-2507': { context_limit: 65_536 } },
  })
  // The route still comes from runtime.* in config.json.
  const config = JSON.parse(await readFile(join(dir, 'home', 'daemon', 'config.json'), 'utf8'))
  expect(config.runtime).toEqual({ provider: 'openai', model: 'qwen/qwen3-4b-2507', base_url: 'http://127.0.0.1:9/r/r/v1', api_key: PROXY_DUMMY_KEY })
}))

test('xerxes headless resolves the bench profile window through its real ProfileStore', async () => withTemp(async dir => {
  const adapter = createXerxesAdapter({ cliPath: '/x/cli.ts', bunExecutable: '/b/bun' })
  await adapter.prepare(ctxIn(dir, { contextWindow: 65_536 }))
  const { ProfileStore, resolvedProfileContextLimit } = await import('../src/bridge/profiles.js')
  const store = new ProfileStore(join(dir, 'home', 'profiles.json'))
  expect(resolvedProfileContextLimit(store.active(), 'qwen/qwen3-4b-2507')).toBe(65_536)
}))
