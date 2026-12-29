// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'

import { AuthCommandError, runAuthCommand } from '../src/auth/command.js'
import type { CodexSession } from '../src/auth/codexAuth.js'
import { OAuthToken } from '../src/mcp/oauth.js'
import type { CopilotCredential, CopilotSession } from '../src/auth/copilotAuth.js'
import { CliWriter } from '../src/runtime/cliStyle.js'
import { withEnv } from './support/tempWorkspace.js'

const capture = () => { const lines: string[] = []; return { lines, writer: new CliWriter({ write: l => lines.push(l) }) } }
const copilotSession = (opts: { credential?: CopilotCredential | undefined; loggedOut?: boolean }) =>
  ({ stored: async () => opts.credential, logout: async () => opts.loggedOut ?? opts.credential !== undefined }) as unknown as CopilotSession
const CRED: CopilotCredential = { access: 'copilot-access', refresh: 'gho_test', expires: Math.floor(Date.now() / 1000) + 3_600 }

test('auth status copilot reports the stored session and its expiry', async () => {
  const { lines, writer } = capture()
  expect(await runAuthCommand(['status', 'copilot'], { copilotSession: copilotSession({ credential: CRED }), writer })).toBe(0)
  expect(lines.join('\n')).toContain('Signed in (github-copilot)')
})

test('auth status copilot without a session fails with the login hint', () => withEnv(
  { COPILOT_GITHUB_TOKEN: undefined, GH_TOKEN: undefined, GITHUB_TOKEN: undefined },
  async () => {
    const { lines, writer } = capture()
    expect(await runAuthCommand(['status', 'copilot'], { copilotSession: copilotSession({}), writer })).toBe(1)
    expect(lines.join('\n')).toContain('xerxes auth login copilot')
  },
))

test('auth logout copilot removes the stored session', async () => {
  const { lines, writer } = capture()
  expect(await runAuthCommand(['logout', 'gh-copilot'], { copilotSession: copilotSession({ credential: CRED }), writer })).toBe(0)
  expect(lines.join('\n')).toContain('Removed the stored github-copilot session')
})

test('auth rejects unknown providers as usage errors', async () => {
  const { writer } = capture()
  await expect(runAuthCommand(['login', 'gemini'], { writer })).rejects.toBeInstanceOf(AuthCommandError)
  await expect(runAuthCommand(['login'], { writer })).rejects.toThrow(/requires a provider/)
})

test('Windows login reuses current Codex credentials without storing another copy or opening OAuth', async () => {
  const { lines, writer } = capture()
  const claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture' } }
  const accessToken = 'stub.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.stub'
  const token = new OAuthToken({ accessToken, expiresAt: Date.now() / 1000 + 3600 })
  let saved: OAuthToken | undefined, reads = 0
  const session = { stored: async () => saved, store: async (t: OAuthToken) => { saved = t } } as unknown as CodexSession
  const options = { writer, platform: 'win32' as const, session, importCodex: async () => { reads++; return token } }
  expect(await runAuthCommand(['login', 'codex'], options)).toBe(0)
  expect(saved).toBeUndefined()
  expect(lines.join(' ')).toContain('Using the active Codex CLI session')
  expect(await runAuthCommand(['login', 'codex', '--from-cli'], options)).toBe(0)
  expect(saved).toBe(token)
  expect(await runAuthCommand(['login', 'codex'], options)).toBe(0)
  expect(reads).toBe(2)
  expect(lines.join(' ')).toContain('Already signed in')
  expect(lines.join(' ')).not.toContain(accessToken)
})

test('Codex CLI-only login rejects expired sessions and contradictory flags without opening a browser', async () => {
  const { writer } = capture()
  const session = { stored: async () => undefined } as unknown as CodexSession
  const options = { writer, session, importCodex: async () => new OAuthToken({ accessToken: 'expired', expiresAt: 1 }) }
  await expect(runAuthCommand(['login', 'codex', '--from-cli'], options)).rejects.toThrow(/No current/)
  await expect(runAuthCommand(['login', 'codex', '--from-cli', '--browser'], options)).rejects.toThrow(/Usage/)
})
