// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { VoiceSettings } from '../src/desktop/renderer/VoiceSettings.js'
import { listenForWake } from '../src/desktop/renderer/wakeWord.js'
import { wakeMatches, wakeWordIn, type WakeName, type WakeWord } from '../src/desktop/wake.js'

function withNavigator(platform: string, userAgent: string, run: () => void): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform, userAgent } })
  try { run() } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
}

test('the heard wake word is reported only when that name is listened for', () => {
  expect(wakeWordIn('Hey Artemis')).toBe('Artemis')
  expect(wakeWordIn('hey, art miss!', 'both')).toBe('Artemis')
  expect(wakeWordIn('Xerxes.', 'both')).toBe('Xerxes')
  expect(wakeWordIn('Hey, XERXES!', 'Xerxes')).toBe('Xerxes')
  expect(wakeWordIn('Hey Xerxes', 'Artemis')).toBeUndefined()
  expect(wakeWordIn('Hey Artemis', 'Xerxes')).toBeUndefined()
  for (const words of ['hey Artemis approve', 'Ask Xerxes', '']) expect(wakeWordIn(words, 'both')).toBeUndefined()
  for (const words of ['Artemis', 'Hey Xerxes', 'Ask Xerxes']) {
    for (const name of ['Artemis', 'Xerxes', 'both'] as const) expect(wakeMatches(words, name)).toBe(wakeWordIn(words, name) !== undefined)
  }
})

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const speech = new Float32Array(9600).fill(0.08), quiet = new Float32Array(9600)
async function heardBy(name: WakeName, words: string): Promise<WakeWord[]> {
  const frames: Array<(pcm: Float32Array) => void> = [], heard: WakeWord[] = []
  const wake = listenForWake({ async open() { return { sampleRate: 16000, close() {}, onFrame(fn) { frames.push(fn) } } } },
    async () => words, word => { heard.push(word) }, () => { throw Error('unexpected error') }, undefined, name)
  wake.enable(true); await tick()
  frames.at(-1)!(speech); frames.at(-1)!(quiet); await tick()
  wake.enable(false)
  return heard
}

test('the wake listener hands the heard name to activation', async () => {
  expect(await heardBy('both', 'Hey, Xerxes!')).toEqual(['Xerxes'])
  expect(await heardBy('both', 'Hey Artemis')).toEqual(['Artemis'])
  expect(await heardBy('Xerxes', 'Xerxes')).toEqual(['Xerxes'])
  expect(await heardBy('Artemis', 'Hey Xerxes')).toEqual([])
})

test('Windows exposes wake word settings with PC-specific privacy guidance', () => {
  withNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', () => {
    const html = renderToStaticMarkup(<VoiceSettings />)
    expect(html).toContain('voice-heading-wake')
    expect(html).toContain('Background wake')
    expect(html).toContain('Wake detection stays on this PC')
    expect(html).toContain('Replies use your default Windows voice when available.')
    expect(html).toContain('“Hey Artemis”, “Hey Xerxes”, or both')
    expect(html).toMatch(/id="voice-wake"[^>]+aria-checked="false"/)
    expect(html).toMatch(/id="voice-background"[^>]+aria-checked="false"/)
  })
})
