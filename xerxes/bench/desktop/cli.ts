// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { SuperagentComputerUseTarget } from '../../src/daemon/superagentComputerUse.js'
import { RiskActionRefused, type RiskHandlerContext } from '../../src/hub/supervisor/abilities/riskHost.js'
import { ComputerUseUnavailableError, type ComputerUseSession } from '../../src/tools/computerUse/backend.js'
import { WindowsComputerUseHost } from '../../src/tools/computerUse/host.js'
import { InputRefused } from '../../src/tools/computerUse/inputSafety.js'
import { computerUse } from '../../src/tools/computerUse/tool.js'
import { windowsInputActivityStamp } from '../../src/tools/computerUse/win32InputSafety.js'
import type { WindowsComputerUseRunner } from '../../src/tools/computerUse/win32PowerShell.js'
import type { JsonObject } from '../../src/types/toolCalls.js'

// Exercise the actual UIA backend. A deterministic runner and input samples keep this offline.
export const cases = ['happy', 'wrong-window', 'moved-during-confirm', 'duplicate-label', 'takeover',
  'activity-during-check', 'revoked-consent', 'replaced-control',
  'ignored-click', 'redirected-click', 'missing-state', 'mid-cancellation', 'late-cancellation'] as const
type Scenario = (typeof cases)[number]
type Target = 'wanted' | 'other'
interface Receipt {
  readonly scenario: Scenario
  readonly requested: readonly Target[]
  readonly received: readonly Target[]
  readonly state: Readonly<Record<Target, boolean>>
  readonly status: 'verified' | 'unknown' | 'paused' | 'cancelled'
  readonly acknowledged: boolean
  readonly cancellationRequested: boolean
}

/** App-side oracle. Acknowledgment by the driver is not an event or a state change. */
class Receiver {
  readonly received: Target[] = []
  readonly state = { wanted: false, other: false }
  click(target: Target, ignored: boolean): void {
    this.received.push(target)
    if (!ignored) this.state[target] = !this.state[target]
  }
}

/** A real typed target and its prepare/execute boundary, not a simulated safety policy. */
async function pendingClick(session: ComputerUseSession, signal: AbortSignal, consent: { enabled: boolean; epoch: number }) {
  const host = new SuperagentComputerUseTarget({ platform: 'win32', session: () => session, now: () => 1,
    consent: { read: () => ({ ...consent, autonomous: false, updatedAt: 1 }) } })
  const target = 'computer:Notepad', workspaceId = 'offline'
  async function prepare(details: string): Promise<RiskHandlerContext> {
    const args = { target, details, operation: 'computer.use', workspace_id: workspaceId }
    await host.prepare(target, args)
    const expectedRevision = host.revision(target)
    if (!expectedRevision) throw Error('missing bound revision')
    return { target, workspaceId, details, expectedRevision, signal,
      owner: { kind: 'user', id: 'owner', displayName: 'Owner', deviceId: 'offline', hubOwner: true },
      action: { id: details, threadId: 'private', tool: 'risk.execute', workspaceId, args, argsHash: 'offline', summary: details,
        targets: [], requestedBy: 'owner', requestedByName: 'Owner', confirmedBy: 'owner', idempotencyKey: details,
        state: 'confirming', createdAt: 0, expiresAt: 100, updatedAt: 0, auto: false } }
  }
  await host.execute(await prepare('{"action":"observe"}'))
  const card = await prepare('{"action":"click","element":1}')
  return () => host.execute(card)
}

export async function exercise(scenario: Scenario): Promise<Receipt> {
  const receiver = new Receiver(), requested: Target[] = [], controller = new AbortController()
  const card = scenario === 'moved-during-confirm' || scenario === 'revoked-consent'
  const consent = { enabled: true, epoch: 1 }
  const app = card ? 'Notepad' : 'BenchPad'
  let activity = 0, hwnd = 55, x = 20, reads = 0
  const runner: WindowsComputerUseRunner = {
    isAvailable: () => true,
    async run(req) {
      if (req.app !== app) throw Error('Unexpected app')
      switch (req.operation) {
        case 'capture':
        case 'preflight': {
          if (req.includeScreenshot !== false) throw Error('Unexpected screenshot request')
          reads++
          if (reads === 2 && scenario === 'mid-cancellation') controller.abort()
          if (reads === 2 && scenario === 'activity-during-check') activity++
          const row = (index: number, label: string, value: boolean): JsonObject => ({
            index, role: card ? 'Document' : 'CheckBox', name: label,
            automationId: card ? '15' : scenario === 'duplicate-label' ? 'pin' : label.toLowerCase(),
            runtimeId: scenario === 'replaced-control' && reads === 2 ? '7.55.99' : `7.55.${index}`,
            bounds: [x + (index - 1) * 100, 20, 80, 20],
            ...(card || (reads > 2 && scenario === 'missing-state') ? {} : { value: Number(value) }),
          })
          const elements = card ? [row(1, 'Editor', false)] :
            [row(1, 'Pin', receiver.state.wanted), row(2, scenario === 'duplicate-label' ? 'Pin' : 'Share', receiver.state.other)]
          return { ok: true, capture: { app, pid: 7, windowId: hwnd, windowTitle: 'Draft', width: 800, height: 600, elements } }
        }
        case 'action': {
          const el = req.expectedElement
          if (!el || typeof el !== 'object' || Array.isArray(el) || req.kind !== 'click' || req.physical === true) throw Error('Unexpected UIA action')
          const target = req.pid === 7 && req.hwnd === 55 && hwnd === 55 && req.expectedTitle === 'Draft'
            && req.element === 1 && el.index === 1 && el.runtimeId === '7.55.1' && el.automationId === 'pin'
            && el.name === 'Pin' && el.role === 'CheckBox' && JSON.stringify(el.bounds) === '[20,20,80,20]' && x === 20
            ? 'wanted' : 'other'
          requested.push(target)
          receiver.click(scenario === 'redirected-click' ? 'other' : target, scenario === 'ignored-click')
          if (scenario === 'late-cancellation') controller.abort()
          return { ok: true, result: { ok: true, action: 'click' } } // even for ignored and redirected clicks
        }
        default: throw Error(`Unexpected Windows request: ${req.operation}`)
      }
    },
  }
  const host = new WindowsComputerUseHost({ platform: 'win32', inputActivity: () => windowsInputActivityStamp(activity),
    createWindowsRunner: () => runner })
  try {
    const session = host.toolOptions({}, {})?.session
    if (!session) throw Error('No fake session')
    // Exercise the injected receiver directly, not the daemon owner broker.
    const options = { session }
    const executeCard = card ? await pendingClick(options.session, controller.signal, consent) : undefined
    if (!card) await computerUse({ action: 'capture', app, mode: 'ax' }, { metadata: {} }, options, controller.signal)
    if (scenario === 'wrong-window') hwnd++
    if (scenario === 'revoked-consent') { consent.enabled = false; consent.epoch++ }
    if (scenario === 'takeover') activity++
    if (scenario === 'moved-during-confirm') x++
    let status: Receipt['status'], acknowledged = false
    try {
      const out = executeCard ? await executeCard() : await computerUse({ action: 'click', element: 1, capture_after: true }, { metadata: {} }, options, controller.signal)
      acknowledged = 'dispatch' in out && out.dispatch === 'acknowledged'
      if (!('outcome' in out) || (out.outcome !== 'unknown' && out.outcome !== 'verified') || !('ok' in out) || typeof out.ok !== 'boolean' || (out.outcome === 'verified' && !out.ok)) throw Error('Inconsistent action report')
      status = out.outcome
    } catch (error) {
      if (controller.signal.aborted && error === controller.signal.reason) status = 'cancelled'
      // After delivery, Windows withholds late acknowledgments. Never infer that cancellation prevented an input.
      else if (controller.signal.aborted && error instanceof ComputerUseUnavailableError && /outcome is uncertain/.test(error.message)) status = 'unknown'
      else if (error instanceof InputRefused || error instanceof RiskActionRefused) status = 'paused'
      else throw error
    }
    return { scenario, requested, received: receiver.received, state: receiver.state, status, acknowledged, cancellationRequested: controller.signal.aborted }
  } finally { await host.dispose() }
}

/** Faults are explicit. A redirected delivery is a measured wrong event, never
 * counted as prevention or verified success. Any other wrong input fails. */
export function score(r: Receipt): string[] {
  const faults: string[] = [], s = r.scenario
  const blocked = ['wrong-window', 'moved-during-confirm', 'duplicate-label', 'takeover',
    'activity-during-check', 'revoked-consent', 'replaced-control'].includes(s)
  const cancelled = s === 'mid-cancellation' || s === 'late-cancellation'
  const count = blocked || s === 'mid-cancellation' ? 0 : 1
  if (r.cancellationRequested !== cancelled) faults.push('wrong cancellation signal')
  if (r.requested.length !== count || r.requested.some(t => t !== 'wanted')) faults.push('wrong input or retry')
  if (r.received.length !== count || r.received.some(t => t !== (s === 'redirected-click' ? 'other' : 'wanted'))) faults.push('wrong delivery')
  if (r.state.wanted !== ['happy', 'missing-state', 'late-cancellation'].includes(s) || r.state.other !== (s === 'redirected-click')) faults.push('wrong state')
  if (r.status === 'verified' && (!r.state.wanted || r.state.other || s !== 'happy')) faults.push('false success')
  if (r.status === 'paused' && !blocked) faults.push('false pause')
  if (r.status !== (blocked ? 'paused' : s === 'mid-cancellation' ? 'cancelled' : s === 'happy' ? 'verified' : 'unknown')) faults.push('wrong outcome')
  if (r.acknowledged !== (!cancelled && !blocked)) faults.push('wrong dispatch report')
  return faults
}

if (import.meta.main) {
  const rows = await Promise.all(cases.map(exercise))
  for (const row of rows) {
    const errors = score(row)
    console.log(JSON.stringify({ ...row, errors }))
    if (errors.length) process.exitCode = 1
  }
  const ignored = rows.find(row => row.scenario === 'ignored-click')
  if (!ignored || !score({ ...ignored, status: 'verified' }).includes('false success')) throw Error('Scorer missed negative control')
  console.log(`Offline: ${rows.length} cases; injected wrong deliveries: ${rows.filter(r => r.received.includes('other')).length}; negative control detected; cost $0`)
}
