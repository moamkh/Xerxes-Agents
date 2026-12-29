// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createConnection, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { ProfileStore } from '../../bridge/profiles.js'
import { JobStore } from '../../cron/jobs.js'
import { RemoteProviderBindings } from '../../daemon/remoteProviderBindings.js'
import { InMemoryDaemonRuntime } from '../../daemon/runtime.js'
import { DaemonServer } from '../../daemon/server.js'
import { AgentTurnRunner } from '../../daemon/turnRunner.js'
import type { LlmClient } from '../../llms/client.js'
import { GatewayClient } from '../gatewayClient.js'
import { controlChannelPath } from '../lib/hostPlatform.js'
import { createLocalProviderBroker, requestLocalProviderBroker, readBrokerReply, type LocalProviderConsent } from '../lib/localProviderBroker.js'

const consent = (extra: Partial<LocalProviderConsent> = {}): LocalProviderConsent => ({
  consent: true, destination: 'fixture-host', workspace: '/remote/project', profile: 'local', model: 'gpt-4o',
  expires_at: Date.now() + 60_000, max_requests: 10, max_output_tokens: 1024, max_concurrent: 2, ...extra
})
const frame = (id = 'first') => ({ op: 'next', id, request: { model: 'gpt-4o', messages: [{ role: 'user', content: 'hello 🌍' }] } })
const storage = (dir: string) => ({ pidPath: join(dir, 'daemon.pid'), sessionArchiveDirectory: join(dir, 'sessions'), cronLeasePath: join(dir, 'cron.lease'), cronStoreFactory: () => new JobStore(join(dir, 'jobs.json')), cronArchiveDirectory: join(dir, 'cron-archive'), legacyScheduleDirectory: join(dir, 'scheduler') })
const countMethod = (rpc: ReturnType<typeof vi.fn>, m: string) => rpc.mock.calls.filter(([x]) => x === m).length
const testSocketPath = (dir: string, name: string): string => process.platform === 'win32'
  ? controlChannelPath(dir, `${name}-${randomUUID()}`, 'win32')
  : join(dir, `${name}.sock`)

async function withBroker(provider: LlmClient, overrides: Partial<LocalProviderConsent> | (() => Partial<LocalProviderConsent>), fn: (f: { gateway: GatewayClient; rpc: ReturnType<typeof vi.fn> }, broker: Awaited<ReturnType<typeof createLocalProviderBroker>>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'xr-broker-test-')), profiles = new ProfileStore(join(dir, 'profiles.json')), socketPath = testSocketPath(dir, 'rpc')
  profiles.save({ name: 'local', provider: 'openai', baseUrl: 'https://provider.invalid/v1', apiKey: 'synthetic-private-key', model: 'gpt-4o' })
  const runtime = new InMemoryDaemonRuntime(undefined, { currentProjectDirectory: dir, sessionDirectory: join(dir, 'sessions') })
  const server = new DaemonServer({ ...storage(dir), runtime, projectDirectory: dir, socketPath, profileStore: profiles, relayClientFactory: () => provider })
  const gateway = new GatewayClient({ externalSocketPath: socketPath, projectDir: dir })
  try {
    await server.start(); await gateway.start()
    const rpc = vi.fn((m: string, p: Record<string, unknown>) => gateway.request(m, p))
    // Start short grant lifetimes at authorization, after the daemon and gateway are ready.
    const broker = await createLocalProviderBroker(rpc, consent(typeof overrides === 'function' ? overrides() : overrides))
    try { await fn({ gateway, rpc }, broker) }
    finally { await broker.close() }
  } finally { gateway.close(); await server.stop(); await runtime.shutdown(); await rm(dir, { recursive: true, force: true }) }
}

it('bridges actual daemon authority over a private local socket and removes it on idempotent close', () => {
  const seen: unknown[] = []
  return withBroker({ async *stream(r) { seen.push(r); yield { content: 'Local reply 🌍' } } }, {}, async (f, broker) => {
    if (process.platform === 'win32') {
      expect(broker.path).toMatch(/^\\\\\.\\pipe\\xerxes-relay-/)
      const unauthenticated = await new Promise<string>(resolve => {
        let reply = ''
        const socket = createConnection(broker.path, () => socket.write(JSON.stringify(frame()) + '\n'))
        socket.on('data', chunk => { reply += String(chunk) })
        socket.on('error', () => {})
        socket.on('close', () => resolve(reply))
      })
      expect(unauthenticated).toBe('')
      expect(seen).toHaveLength(0)
    } else {
      expect((await stat(dirname(broker.path))).mode & 0o777).toBe(0o700)
      expect((await stat(broker.path)).mode & 0o777).toBe(0o600)
    }
    const reply = await requestLocalProviderBroker(broker.path, frame())
    expect(reply).toMatchObject({ deltas: [{ content: 'Local reply 🌍' }] }); expect(seen).toHaveLength(1)
    expect(JSON.stringify(reply)).not.toContain('synthetic-private-key')
    expect(await requestLocalProviderBroker(broker.path, { ...frame('wrong'), request: { ...frame().request, model: 'unapproved' } })).toMatchObject({ error: 'route_mismatch' })
    await Promise.all([broker.close(), broker.close()])
    expect(countMethod(f.rpc, 'provider.relay.revoke')).toBe(1)
    if (process.platform === 'win32') expect(await requestLocalProviderBroker(broker.path, frame())).toMatchObject({ error: 'grant_unavailable' })
    else await expect(stat(dirname(broker.path))).rejects.toThrow()
    expect(await requestLocalProviderBroker(broker.path, frame('closed'))).toEqual({ error: 'grant_unavailable' })
  })
})

it.each(['request', 'owner', 'broker'] as const)('cancels a waiting native provider when the %s disconnects', boundary => {
  let started = false, aborted = false
  return withBroker({
    async *stream(_r, signal) {
      started = true; await new Promise<void>(r => signal!.addEventListener('abort', () => { aborted = true; r() }, { once: true }))
      yield { content: 'late result must not escape' }
    }
  }, {}, async (f, broker) => {
    const controller = new AbortController(), waiting = requestLocalProviderBroker(broker.path, frame(), controller.signal)
    await vi.waitFor(() => expect(started).toBe(true))
    if (boundary === 'request') controller.abort()
    else if (boundary === 'owner') (f.gateway as unknown as { socket: Socket }).socket.destroy()
    else await broker.close()
    expect(JSON.stringify(await waiting)).not.toContain('late result')
    await vi.waitFor(() => expect(aborted).toBe(true))
    if (boundary === 'owner') { await f.gateway.start(); expect(await requestLocalProviderBroker(broker.path, frame('new-owner'))).toEqual({ error: 'grant_unavailable' }) }
  })
})

it('expires and removes the local endpoint without persisting or renewing authority', () =>
  withBroker({ async *stream() { yield { content: 'unused' } } }, () => ({ expires_at: Date.now() + (process.platform === 'win32' ? 800 : 80) }), async (f, broker) => {
    await vi.waitFor(() => expect(countMethod(f.rpc, 'provider.relay.revoke')).toBeGreaterThan(0), { timeout: 3_000 })
    expect(await requestLocalProviderBroker(broker.path, frame())).toEqual({ error: 'grant_unavailable' })
    await broker.close(); expect(countMethod(f.rpc, 'provider.relay.authorize')).toBe(1); await expect(stat(broker.path)).rejects.toThrow()
  }))

it('cancels a late authorization before opening a socket and revokes the resulting grant', async () => {
  const authorization = Promise.withResolvers<unknown>(), controller = new AbortController()
  const rpc = vi.fn(async (m: string) => m === 'provider.relay.authorize' ? authorization.promise : { ok: true })
  const rejected = expect(createLocalProviderBroker(rpc, consent(), controller.signal)).rejects.toThrow('Local provider bridge is unavailable')
  controller.abort(); authorization.resolve({ ok: true, grant: { id: 'a'.repeat(32) } }); await rejected
  expect(rpc).toHaveBeenCalledWith('provider.relay.revoke', { id: 'a'.repeat(32) })
  await expect(createLocalProviderBroker(rpc, consent(), controller.signal)).rejects.toThrow()
  expect(countMethod(rpc, 'provider.relay.authorize')).toBe(1)
})

it.each([
  { version: 1, model: 'wrong-model', reasoning: { shape: 'inherent', efforts: [], canDisable: false, provenance: 'bundled_catalog' } },
  { version: 1, model: 'gpt-4o', api_key: 'synthetic-private-key', reasoning: { shape: 'inherent', efforts: [], canDisable: false, provenance: 'bundled_catalog' } }
])('rejects invalid local capability metadata and revokes the already-created authority', async capabilities => {
  const rpc = vi.fn(async (m: string) => m === 'provider.relay.authorize' ? { ok: true, grant: { id: 'b'.repeat(32), capabilities } } : { ok: true })
  await expect(createLocalProviderBroker(rpc, consent())).rejects.toThrow('Local provider bridge is unavailable')
  expect(rpc).toHaveBeenCalledWith('provider.relay.revoke', { id: 'b'.repeat(32) })
})

it('rejects malformed, oversized and pipelined frames without forwarding raw diagnostics', async () => {
  const rpc = vi.fn(async (m: string) => m === 'provider.relay.authorize' ? { ok: true, grant: { id: 'a'.repeat(32) } } : m === 'provider.relay.next' ? Promise.reject(new Error('synthetic-private-diagnostic')) : { ok: true })
  const broker = await createLocalProviderBroker(rpc, consent())
  const raw = (data: string) => new Promise<string>(resolve => {
    let res = ''; const s = createConnection(broker.path, () => s.write(data))
    s.on('data', c => { res += String(c) }); s.on('error', () => {}); s.on('close', () => resolve(res))
  })
  try {
    expect(await raw('{secret}\n')).toBe(''); expect(await raw('{}\n{}\n')).toBe(''); expect(await raw('x'.repeat(16 * 1024 * 1024 + 4097))).toBe('')
    expect(countMethod(rpc, 'provider.relay.next')).toBe(0)
    expect(await requestLocalProviderBroker(broker.path, frame())).toEqual({ error: 'grant_unavailable' })
    expect(await requestLocalProviderBroker(broker.path, { ...frame(), token: 'unwanted' })).toEqual({ error: 'invalid_request' })
  } finally { await broker.close() }
})

it('bounds stalled connections and still permits service after they close', async () => {
  const rpc = vi.fn(async (m: string) => m === 'provider.relay.authorize' ? { ok: true, grant: { id: 'a'.repeat(32) } } : { ok: true, reply: { done: true } })
  const broker = await createLocalProviderBroker(rpc, consent()), sockets: Socket[] = []
  try {
    for (let i = 0; i < 16; i++) await new Promise<void>(r => sockets.push(createConnection(broker.path, r)))
    expect(await requestLocalProviderBroker(broker.path, frame())).toEqual({ error: 'grant_unavailable' })
    for (const s of sockets) s.destroy()
    await vi.waitFor(async () => expect(await requestLocalProviderBroker(broker.path, frame())).toEqual({ done: true }))
  } finally { for (const s of sockets) s.destroy(); await broker.close() }
})

it('decodes split UTF-8 replies and rejects oversized responses without exposing their content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xr-broker-peer-')), path = testSocketPath(dir, 'test'); let oversized = false
  const server = createServer(s => s.once('data', () => {
    if (oversized) { s.end('x'.repeat(1024 * 1024 + 4097)); return }
    const payload = Buffer.from(JSON.stringify({ done: true, deltas: [{ content: '🌍' }] }) + '\n'), split = payload.indexOf(Buffer.from('🌍')) + 1
    s.write(payload.subarray(0, split)); setTimeout(() => s.end(payload.subarray(split)), 5)
  }))
  await new Promise<void>(r => server.listen(path, r))
  const readTestPeer = () => new Promise<unknown>((resolve, reject) => {
    const peer = createConnection({ path })
    peer.once('error', reject)
    peer.once('connect', () => peer.write('{}\n'))
    readBrokerReply(peer, reply => { peer.destroy(); resolve(reply) })
  })
  try {
    if (process.platform === 'win32') expect(await requestLocalProviderBroker(path, frame())).toEqual({ error: 'grant_unavailable' })
    expect(await readTestPeer()).toMatchObject({ deltas: [{ content: '🌍' }] })
    oversized = true; expect(await readTestPeer()).toEqual({ error: 'grant_unavailable' })
  } finally { await new Promise<void>(r => server.close(() => r())); await rm(dir, { recursive: true, force: true }) }
})

it('runs a remote native turn through two daemons and the local broker, then fails closed after revocation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xr-broker-remote-'))
  await withBroker({ async *stream() { yield { content: 'Reply through the local broker.' } } }, { workspace: dir }, async (_f, broker) => {
    const bindings = new RemoteProviderBindings(), fallback = vi.fn(), events: unknown[] = []
    const runner = new AgentTurnRunner({ model: 'gpt-4o', tools: [], remoteProviderBindings: bindings, llm: { async *stream() { fallback(); yield { content: 'unapproved fallback' } } } })
    const runtime = new InMemoryDaemonRuntime(runner, { currentProjectDirectory: dir, sessionDirectory: join(dir, 'sessions'), model: 'gpt-4o' })
    const socketPath = testSocketPath(dir, 'rpc')
    const server = new DaemonServer({ ...storage(dir), runtime, projectDirectory: dir, socketPath, profileStore: new ProfileStore(join(dir, 'profiles.json')), remoteProviderBindings: bindings })
    let binding = ''
    const gateway = new GatewayClient({ externalSocketPath: socketPath, projectDir: dir, providerRelay: (id, value, signal) => id === binding ? requestLocalProviderBroker(broker.path, value, signal) : Promise.resolve({ error: 'grant_unavailable' }) })
    gateway.on('event', e => events.push(e))
    try {
      await server.start(); await gateway.start(); await gateway.request('session.create')
      binding = (await gateway.request<{ binding: { binding: string } }>('provider.remote.bind', { consent: true, source: 'local fixture', profile: 'local', model: 'gpt-4o' })).binding.binding
      await gateway.request('turn.submit', { text: 'Run with my approved local provider.' })
      await vi.waitFor(() => expect(JSON.stringify(runtime.listSessions())).toContain('Reply through the local broker.'), { timeout: 5000 })
      await vi.waitFor(() => expect(runtime.listSessions().every(s => !s.activeTurnId)).toBe(true))
      await vi.waitFor(async () => expect(await gateway.request('session.status', { history_limit: 0, structured: true })).toMatchObject({ provider_binding_busy: false }))
      expect(JSON.stringify(events)).not.toContain('provider.remote.request'); expect(JSON.stringify(events)).not.toContain('synthetic-private-key')
      await broker.close(); await gateway.request('turn.submit', { text: 'After revocation.' })
      await vi.waitFor(() => expect(JSON.stringify(events)).toContain('Local provider grant is unavailable'), { timeout: 5000 }); expect(fallback).not.toHaveBeenCalled()
    } finally { gateway.close(); await server.stop(); await runtime.shutdown(); await rm(dir, { recursive: true, force: true }) }
  })
})
