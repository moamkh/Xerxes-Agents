// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { isPlainObject } from '../../client/wireSchema.js'
import type { LocalDaemonBridge } from './localSuperagentClient.js'
import { isMacPlatform, isWindowsPlatform } from './platform.js'

export interface ScreenControlState { readonly enabled: boolean; readonly available: boolean; readonly autonomous: boolean }

export function parseScreenControl(raw: unknown): ScreenControlState | undefined {
  if (!isPlainObject(raw) || raw.ok !== true || !isPlainObject(raw.computer_use)) return undefined
  const c = raw.computer_use
  // Autonomy only counts while screen control is on. An older daemon omits it, which means off.
  return typeof c.enabled === 'boolean' && typeof c.available === 'boolean' ? { enabled: c.enabled, available: c.available, autonomous: c.enabled && c.autonomous === true } : undefined
}

type ScreenControlChange = { readonly enabled: boolean } | { readonly autonomous: boolean }

/** Live state shared by both owner switches. The owner proof is minted by the Desktop main process, never here. */
function useScreenControl(bridge: LocalDaemonBridge) {
  const [state, setState] = useState<ScreenControlState>()
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  useEffect(() => {
    let live = true
    void bridge.call('superagent.computer_use', {}).then(r => { if (live) setState(parseScreenControl(r)) }).catch(() => { if (live) setState(undefined) })
    const off = bridge.onEvent(e => { if (e.type === 'superagent_event' && e.payload.kind === 'computer_use') { const s = parseScreenControl({ ok: true, computer_use: e.payload.computer_use }); if (s) setState(s) } })
    return () => { live = false; off() }
  }, [bridge])
  const change = useCallback((params: ScreenControlChange) => {
    setBusy(true); setError(undefined)
    void bridge.call('superagent.computer_use', { ...params }).then(r => {
      const s = parseScreenControl(r)
      if (s) setState(s); else setError(isPlainObject(r) && typeof r.error === 'string' ? r.error.slice(0, 200) : 'Could not change screen control')
    }).catch(e => setError(e instanceof Error ? e.message.slice(0, 200) : 'Could not change screen control')).finally(() => setBusy(false))
  }, [bridge])
  return { state, busy, error, change }
}

/** Presentational switch; the owner proof is minted by the Desktop main process, never here. */
export function ScreenControlView({ state, busy, error, onChange }: {
  readonly state: ScreenControlState | undefined; readonly busy: boolean; readonly error?: string | undefined; readonly onChange: (enabled: boolean) => void
}): ReactElement {
  const on = state?.enabled === true, mac = isMacPlatform(), windows = isWindowsPlatform()
  return <section className="screen-control" aria-label="Superagent screen control">
    <h3>Screen control</h3>
    {windows
      ? <p>Screen control lets native agents and subagents take screenshots of one named app and use its accessible controls. Bring it to the foreground or share a window below.</p>
      : <p>Screen control lets native agents and subagents take screenshots, click and type. They work in the background when possible and can bring the target window to the foreground when needed</p>}
    {windows
      ? <p>Keyboard shortcuts, pointer movement, mouse clicks, wheel scrolling and dragging require a shared window. Confirm each gesture even with autonomy on. Xerxes brings that window to the foreground. Leave the keyboard and mouse idle until the step finishes.</p>
      : <p>Confirm each step unless Autonomous computer control is on</p>}
    {mac && <p>In your private chat, Superagent reads accessibility labels only. Click, type and scroll are limited to verified controls in Notes and TextEdit. Global keys and shortcuts are disabled there</p>}
    {mac && <p>macOS Screen Recording and Accessibility are granted only by you in System Settings. Xerxes never changes them</p>}
    {windows && <p>In your private chat, Superagent reads UI Automation labels only. Click, type and scroll are limited to verified controls in Notepad. Password surfaces, global input and unsupported gestures are refused</p>}
    {windows && <p>Windows control uses trusted PowerShell 5.1 UI Automation. It never changes privileges or captures the whole screen. Windows key and app-switching shortcuts are blocked.</p>}
    <div className="screen-control__row">
      <span role="status">{state === undefined ? 'Unavailable in this runtime' : on ? 'On. Turn off to stop and cancel pending steps' : state.available ? 'Off' : mac ? 'Off. Native computer use is not available on this Mac' : windows ? 'Off. Native computer use is not available in this Windows runtime' : 'Off. Native computer control is currently available on macOS and Windows only'}</span>
      <button type="button" className={on ? 'btn' : 'btn btn--solid'} disabled={busy || state === undefined || (!on && !state.available)} aria-pressed={on} onClick={() => onChange(!on)}>{on ? 'Turn off' : 'Turn on'}</button>
    </div>
    {error && <p role="alert" className="studio-error">{error}</p>}
  </section>
}

export const AUTONOMOUS_COMPUTER_CONTROL_NOTE = 'Eligible local native agents can capture an allowed app window and use supported controls without asking each time. macOS can use background input and bring a window to the foreground; Windows uses UI Automation on the foreground app or a window you explicitly share. Stricter permission rules still apply. Superagent can skip Confirm only for your own typed or spoken requests in your private chat'
export const AUTONOMOUS_COMPUTER_CONTROL_STILL_ASKS = 'Push, publish, delete, spending, credentials, permission changes, goal completion, external writes and app updates still need your Confirm'

/** Owner switch for Autonomous computer control. Only usable while screen control is on. */
export function AutonomousComputerControlView({ state, busy, error, onChange }: {
  readonly state: ScreenControlState | undefined; readonly busy: boolean; readonly error?: string | undefined; readonly onChange: (autonomous: boolean) => void
}): ReactElement {
  const on = state?.autonomous === true, screenOn = state?.enabled === true
  const windows = isWindowsPlatform()
  const enabledStatus = windows
    ? 'On. Eligible steps run without a Confirm card. Keyboard and mouse actions still ask.'
    : 'On. Steps from your private requests run without a Confirm card'
  return <section className="screen-control" aria-label="Autonomous computer control">
    <div className="screen-control__row">
      <h3>Autonomous computer control</h3>
      <button type="button" className={`switch${on ? ' is-on' : ''}`} role="switch" aria-checked={on} aria-label={on ? 'Turn off autonomous computer control' : 'Turn on autonomous computer control'} disabled={busy || !screenOn} onClick={() => onChange(!on)} />
    </div>
    <p>{windows
      ? 'Eligible local native agents can capture the foreground or shared window and use accessible controls without asking each time. Physical keyboard and mouse actions always require your Confirm. Stricter permission rules still apply. Superagent can skip Confirm only for your own typed or spoken requests in your private chat.'
      : AUTONOMOUS_COMPUTER_CONTROL_NOTE}</p>
    <p>{AUTONOMOUS_COMPUTER_CONTROL_STILL_ASKS}</p>
    <p role="status">{state === undefined ? 'Unavailable in this runtime' : !screenOn ? 'Off. Turn on screen control in Safety first' : on ? enabledStatus : 'Off. Each step asks for Confirm'}</p>
    {error && <p role="alert" className="studio-error">{error}</p>}
  </section>
}

interface WindowChoice { readonly id: string; readonly app: string; readonly title: string }

function WindowsWindowPicker({ bridge }: { readonly bridge: LocalDaemonBridge }): ReactElement {
  const [choices, setChoices] = useState<WindowChoice[]>(), [selected, setSelected] = useState('')
  const [shared, setShared] = useState<{ app: string; expires: number }>(), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), generation = useRef(0)
  const [now, setNow] = useState(Date.now)
  const request = useCallback(async (value: string) => {
    const current = ++generation.current
    setBusy(true); setError('')
    try {
      const result = await bridge.call('superagent.computer_use', { window: value })
      if (current !== generation.current) return
      if (!isPlainObject(result) || result.ok !== true) throw new Error(isPlainObject(result) && typeof result.error === 'string' ? result.error : 'Window sharing is unavailable.')
      if (value === 'list') {
        if (!Array.isArray(result.windows)) throw new Error('Update the local runtime to choose a window.')
        setChoices(result.windows.flatMap(w => isPlainObject(w) && typeof w.app === 'string' && typeof w.id === 'string' && typeof w.title === 'string'
          ? [{ id: w.id, title: w.title, app: w.app }] : []))
      } else {
        const w = result.shared
        setShared(isPlainObject(w) && typeof w.app === 'string' && typeof w.expires === 'number' ? { app: w.app, expires: w.expires } : undefined)
        setChoices(undefined)
        setNow(Date.now())
      }
    } catch (e) {
      if (current === generation.current) { setChoices(undefined); setError(e instanceof Error ? e.message.slice(0, 220) : 'Could not change window sharing.') }
    } finally { if (current === generation.current) { setBusy(false); setSelected('') } }
  }, [bridge])
  useEffect(() => {
    void request('status')
    return () => { generation.current++ }
  }, [request])
  useEffect(() => {
    // Refocusing a native dropdown must not invalidate an in-flight choice.
    if (busy || choices) return
    const refresh = () => { void request('status') }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [busy, choices, request])
  useEffect(() => {
    if (!shared) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(600_000, shared.expires - Date.now())))
    return () => clearTimeout(timer)
  }, [shared])
  return <section className="screen-control" aria-label="Windows window sharing">
    <div className="screen-control__row">
      <h3>{shared ? (shared.expires > now ? 'Sharing ' + shared.app : 'Sharing expired') : 'Share one window'}</h3>
      {shared && <button className="btn" type="button" disabled={busy} onClick={() => void request('stop')}>Stop sharing</button>}
    </div>
    <p>{shared ? shared.expires > now
      ? 'Only this window is available until ' + new Date(shared.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '. Keep it open and restored. A title change requires a new selection.'
      : 'Choose a window again or stop sharing to return to foreground control.'
      : 'Share one window for 10 minutes. Agents can use accessible controls in the background. Each approved shortcut or mouse gesture brings this window to the foreground.'}</p>
    {choices && choices.length > 0 && <select aria-label="Window to share" className="screen-control__select" disabled={busy} value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Select a window</option>
      {choices.map(w => <option key={w.id} value={w.id}>{w.app} — {w.title}</option>)}
    </select>}
    {choices?.length === 0 && <p role="status">No eligible windows. Restore the app, then refresh.</p>}
    <div className="screen-control__row">
      <button type="button" className="btn" disabled={busy} onClick={() => void request('list')}>{choices ? 'Refresh windows' : 'Choose window'}</button>
      {choices && choices.length > 0 && <button type="button" className="btn btn--solid" disabled={!selected || busy} onClick={() => void request(selected)}>Share window</button>}
    </div>
    {error && <p role="alert" className="studio-error">{error}</p>}
  </section>
}

export function ScreenControlSetting({ bridge }: { readonly bridge: LocalDaemonBridge }): ReactElement {
  const { state, busy, error, change } = useScreenControl(bridge)
  return <><ScreenControlView state={state} busy={busy} error={error} onChange={enabled => change({ enabled })} />
    {isWindowsPlatform() && state?.enabled && state.available && <WindowsWindowPicker bridge={bridge} />}</>
}

export function AutonomousComputerControlSetting({ bridge }: { readonly bridge: LocalDaemonBridge }): ReactElement {
  const { state, busy, error, change } = useScreenControl(bridge)
  return <AutonomousComputerControlView state={state} busy={busy} error={error} onChange={autonomous => change({ autonomous })} />
}
