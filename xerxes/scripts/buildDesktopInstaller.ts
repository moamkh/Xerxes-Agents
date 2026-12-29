// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition: the desktop installer is the portable Windows x64 ZIP.

export async function buildDesktopInstaller(): Promise<string> {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('The desktop installer requires Windows x64.')
  }
  return (await import('./packageDesktopWindows.js')).zipDesktopWindows()
}

if (import.meta.main) await buildDesktopInstaller()
