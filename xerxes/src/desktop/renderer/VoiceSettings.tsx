// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { useCallback, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Icon } from './Icon.js'
import { WakeStatus } from './LiveVoice.js'
import { SHORTCUTS, type ShortcutState } from '../artemis.js'
import { defaultNames, dictionaryText, wordLimit, wordRows, type WordRow } from './speechText.js'
import type { SpeechModelState } from '../main/speechModel.js'
import { desktopError } from './desktopRpc.js'
import { Dictation, voiceHint, type VoicePhase } from './Dictation.js'
import { isWindowsPlatform } from './platform.js'
import { preferencesKey, readVoicePreferences, saveVoicePreferences, voiceChange, type VoicePreferences } from './voiceInput.js'

const languages: Record<string, string> = {
  'en-US': 'English (US)', 'en-GB': 'English (UK)', 'en-AU': 'English (Australia)', 'ar-SA': 'Arabic', 'zh-CN': 'Chinese (Mandarin)', 'nl-NL': 'Dutch', 'fr-FR': 'French',
  'de-DE': 'German', 'hi-IN': 'Hindi', 'it-IT': 'Italian', 'ja-JP': 'Japanese', 'ko-KR': 'Korean', 'fa-IR': 'Persian', 'pt-BR': 'Portuguese (Brazil)', 'ru-RU': 'Russian',
  'es-ES': 'Spanish', 'es-MX': 'Spanish (Mexico)', 'sv-SE': 'Swedish', 'tr-TR': 'Turkish',
}
const FieldRow = ({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }): ReactElement =>
  <div className="row settings-row-control"><div className="row__main"><label className="row__t" htmlFor={id}>{title}</label>{hint && <p className="row__s">{hint}</p>}</div>{children}</div>

function Toggle({ id, on, disabled, change }: { id: string; on: boolean; disabled?: boolean; change: (on: boolean) => void }) {
  return <button id={id} type="button" className={`switch${on ? ' is-on' : ''}`} role="switch" aria-checked={on} disabled={disabled} onClick={() => change(!on)} />
}

const sections = { live: 'Live voice', wake: 'Wake word', dictation: 'Dictation', words: 'Words and corrections' } as const

interface WindowsVoiceOptions {
  readonly recognition: boolean
  readonly synthesis: boolean
  readonly cultures: readonly string[]
  readonly voices: readonly string[]
  readonly error?: string
}

function windowsVoiceOptions(value: unknown): WindowsVoiceOptions | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.recognition !== 'boolean' || typeof row.synthesis !== 'boolean' || !Array.isArray(row.cultures) || !Array.isArray(row.voices)) return null
  return {
    recognition: row.recognition, synthesis: row.synthesis,
    cultures: row.cultures.filter((culture): culture is string => typeof culture === 'string'),
    voices: row.voices.filter((voice): voice is string => typeof voice === 'string'),
    ...(typeof row.error === 'string' ? { error: row.error } : {}),
  }
}

function Section({ name, hint, children }: { name: keyof typeof sections; hint: string; children: ReactNode }) {
  const id = `voice-heading-${name}`
  return <section aria-labelledby={id}><h3 id={id} tabIndex={-1}>{sections[name]}</h3><p className="voice-help">{hint}</p>{children}</section>
}

type ModelAction = 'state' | 'download' | 'cancel' | 'remove'
const megabytes = (bytes: number): string => Math.round(bytes / 1e6).toLocaleString('en-US')

export function SpeechModelRow({ state, onAction }: { state: SpeechModelState | null; onAction: (action: ModelAction) => void }): ReactElement {
  const hint = !state ? 'Checking…'
    : state.phase === 'ready' ? `Downloaded · ${megabytes(state.total)} MB`
    : state.phase === 'downloading' ? `Downloading ${megabytes(state.received)} of ${megabytes(state.total)} MB`
    : state.phase === 'error' ? state.message
    : `Download ${megabytes(state.total)} MB once from Hugging Face. It then works offline.`
  const [action, label]: [ModelAction, string] = state?.phase === 'ready' ? ['remove', 'Remove']
    : state?.phase === 'downloading' ? ['cancel', 'Cancel'] : ['download', state?.phase === 'error' ? 'Try again' : 'Download']
  return <div className="row settings-row-control">
    <div className="row__main"><div className="row__t">Speech model</div><p className="row__s" role={state?.phase === 'error' ? 'alert' : undefined}>{hint}</p></div>
    {state && <button type="button" className="btn" aria-label={`${label} speech model`} onClick={() => onAction(action)}>{label}</button>}
  </div>
}

function WordTable({ dictionary, save }: { dictionary: string; save: (text: string) => void }) {
  const [rows, setRows] = useState(() => wordRows(dictionary))
  const [page, setPage] = useState(0)
  const start = Math.min(page, Math.max(0, Math.ceil(rows.length / wordLimit) - 1)) * wordLimit
  const addTarget = useRef<HTMLInputElement>(null)
  const change = (next: WordRow[]) => { setRows(next); save(dictionaryText(next)) }
  function edit(index: number, patch: Partial<WordRow>) {
    change(rows.map((row, i) => i === index ? { ...row, ...patch } : row))
  }
  return <div className="voice-words settings-group">
    <table aria-label="Words and corrections">
      <thead><tr><th scope="col">I say</th><th scope="col">Write it as</th><th aria-label="Remove" /></tr></thead>
      <tbody>{rows.slice(start, start + wordLimit).map((row, offset) => {
        const i = start + offset
        return <tr key={i}>
          <td><input ref={i === rows.length - 1 ? addTarget : null} aria-label={`I say ${i + 1}`} spellCheck={false} value={row.heard} onChange={e => edit(i, { heard: e.target.value.replaceAll('=', '') })} /></td>
          <td><input aria-label={`Write it as ${i + 1}`} spellCheck={false} value={row.written} onChange={e => edit(i, { written: e.target.value })} /></td>
          <td><button type="button" aria-label={`Remove row ${i + 1}`} title="Remove row" onClick={() => change(rows.filter((_, n) => n !== i))}><Icon name="close" size={15} /></button></td>
        </tr>
      })}</tbody>
    </table>
    <div className="voice-choice">
      <button type="button" className="btn" disabled={rows.length >= wordLimit} onClick={() => {
        setRows([...rows, { heard: '', written: '' }]); requestAnimationFrame(() => addTarget.current?.focus())
      }}><Icon name="plus" size={14} /> Add row</button>
      {rows.length > wordLimit ? <span>Imported {rows.length} rows · <button className="btn" type="button" onClick={() => setPage(start ? page - 1 : page + 1)}>{start ? 'Previous' : 'More rows'}</button></span>
        : <span>{rows.length} / {wordLimit}</span>}
    </div>
  </div>
}

function ArtemisShortcut(): ReactElement | null {
  const [binding, setBinding] = useState<ShortcutState>(), [saving, setSaving] = useState(false)
  const read = useCallback(async (key?: string) => {
    const { voice, onArtemis } = window.xerxes
    if (!voice || !onArtemis) return
    setSaving(true)
    try {
      const result = await voice('artemis-shortcut', key === undefined ? {} : { key })
      if (!result || typeof result !== 'object' || !('active' in result) || typeof result.active !== 'string') throw new Error('Shortcut unavailable')
      setBinding({ active: result.active, ...('error' in result && typeof result.error === 'string' ? { error: result.error } : {}) })
    } catch (error) { setBinding(old => ({ active: old?.active ?? 'off', error: desktopError(error) })) }
    finally { setSaving(false) }
  }, [])
  useEffect(() => { void read() }, [read])
  if (!binding) return null
  return <div className="rowlist settings-group">
    <FieldRow id="artemis-shortcut" title="Ask Artemis from any app" hint={binding.error ?? 'Or use File → Ask Artemis. The shortcut opens a text box, not the microphone.'}>
      <select id="artemis-shortcut" value={binding.active} disabled={saving} onChange={event => void read(event.target.value)}>
        {SHORTCUTS.map(key => <option value={key} key={key}>{key === 'off' ? 'Off' : key.replace('CmdOrCtrl', 'Ctrl').replaceAll('+', ' + ')}</option>)}
      </select>
    </FieldRow>
  </div>
}

export function VoiceSettings(): ReactElement {
  const windows = isWindowsPlatform()
  const wakeStatus = useContext(WakeStatus)
  const lastEngine = useRef<VoicePreferences['engine']>(windows ? 'windows' : 'provider')
  const [prefs, setPrefs] = useState(readVoicePreferences), [options, setOptions] = useState<{ parakeet: boolean; host: string; model: string; windows?: WindowsVoiceOptions } | null>(null)
  const [model, setModel] = useState<SpeechModelState | null>(null)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]), [preview, setPreview] = useState(''), [failed, setFailed] = useState(false), [phase, setPhase] = useState<VoicePhase>('idle')
  const recording = phase === 'recording' || phase === 'live', windowsEngine = prefs.engine === 'windows'
  const off = prefs.engine === 'off', parakeet = prefs.engine === 'parakeet'
  const wakeAvailable = windows && options?.windows?.recognition === true
  const update = (patch: Partial<VoicePreferences>) => { const next = { ...readVoicePreferences(), ...patch }; try { saveVoicePreferences(next); setPrefs(next); setFailed(false); setPreview('') } catch { setFailed(true) } }
  useEffect(() => {
    const refresh = (event: Event) => {
      if (!(event instanceof StorageEvent) || !event.key || event.key === preferencesKey) setPrefs(readVoicePreferences())
    }
    window.addEventListener('storage', refresh); window.addEventListener(voiceChange, refresh)
    return () => { window.removeEventListener('storage', refresh); window.removeEventListener(voiceChange, refresh) }
  }, [])
  useEffect(() => {
    let active = true
    void window.xerxes.voice?.('options').then(r => {
      if (!active || !r || typeof r !== 'object' || !('host' in r) || !('model' in r)) return
      const installed = 'windows' in r ? windowsVoiceOptions(r.windows) : null
      setOptions({
        parakeet: 'parakeet' in r && r.parakeet === true, host: String(r.host), model: String(r.model),
        ...(installed ? { windows: installed } : {}),
      })
    }).catch(() => { if (active) setOptions({ parakeet: false, host: '', model: '' }) })
    return () => { active = false }
  }, [])
  const modelAction = useCallback((action: ModelAction) => {
    void window.xerxes.voice?.(`model-${action}`).then(r => setModel(r as SpeechModelState)).catch(error => setModel({ phase: 'error', total: 0, message: desktopError(error) }))
  }, [])
  useEffect(() => { if (parakeet && options?.parakeet !== false) modelAction('state') }, [parakeet, options, modelAction])
  useEffect(() => {
    if (!parakeet || options?.parakeet === false || model?.phase !== 'downloading') return
    const timer = setTimeout(() => modelAction('state'), 700)
    return () => clearTimeout(timer)
  }, [parakeet, options, model, modelAction])
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media || off) return
    let active = true
    const refresh = () => { void media.enumerateDevices().then(all => { if (active) setDevices(all.filter(i => i.kind === 'audioinput' && i.deviceId && i.deviceId !== 'default')) }).catch(() => {}) }
    refresh(); media.addEventListener('devicechange', refresh)
    return () => { active = false; media.removeEventListener('devicechange', refresh) }
  }, [off, recording])
  const engineHint = off ? 'Dictation and its shortcut are disabled.'
    : windowsEngine ? (options?.windows?.error ?? (options && options.windows?.recognition === false ? 'Install a speech recognition language in Windows Settings → Time & language → Speech, then restart Xerxes.' : 'Audio stays on this PC. Windows recognizes the recording after you stop.'))
    : parakeet ? (options && !options.parakeet ? 'This build does not include the Parakeet speech engine.' : 'English only. See live text as you speak. Audio stays on this device.')
    : options?.host ? 'Recordings go to ' + options.host + ' after you stop. Model · ' + options.model
    : 'Set XERXES_DICTATION_BASE_URL and XERXES_DICTATION_API_KEY in the desktop environment and relaunch.'
  return <div className="voice-settings">
    <nav className="voice-jumps" aria-label="Voice sections">
      {Object.entries(sections).filter(([name]) => windows || name !== 'wake').map(([name, title]) => <button key={name} type="button" aria-controls={`voice-heading-${name}`} onClick={() => {
        const heading = document.getElementById(`voice-heading-${name}`)
        heading?.focus({ preventScroll: true })
        heading?.scrollIntoView({ block: 'start' })
      }}>{title}</button>)}
    </nav>
    <Section name="live" hint="Choose Live voice in Superagent to start a call. Replies use your default Windows voice when available.">
      <ArtemisShortcut />
      {windows && options?.windows && <div className="row"><div className="row__main"><div className="row__t">Windows Speech voices</div><p className="row__s" role="status">{options.windows.synthesis
        ? `${options.windows.voices.length} installed. Live replies use the Windows default.`
        : options.windows.error ?? 'No installed voice. Install a speech language with voice support in Windows Settings → Time & language → Speech.'}</p></div></div>}
    </Section>
    {windows && <Section name="wake" hint={`Say the name on its own, with or without “Hey”. Wake detection stays on this PC.`}>
      <div className="rowlist settings-group">
      <FieldRow id="voice-wake" title="Listen for a wake word" hint={wakeStatus === 'Storage error' ? 'Mute could not be saved. Wake is paused until you quit. Turn it off here before restarting.' : wakeStatus === 'Mic error' ? 'Allow microphone access in Settings → Privacy & security → Microphone. Background wake requires Windows to report access as granted.' : wakeStatus === 'Headset only' ? 'Paused so your Bluetooth headphones keep full audio quality. Connect another microphone to resume.' : 'While Xerxes is in front, unless you enable background wake.'}>
        <div className="voice-wake-control"><span role="status">{options && !wakeAvailable ? 'Install Windows Speech' : !prefs.wake ? 'Off' : wakeStatus}</span>
          <Toggle id="voice-wake" on={!!prefs.wake} disabled={!prefs.wake && !wakeAvailable} change={wake => update(wake ? { wake } : { wake, backgroundWake: false })} /></div>
      </FieldRow>
      <FieldRow id="voice-name" title="Wake name" hint="Choose “Hey Artemis”, “Hey Xerxes”, or both. Replies use the same voice as live calls.">
        <select id="voice-name" value={prefs.wakeName} onChange={event => {
          const wakeName = event.target.value
          if (wakeName === 'Artemis' || wakeName === 'Xerxes' || wakeName === 'both') update({ wakeName })
        }}><option>Artemis</option><option>Xerxes</option><option value="both">Artemis or Xerxes</option></select>
      </FieldRow>
      <FieldRow id="voice-background" title="Background wake" hint="Keep the mic listening while Xerxes is hidden or you use other apps. After wake, speech is transcribed locally and sent as text to your configured Superagent. Replies play aloud.">
        <Toggle id="voice-background" on={!!prefs.backgroundWake} disabled={!prefs.backgroundWake && (!prefs.wake || !wakeAvailable)} change={backgroundWake => update({ backgroundWake })} />
      </FieldRow>
      <FieldRow id="voice-screen" title="Let Artemis look at the screen when asked" hint={`Ask to describe a window, region or display. Choose and review one screenshot before sharing it with the selected Superagent model.`}>
        <Toggle id="voice-screen" on={!!prefs.screenLook} change={screenLook => update({ screenLook })} />
      </FieldRow>
      <FieldRow id="voice-captions" title="Show captions in the floating panel" hint="During background wake, show what you said, the reply and what Artemis is doing next to the orb.">
        <Toggle id="voice-captions" on={!!prefs.overlayCaptions} change={overlayCaptions => update({ overlayCaptions })} />
      </FieldRow>
      </div>
      <p className="voice-help">Wait for the orb before speaking. Say “Hang up” to end, or “Mute” to turn wake off. Calls end after 20 seconds of quiet. Locking or sleeping pauses wake.</p>
    </Section>}
    <Section name="dictation" hint="Turn speech into text in the composer without starting a call.">
    <div className="rowlist settings-group">
      <FieldRow id="voice-enabled" title="Enable dictation" {...(off ? { hint: engineHint } : {})}><Toggle id="voice-enabled" on={!off} change={enabled => {
        if (!enabled) lastEngine.current = prefs.engine
        update({ engine: enabled ? lastEngine.current : 'off' })
      }} /></FieldRow>
      {!off && <>
        <FieldRow id="voice-engine" title="Transcribe with" hint={engineHint}><select id="voice-engine" value={prefs.engine} onChange={e => {
          const engine = e.target.value
          if (engine === 'windows' || engine === 'provider' || engine === 'parakeet') update({ engine })
        }}>{windows && <option value="windows">On this PC · Windows Speech</option>}{(options?.parakeet || parakeet) && <option value="parakeet">On this device · Parakeet (English)</option>}<option value="provider">Configured provider</option></select></FieldRow>
        {parakeet ? options?.parakeet !== false && <SpeechModelRow state={model} onAction={modelAction} />
          : <div className="row settings-row-control"><label className="row__t" htmlFor="voice-language">Language</label><select id="voice-language" value={prefs.language} onChange={e => update({ language: e.target.value })}><option value="">{windowsEngine ? 'Windows speech language' : 'Detect automatically'}</option>{Object.entries(languages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></div>}
        <FieldRow id="voice-mic" title="Microphone" {...(!devices.length ? { hint: 'Allow microphone access during a test to list inputs.' } : {})}><select id="voice-mic" value={prefs.microphone} onChange={e => update({ microphone: e.target.value })}><option value="">System default</option>{prefs.microphone && !devices.some(i => i.deviceId === prefs.microphone) && <option value={prefs.microphone}>Selected input unavailable</option>}{devices.map((i, idx) => <option value={i.deviceId} key={i.deviceId}>{i.label || 'Microphone ' + (idx + 1)}</option>)}</select></FieldRow>
        <div className="row settings-row-control voice-test"><div className="row__main"><div className="row__t">Test dictation</div><p className="row__s" role="status">{preview || voiceHint(phase) || 'See the result here without changing your chat.'}</p></div><Dictation control={null} onPreview={setPreview} onText={t => { setPreview(t); return '' }} onPhase={setPhase} /></div>
        <FieldRow id="voice-shortcut" title="Microphone and Ctrl+Shift+D" hint="Done inserts at the cursor. Esc discards. Send transcribes and submits."><select id="voice-shortcut" value={prefs.shortcut} onChange={e => update({ shortcut: e.target.value as VoicePreferences['shortcut'] })}><option value="auto">Tap or hold</option><option value="hold">Hold to talk</option><option value="toggle">Tap to toggle</option></select></FieldRow>
      </>}
      <FieldRow id="voice-fillers" title="Remove fillers like “um” and “uh”"><Toggle id="voice-fillers" on={prefs.removeFillers} change={removeFillers => update({ removeFillers })} /></FieldRow>
    </div>
    </Section>
    <Section name="words" hint={`${prefs.dictionary === defaultNames ? 'These built-in corrections apply' : 'Corrections apply'} to dictation and live voice. Leave “Write it as” blank to keep your spelling. Example: “tea time” → “TeeTime”.`}>
      <WordTable dictionary={prefs.dictionary} save={dictionary => update({ dictionary, rules: '' })} />
    </Section>
    {failed && <p role="alert">Couldn’t save your voice preferences on this device.</p>}
  </div>
}
