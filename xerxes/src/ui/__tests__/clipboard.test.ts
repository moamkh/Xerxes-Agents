// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { EventEmitter } from 'node:events'

import { expect, it, vi } from 'vitest'
import { isUsableClipboardText, readClipboardText, writeClipboardText } from '../lib/clipboard.js'

it('accepts readable text while refusing empty and binary-like clipboard payloads', () => {
  for (const [text, ok] of [['copied text\nwith a second line', true], ['', false], [' \t\n', false], ['text\u0000payload', false], ['\u0001\u0002\u0003bad', false]] as const) expect(isUsableClipboardText(text)).toBe(ok)
})

it('uses noninteractive UTF8 PowerShell with Get-Clipboard -Raw and a hidden window on Windows', async () => {
  const run = vi.fn(async (_cmd: string, _args: string[], _options: { encoding: string; windowsHide: boolean }) => ({ stderr: '', stdout: 'سلام 😀' }))
  await expect(readClipboardText('win32', run as never, {})).resolves.toBe('سلام 😀')
  expect(run).toHaveBeenCalledWith('powershell', [
    '-NoProfile', '-NonInteractive', '-Command', expect.stringMatching(/OutputEncoding = \[System\.Text\.Encoding\]::UTF8; Get-Clipboard -Raw/),
  ], expect.objectContaining({ encoding: 'utf8', windowsHide: true }))
})

it('uses noninteractive UTF8 PowerShell and a hidden window for Windows clipboard writes', async () => {
  const start = vi.fn((_cmd: string, _args: string[], _options: { windowsHide: boolean }) => {
    const child = new EventEmitter()
    queueMicrotask(() => { child.emit('close', 0) })
    return child
  })
  await expect(writeClipboardText('سلام 😀', 'win32', start as never, {})).resolves.toBe(true)
  expect(start).toHaveBeenCalledWith('powershell', [
    '-NoProfile', '-NonInteractive', '-Command', expect.stringMatching(/OutputEncoding = \[System\.Text\.Encoding\]::UTF8; Set-Clipboard -Value \(\[System\.Text\.Encoding\]::UTF8\.GetString/),
  ], expect.objectContaining({ stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true }))
})
