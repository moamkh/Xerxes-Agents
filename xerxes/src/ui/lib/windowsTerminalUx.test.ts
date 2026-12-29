// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { hotkeysForPlatform } from '../content/hotkeys.js'
import { pageDownKeyLabel, pageKeyLabel, pageUpKeyLabel, panelResizeKeyLabel, shiftTabKeyLabel } from './pageKeys.js'
import { terminalParityHints } from './terminalParity.js'
import { configureTerminalKeybindings, getVSCodeStyleConfigDir, type FileOps } from './terminalSetup.js'

type Keybinding = { args?: { text?: string }; command?: string; key?: string; when?: string }

async function configuredKeys(platform: NodeJS.Platform): Promise<string[]> {
  let written = ''
  const fileOps = {
    copyFile: async () => undefined,
    mkdir: async () => undefined,
    readFile: async () => { throw Object.assign(new Error('not found'), { code: 'ENOENT' }) },
    writeFile: async (_path: string, content: string) => { written = content },
  } as unknown as FileOps
  const result = await configureTerminalKeybindings('vscode', {
    env: { APPDATA: 'C:\\Users\\test\\AppData\\Roaming' }, fileOps, homeDir: 'C:\\Users\\test', platform,
  })
  expect(result.success).toBe(true)
  return (JSON.parse(written) as Keybinding[]).map(binding => binding.key ?? '')
}

describe('Windows terminal key hints', () => {
  it('uses explicit Windows labels while preserving macOS and Linux glyphs', () => {
    expect(pageUpKeyLabel('win32')).toBe('Ctrl+B')
    expect(pageDownKeyLabel('win32')).toBe('Ctrl+F')
    expect(pageKeyLabel('win32')).toBe('Ctrl+B/Ctrl+F')
    expect(shiftTabKeyLabel('win32')).toBe('Shift+Tab')
    expect(panelResizeKeyLabel('win32')).toBe('Shift+Ctrl+←/→')
    for (const platform of ['darwin', 'linux'] as const) {
      expect(pageKeyLabel(platform)).toBe('⌃b/⌃f')
      expect(shiftTabKeyLabel(platform)).toBe('⇧Tab')
      expect(panelResizeKeyLabel(platform)).toBe('⇧⌘/⌃←/→')
    }
  })

  it('describes Windows copy, paste, editor, resize, and shell hints without Apple keys', () => {
    const hints = hotkeysForPlatform('win32', { SSH_TTY: 'pts/0' })
    const rendered = JSON.stringify(hints)
    expect(rendered).not.toMatch(/Cmd|⌘|⌃|⇧|⌥/)
    expect(rendered).toContain('Shift+Ctrl+←/→')
    expect(rendered).toContain('Ctrl+V / /paste')
    expect(rendered).toContain('Alt+V')
    expect(rendered).toContain('$VISUAL or $EDITOR')
    expect(rendered).toContain('!dir')
    expect(JSON.stringify(hotkeysForPlatform('darwin'))).toContain('Cmd+C')
    expect(JSON.stringify(hotkeysForPlatform('darwin'))).toContain('!ls')
  })
})

describe('Windows IDE terminal setup', () => {
  it('resolves platform-specific configuration paths and fails closed without APPDATA', () => {
    expect(getVSCodeStyleConfigDir('Code', 'darwin', {}, '/Users/test')).toBe(join('/Users/test', 'Library', 'Application Support', 'Code', 'User'))
    expect(getVSCodeStyleConfigDir('Code', 'win32', { APPDATA: 'C:\\Roaming' }, 'C:\\Users\\test')).toBe(join('C:\\Roaming', 'Code', 'User'))
    expect(getVSCodeStyleConfigDir('Code', 'win32', {}, 'C:\\Users\\test')).toBeNull()
  })

  it('writes Ctrl+Enter and Ctrl+Z family bindings but no cmd bindings on Windows', async () => {
    const keys = await configuredKeys('win32')
    expect(keys).toEqual(['shift+enter', 'ctrl+enter', 'ctrl+z', 'shift+ctrl+z'])
    expect(keys.some(key => key.includes('cmd+'))).toBe(false)
    expect(await configuredKeys('darwin')).toEqual(['cmd+c', 'shift+enter', 'ctrl+enter', 'cmd+enter', 'cmd+z', 'shift+cmd+z'])
  })

  it('explains the actual IDE bindings for each platform', async () => {
    const fileOps = { readFile: async () => '[]' } as unknown as FileOps
    const windows = await terminalParityHints({ APPDATA: tmpdir(), TERM_PROGRAM: 'vscode' }, { fileOps, platform: 'win32' })
    expect(windows.find(hint => hint.key === 'ide-setup')?.message).toContain('Ctrl+Enter / Ctrl+Z undo parity')
    expect(windows.find(hint => hint.key === 'ide-setup')?.message).not.toContain('Cmd')
    const mac = await terminalParityHints({ TERM_PROGRAM: 'vscode' }, { fileOps, platform: 'darwin' })
    expect(mac.find(hint => hint.key === 'ide-setup')?.message).toContain('Cmd+Enter / undo parity')
  })
})
