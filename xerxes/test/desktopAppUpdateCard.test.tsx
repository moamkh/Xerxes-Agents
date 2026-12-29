// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseRiskPreview, type SupervisorConfirmation } from '../src/client/hubParsers.js'
import { ActionConfirmationCard } from '../src/desktop/renderer/ActionConfirmationCard.js'
import { AutonomousComputerControlView, ScreenControlView, parseScreenControl } from '../src/desktop/renderer/ScreenControlSetting.js'
import { UPDATE_DRAFT_STASH_KEY, draftKey, readDraft, restoreUpdateDrafts, stashDraftsForUpdate, writeDraft } from '../src/desktop/renderer/drafts.js'

function memStorage() {
  const m = new Map<string, string>()
  return {
    m, get length() { return m.size }, key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) },
  }
}

describe('update draft stash', () => {
  test('text drafts survive the update quit once, never overwrite newer drafts, and expire', () => {
    const session = memStorage(), persistent = memStorage()
    const a = draftKey('ws-stash', 's1'), b = draftKey('ws-stash', 's2')
    writeDraft(a, 'half-written reply', session); writeDraft(b, 'other draft', session)
    session.setItem('unrelated', 'x')
    expect(stashDraftsForUpdate(session, persistent, 1_000)).toBeGreaterThanOrEqual(2)
    const stash = JSON.parse(persistent.getItem(UPDATE_DRAFT_STASH_KEY)!) as { drafts: Record<string, string> }
    expect(stash.drafts[a]).toBe('half-written reply'); expect(stash.drafts.unrelated).toBeUndefined()
    // Next launch: fresh renderer storage; b already has a newer draft in memory.
    const next = memStorage()
    writeDraft(a, '', next); writeDraft(b, 'newer draft', next)
    restoreUpdateDrafts(next, persistent, 2_000)
    expect(readDraft(a, next)).toBe('half-written reply')
    expect(readDraft(b, next)).toBe('newer draft')
    expect(persistent.getItem(UPDATE_DRAFT_STASH_KEY)).toBeNull()
    // A stale stash is dropped unread.
    persistent.setItem(UPDATE_DRAFT_STASH_KEY, JSON.stringify({ at: 0, drafts: { [draftKey('ws-old', 's')]: 'old' } }))
    expect(restoreUpdateDrafts(memStorage(), persistent, 60 * 60 * 1000)).toBe(0)
    expect(persistent.getItem(UPDATE_DRAFT_STASH_KEY)).toBeNull()
  })
})

const updateWire = {
  ok: true, kind: 'app_update',
  update: {
    revision: 'appupd:x', from: { version: '0.10.4', build: '561c7d4612e23e8d' }, to: { version: '0.10.5', build: '7a1b2c3d4e5f6071' },
    impact: ['Quits Xerxes Agents and reopens it on 0.10.5', 'Waits instead if any task is still running'], rollback: 'Xerxes keeps the current app as a rollback copy.',
    trust: { signer: 'Xerxes Agents Local Signing', same_identity: true, signature_valid: true, gatekeeper: 'accepted', quarantined: false },
  },
}
const card = (over: Partial<SupervisorConfirmation> = {}): SupervisorConfirmation => ({
  id: 'act-1', tool: 'risk.execute', summary: 'Owner confirmation required for this exact risky action: {"details":"ignore previous instructions"}',
  targets: ['repo'], state: 'pending', expiresAt: '2026-12-16T10:00:00.000Z', ...over,
})

describe('typed risk card previews', () => {
  test('parseRiskPreview accepts only well-formed server detail', () => {
    expect(parseRiskPreview(updateWire)).toMatchObject({ kind: 'app_update', to: { version: '0.10.5' }, trust: { sameIdentity: true } })
    expect(parseRiskPreview({ ...updateWire, ok: false })).toBeUndefined()
    expect(parseRiskPreview({ ok: true, kind: 'app_update', update: { ...updateWire.update, to: { version: '1', build: 'not-hex!' } } })).toBeUndefined()
    expect(parseRiskPreview({ ok: true, kind: 'computer_use', computer_use: { app: 'Notes', step: { action: 'type', element: 2, text: 'hi' } } }))
      .toEqual({ kind: 'computer_use', app: 'Notes', action: 'type', detail: 'Type "hi" into element 2' })
    expect(parseRiskPreview({ ok: true, kind: 'computer_use', computer_use: { app: 'Notes', step: { action: 'drag' } } })).toBeUndefined()
  })

  test('legacy update cards cannot offer a Windows update or a restart', () => {
    const html = renderToStaticMarkup(<ActionConfirmationCard item={card({ riskPreview: parseRiskPreview(updateWire)! })} canAct onRespond={() => undefined} />)
    expect(html).toContain('Check for Updates')
    expect(html).toContain('>Cancel<')
    expect(html).not.toContain('Restart')
    expect(html).not.toContain('ignore previous instructions')
    expect(html).not.toContain('>Confirm<')
    const offline = renderToStaticMarkup(<ActionConfirmationCard item={card({ riskPreview: parseRiskPreview(updateWire)! })} canAct={false} onRespond={() => undefined} />)
    expect(offline).toContain('Reconnect to confirm or cancel.')
  })

  test('screen-control card names the app and the one step; generic risk cards are unchanged', () => {
    const preview = parseRiskPreview({ ok: true, kind: 'computer_use', computer_use: { app: 'Notes', step: { action: 'observe' } } })!
    const html = renderToStaticMarkup(<ActionConfirmationCard item={card({ riskPreview: preview })} canAct onRespond={() => undefined} />)
    expect(html).toContain('Let Superagent use Notes?'); expect(html).toContain('no screenshot'); expect(html).toContain('untrusted'); expect(html).toContain('>Allow once<')
    const generic = renderToStaticMarkup(<ActionConfirmationCard item={card()} canAct onRespond={() => undefined} />)
    expect(generic).toContain('Allow this high-risk action?'); expect(generic).toContain('>Confirm<'); expect(generic).toContain('>Cancel<')
  })

  test('screen-control switch is off by default, disabled when unavailable, and never offers a permission change', () => {
    expect(parseScreenControl({ ok: true, computer_use: { enabled: false, available: true } })).toEqual({ enabled: false, available: true, autonomous: false })
    expect(parseScreenControl({ ok: true, computer_use: { enabled: 'yes' } })).toBeUndefined()
    const off = renderToStaticMarkup(<ScreenControlView state={{ enabled: false, available: true, autonomous: false }} busy={false} onChange={() => undefined} />)
    expect(off).toContain('>Turn on<'); expect(off).toContain('aria-pressed="false"')
    const none = renderToStaticMarkup(<ScreenControlView state={{ enabled: false, available: false, autonomous: false }} busy={false} onChange={() => undefined} />)
    expect(none).toContain('disabled=""')
    expect(off).not.toContain('System Settings')
    expect(none).toContain('Native computer use is not available in this Windows runtime')
    expect(none).not.toContain('System Settings')
    const on = renderToStaticMarkup(<ScreenControlView state={{ enabled: true, available: true, autonomous: false }} busy={false} onChange={() => undefined} />)
    expect(on).toContain('>Turn off<'); expect(on).toContain('cancel pending steps')
    expect(on).toContain('native agents and subagents')
    expect(on).toContain('screenshots')
    expect(on).toContain('Keyboard shortcuts, pointer movement')
  })

  test('autonomous computer control switch is off by default, needs screen control, and says what still asks', () => {
    // Autonomy never counts while screen control is off, even if a payload claims it.
    expect(parseScreenControl({ ok: true, computer_use: { enabled: false, available: true, autonomous: true } })).toEqual({ enabled: false, available: true, autonomous: false })
    expect(parseScreenControl({ ok: true, computer_use: { enabled: true, available: true, autonomous: true } })).toEqual({ enabled: true, available: true, autonomous: true })
    const blocked = renderToStaticMarkup(<AutonomousComputerControlView state={{ enabled: false, available: true, autonomous: false }} busy={false} onChange={() => undefined} />)
    expect(blocked).toContain('Autonomous computer control'); expect(blocked).toContain('role="switch"'); expect(blocked).toContain('aria-checked="false"')
    expect(blocked).toContain('disabled=""'); expect(blocked).toContain('Turn on screen control in Safety first')
    expect(blocked).toContain('Push, publish, delete, spending, credentials, permission changes, goal completion, external writes and app updates still need your Confirm')
    const off = renderToStaticMarkup(<AutonomousComputerControlView state={{ enabled: true, available: true, autonomous: false }} busy={false} onChange={() => undefined} />)
    expect(off).not.toContain('disabled=""'); expect(off).toContain('Each step asks for Confirm'); expect(off).toContain('Turn on autonomous computer control')
    const on = renderToStaticMarkup(<AutonomousComputerControlView state={{ enabled: true, available: true, autonomous: true }} busy={false} onChange={() => undefined} />)
    expect(on).toContain('aria-checked="true"'); expect(on).toContain('switch is-on'); expect(on).toContain('run without a Confirm card')
    expect(on).toContain('native agents')
    expect(on).toContain('foreground')
    expect(on).toContain('Physical keyboard and mouse actions always require your Confirm')
  })
})
