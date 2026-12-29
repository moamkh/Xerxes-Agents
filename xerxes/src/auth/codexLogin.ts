// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { ProviderError } from '../core/errors.js'
import { buildAuthorizeUrl, exchangeCode, generatePkcePair, type OAuthFetch, type OAuthToken } from '../mcp/oauth.js'
import { openExternalUrl } from '../ui/lib/openExternalUrl.js'
import { CODEX_ORIGINATOR, CODEX_PROVIDER, codexOAuthConfig } from './codexAuth.js'
import { constantTimeEquals, htmlResponse, runLoopbackCallback } from './oauthFlows.js'

export const CODEX_CALLBACK_PORT = 1455
export const CODEX_CALLBACK_PATH = '/auth/callback'
export const CODEX_LOGIN_TIMEOUT_MS = 10 * 60 * 1_000

export interface CodexLoginOptions {
  readonly environment?: Readonly<Record<string, string | undefined>>; readonly fetchImplementation?: OAuthFetch
  readonly openUrl?: (url: string) => void; readonly onAuthorizationUrl?: (url: string) => void
  readonly port?: number; readonly signal?: AbortSignal; readonly timeoutMs?: number
}
export interface CodexLoginResult { readonly token: OAuthToken }

export const codexRedirectUri = (port = CODEX_CALLBACK_PORT): string => `http://localhost:${port}${CODEX_CALLBACK_PATH}`
const page = (msg: string, status: number): Response =>
  htmlResponse(`<!doctype html><meta charset="utf-8"><title>Xerxes</title><body style="font:16px system-ui;padding:3rem;text-align:center">${msg}</body>`, status)

const CALLBACK_ERROR_CODES = new Set([
  'access_denied', 'invalid_request', 'unauthorized_client', 'unsupported_response_type', 'invalid_scope',
  'server_error', 'temporarily_unavailable', 'interaction_required', 'login_required', 'consent_required',
])
const cancelled = (): ProviderError => new ProviderError(CODEX_PROVIDER, 'ChatGPT sign-in was cancelled')
const isPortInUseError = (error: unknown): boolean => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  return code === 'EADDRINUSE' || (error instanceof Error && /\bEADDRINUSE\b|address already in use|port \d+ in use/i.test(error.message))
}

export async function loginWithChatGpt(options: CodexLoginOptions = {}): Promise<CodexLoginResult> {
  if (options.signal?.aborted) throw cancelled()
  const port = options.port ?? CODEX_CALLBACK_PORT
  const config = codexOAuthConfig(codexRedirectUri(port), options.environment ?? process.env)
  const { verifier, challenge } = generatePkcePair(), state = crypto.randomUUID()
  const parsed = new URL(buildAuthorizeUrl(config, { state, codeChallenge: challenge }))
  parsed.searchParams.set('id_token_add_organizations', 'true')
  parsed.searchParams.set('codex_cli_simplified_flow', 'true')
  parsed.searchParams.set('originator', CODEX_ORIGINATOR)
  const authorizeUrl = parsed.toString()
  options.onAuthorizationUrl?.(authorizeUrl)

  const exchange = new AbortController()
  let exchangeStarted = false
  let cb: ReturnType<typeof runLoopbackCallback<OAuthToken>>
  try {
    cb = runLoopbackCallback<OAuthToken>({
      port, timeoutMs: options.timeoutMs ?? CODEX_LOGIN_TIMEOUT_MS, forceStop: false,
      ...(options.signal ? { signal: options.signal } : {}),
      onTimeout: () => { exchange.abort(); return new ProviderError(CODEX_PROVIDER, 'ChatGPT sign-in timed out. Start a new login.') },
      onAbort: () => { exchange.abort(); return cancelled() },
      async fetch(request, finish) {
        const url = new URL(request.url)
        if (url.pathname !== CODEX_CALLBACK_PATH) return new Response('not found', { status: 404 })
        if (request.method !== 'GET') return page('This callback requires a browser redirect.', 405)
        if (exchangeStarted) return page('Sign-in is already being completed. You can close this tab.', 409)
        if (!constantTimeEquals(url.searchParams.get('state') ?? '', state)) {
          finish(undefined, new ProviderError(CODEX_PROVIDER, 'ChatGPT sign-in returned a mismatched OAuth state'))
          return page('Sign-in state mismatch. Nothing was saved.', 400)
        }
        const error = url.searchParams.get('error')
        if (error) {
          const message = CALLBACK_ERROR_CODES.has(error) ? `ChatGPT sign-in failed: ${error}` : 'ChatGPT sign-in failed'
          finish(undefined, new ProviderError(CODEX_PROVIDER, message))
          return page('Sign-in failed. You can close this tab and try again.', 400)
        }
        const code = url.searchParams.get('code') ?? ''
        if (!code) {
          finish(undefined, new ProviderError(CODEX_PROVIDER, 'ChatGPT sign-in returned no authorization code'))
          return page('Sign-in returned no authorization code.', 400)
        }
        exchangeStarted = true
        try {
          const token = await exchangeCode(config, {
            code, codeVerifier: verifier,
            ...(options.fetchImplementation ? { fetchImplementation: options.fetchImplementation } : {}),
            signal: exchange.signal,
          })
          if (exchange.signal.aborted) return page('Sign-in expired or was cancelled. Start again.', 400)
          finish(token)
          return page('Signed in to Xerxes. You can close this tab.', 200)
        } catch (error) {
          finish(undefined, error instanceof Error ? error : new Error('ChatGPT token exchange failed'))
          return page('Sign-in failed while exchanging the authorization code. You can close this tab and try again.', 502)
        }
      },
    })
  } catch (error) {
    if (isPortInUseError(error)) {
      throw new ProviderError(CODEX_PROVIDER, `ChatGPT sign-in could not start because localhost port ${port} is already in use. Close the process using that port and try again.`, error)
    }
    throw error
  }

  try {
    if (!options.signal?.aborted) (options.openUrl ?? openInBrowser)(authorizeUrl)
    return { token: await cb.result }
  } finally { exchange.abort(); cb.close() }
}

export function openInBrowser(url: string): void {
  openExternalUrl(url)
}
