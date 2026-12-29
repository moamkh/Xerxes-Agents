// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'

import { PromptSection, PromptTemplate, agentsSubdirFor, coerceImage, downloadImage, serializeImage, xerxesSubdirFor } from '../src/index.js'

test('prompt templates preserve canonical ordering while rendering only populated sections', () => {
  expect(new PromptTemplate().render({ [PromptSection.SYSTEM]: 'Be concise.', [PromptSection.RULES]: 'Use tools safely.', [PromptSection.PROMPT]: 'Inspect this file.' }))
    .toBe('SYSTEM:\nBe concise.\n\nRULES:\nUse tools safely.\n\nPROMPT:\nInspect this file.')
  expect(new PromptTemplate({ sectionOrder: [PromptSection.PROMPT] }).render({ [PromptSection.PROMPT]: 'hello' })).toBe('PROMPT:\nhello')
})

test('core path helpers retain explicit home/environment routing without creating paths', () => {
  const home = resolve('/tmp/xerxes-home'), agents = resolve('/tmp/home')
  expect(xerxesSubdirFor({ XERXES_HOME: home }, 'sessions', 'one.json')).toBe(join(home, 'sessions', 'one.json'))
  expect(agentsSubdirFor(agents, 'skills', 'demo')).toBe(join(agents, '.agents', 'skills', 'demo'))
})

test('multimodal helpers serialize binary images and bound HTTP downloads', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const encoded = serializeImage({ bytes: png, mediaType: 'image/png' }, { addFormatPrefix: true })
  expect(encoded).toStartWith('data:image/png;base64,'); expect(coerceImage(encoded)).toEqual({ bytes: png, mediaType: 'image/png' })
  const fetchImplementation = async () => new Response(png, { headers: { 'content-type': 'image/png' } })
  expect(await downloadImage('https://example.test/image', { fetchImplementation })).toEqual({ bytes: png, mediaType: 'image/png' })
  await expect(downloadImage('https://example.test/large', { maxBytes: 4, fetchImplementation })).rejects.toThrow('Image exceeds maximum size')
})
