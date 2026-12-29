// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ProfileSnapshot } from '../src/client/personalization.js'
import { PersonalizationImport } from '../src/desktop/renderer/PersonalizationImport.js'
import { finalPathSegment, isMacPlatform, isWindowsPlatform, shortcutKeys } from '../src/desktop/renderer/platform.js'
import { RailFiles } from '../src/desktop/renderer/RailLists.js'
import { localMachineLabel } from '../src/desktop/renderer/runModeView.js'
import { ScreenControlView } from '../src/desktop/renderer/ScreenControlSetting.js'
import { providerRowState } from '../src/desktop/renderer/store.js'
import { THIS_MAC, hostDisplayName } from '../src/desktop/renderer/workspaceGroups.js'

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalProcessPlatform = Object.getOwnPropertyDescriptor(process, 'platform')

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
  else Reflect.deleteProperty(globalThis, 'navigator')
  if (originalProcessPlatform) Object.defineProperty(process, 'platform', originalProcessPlatform)
})

function setNavigator(platform: string, userAgent: string, uaDataPlatform?: string): void {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    platform, userAgent, ...(uaDataPlatform === undefined ? {} : { userAgentData: { platform: uaDataPlatform } }),
  } })
}

function setProcessPlatform(platform: string): void {
  Object.defineProperty(process, 'platform', { configurable: true, value: platform })
}

describe('adaptive desktop platform', () => {
  test('uses one OS source in priority order and falls back for SSR or a generic UA', () => {
    setProcessPlatform('win32')
    setNavigator('Win32', 'Mozilla/5.0 (Macintosh)', 'macOS')
    expect(isMacPlatform()).toBe(true)
    expect(isWindowsPlatform()).toBe(false)

    setNavigator('Win32', 'Mozilla/5.0 (Macintosh)')
    expect(isMacPlatform()).toBe(false)
    expect(isWindowsPlatform()).toBe(true)

    setNavigator('', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(isMacPlatform()).toBe(true)

    setNavigator('', 'Bun/1.3.12')
    expect(isWindowsPlatform()).toBe(true)
    expect(localMachineLabel(true)).toBe('This computer')

    Reflect.deleteProperty(globalThis, 'navigator')
    setProcessPlatform('darwin')
    expect(isMacPlatform()).toBe(true)
    expect(localMachineLabel()).toBe('this Mac')

    setNavigator('Linux x86_64', 'Bun/1.3.12')
    setProcessPlatform('win32')
    expect(isMacPlatform()).toBe(false)
    expect(isWindowsPlatform()).toBe(false)
  })

  test('translates only the historical local host identity for display', () => {
    setNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    expect(hostDisplayName(THIS_MAC)).toBe('This computer')
    expect(hostDisplayName('devbox')).toBe('devbox')

    setNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    expect(THIS_MAC).toBe('This Mac')
    expect(hostDisplayName(THIS_MAC)).toBe('This Mac')
    expect(hostDisplayName('devbox')).toBe('devbox')
  })

  test('displays final segments for Windows, UNC and mac paths without changing the path', () => {
    expect(finalPathSegment('C:\\work\\project\\src\\')).toBe('src')
    expect(finalPathSegment('C:\\')).toBe('C:')
    expect(finalPathSegment('\\\\server\\share\\project\\')).toBe('project')
    expect(finalPathSegment('C:/work/project/mixed\\separators\\')).toBe('separators')
    expect(finalPathSegment('/Users/alice/project/')).toBe('project')
    expect(finalPathSegment('/System/Library')).toBe('Library')

    const windowsPath = 'C:\\work\\project\\src\\App.tsx', macPath = '/Users/alice/project/lib/util.ts'
    const html = renderToStaticMarkup(<RailFiles files={[
      { path: windowsPath, adds: 1, dels: 0, isNew: false },
      { path: macPath, adds: 0, dels: 1, isNew: false },
    ] as never} onOpen={() => {}} />)
    expect(html).toContain('>src/</span>App.tsx')
    expect(html).toContain('>lib/</span>util.ts')
    expect(html).toContain(`title="${windowsPath}`)
    expect(html).toContain(`title="${macPath}`)
  })

  test('keeps Mac glyphs and emits clean Windows combinations', () => {
    expect(shortcutKeys('⌃⇧↵', true)).toBe('⌃⇧↵')
    expect(shortcutKeys('⌘⇧D', false)).toBe('Ctrl+Shift+D')
    expect(shortcutKeys('⌥⌘N', false)).toBe('Ctrl+Alt+N')
    expect(shortcutKeys('⌃⇧↵', false)).toBe('Ctrl+Shift+Enter')
    expect(shortcutKeys('⇧⌥F', false)).toBe('Shift+Alt+F')
    expect(shortcutKeys('⏎', false)).toBe('Enter')
    expect(shortcutKeys('⌘⌃K', false)).toBe('Ctrl+K')
  })

  test('uses computer labels for Windows provider rows and personalization', () => {
    setNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    const frame = { storageScope: 'ssh:devbox:', providerRelay: { bound: true, live: true, profile: 'codex', requests: 1, inFlight: 0 } }
    const row = { name: 'codex', active: false, signsIn: true }
    expect(providerRowState(frame, row)).toMatchObject({ chip: 'via this computer', status: 'in use' })
    expect(providerRowState({ ...frame, providerRelay: { ...frame.providerRelay, live: false } }, row)).toMatchObject({ chip: 'Computer not connected' })
    expect(providerRowState({ ...frame, providerRelay: null }, row)).toMatchObject({ status: 'runs on this computer' })

    const profile: ProfileSnapshot = { revision: 1, notes: [], suggestions: [], used: [], enabled: false, learning: false, chatOff: false }
    const html = renderToStaticMarkup(<PersonalizationImport profile={profile} project={false} busy={false} onDirty={() => {}} onClose={() => {}} scan={async () => []} update={async () => false} />)
    expect(html).toContain('Search this computer')
    expect(html).toContain('Find notes on this computer')
    expect(html).not.toContain('this Mac')
  })

  test('explains shared-window Windows input without macOS permission setup and preserves Mac help', () => {
    setNavigator('Win32', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
    const windows = renderToStaticMarkup(<ScreenControlView state={{ enabled: false, available: false, autonomous: false }} busy={false} onChange={() => {}} />)
    expect(windows).toContain('Native computer use is not available in this Windows runtime')
    expect(windows).toContain('trusted PowerShell 5.1 UI Automation')
    expect(windows).toContain('verified controls in Notepad')
    expect(windows).toContain('never changes privileges or captures the whole screen')
    expect(windows).toContain('dragging require a shared window')
    expect(windows).toContain('Confirm each gesture even with autonomy on')
    expect(windows).toContain('Leave the keyboard and mouse idle')
    expect(windows).toContain('app-switching shortcuts are blocked')
    expect(windows).not.toContain('System Settings')
    expect(windows).not.toContain('Screen Recording')
    expect(windows).not.toContain('Notes and TextEdit')

    setNavigator('MacIntel', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    const mac = renderToStaticMarkup(<ScreenControlView state={{ enabled: false, available: true, autonomous: false }} busy={false} onChange={() => {}} />)
    expect(mac).toContain('macOS Screen Recording and Accessibility')
    expect(mac).toContain('System Settings')
    expect(mac).toContain('Notes and TextEdit')
    expect(mac).not.toContain('require a shared window')
  })
})
