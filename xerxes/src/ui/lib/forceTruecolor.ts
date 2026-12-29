// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
const TRUE_RE = /^(?:1|true|yes|on)$/i
const FALSE_RE = /^(?:0|false|no|off)$/i

export function shouldForceTruecolor(env: NodeJS.ProcessEnv = process.env): boolean {
  const override = (env.XERXES_TUI_TRUECOLOR ?? '').trim()
  return !FALSE_RE.test(override) && !('NO_COLOR' in env) && TRUE_RE.test(override)
}

if (shouldForceTruecolor()) {
  if (!process.env.COLORTERM) process.env.COLORTERM = 'truecolor'
  process.env.FORCE_COLOR = '3'
}

export {}
