// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { afterEach, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { desktopDictation, transcribeDictation, voiceOptions } from '../src/desktop/main/voice.js'
import { matchingShortcuts } from '../src/desktop/renderer/Shortcuts.js'
import { audibleRange, cleanTranscript, dictate, insertionAt, preferencesKey, readVoicePreferences, recordAudio, recordingLimitMs, speechPcm, type VoicePreferences } from '../src/desktop/renderer/voiceInput.js'
import { VoiceSettings } from '../src/desktop/renderer/VoiceSettings.js'
import { expectMarkupContainsAll } from './support/desktopHarness.js'

const prefs: VoicePreferences = { engine: 'windows', language: 'en-US', microphone: '', dictionary: '', removeFillers: false, shortcut: 'auto' }
const signal = new AbortController().signal
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

afterEach(() => {
  for (const [key, descriptor] of [['navigator', originalNavigator], ['localStorage', originalStorage]] as const) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
})

function setNavigator(platform: string, userAgent: string): void {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform, userAgent } })
}

function setVoiceStorage(value: Record<string, unknown>): void {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key === preferencesKey ? JSON.stringify(value) : null } })
}

test('voice settings, shortcut and test appear without opening a microphone', () => {
  setNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
  setVoiceStorage({ engine: 'windows', wake: true, backgroundWake: true, windowsWakeOptIn: true, defaultsVersion: 2 })
  expect(readVoicePreferences()).toMatchObject({ engine: 'windows', wake: true, backgroundWake: true })
  const html = renderToStaticMarkup(<VoiceSettings />)
  expectMarkupContainsAll(html, ['Transcribe with', 'Words and corrections', 'Microphone', 'Test dictation', 'Off', 'I say', 'Write it as', 'Add row'])
  expect(html).not.toContain('<textarea')
  expect(html.match(/aria-label="Remove row /g)).toHaveLength(28)
  expect(html.match(/role="switch"/g)).toHaveLength(6)
  expectMarkupContainsAll(html, ['Let Artemis look at the screen when asked', 'Show captions in the floating panel'])
  expectMarkupContainsAll(html, ['Background wake', 'Artemis or Xerxes', 'Wake detection stays on this PC', 'Replies play aloud'])
  expect([...html.matchAll(/<h3[^>]*>([^<]*)/g)].map(m => m[1])).toEqual(['Live voice', 'Wake word', 'Dictation', 'Words and corrections'])
  expect(html).toContain('Live voice in Superagent')
  expect(html.indexOf('aria-label="Voice sections"')).toBeLessThan(html.indexOf('id="voice-heading-live"'))
  for (const section of ['live', 'wake', 'dictation', 'words']) {
    expect(html).toContain(`aria-controls="voice-heading-${section}"`)
    expect(html).toMatch(new RegExp(`<h3 id="voice-heading-${section}" tabindex="-1"`, 'i'))
  }
  expect(html).toContain('built-in corrections')
  expect(html).toContain('Example:')
  expect(html).not.toContain('value="TeeTime"')
  expect(matchingShortcuts('dictate')[0]?.items[0]?.label).toContain('Dictate')
  expect(matchingShortcuts('Ctrl+Shift+D')[0]?.items[0]?.label).toContain('Dictate')
})

test('Windows keeps local, Parakeet, provider and explicit wake choices separate and rejects old engines', () => {
  setNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
  setVoiceStorage({ engine: 'parakeet', wake: true, backgroundWake: true, windowsWakeOptIn: true, defaultsVersion: 2 })
  const saved = readVoicePreferences()
  expect(saved.engine).toBe('parakeet')
  expect(saved.wake).toBe(true)
  expect(saved.backgroundWake).toBe(true)
  const html = renderToStaticMarkup(<VoiceSettings />)
  expectMarkupContainsAll(html, ['On this PC · Windows Speech', 'On this device · Parakeet (English)', 'Configured provider', 'Microphone and Ctrl+Shift+D', 'Background wake'])
  expect(html).toContain('voice-heading-wake')
  expect(html).not.toContain('value="obsolete"')

  setVoiceStorage({ engine: 'obsolete', wake: true, backgroundWake: true, defaultsVersion: 2 })
  expect(readVoicePreferences()).toMatchObject({ engine: 'off', wake: false, backgroundWake: false })
  const stale = renderToStaticMarkup(<VoiceSettings />)
  expect(stale).toContain('Dictation and its shortcut are disabled.')
  expect(stale).not.toContain('id="voice-engine"')
  expect(stale).not.toContain('value="obsolete"')
  expect(stale).not.toContain('value="provider"')
})

test('personal spellings are literal, longest first, nonrecursive and word bounded', () => {
  const settings = { dictionary: 'easy=Easy\neasy dell=EasyDeL\nEasyDeL=wrong\nC++=C plus plus\nx.y=$1\nXerxes', removeFillers: true }
  expect(cleanTranscript('Um, test Easy Dell in C++ and x.y. Uh, xerxes!', settings)).toBe('test EasyDeL in C plus plus and $1. Xerxes!')
  expect(cleanTranscript('easyish C++17 xay summer', settings)).toBe('easyish C++17 xay summer')
  expect(cleanTranscript(' Um, test it ', prefs)).toBe('Um, test it')
})

test('dictation fits selections, punctuation, and multiline drafts', () => {
  for (const [args, out] of [[['one three', 3, 3, 'two'], ' two'], [['one three', 4, 4, 'two'], 'two '], [['one old.', 4, 7, 'new'], 'new'], [['run()', 4, 4, 'name'], 'name'], [['next\n', 5, 5, 'line'], 'line']] as const) {
    expect(insertionAt(args[0], args[1], args[2], args[3])).toBe(out)
  }
})

test('quiet clips are rejected and edges are trimmed with padding before local speech', () => {
  expect(recordingLimitMs).toBe(300000)
  const audio = new Float32Array(16000 * 3)
  expect(() => speechPcm(audibleRange(audio))).toThrow('No speech')
  audio.fill(2, 16000, 32000)
  const pcm = new Int16Array(speechPcm(audibleRange(audio)).buffer)
  expect(pcm.length).toBe(24000)
  expect(pcm[3999]).toBe(0)
  expect(pcm[4000]).toBe(32767)
  expect(pcm[20000]).toBe(0)
})

test('local recognition uses only Windows Speech and rejects unknown engines and bad payloads', async () => {
  const audio = { engine: 'windows', language: 'en-US', mediaType: 'audio/pcm', bytes: new Uint8Array([0, 1]) }, seen: unknown[] = []
  const local = {
    async check(...args: unknown[]) { seen.push(args); return true as const },
    async transcribe(...args: unknown[]) { seen.push(args); return 'local text' },
  }
  expect(await desktopDictation('check', audio, signal, {}, null, local)).toBe(true)
  expect(await desktopDictation('transcribe', audio, signal, {}, null, local)).toBe('local text')
  expect(seen).toEqual([['en-US', signal], [audio.bytes, 'en-US', signal]])
  for (const bad of [{ engine: 'other' }, { language: '--help' }, { mediaType: 'audio/webm' }, { bytes: new Uint8Array(1) }, { bytes: new Uint8Array(16000 * 2 * 302) }]) {
    await expect(desktopDictation('transcribe', { ...audio, ...bad }, signal, {}, null, local)).rejects.toThrow()
  }
  expect(seen).toHaveLength(2)
  await expect(desktopDictation('check', audio, signal, {})).rejects.toThrow('Windows Speech requires Windows')
  await expect(desktopDictation('check', { engine: 'provider' }, signal, {}, null, local)).rejects.toThrow('XERXES_DICTATION')
})

test('local failure never calls the configured provider, options expose only hostname and model', async () => {
  const env = { XERXES_DICTATION_API_KEY: 'test-only', XERXES_DICTATION_BASE_URL: 'https://test:example@transcriber.invalid/v1?query=no' }
  expect(voiceOptions(env)).toEqual({ host: 'transcriber.invalid', model: 'whisper-1' })
  await expect(desktopDictation('check', { engine: 'windows' }, signal, env, null, {
    async check() { throw new Error('speech unavailable') },
    async transcribe() { throw new Error('unexpected transcription') },
  })).rejects.toThrow('speech unavailable')
})

test('provider gets the selected language without dictionary or draft', async () => {
  const data = { ...prefs, language: 'nl-NL', bytes: new Uint8Array([1]), mediaType: 'audio/webm' }
  const text = await transcribeDictation(data, {
    providerName: 'fixture',
    async transcribe(req) { expect(req).toEqual({ language: 'nl', audio: { bytes: data.bytes, filename: 'dictation.webm', mediaType: data.mediaType } }); return { text: 'Hallo', backend: 'fixture', model: 'fixture' } },
  }, signal)
  expect(text).toBe('Hallo')
})

test('cancel pending preflight without opening the microphone or accepting stale responses', async () => {
  const controller = new AbortController(), calls: string[] = []
  await expect(dictate(prefs, controller.signal, () => {}, async (action, data) => {
    calls.push(action)
    if (action === 'check') { expect(data).toEqual({ engine: 'windows', language: 'en-US' }); controller.abort() }
    return true
  })).rejects.toThrow()
  expect(calls).toEqual(['check', 'cancel'])
})

test('cancellation stops the recorder and a late stop event cannot transcribe discarded audio', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
  let stops = 0
  class Recorder { static isTypeSupported() { return true }; state = 'inactive'; onstop: (() => void) | null = null; start() { this.state = 'recording' }; stop() { this.state = 'inactive'; stops++; queueMicrotask(() => this.onstop?.()) } }
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: Recorder })
  try {
    const controller = new AbortController()
    await expect(recordAudio({ getAudioTracks: () => [] } as unknown as MediaStream, controller.signal, () => controller.abort())).rejects.toThrow('cancelled')
    expect(stops).toBe(1)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'MediaRecorder', previous)
    else Reflect.deleteProperty(globalThis, 'MediaRecorder')
  }
})

test('synthetic recording releases the microphone before routing PCM or compressed audio', async () => {
  const prior = new Map<string, PropertyDescriptor | undefined>()
  const install = (k: string, value: unknown) => { prior.set(k, Object.getOwnPropertyDescriptor(globalThis, k)); Object.defineProperty(globalThis, k, { configurable: true, value }) }
  let live = false
  class Recorder {
    static isTypeSupported() { return true }; state = 'inactive'; onstop: (() => void) | null = null; ondataavailable: ((e: { data: Blob }) => void) | null = null
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; queueMicrotask(() => { this.ondataavailable?.({ data: new Blob([new Uint8Array([5, 6, 7])]) }); this.onstop?.() }) }
  }
  class Decoder { async decodeAudioData() { expect(live).toBe(false); return { getChannelData: () => new Float32Array(16000).fill(0.1) } } }
  try {
    install('MediaRecorder', Recorder); install('OfflineAudioContext', Decoder)
    install('navigator', { mediaDevices: { getUserMedia: async () => { live = true; return { getAudioTracks: () => [], getTracks: () => [{ stop: () => { live = false } }] } } } })
    for (const engine of ['parakeet', 'provider', 'windows'] as const) {
      const flow: string[] = []
      const text = await dictate({ ...prefs, engine, dictionary: 'easy dell=EasyDeL' }, signal, step => {
        if (typeof step === 'string') flow.push(step); else { flow.push('recording'); step.stop() }
      }, async (action, data) => {
        flow.push(action); expect(live).toBe(false); expect(data?.engine).toBe(engine)
        if (action === 'check') return true
        expect(data?.mediaType).toBe(engine === 'provider' ? 'audio/webm;codecs=opus' : 'audio/pcm')
        expect(data?.bytes).toHaveLength(engine === 'provider' ? 3 : 32000)
        return 'test easy dell'
      })
      expect(text).toBe('test EasyDeL')
      expect(flow).toEqual(['preparing', 'check', 'opening', 'recording', 'transcribing', 'transcribe'])
    }
  } finally {
    for (const [k, d] of prior) if (d) Object.defineProperty(globalThis, k, d); else Reflect.deleteProperty(globalThis, k)
  }
})

test('Windows Speech checks the selected language on every request and propagates errors', async () => {
  const calls: unknown[] = []
  const windows = {
    async check(language: unknown) {
      calls.push(language)
      if (language === 'fr-FR') throw new Error('Language unavailable')
      return true as const
    },
    async transcribe() { throw new Error('unexpected transcription') },
  }
  const check = (language: string) => desktopDictation('check', { engine: 'windows', language }, signal, {}, null, windows)
  expect(await check('en-US')).toBe(true)
  await expect(check('fr-FR')).rejects.toThrow('Language unavailable')
  expect(await check('en-US')).toBe(true)
  expect(calls).toEqual(['en-US', 'fr-FR', 'en-US'])
})
