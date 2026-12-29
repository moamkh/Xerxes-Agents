// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { describe, expect, test } from 'bun:test'
import { InputRefused } from '../src/tools/computerUse/inputSafety.js'
import { windowsChord } from '../src/tools/computerUse/windowsChord.js'

describe('windowsChord', () => {
  test('parses modifier aliases case-insensitively in press order', () => {
    expect(windowsChord('ctrl+a')).toEqual([0x11, 0x41])
    expect(windowsChord('CONTROL+Z')).toEqual([0x11, 0x5a])
    expect(windowsChord('cmd+c')).toEqual([0x11, 0x43])
    expect(windowsChord('command+v')).toEqual([0x11, 0x56])
    expect(windowsChord('option+left')).toEqual([0x12, 0x25])
    expect(windowsChord('alt+ctrl+shift+A')).toEqual([0x12, 0x11, 0x10, 0x41])
    expect(windowsChord(' CoNtRoL + ShIfT + ReTuRn ')).toEqual([0x11, 0x10, 0x0d])
  })

  test('parses letters, digits, and F1 through F24', () => {
    expect(windowsChord('a')).toEqual([0x41])
    expect(windowsChord('Z')).toEqual([0x5a])
    expect(windowsChord('0')).toEqual([0x30])
    expect(windowsChord('9')).toEqual([0x39])
    for (let n = 1; n <= 24; n++) expect(windowsChord(`f${n}`)).toEqual([0x6f + n])
    expect(windowsChord('F24')).toEqual([0x87])
  })

  test('parses navigation, editing, arrows, and common aliases', () => {
    const cases: readonly [string, number][] = [
      ['esc', 0x1b], ['escape', 0x1b], ['return', 0x0d], ['enter', 0x0d],
      ['backspace', 0x08], ['bksp', 0x08], ['space', 0x20], ['spacebar', 0x20],
      ['tab', 0x09], ['insert', 0x2d], ['ins', 0x2d], ['delete', 0x2e], ['del', 0x2e],
      ['home', 0x24], ['end', 0x23], ['pageup', 0x21], ['page down', 0x22],
      ['pgup', 0x21], ['pgdn', 0x22], ['left', 0x25], ['arrowup', 0x26],
      ['rightarrow', 0x27], ['down', 0x28],
    ]
    for (const [input, code] of cases) expect(windowsChord(input)).toEqual([code])
    expect(windowsChord('shift+f10')).toEqual([0x10, 0x79])
  })

  test('parses unshifted punctuation and named US OEM keys', () => {
    const cases: readonly [string, number][] = [
      [';', 0xba], ['=', 0xbb], [',', 0xbc], ['-', 0xbd], ['.', 0xbe],
      ['/', 0xbf], ['`', 0xc0], ['[', 0xdb], ['\\', 0xdc], [']', 0xdd], ["'", 0xde],
      ['semicolon', 0xba], ['equal', 0xbb], ['comma', 0xbc], ['minus', 0xbd],
      ['period', 0xbe], ['slash', 0xbf], ['grave', 0xc0], ['leftbracket', 0xdb],
      ['backslash', 0xdc], ['rightbracket', 0xdd], ['apostrophe', 0xde],
      ['OEM_1', 0xba], ['OEM_PLUS', 0xbb], ['oemcomma', 0xbc], ['oem_minus', 0xbd],
      ['oemperiod', 0xbe], ['oem2', 0xbf], ['oem_3', 0xc0], ['oem4', 0xdb],
      ['oem_5', 0xdc], ['oem6', 0xdd], ['OEM_7', 0xde],
    ]
    for (const [input, code] of cases) expect(windowsChord(input)).toEqual([code])
  })

  test('adds shift for shifted US punctuation and named plus', () => {
    const cases: readonly [string, number][] = [
      ['!', 0x31], ['@', 0x32], ['#', 0x33], ['$', 0x34], ['%', 0x35],
      ['^', 0x36], ['&', 0x37], ['*', 0x38], ['(', 0x39], [')', 0x30],
      ['_', 0xbd], [':', 0xba], ['"', 0xde], ['<', 0xbc], ['>', 0xbe],
      ['?', 0xbf], ['{', 0xdb], ['|', 0xdc], ['}', 0xdd], ['~', 0xc0],
    ]
    for (const [input, code] of cases) expect(windowsChord(input)).toEqual([0x10, code])
    expect(windowsChord('plus')).toEqual([0x10, 0xbb])
    expect(windowsChord('ctrl+plus')).toEqual([0x11, 0x10, 0xbb])
  })

  test('parses numpad digits and operations', () => {
    for (let n = 0; n <= 9; n++) expect(windowsChord(`numpad${n}`)).toEqual([0x60 + n])
    const cases: readonly [string, number][] = [
      ['numpadmultiply', 0x6a], ['numpadadd', 0x6b], ['numpadplus', 0x6b],
      ['numpadseparator', 0x6c], ['numpadsubtract', 0x6d], ['numpadminus', 0x6d],
      ['numpaddecimal', 0x6e], ['numpaddivide', 0x6f], ['numpadslash', 0x6f],
    ]
    for (const [input, code] of cases) expect(windowsChord(input)).toEqual([code])
  })

  test('refuses malformed, ambiguous, repeated, and unsupported inputs', () => {
    const cases = [
      '', ' ', '+', 'ctrl+', '+a', 'ctrl++a', 'ctrl', 'ctrl+shift',
      'ctrl+control+a', 'cmd+ctrl+a', 'shift+shift+left', 'alt+option+x',
      'shift+plus', 'shift+!', 'a+b', 'ctrl+a+enter', 'a+ctrl', 'ctrl+unknown',
      'f0', 'f25', 'numpad10', 'win+a', 'windows+a', 'meta+a', 'super+a',
      'power', 'sleep', 'capslock', 'numlock', 'scrolllock', 'printscreen', 'pause',
      '\0', 'ctrl+\0a', 'ctrl+\na',
    ]
    for (const input of cases) expect(() => windowsChord(input)).toThrow(InputRefused)
  })

  test('refuses Windows system chords while allowing ordinary editing chords', () => {
    const cases = [
      'alt+tab', 'alt+shift+tab', 'alt+esc', 'alt+space', 'alt+f4',
      'ctrl+alt+f4', 'ctrl+esc', 'ctrl+shift+esc', 'cmd+escape',
      'ctrl+alt+del', 'ctrl+alt+delete', 'ctrl+alt+end', 'ctrl+alt+tab',
      'control+option+end',
    ]
    for (const input of cases) expect(() => windowsChord(input)).toThrow(InputRefused)
    expect(windowsChord('ctrl+shift+f10')).toEqual([0x11, 0x10, 0x79])
    expect(windowsChord('ctrl+alt+a')).toEqual([0x11, 0x12, 0x41])
  })
})
