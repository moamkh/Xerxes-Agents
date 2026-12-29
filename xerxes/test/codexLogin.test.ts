// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
import type { ChildProcess, spawn as SpawnFn, SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'

import { expect, test } from 'bun:test'
import { loginWithChatGpt } from '../src/auth/codexLogin.js'
import { openExternalUrl } from '../src/ui/lib/openExternalUrl.js'

type SpawnLike = typeof SpawnFn
type SpawnCall = { command: string; args: readonly string[]; options: SpawnOptions }

function fakeSpawn(): { calls: SpawnCall[]; spawn: SpawnLike } {
  const calls: SpawnCall[] = []
  const spawn = ((command: string, args: readonly string[], options: SpawnOptions) => {
    calls.push({ command, args, options })
    return Object.assign(new EventEmitter(), { unref: () => {} }) as unknown as ChildProcess
  }) as unknown as SpawnLike
  return { calls, spawn }
}

async function reserveCallbackPort(): Promise<number> {
  const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('reserved') })
  const port = reservation.port
  reservation.stop(true)
  if (!port) throw new Error('Could not reserve a callback port')
  return port
}

function sendCallback(authorizeUrl: string, parameters: Record<string, string>): Promise<Response> {
  const authorize = new URL(authorizeUrl), redirect = authorize.searchParams.get('redirect_uri'), state = authorize.searchParams.get('state')
  if (!redirect || !state) throw new Error('Missing callback parameters')
  return fetch(`${redirect}?${new URLSearchParams({ state, ...parameters }).toString()}`)
}

function successfulTokenResponse(): Response {
  return Response.json({ access_token: 'local-access', refresh_token: 'local-refresh', expires_in: 3600, token_type: 'Bearer' })
}

test('Codex publishes its URL on a blocked callback port without opening a dead browser flow', async () => {
  const blocker = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('occupied') })
  try {
    const port = blocker.port
    if (port === undefined) throw new Error('Test callback port was not assigned')
    const urls: string[] = []
    let opened = 0
    await expect(loginWithChatGpt({ port, environment: {}, onAuthorizationUrl: url => { urls.push(url) }, openUrl: () => { opened += 1 } })).rejects.toThrow(`localhost port ${port} is already in use`)
    expect(urls).toHaveLength(1)
    const authorize = new URL(urls[0] ?? '')
    expect(authorize.origin).toBe('https://auth.openai.com')
    expect(authorize.searchParams.get('response_type')).toBe('code')
    expect(authorize.searchParams.get('client_id')).toBe('app_EMoamEEZ73f0CkXaXp7hrann')
    expect(authorize.searchParams.get('redirect_uri')).toBe(`http://localhost:${port}/auth/callback`)
    expect(authorize.searchParams.get('scope')).toBe('openid profile email offline_access')
    expect(authorize.searchParams.get('state')).not.toBeEmpty()
    expect(authorize.searchParams.get('code_challenge')).not.toBeEmpty()
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authorize.searchParams.get('id_token_add_organizations')).toBe('true')
    expect(authorize.searchParams.get('codex_cli_simplified_flow')).toBe('true')
    expect(authorize.searchParams.get('originator')).toBe('codex_cli_rs')
    expect(opened).toBe(0)
  } finally { blocker.stop(true) }
})

test('Codex delivers the callback page before closing the listener', async () => {
  const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('reserved') })
  const port = reservation.port
  reservation.stop(true)
  if (!port) throw new Error('Could not reserve a callback port')
  let callbackResponse: Promise<string> | undefined
  const exchanges: string[] = []
  const { token } = await loginWithChatGpt({ port, timeoutMs: 2_000, openUrl: value => {
    const authorize = new URL(value), redirect = authorize.searchParams.get('redirect_uri'), state = authorize.searchParams.get('state')
    if (!redirect || !state) throw new Error('Missing callback parameters')
    callbackResponse = fetch(`${redirect}?code=local-test-code&state=${encodeURIComponent(state)}`).then(response => response.text())
  }, fetchImplementation: async (_url, init) => {
    exchanges.push(String(init?.body ?? ''))
    return Response.json({ access_token: 'local-access', refresh_token: 'local-refresh', expires_in: 3600, token_type: 'Bearer' })
  } })
  expect(token.accessToken).toBe('local-access')
  expect(await callbackResponse).toContain('Signed in to Xerxes')
  expect(exchanges).toHaveLength(1)
  expect(exchanges[0]).toContain('local-test-code')
})

test('Codex validates state before handling an OAuth error without exchanging a code', async () => {
  const port = await reserveCallbackPort()
  let callbackResponse: Promise<Response> | undefined, exchanges = 0
  const login = loginWithChatGpt({
    port, timeoutMs: 2_000,
    openUrl: value => { callbackResponse = sendCallback(value, { state: 'wrong-state', error: 'access_denied', error_description: 'must-not-win' }) },
    fetchImplementation: async () => { exchanges += 1; return successfulTokenResponse() },
  })
  await expect(login).rejects.toThrow('mismatched OAuth state')
  const response = await callbackResponse
  expect(response?.status).toBe(400)
  expect(await response?.text()).toContain('state mismatch')
  expect(exchanges).toBe(0)
})

test('Codex uses bounded OAuth error codes and never exposes raw callback descriptions', async () => {
  for (const errorCode of ['access_denied', 'untrusted-secret-code']) {
    const port = await reserveCallbackPort(), secretDescription = `raw-secret-description-${errorCode}`
    let callbackResponse: Promise<Response> | undefined
    const failure = await loginWithChatGpt({
      port, timeoutMs: 2_000,
      openUrl: value => { callbackResponse = sendCallback(value, { error: errorCode, error_description: secretDescription }) },
      fetchImplementation: async () => { throw new Error('Token exchange must not run') },
    }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message).toContain(errorCode === 'access_denied' ? 'access_denied' : 'ChatGPT sign-in failed')
    expect(message).not.toContain(secretDescription)
    if (errorCode !== 'access_denied') expect(message).not.toContain(errorCode)
    const response = await callbackResponse
    expect(response?.status).toBe(400)
    const body = await response?.text()
    expect(body).not.toContain(secretDescription)
    expect(body).not.toContain(errorCode)
  }
})

test('Codex reports token exchange failure without showing a success page or raw response secrets', async () => {
  const port = await reserveCallbackPort(), secretDescription = 'raw-token-exchange-secret'
  let callbackResponse: Promise<Response> | undefined, exchanges = 0
  const failure = await loginWithChatGpt({
    port, timeoutMs: 2_000,
    openUrl: value => { callbackResponse = sendCallback(value, { code: 'local-test-code' }) },
    fetchImplementation: async () => {
      exchanges += 1
      return Response.json({ error: 'invalid_grant', error_description: secretDescription }, { status: 400 })
    },
  }).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(Error)
  expect((failure as Error).message).toContain('HTTP 400')
  expect((failure as Error).message).not.toContain(secretDescription)
  const response = await callbackResponse
  expect(response?.status).toBe(502)
  const body = await response?.text()
  expect(body).toContain('Sign-in failed')
  expect(body).not.toContain('Signed in to Xerxes')
  expect(body).not.toContain(secretDescription)
  expect(exchanges).toBe(1)
})

test('Codex times out and releases its callback listener', async () => {
  const port = await reserveCallbackPort()
  let opened = 0
  await expect(loginWithChatGpt({ port, timeoutMs: 10, openUrl: () => { opened += 1 } })).rejects.toThrow('timed out')
  expect(opened).toBe(1)
  const rebound = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response('rebound') })
  rebound.stop(true)
})

test('Codex honors cancellation before opening a browser', async () => {
  const port = await reserveCallbackPort(), controller = new AbortController()
  controller.abort()
  let opened = 0
  await expect(loginWithChatGpt({ port, signal: controller.signal, openUrl: () => { opened += 1 } })).rejects.toThrow('cancelled')
  expect(opened).toBe(0)
})

test('Codex closes its listener when browser opening throws synchronously', async () => {
  const port = await reserveCallbackPort()
  await expect(loginWithChatGpt({ port, openUrl: () => { throw new Error('browser unavailable') } })).rejects.toThrow('browser unavailable')
  const rebound = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response('rebound') })
  rebound.stop(true)
})

test('Codex exchanges at most once for duplicate callbacks', async () => {
  const port = await reserveCallbackPort()
  let exchanges = 0, releaseExchange!: () => void, markExchangeStarted!: () => void
  const exchangeGate = new Promise<void>(resolve => { releaseExchange = resolve })
  const exchangeStarted = new Promise<void>(resolve => { markExchangeStarted = resolve })
  let callbackResponses: Promise<void> | undefined
  const { token } = await loginWithChatGpt({
    port, timeoutMs: 2_000,
    openUrl: value => {
      callbackResponses = (async () => {
        const first = sendCallback(value, { code: 'local-test-code' })
        await exchangeStarted
        const duplicate = await sendCallback(value, { code: 'local-test-code' })
        releaseExchange()
        expect(duplicate.status).toBe(409)
        expect((await first).status).toBe(200)
      })()
    },
    fetchImplementation: async () => {
      exchanges += 1
      if (exchanges === 1) { markExchangeStarted(); await exchangeGate }
      return successfulTokenResponse()
    },
  })
  await callbackResponses
  expect(token.accessToken).toBe('local-access')
  expect(exchanges).toBe(1)
})

test('Windows opens the complete Codex authorize URL as one explorer.exe argument', () => {
  const { calls, spawn } = fakeSpawn()
  const authorizeUrl = 'https://auth.example.test/oauth/authorize?client_id=codex-test-client&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&response_type=code&scope=openid%20profile%20email%20offline_access&state=state-123%26segment&code_challenge=KqY7F2-4zJm8vQ1xL6nP3sR9tU5wX7yA2bC4dE6fG8hI&code_challenge_method=S256&id_token_add_organizations=true&codex_cli_simplified_flow=true&login_hint=person%40example.test&extras=one%26two%2Bthree'

  expect(openExternalUrl(authorizeUrl, { spawn, platform: () => 'win32' })).toBe(true)
  expect(calls).toEqual([{
    command: 'explorer.exe', args: [authorizeUrl],
    options: { detached: true, stdio: 'ignore', windowsHide: true },
  }])
  const query = new URL(authorizeUrl).searchParams
  expect(query.get('state')).toBe('state-123&segment')
  expect(query.get('code_challenge')).toBe('KqY7F2-4zJm8vQ1xL6nP3sR9tU5wX7yA2bC4dE6fG8hI')
  expect(query.get('code_challenge_method')).toBe('S256')
  expect(query.get('extras')).toBe('one&two+three')
})

test('Darwin and Linux retain their browser opener commands and options', () => {
  const authorizeUrl = 'https://auth.example.test/oauth/authorize?state=state-123&code_challenge=pkce-challenge&extras=one%26two%2Bthree'
  for (const [platformId, command] of [['darwin', 'open'], ['linux', 'xdg-open']] as const) {
    const { calls, spawn } = fakeSpawn()
    expect(openExternalUrl(authorizeUrl, { spawn, platform: () => platformId })).toBe(true)
    expect(calls).toEqual([{
      command, args: [authorizeUrl], options: { detached: true, stdio: 'ignore' },
    }])
  }
})

test('unsafe browser handoff schemes are rejected without spawning', () => {
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,unsafe', 'ftp://example.test/file']) {
    const { calls, spawn } = fakeSpawn()
    expect(openExternalUrl(url, { spawn, platform: () => 'win32' })).toBe(false)
    expect(calls).toEqual([])
  }
})
