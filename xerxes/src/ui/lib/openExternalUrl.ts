// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { spawn, type SpawnOptions } from 'node:child_process'
import { platform } from 'node:os'

export type OpenDependencies = { spawn?: typeof spawn; platform?: () => string }

export function parseSafeUrl(value: string): null | URL {
  if (!value || typeof value !== 'string') return null
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.trim() ? parsed : null
  } catch { return null }
}

export function openCommand(platformId: string): { command: string; args: readonly string[] } | null {
  if (platformId === 'win32') return { command: 'explorer.exe', args: [] }
  return null
}

export function openExternalUrl(rawUrl: string, dependencies: OpenDependencies = {}): boolean {
  const url = parseSafeUrl(rawUrl)
  const platformId = url ? (dependencies.platform?.() ?? platform()) : undefined
  const command = platformId ? openCommand(platformId) : null
  if (!url || !command) return false
  try {
    const child = (dependencies.spawn ?? spawn)(command.command, [...command.args, url.toString()], {
      detached: true, stdio: 'ignore', ...(platformId === 'win32' ? { windowsHide: true } : {}),
    } satisfies SpawnOptions)
    child.once('error', () => {})
    child.unref()
    return true
  } catch { return false }
}
