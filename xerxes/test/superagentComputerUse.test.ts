// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { windowsPrivate } from '../src/security/windowsPrivate.js'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ActionService, actionToWire, SupervisorDenied, type ActionRecord, type ActionTurnInfo } from '../src/hub/supervisor/actions.js'
import { createProductionRiskHost } from '../src/hub/supervisor/abilities/riskHost.js'
import { ComputerUseConsentStore, SuperagentComputerUseTarget, parseComputerUseStep, parseComputerUseTarget } from '../src/daemon/superagentComputerUse.js'
import { ComputerUseSession, type ComputerUsePort, type UIElement } from '../src/tools/computerUse/backend.js'
import { windowsInputActivityStamp } from '../src/tools/computerUse/win32InputSafety.js'
import type { WindowsComputerUseRunner } from '../src/tools/computerUse/win32PowerShell.js'
import { WindowsComputerUseHost } from '../src/tools/computerUse/host.js'
import type { JsonObject } from '../src/types/toolCalls.js'
import { disposeAll } from './hubHarness.js'
import { makeWorld } from './hubSupervisorHarness.js'

const LIVE: ActionTurnInfo = { privateOwnerMessage: true, othersInContext: false }
/** The owner's own spoken message in their private thread: the runner marks it live and also attaches `voice`. */
const SPOKEN: ActionTurnInfo = { ...LIVE, voice: { signal: new AbortController().signal } }
/** A real 1x1 PNG, so the native session accepts the capture and the test proves XERXES drops valid pixels. */
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const dirs: string[] = []
afterEach(async () => { disposeAll(); for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })

/** Fake native port: records calls, never touches the real screen. Captures always carry a PNG to prove it is dropped. */
function fakePort(state: { app: string; elements: UIElement[]; calls: string[]; onCapture?: () => void; onInput: () => void }): ComputerUsePort {
  const ok = (action: string) => { state.calls.push(action); state.onInput(); return { ok: true, action } }
  return {
    isAvailable: () => true,
    capture: req => { state.calls.push(`capture:${req.mode}:${req.app}`); state.onCapture?.(); return { app: state.app, mode: req.mode, width: 10, height: 10, elements: state.elements, pngB64: PNG_1PX, windowTitle: 'Doc' } },
    click: () => ok('click'), doubleClick: () => ok('double_click'), rightClick: () => ok('right_click'), middleClick: () => ok('middle_click'),
    drag: () => ok('drag'), scroll: () => ok('scroll'), type: () => ok('type'), key: () => ok('key'), setValue: () => ok('set_value'),
    wait: () => ok('wait'), listApps: () => ok('list_apps'), focusApp: () => ok('focus_app'),
    stop: () => { state.calls.push('stop') },
  }
}

const editor: UIElement = { index: 1, role: 'AXTextField', label: 'Editor', attributes: { identifier: '15' }, pid: 42, windowId: 7, bounds: [1, 2, 3, 4] }
const body: UIElement = { index: 2, role: 'AXTextArea', label: 'Body', pid: 42, windowId: 7, bounds: [2, 3, 4, 5] }
async function setup(opts: { enabled?: boolean; session?: false | ComputerUseSession; autonomous?: boolean; wrapSignal?: boolean; port?: ComputerUsePort; platform?: string } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'xerxes-cu-')); dirs.push(dir)
  const consent = new ComputerUseConsentStore(join(dir, 'superagent-computer-use.json'))
  if (opts.enabled !== false) consent.set(true)
  if (opts.autonomous === true) consent.setAutonomous(true)
  const screen = { app: 'Notepad', onCapture: () => {}, onInput: () => {}, elements: [editor, body], calls: [] as string[] }
  let tick = 1
  const takeover = () => { tick++ }
  const session = new ComputerUseSession({ port: opts.port ?? fakePort(screen), inputActivity: () => windowsInputActivityStamp(tick) })
  const control = new AbortController()
  const target = new SuperagentComputerUseTarget({ consent, session: () => (opts.session === false ? undefined : opts.session ?? session), platform: opts.platform ?? 'win32', now: () => 1_000 })
  const world = makeWorld(), owner = world.user('owner'), thread = world.threads.privateFor(owner)
  const host = createProductionRiskHost({ resolveWorkspaceRoot: () => undefined, computerUse: target })
  let isOwner = true
  const service = new ActionService({
    ...world, dispatchSignal: () => control.signal, execute: async () => { throw new Error('generic executor must not run') },
    access: (id, principal) => { world.threads.access(id, principal) }, risk: {
      ...host, isOwner: id => isOwner && id === owner.id,
      execute: (action, user, signal) => host.execute(action, user, opts.wrapSignal ? control.signal : signal),
    },
  })
  const propose = (details: Record<string, unknown>, app = 'Notepad', turn: ActionTurnInfo | null = LIVE) => service.createIntent({
    threadId: thread.id, tool: 'risk.execute', requester: owner, reader: world.reader('owner', thread.id), ...(turn ? { turn } : {}),
    args: { workspace_id: 'w1', operation: 'computer.use', target: `computer:${app}`, details: JSON.stringify(details) },
  })
  const confirm = (id: string) => service.respond(world.identity.context('owner'), { confirmation_id: id, decision: 'confirm' })
  const local = { ...world.identity.context('owner'), principal: { ...owner, deviceId: 'local-daemon' }, origin: 'local', browserSessionId: 'local-daemon' }
  const localConfirm = (id: string) => service.respond(local, { confirmation_id: id, decision: 'confirm' })
  return { dir, consent, screen, target, world, propose, confirm, service, owner, thread, host, takeover, control, localConfirm, loseOwner: () => { isOwner = false } }
}

/** A record that claims it was auto-run, for checking that the hosts refuse it on their own. */
const autoRecord = (operation: string, target: string): ActionRecord => ({
  id: 'act-auto', threadId: 'private-owner', tool: 'risk.execute', workspaceId: 'w1',
  args: { workspace_id: 'w1', operation, target, expected_revision: 'rev', details: '{"action":"observe"}' },
  argsHash: 'hash', summary: 'auto', targets: [], requestedBy: 'owner', requestedByName: 'OWNER', idempotencyKey: 'key',
  state: 'confirming', createdAt: 0, expiresAt: 1, updatedAt: 0, auto: true,
})

describe('XERXES computer use (mocked native port)', () => {
  test.each(['missing name', 'other app', 'wrong pid', 'wrong window', 'wrong title', 'protected', 'valid'] as const)(
    'Windows Superagent checks shared window identity and hides private UIA data: %s', async variant => {
      const calls: JsonObject[] = []
      const runner: WindowsComputerUseRunner = {
        isAvailable: () => true,
        async run(req) {
          calls.push(req)
          if (req.operation === 'windows') return { ok: true, windows: [{ app: 'Notepad', pid: 42, hwnd: 91, title: 'Draft', started: '230001' }] }
          return { ok: true, capture: {
            app: variant === 'missing name' ? '' : variant === 'other app' ? 'Mail' : 'Notepad',
            pid: variant === 'wrong pid' ? 43 : 42, windowId: variant === 'wrong window' ? 92 : 91,
            windowTitle: variant === 'wrong title' ? 'Other' : 'Draft', width: 640, height: 480,
            elements: [{ index: 1, role: 'Document', name: 'Editor', automationId: '15', runtimeId: '42.7.1', bounds: [0, 0, 640, 480], password: variant === 'protected', value: 'private-value' }],
          } }
        },
      }
      const host = new WindowsComputerUseHost({ platform: 'win32', inputActivity: () => windowsInputActivityStamp(1), createWindowsRunner: () => runner })
      try {
        host.windowsSelection.select((await host.windowsSelection.list(runner, 1, () => 1))[0]!.id)
        const session = host.toolOptions({}, {})!.session!
        const s = await setup({ session, autonomous: true })
        const result = await s.propose({ action: 'observe' })
        expect(result.state, result.errorMessage).toBe(variant === 'valid' ? 'accepted' : 'rejected')
        expect(JSON.stringify(result.outcome ?? {}).includes('Editor')).toBe(variant === 'valid')
        expect(JSON.stringify(result)).not.toContain('private-value')
        expect(calls.map(r => r.operation)).toEqual(['windows', 'capture'])
        expect(calls[1]).toMatchObject({ includeScreenshot: false, share: { pid: 42, hwnd: 91, started: '230001' } })
      } finally { await host.dispose() }
    },
  )

  test.each(['observe', 'preflight', 'dispatch', 'after', 'unchanged'] as const)('Windows Superagent checks authority across the production UIA boundary: %s', async variant => {
    const calls: string[] = []
    let value = 'private'
    let revoke: () => void
    const runner: WindowsComputerUseRunner = {
      isAvailable: () => true,
      async run(request) {
        const phase = request.operation === 'capture' ? 'observe' : request.operation === 'action' ? 'dispatch' : calls.length === 3 ? 'after' : 'preflight'
        calls.push(phase)
        if (phase === variant) revoke()
        if (phase === 'dispatch') {
          value += '!'
          return { ok: true, result: { ok: true, action: request.kind } }
        }
        return { ok: true, capture: { app: 'Notepad', pid: 42, windowId: 91, windowTitle: 'Draft', width: 640, height: 480,
          elements: [{ index: 1, role: 'Document', name: 'Editor', automationId: '15', runtimeId: '42.7.1', bounds: [0, 0, 640, 480], value }],
        } }
      },
    }
    const host = new WindowsComputerUseHost({ platform: 'win32', inputActivity: () => windowsInputActivityStamp(1), createWindowsRunner: () => runner })
    try {
      const s = await setup({ session: host.toolOptions({}, {})!.session!, autonomous: true })
      revoke = () => { s.consent.set(false) }
      const observed = await s.propose({ action: 'observe' })
      if (variant === 'observe') {
        expect(observed.state).toBe('rejected')
        expect(calls).toEqual(['observe'])
        return
      }
      expect(observed.state).toBe('accepted')
      const result = await s.propose({ action: 'type', element: 1, text: '!' })
      // A revoked native call withholds its result. Check the actual dispatch boundary below.
      expect(result.state).toBe(variant === 'unchanged' ? 'accepted' : 'unknown')
      const count = variant === 'preflight' ? 2 : variant === 'dispatch' ? 3 : 4
      expect(calls).toEqual(['observe', 'preflight', 'dispatch', 'after'].slice(0, count))
      expect(JSON.stringify(result)).not.toContain('private!')
    } finally { await host.dispose() }
  })

  test('a wrong app from a modular port gives a safe recovery message, not its contents', async () => {
    const s = await setup()
    s.screen.app = 'Mail'
    const done = await s.confirm((await s.propose({ action: 'observe' }, 'Notepad')).id)
    expect(done.state).toBe('rejected')
    expect(done.errorMessage).toMatch(/Notepad.*Mail.*again/)
    expect(JSON.stringify(done.outcome)).not.toContain('Editor')
  })

  test('off by default: no card while the owner switch is off, and the consent file is owner-only', async () => {
    const s = await setup({ enabled: false })
    await expect(s.propose({ action: 'observe' })).rejects.toThrow(/Screen control for XERXES is off.*Superagent.*Controls.*Safety/)
    expect(s.consent.read()).toEqual({ enabled: false, autonomous: false, epoch: 0, updatedAt: 0 })
    s.consent.set(true)
    const consentFile = join(s.dir, 'superagent-computer-use.json')
    expect(windowsPrivate(consentFile)).toBeTrue()
    expect(s.screen.calls).toEqual([])
  })

  test('observe needs a fresh Confirm and returns accessibility text only, never pixels', async () => {
    const s = await setup()
    const card = await s.propose({ action: 'observe' })
    expect(card.state).toBe('pending')
    expect(s.screen.calls).toEqual([])
    const done = await s.confirm(card.id)
    expect(done.state).toBe('accepted')
    expect(s.screen.calls).toEqual(['capture:ax:Notepad'])
    const text = JSON.stringify(done.outcome)
    expect(text).toContain('Editor')
    expect(text).toContain('untrusted')
    expect(text).not.toContain('iVBOR')
    expect(text).not.toContain(PNG_1PX.slice(20, 60))
    expect(text.toLowerCase()).not.toContain('png')
  })

  test('observe returns plain labels, never private AX values or protected field contents', async () => {
    const s = await setup()
    s.screen.elements = [editor, { ...body, label: 'Body — value: private memo', attributes: { axLabel: 'Body', value: 'private memo' } },
      { ...body, index: 3, role: 'AXSecureTextField', label: 'private login' },
      { ...body, index: 4, label: 'Password — value: private passphrase' }]
    const result = await s.confirm((await s.propose({ action: 'observe' })).id)
    expect(result.state).toBe('accepted')
    const text = JSON.stringify(result.outcome)
    expect(text).toContain('Body'); expect(text).not.toMatch(/private|value:|Password/)
    await expect(s.propose({ action: 'type', element: 4, text: 'hello' })).rejects.toThrow()
  })

  test('input binds to the observed element and is refused when the element or frontmost app drifts', async () => {
    const s = await setup()
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const click = await s.propose({ action: 'click', element: 1 })
    const dispatched = await s.confirm(click.id)
    expect(dispatched.state).toBe('unknown')
    expect(dispatched.outcome).toMatchObject({ result: { ok: false, dispatch: 'acknowledged', outcome: 'unknown' } })
    expect(actionToWire(dispatched)).toMatchObject({ state: 'failed' })
    expect((await s.confirm(click.id)).state).toBe('unknown')
    expect(s.screen.calls.slice(-3)).toEqual(['capture:ax:Notepad', 'click', 'capture:ax:Notepad'])
    // The observation is consumed by an input step: the next input needs a new observe.
    await expect(s.propose({ action: 'click', element: 1 })).rejects.toThrow('Observe Notepad first')
    // Element drift between proposal and Confirm.
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const typeCard = await s.propose({ action: 'type', element: 2, text: 'hello' })
    s.screen.elements = [editor, { ...body, role: 'AXButton', label: 'Delete All' }]
    const drift = await s.confirm(typeCard.id)
    expect(drift.state).toBe('rejected')
    expect(s.screen.calls).not.toContain('type')
    // Frontmost app drift.
    s.screen.elements = [editor]
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const k = await s.propose({ action: 'click', element: 1 })
    s.screen.app = 'Mail'
    expect((await s.confirm(k.id)).state).toBe('rejected')
    expect(s.screen.calls.filter(c => c === 'click')).toHaveLength(1)
  })

  test.each(['exact', 'ignored', 'drift', 'missing', 'revoked', 'changed-before', 'read-error', 'post-activity'] as const)('checks the exact AX text effect privately: %s', async variant => {
    const s = await setup()
    const text = (value: string, windowId = 7) => ({ ...body, windowId, attributes: { reportedWindow: true, value } })
    s.screen.elements = [editor, text('private')]
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const card = await s.propose({ action: 'type', element: 2, text: '!' })
    if (variant === 'changed-before') s.screen.elements = [editor, text('private!')]
    s.screen.onInput = () => {
      s.screen.elements = [editor, variant === 'missing' ? body : text(variant === 'ignored' ? 'private' : 'private!', variant === 'drift' ? 8 : 7)]
      if (variant === 'revoked') s.consent.set(false)
      if (variant === 'read-error') s.screen.onCapture = () => { throw new Error('unavailable') }
      if (variant === 'post-activity') s.screen.onCapture = s.takeover
    }
    const done = await s.confirm(card.id)
    expect(done.state).toBe(variant === 'changed-before' ? 'rejected' : variant === 'exact' ? 'accepted' : 'unknown')
    if (variant !== 'changed-before') expect(done.outcome).toMatchObject({ result: { dispatch: 'acknowledged', outcome: variant === 'exact' ? 'verified' : 'unknown' } })
    expect(s.screen.calls.filter(c => c === 'type')).toHaveLength(variant === 'changed-before' ? 0 : 1)
    expect(s.screen.calls.filter(c => c === 'capture:ax:Notepad')).toHaveLength(['changed-before', 'revoked'].includes(variant) ? 2 : 3)
    expect(JSON.stringify(done.outcome)).not.toContain('private')
    expect(JSON.stringify(done.outcome)).not.toContain('iVBOR')
  })

  test.each(['local', 'remote', 'unshared', 'during-recheck', 'moved-target', 'revoked-share'] as const)(
    'local confirmation requires both window sharing and a matching preflight: %s', async variant => {
      let tick = 1, shared = variant !== 'unshared', dispatched = 0
      const screen = { app: 'Notepad', calls: [] as string[], elements: [editor, body], onInput: () => { dispatched++ } }
      const port: ComputerUsePort = {
        ...fakePort(screen),
        allowsSharedConfirmation: () => shared,
        preflight: async () => {
          if (variant === 'during-recheck') tick++
          if (variant === 'revoked-share') shared = false
          const current = variant === 'moved-target' ? { ...editor, bounds: [20, 2, 3, 4] as const } : editor
          return { app: 'Notepad', windowTitle: 'Doc', mode: 'ax', width: 10, height: 10, elements: [current, body] }
        },
      }
      const s = await setup({ session: new ComputerUseSession({ port, inputActivity: () => windowsInputActivityStamp(tick) }) })
      await s.confirm((await s.propose({ action: 'observe' })).id)
      const card = await s.propose({ action: 'click', element: 1 })
      tick++
      const done = await (variant === 'remote' ? s.confirm : s.localConfirm)(card.id)
      expect(done.state).toBe(variant === 'local' ? 'unknown' : 'rejected')
      expect(dispatched).toBe(variant === 'local' ? 1 : 0)
      await expect(s.propose({ action: 'click', element: 1 })).rejects.toThrow('Observe Notepad first')
    },
  )

  test.each([false, true])('a local approval cannot mask activity without preflight even if the port claims sharing: %s', async shared => {
    const screen = { app: 'Notepad', calls: [] as string[], elements: [editor, body], onInput: () => {} }
    const s = await setup({ port: { ...fakePort(screen), allowsSharedConfirmation: () => shared } })
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const click = await s.propose({ action: 'click', element: 1 })
    s.takeover()
    const result = await s.localConfirm(click.id)
    expect(screen.calls).toEqual(['capture:ax:Notepad'])
    expect(result.state).toBe('rejected')
  })

  test('Windows allows only the intended Notepad editor controls and scrolling surfaces', async () => {
    const s = await setup({ autonomous: true })
    s.screen.elements = [editor, body, { ...editor, index: 3, label: 'Search', attributes: { identifier: '16' } },
      { ...body, index: 4, role: 'AXScrollArea', label: 'Pane' }, { ...body, index: 5, role: 'AXButton', label: 'Run' }]
    await s.propose({ action: 'observe' })
    for (const element of [3, 4, 5]) await expect(s.propose({ action: 'click', element })).rejects.toThrow(/target/)
    expect(await s.propose({ action: 'scroll', element: 4, dx: 0, dy: 1 })).toMatchObject({ state: 'unknown' })
    expect(s.screen.calls).toContain('scroll')
    expect(s.screen.calls).not.toContain('click')
  })

  test('dispatch signal reaches pending AX input and abort after delivery never reports definite refusal', async () => {
    for (const late of [false, true]) {
      const s = await setup()
      await s.confirm((await s.propose({ action: 'observe' })).id)
      const card = await s.propose({ action: 'click', element: 1 })
      if (late) s.screen.onInput = () => s.control.abort()
      else s.screen.onCapture = () => s.control.abort()
      expect((await s.confirm(card.id)).state).toBe(late ? 'unknown' : 'rejected')
      expect(s.screen.calls.filter(c => c === 'click')).toHaveLength(late ? 1 : 0)
    }
  })

  test('voice cancellation survives a host control signal override; ownership stays live through preflight', async () => {
    for (const voice of [true, false]) {
      const s = await setup({ autonomous: true, wrapSignal: true }), cancel = new AbortController()
      await s.propose({ action: 'observe' })
      s.screen.onCapture = voice ? () => cancel.abort() : s.loseOwner
      const done = await s.propose({ action: 'click', element: 1 }, 'Notepad', { ...LIVE, voice: { signal: cancel.signal } })
      expect(done.state).toBe('rejected')
      expect(s.screen.calls).not.toContain('click')
    }
  })

  test('takeover during Confirm cannot be erased by the fresh input recheck', async () => {
    const s = await setup()
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const card = await s.propose({ action: 'click', element: 1 })
    s.takeover()
    expect((await s.confirm(card.id)).state).toBe('rejected')
    expect(s.screen.calls).not.toContain('click')
    await expect(s.propose({ action: 'click', element: 1 })).rejects.toThrow('Observe Notepad first')
  })

  test('takeover during the final AX recheck and an ambiguous observation both fail closed', async () => {
    const s = await setup()
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const click = await s.propose({ action: 'click', element: 1 })
    s.screen.onCapture = s.takeover
    expect((await s.confirm(click.id)).state).toBe('rejected')
    s.screen.onCapture = () => {}
    s.screen.elements = [editor, { ...editor, index: 2 }]
    await s.confirm((await s.propose({ action: 'observe' })).id)
    await expect(s.propose({ action: 'click', element: 1 })).rejects.toThrow('ambiguous')
    expect(s.screen.calls).not.toContain('click')
  })

  test('revoking during the input recheck prevents dispatch even if immediately re-enabled', async () => {
    const s = await setup()
    await s.confirm((await s.propose({ action: 'observe' })).id)
    const click = await s.propose({ action: 'click', element: 1 })
    s.screen.onCapture = () => { s.consent.set(false); s.consent.set(true) }
    expect((await s.confirm(click.id)).state).toBe('rejected')
    expect(s.screen.calls).not.toContain('click')
  })

  test('revocation invalidates pending cards and stops the native session', async () => {
    const s = await setup()
    const card = await s.propose({ action: 'observe' })
    s.consent.set(false); await s.target.revoke()
    expect((await s.confirm(card.id)).state).toBe('rejected')
    expect(s.screen.calls).toEqual([])
    // Turning it back on bumps the epoch, so the old card still cannot run.
    s.consent.set(true)
    expect(s.consent.read().epoch).toBe(3)
  })

  test('routing: only live private owner turns, typed or spoken; never Autopilot, wakes or shared turns', async () => {
    const s = await setup()
    for (const turn of [null, { ...LIVE, trigger: 'autopilot' as const }, { ...LIVE, othersInContext: true }, { ...LIVE, privateOwnerMessage: false },
      { ...LIVE, wake: { origin: 'owner', workspaceId: 'w1' } as never }, { ...SPOKEN, othersInContext: true }, { ...SPOKEN, privateOwnerMessage: false }]) {
      await expect(s.propose({ action: 'observe' }, 'Notepad', turn)).rejects.toBeInstanceOf(SupervisorDenied)
    }
    // The owner's own spoken message counts as a live private message for computer.use: it gets a card, like a typed one.
    expect(await s.propose({ action: 'observe' }, 'Notepad', SPOKEN)).toMatchObject({ state: 'pending', auto: false })
    expect(s.screen.calls).toEqual([])
  })

  test('Windows Superagent keeps the same consent path with a narrow Notepad target', async () => {
    const s = await setup({ platform: 'win32', autonomous: true })
    expect(await s.propose({ action: 'observe' }, 'Notepad.exe')).toMatchObject({ state: 'accepted', auto: true })
    expect(await s.propose({ action: 'type', element: 2, text: '!' }, 'Notepad')).toMatchObject({ state: 'unknown', auto: true })
    expect(s.screen.calls).toEqual(['capture:ax:Notepad', 'capture:ax:Notepad', 'type', 'capture:ax:Notepad'])
    for (const app of ['PowerShell', 'pwsh.exe', 'cmd', 'Windows Terminal', 'explorer.exe', 'Task Manager', 'Settings', 'Windows Security', 'Credential Manager']) {
      expect(() => parseComputerUseTarget(`computer:${app}`)).toThrow('cannot control')
    }
  })

  test('protected apps, keys, unknown fields and a missing native host are refused', async () => {
    for (const app of ['Xerxes Agents', 'Windows Terminal', 'taskmgr.exe', 'Windows Security', 'Credential Manager', 'regedit']) expect(() => parseComputerUseTarget(`computer:${app}`)).toThrow('cannot control')
    expect(() => parseComputerUseTarget('computer:Notepad; echo injected')).toThrow('plain app name')
    for (const key of ['alt+f4', 'ctrl+shift+esc', 'CTRL+ALT+DELETE', 'win+r', 'win+l', 'ctrl+a', 'return']) {
      expect(() => parseComputerUseStep(JSON.stringify({ action: 'key', key }))).toThrow('not allowed')
    }
    expect(() => parseComputerUseStep('{"action":"observe","mode":"vision"}')).toThrow('does not accept mode')
    expect(() => parseComputerUseStep('{"action":"drag"}')).toThrow('must be one of')
    expect(() => parseComputerUseStep('{"action":"type","element":1,"text":""}')).toThrow('1..200')
    const s = await setup({ session: false })
    await expect(s.propose({ action: 'observe' })).rejects.toThrow('not available')
    // Wrong operation/target pairing is refused by the typed host.
    const t = await setup()
    await expect(t.service.createIntent({
      threadId: t.world.threads.privateFor(t.world.user('owner')).id, tool: 'risk.execute', requester: t.world.user('owner'), reader: t.world.reader('owner', t.world.threads.privateFor(t.world.user('owner')).id), turn: LIVE,
      args: { workspace_id: 'w1', operation: 'service.control', target: 'computer:Notepad', details: '{"action":"observe"}' },
    })).rejects.toThrow('computer.use')
  })
})

describe('Autonomous computer control (owner switch)', () => {
  test('needs screen control on, is cleared with it, is never restored by it, and every change bumps the epoch', async () => {
    const s = await setup({ enabled: false })
    expect(() => s.consent.setAutonomous(true)).toThrow('Turn on screen control first')
    expect(s.consent.read().autonomous).toBe(false)
    s.consent.set(true)
    const on = s.consent.setAutonomous(true)
    expect(on).toMatchObject({ enabled: true, autonomous: true })
    expect(await s.target.status()).toEqual({ enabled: true, available: true, autonomous: true })
    s.consent.set(false)
    expect(s.consent.read()).toMatchObject({ enabled: false, autonomous: false })
    s.consent.set(true)
    expect(s.consent.read()).toMatchObject({ enabled: true, autonomous: false, epoch: on.epoch + 2 })
    const consentFile = join(s.dir, 'superagent-computer-use.json')
    expect(windowsPrivate(consentFile)).toBeTrue()
    // A hand-edited file cannot make autonomy count while screen control is off.
    await writeFile(join(s.dir, 'superagent-computer-use.json'), JSON.stringify({ enabled: false, autonomous: true, epoch: 9, updatedAt: 1 }))
    expect(s.consent.read().autonomous).toBe(false)
    expect(s.target.autonomous()).toBe(false)
  })

  test('on: a live typed step runs at once with no card, through the full audit trail, and returns screen text', async () => {
    const s = await setup({ autonomous: true })
    const done = await s.propose({ action: 'observe' })
    expect(done).toMatchObject({ state: 'accepted', auto: true, confirmedBy: 'owner' })
    expect(done.summary).toBe('Use Notepad (Autonomous computer control): {"action":"observe"}')
    expect(s.screen.calls).toEqual(['capture:ax:Notepad'])
    const text = JSON.stringify(done.outcome)
    expect(text).toContain('Editor'); expect(text).toContain('untrusted'); expect(text).not.toContain('iVBOR')
    expect(s.service.pendingCount(s.thread.id)).toBe(0)
    const trail = s.world.identity.audits.filter(a => a.submissionId === done.id)
    expect(trail.map(a => a.action)).toEqual(['supervisor.intent:risk.execute', 'supervisor.confirm:risk.execute', 'supervisor.dispatch:risk.execute', 'supervisor.outcome:risk.execute'])
    expect(trail.find(a => a.action === 'supervisor.dispatch:risk.execute')?.actor).toMatchObject({ requested_by: 'owner', confirmed_by: 'owner' })
    // Input still binds to the last observation and is revalidated exactly as with cards.
    expect(await s.propose({ action: 'click', element: 1 })).toMatchObject({ state: 'unknown', auto: true })
    expect(s.screen.calls.slice(-2)).toEqual(['click', 'capture:ax:Notepad'])
    await expect(s.propose({ action: 'click', element: 1 })).rejects.toThrow('Observe Notepad first')
  })

  test('on: the owner\'s own spoken message in the private thread runs at once too', async () => {
    const s = await setup({ autonomous: true })
    const spoken: string[] = []
    const done = await s.propose({ action: 'observe' }, 'Notepad', { ...LIVE, voice: { signal: new AbortController().signal, onAction: t => { spoken.push(t) } } })
    expect(done).toMatchObject({ state: 'accepted', auto: true })
    expect(s.screen.calls).toEqual(['capture:ax:Notepad'])
    expect(spoken).toEqual(['Use Notepad on screen'])
  })

  test('off by default, and never for wakes, Autopilot, watch, shared threads or other people', async () => {
    const off = await setup()
    expect(await off.propose({ action: 'observe' })).toMatchObject({ state: 'pending', auto: false })
    expect(off.screen.calls).toEqual([])
    const on = await setup({ autonomous: true })
    for (const turn of [null, { ...LIVE, trigger: 'autopilot' as const }, { ...LIVE, trigger: 'watch' as const }, { ...LIVE, othersInContext: true },
      { ...LIVE, privateOwnerMessage: false }, { ...LIVE, wake: { origin: 'owner', workspaceId: 'w1' } as never }, { ...SPOKEN, othersInContext: true }]) {
      await expect(on.propose({ action: 'observe' }, 'Notepad', turn)).rejects.toBeInstanceOf(SupervisorDenied)
    }
    await expect(on.service.createIntent({
      threadId: 'shared', tool: 'risk.execute', requester: on.world.user('alice'), reader: on.world.reader('alice', 'shared'), turn: LIVE,
      args: { workspace_id: 'w1', operation: 'computer.use', target: 'computer:Notepad', details: '{"action":"observe"}' },
    })).rejects.toBeInstanceOf(SupervisorDenied)
    expect(on.screen.calls).toEqual([])
  })

  test('turning autonomy off mid-step stops it before dispatch and during the input recheck', async () => {
    const s = await setup({ autonomous: true })
    const audit = s.world.identity.audit.bind(s.world.identity)
    s.world.identity.audit = async record => { if (record.action === 'supervisor.dispatch:risk.execute') s.consent.setAutonomous(false); await audit(record) }
    expect(await s.propose({ action: 'observe' })).toMatchObject({ state: 'rejected', auto: true })
    expect(s.screen.calls).toEqual([])
    s.world.identity.audit = audit
    s.consent.setAutonomous(true)
    expect(await s.propose({ action: 'observe' })).toMatchObject({ state: 'accepted' })
    s.screen.onCapture = () => { s.consent.setAutonomous(false) }
    expect(await s.propose({ action: 'click', element: 1 })).toMatchObject({ state: 'rejected' })
    expect(s.screen.calls).not.toContain('click')
  })

  test('every other risky operation still waits for Confirm, even when its host claims autonomy and Autopilot is on', async () => {
    const world = makeWorld(), owner = world.user('owner'), thread = world.threads.privateFor(owner), executed: string[] = []
    const service = new ActionService({
      ...world, execute: async () => { throw new Error('generic executor must not run') },
      access: (id, principal) => { world.threads.access(id, principal) }, autopilot: () => ({ owner, wake: false }),
      // A host that says yes to everything: ActionService honors autonomy only for computer.use.
      risk: { isOwner: id => id === owner.id, revision: () => 'rev-1', autonomous: () => true, execute: async action => { executed.push(String(action.args.operation)); return { applied: true } } },
    })
    const ops: ReadonlyArray<readonly [string, string]> = [['git.push', 'origin/main'], ['publish', 'npm-package'], ['delete', 'build/out.txt'], ['cloud.spend', 'gpu-hours'],
      ['credentials.change', 'openai-key'], ['permission.change', 'accept-all'], ['goal.complete', 's1'], ['external.write', 'slack-general'], ['service.control', 'daemon.reload'], ['app.update', 'xerxes-app']]
    const cards: ActionRecord[] = []
    for (const [operation, target] of ops) {
      const card = await service.createIntent({ threadId: thread.id, tool: 'risk.execute', requester: owner, reader: world.reader('owner', thread.id), turn: LIVE, args: { workspace_id: 'w1', operation, target, details: `Exact ${operation}` } })
      expect(card).toMatchObject({ state: 'pending', auto: false })
      cards.push(card)
    }
    expect(executed).toEqual([])
    expect(service.pendingCount(thread.id)).toBe(ops.length)
    // The card still works the usual way: only the owner's Confirm runs it.
    expect(await service.respond(world.identity.context('owner'), { confirmation_id: cards[0]!.id, decision: 'confirm' })).toMatchObject({ state: 'accepted', auto: false })
    expect(executed).toEqual(['git.push'])
  })

  test('the production risk host lets only computer.use skip Confirm, and only while the switch is on', async () => {
    const s = await setup({ autonomous: true })
    expect(s.host.autonomous?.('w1', 'computer.use', 'computer:Notepad')).toBe(true)
    for (const [op, target] of [['git.push', 'origin/main'], ['service.control', 'computer:Notepad'], ['delete', 'computer:Notepad'], ['app.update', 'xerxes-app'], ['computer.use', 'xerxes-app']] as const) {
      expect(s.host.autonomous?.('w1', op, target)).toBe(false)
    }
    // A real host-backed risky operation proposed while autonomy is on still gets a card.
    expect(await s.service.createIntent({
      threadId: s.thread.id, tool: 'risk.execute', requester: s.owner, reader: s.world.reader('owner', s.thread.id), turn: LIVE,
      args: { workspace_id: 'w1', operation: 'service.control', target: 'hub.status', details: 'Read status' },
    })).toMatchObject({ state: 'pending', auto: false })
    // Both hosts refuse an auto record on their own, whatever the caller claims.
    await expect(s.host.execute(autoRecord('git.push', 'origin/main'), s.owner)).rejects.toThrow(/Autopilot/)
    s.consent.setAutonomous(false)
    expect(s.host.autonomous?.('w1', 'computer.use', 'computer:Notepad')).toBe(false)
    await expect(s.host.execute(autoRecord('computer.use', 'computer:Notepad'), s.owner)).rejects.toThrow(/Autopilot/)
    await expect(s.target.execute({ workspaceId: 'w1', target: 'computer:Notepad', details: '{"action":"observe"}', expectedRevision: 'rev', action: autoRecord('computer.use', 'computer:Notepad'), owner: s.owner }))
      .rejects.toThrow('Autonomous computer control is off')
    expect(s.screen.calls).toEqual([])
  })
})
