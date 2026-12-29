// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { AcpPermissionBoard } from '../src/acp/permissions.js'
import { AcpAgentRunner } from '../src/acp/runner.js'
import { AcpServer } from '../src/acp/server.js'
import { DaemonInteractionBoard } from '../src/daemon/interactions.js'
import type { DaemonSession, PersonalTurn } from '../src/daemon/runtime.js'
import { AgentTurnRunner } from '../src/daemon/turnRunner.js'
import { ToolRegistry } from '../src/executors/toolRegistry.js'
import { createAgentState } from '../src/streaming/events.js'
import { runTurn } from '../src/streaming/loop.js'
import { ComputerUseGate, permissionDescription, permissionDisposition } from '../src/streaming/permissions.js'
import { ComputerUseSession } from '../src/tools/computerUse/backend.js'
import { windowsInputActivityStamp } from '../src/tools/computerUse/win32InputSafety.js'
import type { WindowsComputerUseRunner } from '../src/tools/computerUse/win32PowerShell.js'
import { WindowsComputerUseHost } from '../src/tools/computerUse/host.js'
import { computerUse, registerComputerUseTool } from '../src/tools/computerUse/tool.js'
import type { JsonObject, ToolCall } from '../src/types/toolCalls.js'

function request(inputs: JsonObject = { action: 'wait', ms: 1 }) {
  const toolCall: ToolCall = { id: 'id', type: 'function', function: { name: 'computer_use', arguments: inputs } }
  return { toolCall, inputs, requestId: 'req', description: permissionDescription(toolCall) }
}
function windowsCapture() {
  return {
    app: 'Notepad', pid: 42, windowId: 1001, windowTitle: 'Draft', width: 640, height: 480,
    frame: [0, 0, 640, 480], focus: 1,
    elements: [{ index: 1, role: 'Document', name: 'Editor', automationId: '15', runtimeId: '42.7.1', bounds: [0, 0, 640, 480], value: 'memo' }],
  }
}

test.each(['unchanged', 'owner-click', 'unshared', 'automatic', 'during-check', 'new-window', 'new-control', 'share-ended'] as const)(
  'Windows confirmation is bound to the reviewed UIA control: %s', async variant => {
    const { gate, broker, board, context } = fixture(variant === 'automatic', 'win32')
    let tick = 1
    const calls: JsonObject[] = []
    const runner: WindowsComputerUseRunner = {
      isAvailable: () => true,
      async run(req) {
        calls.push(req)
        if (req.operation === 'windows') return { ok: true, windows: [{ app: 'Notepad', pid: 42, hwnd: 1001, title: 'Draft', started: '25160' }] }
        if (req.operation === 'action') return { ok: true, result: { ok: true, action: req.kind } }
        const capture = windowsCapture()
        if (req.operation === 'preflight') {
          if (variant === 'during-check') tick++
          if (variant === 'new-window') capture.windowId++
          if (variant === 'new-control') capture.elements[0]!.runtimeId = '42.7.2'
          if (variant === 'share-ended') host.windowsSelection.clear()
        }
        return { ok: true, capture }
      },
    }
    const host = new WindowsComputerUseHost({
      platform: 'win32', inputActivity: () => windowsInputActivityStamp(tick), createWindowsRunner: () => runner,
    })
    try {
      if (variant !== 'unshared') {
        const choices = await host.windowsSelection.list(runner, 1, () => 1)
        host.windowsSelection.select(choices[0]!.id)
      }
      const options = host.toolOptions({}, {})!
      async function run(inputs: JsonObject) {
        const pending = broker.request(request(inputs))
        if (variant !== 'automatic') expect(board.respondPermission('req', 'approve')).toBe(true)
        expect(await pending).toBe('approve')
        return computerUse(inputs, context, { ...options, gate })
      }
      await run({ action: 'capture', app: 'Notepad', mode: 'ax' })
      if (variant !== 'unchanged') tick++
      const click = run({ action: 'click', element: 1 })
      const success = variant === 'unchanged' || variant === 'owner-click'
      if (success) await click
      else await expect(click).rejects.toThrow(/changed|activity|input/i)
      const actions = calls.filter(r => r.operation === 'action')
      expect(actions).toHaveLength(success ? 1 : 0)
      if (success) {
        expect(actions[0]).toMatchObject({ kind: 'click', pid: 42, hwnd: 1001, element: 1, share: { pid: 42, hwnd: 1001 } })
        expect(calls.filter(r => r.operation === 'preflight')).toHaveLength(2)
      }
      await expect(run({ action: 'click', element: 1 })).rejects.toThrow(/capture again/)
    } finally { await host.dispose() }
  },
)

function fixture(autonomous = false, platform: NodeJS.Platform = 'win32') {
  const state = { enabled: true, autonomous, epoch: 1 }
  const gate = new ComputerUseGate(() => ({ ...state }), undefined, platform)
  const board = new DaemonInteractionBoard()
  board.bind('s', () => {})
  const broker = gate.broker(board.permissionBroker('s'), 's', () => 'allow')
  const context = { sessionId: 's', metadata: {} }
  let calls = 0
  class Fake extends ComputerUseSession {
    override async wait() { calls++; return { ok: true, action: 'wait' } }
    override async capture() { return { mode: 'ax' as const, width: 10, height: 10 } }
    override async key() { calls++; return { ok: true, action: 'key' } }
  }
  const session = new Fake()
  return { gate, state, board, broker, context, session, calls: () => calls }
}

test.each(['confirm', 'autonomous', 'no-owner', 'lost-owner', 'subagent'] as const)('real streaming runner and registry: %s', async mode => {
  const { board, gate, session, calls } = fixture(mode !== 'confirm' && mode !== 'lost-owner')
  const tools = new ToolRegistry()
  registerComputerUseTool(tools, { gate, session })
  const cwd = '/offline-computer-use-test'
  const chat: DaemonSession = {
    activeTurnId: 'turn1', agentId: 'default', cancelRequested: false, cwd, extra: {}, id: 's',
    interactionMode: 'code', sessionKey: 's', lastActive: 0, messages: [], metadata: mode === 'subagent' ? { session_kind: 'subagent' } : {}, model: 'offline',
    planMode: false, status: 'working', thinkingContent: [], toolExecutions: [], totalInputTokens: 0,
    totalOutputTokens: 0, turnCount: 0, workspace: cwd,
  }
  let eligible = true, prompts = 0, rounds = 0
  const profile = { enabled: false, learning: false, revision: 1, chatOff: false, used: [], notes: [], suggestions: [] }
  const personalization: PersonalTurn = {
    context: { projectRoot: cwd, sessionId: chat.id }, text: 'wait a millisecond', eligible: () => eligible,
    store: { get: async () => profile, suggest: async () => profile, recordUsed: async () => {} },
  }
  const runner = new AgentTurnRunner({
    model: 'offline', permissionMode: 'accept-all', interactions: board, computerUseGate: gate,
    toolRegistry: tools, tools: tools.definitions(), toolExecutor: tools,
    llm: { async *stream() {
      if (!rounds++) yield { toolCalls: [request().toolCall] }
      else yield { content: 'Done' }
    } },
  })
  for await (const event of runner.run(chat, 'wait a millisecond', new AbortController().signal, mode === 'no-owner' ? {} : { localOwnerTurn: true, personalization })) {
    if (event.type !== 'approval_request') continue
    prompts++
    if (mode === 'lost-owner') eligible = false
    expect(board.respondPermission(String(event.payload.request_id), 'approve')).toBe(true)
  }
  expect(rounds).toBe(2)
  expect(prompts).toBe(mode === 'confirm' || mode === 'lost-owner' ? 1 : 0)
  expect(calls()).toBe(mode === 'confirm' || mode === 'autonomous' ? 1 : 0)
})

test('real child loop uses the child history ID and exact repaired arguments with a fresh parent confirmation', async () => {
  const { board, gate, session, calls } = fixture(true)
  const tools = new ToolRegistry()
  registerComputerUseTool(tools, { gate, session })
  let prompts = 0, rounds = 0
  board.bind('parent', event => {
    prompts++
    expect(event.payload.inputs).toEqual({ action: 'wait', ms: 1 })
    expect(board.respondPermission(String(event.payload.request_id), 'approve')).toBe(true)
  }, true)
  const events = runTurn({ agentId: 'coder', sessionId: 'child-history', model: 'offline', permissionMode: 'accept-all', state: createAgentState(), tools: tools.definitions(), userMessage: 'wait a millisecond' }, {
    llm: { async *stream() {
      if (!rounds++) yield { toolCalls: [request({ action: 'wait', ms: '1' }).toolCall] }
      else yield { content: 'Done' }
    } },
    permissionBroker: board.childComputerBroker('parent', 'child-history', gate), toolExecutor: tools,
  })
  for await (const event of events) if (event.type === 'tool_end') expect(event.result.result).toContain('wait')
  expect(prompts).toBe(1)
  expect(calls()).toBe(1)
})

test('ACP approval cannot authorize the headless production host even under accept-all', async () => {
  let probes = 0, rounds = 0, approvals = 0
  const host = new WindowsComputerUseHost({ platform: 'win32', hostAvailable: () => true, fileExists: () => false,
    createPort: () => ({ isAvailable: () => { probes++; return false },
      capture: () => { throw new Error('unexpected capture') },
      click: denied, doubleClick: denied, middleClick: denied, rightClick: denied, drag: denied, scroll: denied,
      type: denied, key: denied, setValue: denied, wait: denied, listApps: denied, focusApp: denied }),
  })
  function denied(): never { throw new Error('unexpected input') }
  try {
    const tools = new ToolRegistry()
    registerComputerUseTool(tools, host.toolOptions({ computer_use_enabled: true }, {}))
    const runner = new AcpAgentRunner({ model: 'offline', defaultPermissionMode: 'accept-all', tools: tools.definitions(), toolExecutor: tools,
      llm: { async *stream() {
        if (!rounds++) yield { toolCalls: [request().toolCall] }
        else yield { content: 'Done' }
      } },
    })
    const server = new AcpServer({ runner })
    const session = server.sessions.get(String(server.openSession('/offline').session_id))
    if (!session) throw new Error('No ACP session')
    const board = new AcpPermissionBoard()
    runner.setPermissionBoard(board)
    const result = await runner.runPrompt({ session, text: 'wait a millisecond', emit: event => {
      if (event.kind === 'permission_request' && board.resolve(String(event.permission_id), true)) approvals++
    } })
    expect(result.ok).toBe(true)
    expect(approvals).toBe(1)
    expect(JSON.stringify(runner.stateFor(session.sessionId)?.messages)).toContain('local owner broker')
    expect(probes).toBe(0)
  } finally { await host.dispose() }
})

test.each(['consent', 'ownership', 'last-sample'] as const)('production host rechecks authority during preflight: %s', async variant => {
  const { gate, state, board, context } = fixture(true, 'win32')
  let owner = true, checked = false
  const broker = gate.broker(board.permissionBroker('s'), 's', () => owner ? 'allow' : 'deny')
  let dispatches = 0
  const input = () => { dispatches++; return { ok: true, action: 'key' } }
  const host = new WindowsComputerUseHost({
    platform: 'win32', hostAvailable: () => true, fileExists: () => false, inputActivity: () => {
      if (checked && variant === 'last-sample') owner = false
      return windowsInputActivityStamp(1)
    },
    createPort: () => ({
      isAvailable: () => true,
      capture: req => ({ mode: req.mode, width: 10, height: 10, app: 'Notepad' }),
      preflight: async () => {
        checked = true
        if (variant === 'consent') state.epoch++
        if (variant === 'ownership') owner = false
        return undefined
      },
      click: input, doubleClick: input, middleClick: input, rightClick: input, drag: input, scroll: input, type: input,
      key: input, setValue: input, wait: input, listApps: input, focusApp: input,
    }),
  })
  try {
    const options = host.toolOptions({}, {})
    if (!options) throw new Error('Missing host options')
    const capture = request({ action: 'capture', mode: 'ax', app: 'Notepad' })
    await expect(computerUse(capture.inputs, context, options)).rejects.toThrow(/Screen control/)
    expect(await broker.request(capture)).toBe('approve')
    await computerUse(capture.inputs, context, { ...options, gate })
    const key = request({ action: 'key', key: 'a' })
    const pending = broker.request(key)
    expect(board.respondPermission('req', 'approve')).toBe(true)
    expect(await pending).toBe('approve')
    await expect(computerUse(key.inputs, context, { ...options, gate })).rejects.toThrow(/Screen control/)
    expect(dispatches).toBe(0)
  } finally { await host.dispose() }
})

test.each(['capture', 'preflight', 'dispatch', 'after', 'unchanged'] as const)(
  'Windows host refuses revoked consent at each UIA boundary: %s', async variant => {
    const { state, broker, gate, context } = fixture(true, 'win32')
    const operations: string[] = []
    const runner: WindowsComputerUseRunner = {
      isAvailable: () => true,
      async run(req) {
        operations.push(String(req.operation))
        const phase = req.operation === 'action' ? 'dispatch' : operations.length === 4 ? 'after' : req.operation
        if (phase === variant) state.epoch++
        if (req.operation === 'action') return { ok: true, result: { action: req.kind, ok: true } }
        return { ok: true, capture: windowsCapture() }
      },
    }
    const host = new WindowsComputerUseHost({ platform: 'win32', createWindowsRunner: () => runner, inputActivity: () => windowsInputActivityStamp(5) })
    try {
      const options = host.toolOptions({}, {})!
      async function run(inputs: JsonObject) {
        expect(await broker.request(request(inputs))).toBe('approve')
        return computerUse(inputs, context, { ...options, gate })
      }
      const capture = run({ action: 'capture', app: 'Notepad', mode: 'ax' })
      if (variant === 'capture') await expect(capture).rejects.toThrow(/Screen control/)
      else {
        await capture
        const action = run({ action: 'type', text: 'x', element: 1 })
        if (variant === 'unchanged') await action
        else await expect(action).rejects.toThrow(/Screen control|uncertain/)
      }
      const n = variant === 'capture' ? 1 : variant === 'preflight' ? 2 : variant === 'dispatch' ? 3 : 4
      expect(operations).toEqual(['capture', 'preflight', 'action', 'preflight'].slice(0, n))
    } finally { await host.dispose() }
  },
)

test('Windows refuses foreground app launches without calling the runner', async () => {
  const { broker, gate, context } = fixture(true, 'win32')
  let calls = 0
  const host = new WindowsComputerUseHost({
    platform: 'win32', inputActivity: () => windowsInputActivityStamp(1),
    createWindowsRunner: () => ({ isAvailable: () => true, async run() { calls++; throw new Error('unexpected launch') } }),
  })
  try {
    const focus = request({ action: 'focus_app', app: 'Notepad' })
    expect(await broker.request(focus)).toBe('approve')
    await expect(computerUse(focus.inputs, context, { ...host.toolOptions({}, {}), gate })).rejects.toThrow(/cannot raise or launch/)
    expect(calls).toBe(0)
  } finally { await host.dispose() }
})

test('screen approval distinguishes foreground-capable input, explicit focus and observation', () => {
  expect(request({ action: 'type', text: 'exact' }).description).toMatch(/Windows accessibility control/)
  expect(request({ action: 'focus_app', app: 'Notepad' }).description).toMatch(/foreground/i)
  expect(request({ action: 'capture', app: 'Notepad' }).description).not.toMatch(/foreground/i)
  expect(request({ action: 'key', key: 'ctrl+a' }).description).toContain('foreground and uses your keyboard')
  expect(request({ action: 'mouse_move', x: 0, y: 1 }).description).toContain('foreground and uses your mouse')
  expect(request({ action: 'scroll', element: 1, dy: 2 }).description).toContain('Windows accessibility control')
  expect(request({ action: 'cursor_position' }).description).toContain('without moving it')
})

test('Windows physical input requires fresh owner confirmation even with autonomy on', async () => {
  const { gate, broker, board } = fixture(true, 'win32')
  const gestures: JsonObject[] = [
    { action: 'key', key: 'ctrl+a' }, { action: 'mouse_move', x: 1, y: 2 },
    { action: 'click', x: 0, y: 0 }, { action: 'scroll', x: 0, y: 0, dy: 1 },
    { action: 'drag', start_element: 2, end_element: 3 },
    ...['double_click', 'triple_click', 'right_click', 'middle_click'].map(action => ({ action, element: 1 })),
  ]
  for (const inputs of gestures) {
    const pending = broker.request(request(inputs))
    expect(board.respondPermission('req', 'approve')).toBe(true)
    expect(await pending).toBe('approve')
    expect(gate.consume(inputs, 's').localConfirmAt).toBeNumber()
    const again = broker.request(request(inputs))
    expect(board.respondPermission('req', 'reject')).toBe(true)
    expect(await again).toBe('reject')
    expect(() => gate.consume(inputs, 's')).toThrow(/fresh approval/)
  }
})

test('Windows observation and accessible controls retain autonomy', async () => {
  const windows = fixture(true, 'win32')
  const requests: JsonObject[] = [
    { action: 'capture', app: 'Notepad' }, { action: 'cursor_position' },
    { action: 'click', element: 1 }, { action: 'scroll', element: 1, dy: 2 },
    { action: 'type', element: 2, text: 'a' }, { action: 'set_value', element: 2, value: 'b' },
  ]
  for (const inputs of requests) {
    expect(await windows.broker.request(request(inputs))).toBe('approve')
    expect(windows.gate.consume(inputs, 's').localConfirmAt).toBeUndefined()
  }
})

test('registry replacement of null optional fields cannot transfer an approval to a different object', async () => {
  const { gate, broker, session, context, calls } = fixture(true)
  const tools = new ToolRegistry()
  registerComputerUseTool(tools, { gate, session })
  const req = request({ action: 'wait', ms: null })
  expect(await broker.request(req)).toBe('approve')
  await expect(tools.execute(req.toolCall, context)).rejects.toThrow(/Screen control/)
  expect(calls()).toBe(0)
})

test('computer_use never inherits accept-all, run safety, reviewer eligibility or plan writes', () => {
  const req = request({ action: 'type', text: 'exact' })
  for (const mode of ['manual', 'accept-all', 'auto', 'plan'] as const) {
    expect(permissionDisposition(req.toolCall, mode, undefined, undefined, { bypassAlwaysApprove: true, runSafety: { toolDisposition: () => 'allow' } })).toBe(mode === 'plan' ? 'deny' : 'prompt')
  }
  expect(req.description).toContain('exact')
})
test('screen off refuses even autonomous, without prompting or touching the session', async () => {
  const { state, broker, board, gate, context, session, calls } = fixture(true)
  state.enabled = false
  const req = request()
  expect(await broker.request(req)).toBe('reject')
  expect(board.pendingPermissionIds()).toEqual([])
  await expect(computerUse(req.inputs, context, { session, gate })).rejects.toThrow(/Screen control/)
  expect(calls()).toBe(0)
})
test('revocation during capture withholds the result and invalidates earlier observations', async () => {
  const { broker, state, board, gate, context, session, calls } = fixture(true)
  const capture = request({ action: 'capture', mode: 'ax', app: 'Notepad' })
  expect(await broker.request(capture)).toBe('approve')
  await computerUse(capture.inputs, context, { session, gate })
  state.epoch++
  const key = request({ action: 'key', key: 'a' })
  const pending = broker.request(key)
  expect(board.respondPermission('req', 'approve')).toBe(true)
  expect(await pending).toBe('approve')
  await expect(computerUse(key.inputs, context, { session, gate })).rejects.toThrow(/capture again/)
  expect(calls()).toBe(0)
  expect(await broker.request(capture)).toBe('approve')
  const result = computerUse(capture.inputs, context, { session, gate })
  state.enabled = false
  await expect(result).rejects.toThrow(/Screen control/)
})
test('Confirm is exact, single-use and never remembered even when an older client chooses always', async () => {
  const { broker, board, gate, context, session, calls } = fixture()
  for (let i = 0; i < 2; i++) {
    const req = request(), pending = broker.request(req)
    expect(board.respondPermission('req', 'always')).toBe(true)
    expect(await pending).toBe('approve')
    await computerUse(req.inputs, context, { session, gate })
    await expect(computerUse(req.inputs, context, { session, gate })).rejects.toThrow()
  }
  expect(calls()).toBe(2)
})
test('changing consent while Confirm is pending invalidates the response', async () => {
  const { broker, board, state } = fixture()
  const pending = broker.request(request())
  state.epoch++
  board.respondPermission('req', 'approve')
  expect(await pending).toBe('reject')
})
test.each(['disabled', 'epoch', 'autonomous', 'owner', 'read error'] as const)('pending Confirm closes without an answer on revocation: %s', async variant => {
  const { board, state } = fixture()
  let owner = true, unreadable = false
  const polls = new Set<() => void>()
  const gate = new ComputerUseGate(() => {
    if (unreadable) throw new Error('consent unavailable')
    return state
  }, poll => { polls.add(poll); return () => polls.delete(poll) })
  const broker = gate.broker(board.permissionBroker('s'), 's', () => owner ? 'allow' : 'deny')
  const req = request(), turn = new AbortController()
  const pending = broker.request(req, turn.signal)
  expect(board.pendingPermissionIds()).toEqual(['req'])
  if (variant === 'disabled') state.enabled = false
  if (variant === 'epoch') state.epoch++
  if (variant === 'autonomous') state.autonomous = true
  if (variant === 'owner') owner = false
  if (variant === 'read error') unreadable = true
  for (const poll of polls) poll()
  expect(board.pendingPermissionIds()).toEqual([])
  expect(await pending).toBe('reject')
  expect(board.respondPermission('req', 'approve')).toBe(false)
  expect(turn.signal.aborted).toBe(false)
  expect(polls.size).toBe(0)
  expect(() => gate.consume(req.inputs, 's')).toThrow(/fresh approval/)
})
test('pending Confirm shares one consent read per tick and stops watching on answer, abort or session teardown', async () => {
  const { board, state } = fixture()
  let reads = 0
  const polls = new Set<() => void>()
  const gate = new ComputerUseGate(() => { reads++; return state }, poll => { polls.add(poll); return () => polls.delete(poll) })
  const broker = gate.broker(board.permissionBroker('s'), 's', () => 'allow')
  const turn = new AbortController()
  const first = broker.request(request(), turn.signal)
  const second = broker.request({ ...request(), requestId: 'other' })
  expect(polls.size).toBe(1)
  const before = reads
  for (const poll of polls) poll()
  expect(reads).toBe(before + 1)
  turn.abort()
  expect(await first).toBe('reject')
  expect(board.pendingPermissionIds()).toEqual(['other'])
  expect(polls.size).toBe(1)
  board.respondPermission('other', 'approve')
  expect(await second).toBe('approve')
  expect(polls.size).toBe(0)
  const third = broker.request(request())
  expect(polls.size).toBe(1)
  board.cancelSession('s')
  expect(await third).toBe('reject')
  expect(polls.size).toBe(0)
})
test('pending Confirm cleans up when a child card cannot be emitted after registration', async () => {
  const { board, state } = fixture()
  const polls = new Set<() => void>()
  const gate = new ComputerUseGate(() => state, poll => { polls.add(poll); return () => polls.delete(poll) })
  board.bind('parent', () => { throw new Error('disconnected') }, true)
  const broker = board.childComputerBroker('parent', 'child', gate)
  await expect(broker.request(request())).rejects.toThrow('disconnected')
  expect(board.pendingPermissionIds()).toEqual([])
  expect(polls.size).toBe(0)
})
test('autonomous still needs a current single-use grant after async resolution', async () => {
  const { broker, state, gate, context, session, calls } = fixture(true)
  const req = request()
  expect(await broker.request(req)).toBe('approve')
  await expect(computerUse(req.inputs, context, { gate, resolveSession: async () => { state.autonomous = false; state.epoch++; return session } })).rejects.toThrow(/Screen control/)
  expect(calls()).toBe(0)
})
test('autonomous does not replace a stricter boundary or allow cross-session or mutated arguments', async () => {
  const { board, broker, gate, context, session, calls } = fixture(true)
  const strict = gate.broker(board.permissionBroker('s'), 's', () => 'prompt')
  const pending = strict.request(request())
  expect(board.respondPermission('req', 'reject')).toBe(true)
  expect(await pending).toBe('reject')
  for (const mutate of [true, false]) {
    const req = request({ action: 'wait', ms: 1 })
    expect(await broker.request(req)).toBe('approve')
    const inputs = req.inputs
    if (mutate) Object.assign(inputs, { ms: 2 })
    await expect(computerUse(inputs, mutate ? context : { ...context, sessionId: 'other' }, { gate, session })).rejects.toThrow(/Screen control/)
  }
  expect(calls()).toBe(0)
})
