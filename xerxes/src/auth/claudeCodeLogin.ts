// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { ConfigurationError } from '../core/errors.js'
import { asRecord, finiteNumber, optionalString } from '../core/parse.js'

export interface ClaudeCodeLogin {
  readonly accessToken: string
  readonly expiresAt?: number
  readonly subscriptionType?: string
}

export interface ClaudeCodeLoginOptions {
  readonly environment?: Readonly<Record<string, string | undefined>>
  readonly now?: () => number
  readonly readFileText?: (path: string) => Promise<string>
}

export function parseClaudeCodeCredential(text: string): ClaudeCodeLogin | undefined {
  let doc: unknown
  try { doc = JSON.parse(text) } catch { return undefined }
  const rec = asRecord(asRecord(doc)?.claudeAiOauth)
  const accessToken = optionalString(rec?.accessToken)
  if (!accessToken) return undefined
  const expiresAt = finiteNumber(rec?.expiresAt)
  const subscriptionType = optionalString(rec?.subscriptionType)
  return { accessToken, ...(expiresAt === undefined ? {} : { expiresAt }), ...(subscriptionType ? { subscriptionType } : {}) }
}

export function claudeExecutable(environment: Readonly<Record<string, string | undefined>>): string | undefined {
  const windows = process.platform === 'win32'
  const home = (windows ? environment.USERPROFILE?.trim() || environment.HOME?.trim() : environment.HOME?.trim()) || homedir()
  const bunBin = join(environment.BUN_INSTALL?.trim() || join(home, '.bun'), 'bin')
  const extra = [
    join(home, '.local', 'bin'), join(home, '.claude', 'local'), bunBin,
    ...(windows ? [] : ['/usr/local/bin']),
  ]
  const pathKey = windows ? Object.keys(environment).find(name => name.toLowerCase() === 'path') : 'PATH'
  const path = [pathKey ? environment[pathKey] : '', ...extra].filter(Boolean).join(windows ? ';' : ':')
  for (const name of windows ? ['claude.exe', 'claude.cmd', 'claude.bat'] : ['claude']) {
    const found = Bun.which(name, { PATH: path })
    if (found) return found
  }
  return undefined
}

const when = (epoch: number) => new Date(epoch).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export async function claudeCodeLogin(options: ClaudeCodeLoginOptions = {}): Promise<ClaudeCodeLogin> {
  const env = options.environment ?? process.env
  if (/^(0|off|false|no)$/i.test(env.XERXES_CLAUDE_CODE_LOGIN?.trim() ?? '')) {
    throw new ConfigurationError('claude_code', 'Reading the Claude Code sign-in is turned off (XERXES_CLAUDE_CODE_LOGIN).')
  }
  const now = options.now ?? Date.now
  const dir = env.CLAUDE_CONFIG_DIR?.trim() || join(env.USERPROFILE?.trim() || env.HOME?.trim() || homedir(), '.claude')
  const read = options.readFileText ?? ((p: string) => readFile(p, 'utf8'))
  const login = parseClaudeCodeCredential(await read(join(dir, '.credentials.json')).catch(() => ''))
  if (login && (login.expiresAt === undefined || login.expiresAt > now())) return login
  if (login) {
    throw new Error(`You're signed in, but Claude Code's saved access token lapsed ${when(login.expiresAt!)}. Claude Code renews it on its next request — use the Claude Code profile once or run 'claude' — and this card fills in.`)
  }
  throw new ConfigurationError('claude_code', "No Claude Code sign-in found. Run 'claude' and sign in with your Claude plan.")
}
