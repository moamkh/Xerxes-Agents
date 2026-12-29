// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { InputRefused } from './inputSafety.js'

const VK_SHIFT = 0x10
const VK_CONTROL = 0x11
const VK_MENU = 0x12
const VK_TAB = 0x09
const VK_ESCAPE = 0x1b
const VK_SPACE = 0x20
const VK_END = 0x23
const VK_DELETE = 0x2e
const VK_F4 = 0x73

interface PrimaryKey {
  readonly code: number
  readonly shift: boolean
}

const primary = (code: number, shift = false): PrimaryKey => ({ code, shift })

const MODIFIERS = new Map<string, number>([
  ['ctrl', VK_CONTROL],
  ['control', VK_CONTROL],
  ['cmd', VK_CONTROL],
  ['command', VK_CONTROL],
  ['shift', VK_SHIFT],
  ['alt', VK_MENU],
  ['option', VK_MENU],
])

const PRIMARY_KEYS = new Map<string, PrimaryKey>([
  ['backspace', primary(0x08)],
  ['bksp', primary(0x08)],
  ['tab', primary(0x09)],
  ['enter', primary(0x0d)],
  ['return', primary(0x0d)],
  ['esc', primary(VK_ESCAPE)],
  ['escape', primary(VK_ESCAPE)],
  ['space', primary(VK_SPACE)],
  ['spacebar', primary(VK_SPACE)],
  ['pageup', primary(0x21)],
  ['page up', primary(0x21)],
  ['page-up', primary(0x21)],
  ['page_up', primary(0x21)],
  ['pgup', primary(0x21)],
  ['pagedown', primary(0x22)],
  ['page down', primary(0x22)],
  ['page-down', primary(0x22)],
  ['page_down', primary(0x22)],
  ['pgdn', primary(0x22)],
  ['pgdown', primary(0x22)],
  ['end', primary(VK_END)],
  ['home', primary(0x24)],
  ['left', primary(0x25)],
  ['arrowleft', primary(0x25)],
  ['leftarrow', primary(0x25)],
  ['up', primary(0x26)],
  ['arrowup', primary(0x26)],
  ['uparrow', primary(0x26)],
  ['right', primary(0x27)],
  ['arrowright', primary(0x27)],
  ['rightarrow', primary(0x27)],
  ['down', primary(0x28)],
  ['arrowdown', primary(0x28)],
  ['downarrow', primary(0x28)],
  ['insert', primary(0x2d)],
  ['ins', primary(0x2d)],
  ['delete', primary(VK_DELETE)],
  ['del', primary(VK_DELETE)],

  [';', primary(0xba)],
  ['semicolon', primary(0xba)],
  ['oem1', primary(0xba)],
  ['oem_1', primary(0xba)],
  ['=', primary(0xbb)],
  ['equal', primary(0xbb)],
  ['equals', primary(0xbb)],
  ['oemplus', primary(0xbb)],
  ['oem_plus', primary(0xbb)],
  ['plus', primary(0xbb, true)],
  [',', primary(0xbc)],
  ['comma', primary(0xbc)],
  ['oemcomma', primary(0xbc)],
  ['oem_comma', primary(0xbc)],
  ['-', primary(0xbd)],
  ['minus', primary(0xbd)],
  ['dash', primary(0xbd)],
  ['hyphen', primary(0xbd)],
  ['oemminus', primary(0xbd)],
  ['oem_minus', primary(0xbd)],
  ['.', primary(0xbe)],
  ['period', primary(0xbe)],
  ['dot', primary(0xbe)],
  ['oemperiod', primary(0xbe)],
  ['oem_period', primary(0xbe)],
  ['/', primary(0xbf)],
  ['slash', primary(0xbf)],
  ['forwardslash', primary(0xbf)],
  ['oem2', primary(0xbf)],
  ['oem_2', primary(0xbf)],
  ['`', primary(0xc0)],
  ['backtick', primary(0xc0)],
  ['grave', primary(0xc0)],
  ['graveaccent', primary(0xc0)],
  ['oem3', primary(0xc0)],
  ['oem_3', primary(0xc0)],
  ['[', primary(0xdb)],
  ['leftbracket', primary(0xdb)],
  ['openbracket', primary(0xdb)],
  ['bracketleft', primary(0xdb)],
  ['oem4', primary(0xdb)],
  ['oem_4', primary(0xdb)],
  ['\\', primary(0xdc)],
  ['backslash', primary(0xdc)],
  ['oem5', primary(0xdc)],
  ['oem_5', primary(0xdc)],
  [']', primary(0xdd)],
  ['rightbracket', primary(0xdd)],
  ['closebracket', primary(0xdd)],
  ['bracketright', primary(0xdd)],
  ['oem6', primary(0xdd)],
  ['oem_6', primary(0xdd)],
  ["'", primary(0xde)],
  ['quote', primary(0xde)],
  ['apostrophe', primary(0xde)],
  ['singlequote', primary(0xde)],
  ['oem7', primary(0xde)],
  ['oem_7', primary(0xde)],

  ['!', primary(0x31, true)],
  ['exclamation', primary(0x31, true)],
  ['@', primary(0x32, true)],
  ['#', primary(0x33, true)],
  ['hash', primary(0x33, true)],
  ['$', primary(0x34, true)],
  ['dollar', primary(0x34, true)],
  ['%', primary(0x35, true)],
  ['percent', primary(0x35, true)],
  ['^', primary(0x36, true)],
  ['caret', primary(0x36, true)],
  ['&', primary(0x37, true)],
  ['ampersand', primary(0x37, true)],
  ['*', primary(0x38, true)],
  ['asterisk', primary(0x38, true)],
  ['(', primary(0x39, true)],
  ['leftparen', primary(0x39, true)],
  [')', primary(0x30, true)],
  ['rightparen', primary(0x30, true)],
  ['_', primary(0xbd, true)],
  ['underscore', primary(0xbd, true)],
  [':', primary(0xba, true)],
  ['colon', primary(0xba, true)],
  ['"', primary(0xde, true)],
  ['doublequote', primary(0xde, true)],
  ['<', primary(0xbc, true)],
  ['less', primary(0xbc, true)],
  ['>', primary(0xbe, true)],
  ['greater', primary(0xbe, true)],
  ['?', primary(0xbf, true)],
  ['question', primary(0xbf, true)],
  ['questionmark', primary(0xbf, true)],
  ['{', primary(0xdb, true)],
  ['leftbrace', primary(0xdb, true)],
  ['|', primary(0xdc, true)],
  ['pipe', primary(0xdc, true)],
  ['}', primary(0xdd, true)],
  ['rightbrace', primary(0xdd, true)],
  ['~', primary(0xc0, true)],
  ['tilde', primary(0xc0, true)],

  ['numpadadd', primary(0x6b)],
  ['numpadplus', primary(0x6b)],
  ['numpadseparator', primary(0x6c)],
  ['numpadsubtract', primary(0x6d)],
  ['numpadminus', primary(0x6d)],
  ['numpadmultiply', primary(0x6a)],
  ['numpadasterisk', primary(0x6a)],
  ['numpaddivide', primary(0x6f)],
  ['numpadslash', primary(0x6f)],
  ['numpaddecimal', primary(0x6e)],
  ['numpaddot', primary(0x6e)],
  ['numpadperiod', primary(0x6e)],
])

function primaryKey(token: string): PrimaryKey | undefined {
  const named = PRIMARY_KEYS.get(token)
  if (named) return named
  if (/^[a-z]$/u.test(token)) return primary(token.charCodeAt(0) - 32)
  if (/^[0-9]$/u.test(token)) return primary(token.charCodeAt(0))
  if (/^f(?:[1-9]|1[0-9]|2[0-4])$/u.test(token)) return primary(0x6f + Number(token.slice(1)))
  if (/^numpad[0-9]$/u.test(token)) return primary(0x60 + Number(token.slice(-1)))
  return undefined
}

function forbidden(modifiers: ReadonlySet<number>, code: number): boolean {
  const ctrl = modifiers.has(VK_CONTROL), alt = modifiers.has(VK_MENU)
  return (alt && (code === VK_TAB || code === VK_ESCAPE || code === VK_SPACE || code === VK_F4))
    || (ctrl && code === VK_ESCAPE)
    || (ctrl && alt && (code === VK_DELETE || code === VK_END))
}

export function windowsChord(key: string): number[] {
  if (key.length === 0 || key.length > 128 || /[\x00-\x1f\x7f]/u.test(key)) throw new InputRefused('Malformed Windows key chord')
  const tokens = key.split('+').map(token => token.trim().toLowerCase())
  if (tokens.some(token => token.length === 0)) throw new InputRefused('Malformed Windows key chord')

  const modifiers: number[] = [], seen = new Set<number>()
  for (const token of tokens.slice(0, -1)) {
    const modifier = MODIFIERS.get(token)
    if (modifier === undefined) throw new InputRefused('A Windows chord must contain modifiers followed by exactly one primary key')
    if (seen.has(modifier)) throw new InputRefused('Repeated Windows modifier')
    seen.add(modifier)
    modifiers.push(modifier)
  }

  const token = tokens[tokens.length - 1]!
  if (MODIFIERS.has(token)) throw new InputRefused('Windows modifier-only chord')
  const selected = primaryKey(token)
  if (!selected) throw new InputRefused('Unknown or refused Windows primary key')
  if (selected.shift) {
    if (seen.has(VK_SHIFT)) throw new InputRefused('Repeated Windows modifier')
    seen.add(VK_SHIFT)
    modifiers.push(VK_SHIFT)
  }
  if (forbidden(seen, selected.code)) throw new InputRefused('Refused Windows system chord')
  return [...modifiers, selected.code]
}
