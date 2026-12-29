// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { checkForAppUpdate, compareVersions, RELEASES_PAGE } from '../src/desktop/main/appUpdate.js'
import { AppUpdatePrompt } from '../src/desktop/renderer/AppUpdatePrompt.js'
import { appUpdateView } from '../src/desktop/renderer/store.js'
import { expectMarkupContainsAll } from './support/desktopHarness.js'
const release = { tag_name: 'v0.6.7', body: 'Windows update', html_url: 'https://github.com/untrusted/releases', assets: [] }
const options = { currentVersion: '0.6.6', platform: 'win32', arch: 'x64' }

test('versions compare numerically, and a prerelease sorts before its release', () => {
  expect(compareVersions('0.6.10', '0.6.9')).toBeGreaterThan(0)
  expect(compareVersions('v0.7.0', '0.6.99')).toBeGreaterThan(0)
  expect(compareVersions('0.6.6', '0.6.6')).toBe(0)
  expect(compareVersions('0.7.0-rc.1', '0.7.0')).toBeLessThan(0)
})

test('checks only the Windows fork and constructs its own release page URL', async () => {
  const calls: string[] = []
  const result = await checkForAppUpdate({ ...options, fetch: async (url, init) => {
    calls.push(url)
    expect(init?.redirect).toBe('error')
    return Response.json(release)
  } })
  expect(calls).toEqual(['https://api.github.com/repos/moamkh/Xerxes-Agents/releases/latest'])
  expect(RELEASES_PAGE).toBe('https://github.com/moamkh/Xerxes-Agents/releases')
  expect(result).toMatchObject({ kind: 'available', release: { version: '0.6.7', notes: 'Windows update', pageUrl: RELEASES_PAGE + '/tag/v0.6.7' } })
})

test('no published releases is a no-op, but access failures surface', async () => {
  const status = (code: number) => async () => new Response(null, { status: code })
  expect(await checkForAppUpdate({ ...options, fetch: status(404) })).toEqual({ kind: 'current', version: '0.6.6' })
  await expect(checkForAppUpdate({ ...options, fetch: status(403) })).rejects.toThrow('GitHub answered 403')
})

test('rejects upstream or alternate repositories and unsupported hosts before any request', async () => {
  let called = false
  const fetch = async () => { called = true; return Response.json(release) }
  for (const repository of ['erfanzar/Xerxes-Agents', 'someone/Xerxes-Agents', 'moamkh/Xerxes-Agents/../other']) {
    await expect(checkForAppUpdate({ ...options, repository, fetch })).rejects.toThrow('only from moamkh/Xerxes-Agents')
  }
  await expect(checkForAppUpdate({ ...options, platform: 'linux', fetch })).rejects.toThrow('Windows edition')
  expect(called).toBe(false)
})

test('the prompt asks before installing and falls back to the release page when it cannot', () => {
  const asked = renderToStaticMarkup(createElement(AppUpdatePrompt, { update: appUpdateView({ phase: 'available', installable: true, release: { version: '0.6.7', notes: '- Faster agents', pageUrl: 'https://github.com/x' } }) }))
  expectMarkupContainsAll(asked, ['Xerxes Agents 0.6.7 is available', 'It installs in the background, then restarts the app', 'Install and restart', 'Skip this version', 'Faster agents'])
  expect(asked).not.toContain('aria-modal')
  const blocked = renderToStaticMarkup(createElement(AppUpdatePrompt, { update: appUpdateView({ phase: 'available', installable: false, reason: 'This is a development build; update it from source.', release: { version: '0.6.7' } }) }))
  expect(blocked).not.toContain('Install and restart'); expect(blocked).toContain('Open release page')
  const downloading = renderToStaticMarkup(createElement(AppUpdatePrompt, { update: appUpdateView({ phase: 'downloading', received: 52_428_800, total: 104_857_600, release: { version: '0.6.7' } }) }))
  expect(downloading).toContain('50%'); expect(downloading).not.toContain('Later')
  expect(appUpdateView({ phase: 'idle' })).toBeNull()
})

test('an explicit check that finds nothing newer says so instead of showing nothing', () => {
  const view = appUpdateView({ phase: 'current', version: '0.6.14' })
  expect(view).toMatchObject({ phase: 'current', version: '0.6.14' })
  const shown = renderToStaticMarkup(createElement(AppUpdatePrompt, { update: view }))
  expectMarkupContainsAll(shown, ['<strong>Xerxes Agents 0.6.14 is up to date</strong>', '>OK<'])
  expect(shown).not.toContain('Install and restart')
  expect(renderToStaticMarkup(createElement(AppUpdatePrompt, { update: { phase: 'current' } }))).toContain('<strong>Xerxes Agents is up to date</strong>')
})
