// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { resolveEditor } from './editor.js'

const dirs: string[] = []
const tmpDir = (prefix = 'editor-test-') => { const d = mkdtempSync(join(tmpdir(), prefix)); dirs.push(d); return d }
const exe = (dir: string, name: string): string => { const p = join(dir, name); writeFileSync(p, '#!/bin/sh\nexit 0\n'); chmodSync(p, 0o755); return p }
let dir = ''
beforeEach(() => { dir = tmpDir() })
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

it.each([
  ['honors $VISUAL above all else', (d: string) => ({ EDITOR: 'vim', PATH: d, VISUAL: 'helix' }), ['helix'], 'win32' as const],
  ['falls back to $EDITOR when $VISUAL is unset', (d: string) => ({ EDITOR: 'nvim', PATH: d }), ['nvim'], 'win32' as const],
  ['shell-tokenizes $EDITOR with arguments', (d: string) => ({ EDITOR: 'code --wait', PATH: d }), ['code', '--wait'], 'win32' as const],
  ['shell-tokenizes $VISUAL with arguments', (d: string) => ({ PATH: d, VISUAL: 'emacsclient -t' }), ['emacsclient', '-t'], 'win32' as const],
  ['returns ["vi"] when $PATH is empty', () => ({ PATH: '' }), ['vi'], 'linux' as const],
  ['uses notepad.exe on Windows when no env override', (d: string) => ({ PATH: d }), ['notepad.exe'], 'win32' as const],
  ['parses a quoted Windows $VISUAL path with arguments and preserves backslashes', () => ({ EDITOR: 'notepad.exe', VISUAL: '"C:\\Program Files\\Microsoft VS Code\\Code.exe" --wait "D:\\Work Files\\draft.txt"' }), ['C:\\Program Files\\Microsoft VS Code\\Code.exe', '--wait', 'D:\\Work Files\\draft.txt'], 'win32' as const],
])('%s', (_n, env, want, plat) => expect(resolveEditor(env(dir), plat)).toEqual(want))

it('ignores whitespace-only env vars', () => { const want = exe(dir, 'editor'); expect(resolveEditor({ EDITOR: '   ', PATH: dir, VISUAL: '' }, 'linux')).toEqual([want]) })
it('falls back to a valid EDITOR when VISUAL is whitespace', () => { expect(resolveEditor({ EDITOR: 'code --wait', VISUAL: '   ' }, 'win32')).toEqual(['code', '--wait']) })
it('prefers `editor` over nano over vi on $PATH', () => { exe(dir, 'nano'); exe(dir, 'vi'); const want = exe(dir, 'editor'); expect(resolveEditor({ PATH: dir }, 'linux')).toEqual([want]) })
it('falls back to nano before vi when both exist', () => { exe(dir, 'vi'); const want = exe(dir, 'nano'); expect(resolveEditor({ PATH: dir }, 'linux')).toEqual([want]) })
it('walks multi-entry $PATH', () => { const a = tmpDir('editor-a-'), b = tmpDir('editor-b-'), want = exe(b, 'editor'); expect(resolveEditor({ PATH: [a, b].join(delimiter) }, 'linux')).toEqual([want]) })
