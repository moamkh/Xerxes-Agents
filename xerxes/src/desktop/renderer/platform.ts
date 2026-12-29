// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

interface PlatformNavigator {
  readonly platform?: string
  readonly userAgent?: string
  readonly userAgentData?: { readonly platform?: string }
}

type Platform = 'mac' | 'windows' | 'other'

function recognizedPlatform(value: string | undefined): Platform | null {
  if (!value) return null
  if (/Mac|iPhone|iPad|iPod/i.test(value)) return 'mac'
  if (/Win32|Win64|Windows|WinCE/i.test(value)) return 'windows'
  if (/Linux|Android|CrOS/i.test(value)) return 'other'
  return null
}

function currentPlatform(): Platform {
  if (typeof navigator !== 'undefined') {
    const nav = navigator as PlatformNavigator
    for (const value of [nav.userAgentData?.platform, nav.platform, nav.userAgent]) {
      const platform = recognizedPlatform(value)
      if (platform) return platform
    }
  }
  if (typeof process !== 'undefined') {
    if (process.platform === 'darwin') return 'mac'
    if (process.platform === 'win32') return 'windows'
  }
  return 'other'
}

export function isMacPlatform(): boolean {
  return currentPlatform() === 'mac'
}

export function isWindowsPlatform(): boolean {
  return currentPlatform() === 'windows'
}

export function finalPathSegment(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  return trimmed.split(/[\\/]/).at(-1) || path
}

export function shortcutKeys(keys: string, mac = isMacPlatform()): string {
  if (mac) return keys
  let rest = keys.replaceAll('↵', 'Enter').replaceAll('⏎', 'Enter').replaceAll('⌃', 'Ctrl+').replaceAll('⌘', 'Ctrl+').replaceAll('⇧', 'Shift+').replaceAll('⌥', 'Alt+')
  const modifiers: string[] = []
  while (true) {
    const modifier = /^(Ctrl|Alt|Shift)\+/.exec(rest)?.[1]
    if (!modifier) break
    if (!modifiers.includes(modifier)) modifiers.push(modifier)
    rest = rest.slice(modifier.length + 1)
  }
  const ordered = modifiers.includes('Ctrl') ? ['Ctrl', ...modifiers.filter(modifier => modifier !== 'Ctrl')] : modifiers
  return [...ordered, rest].join('+')
}
