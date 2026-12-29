// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'

const FALLBACKS = ['editor', 'nano', 'pico', 'vi', 'emacs']
const isExecutable = (p: string): boolean => { try { accessSync(p, constants.X_OK); return true } catch { return false } }

function splitWindowsEditorCommand(command: string): string[] {
  const args: string[] = []
  let current = '', quote = '', started = false
  for (const ch of command.trim()) {
    if ((ch === '"' || ch === "'") && (!quote || quote === ch)) {
      quote = quote ? '' : ch
      started = true
    } else if (/\s/.test(ch) && !quote) {
      if (started) { args.push(current); current = ''; started = false }
    } else {
      current += ch
      started = true
    }
  }
  if (started) args.push(current)
  return args
}

export function resolveEditor(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string[] {
  const explicit = env.VISUAL?.trim() ? env.VISUAL : env.EDITOR
  if (explicit?.trim()) return platform === 'win32' ? splitWindowsEditorCommand(explicit) : explicit.trim().split(/\s+/)
  if (platform === 'win32') return ['notepad.exe']
  const dirs = (env.PATH ?? '').split(delimiter).filter(Boolean)
  return [FALLBACKS.flatMap(name => dirs.map(d => join(d, name))).find(isExecutable) ?? 'vi']
}
