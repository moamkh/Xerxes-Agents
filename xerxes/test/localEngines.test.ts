// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { BUILTIN_MODELS, GIB, type CatalogEntry } from '../src/local/catalog.js'
import { NO_ENGINE_HELP, runLocalCommand as run, type LocalCommandPorts, type SaveLocalProfileInput } from '../src/local/command.js'
import { checkLlamaCpp, compareVersions, parseLlamaCppVersion } from '../src/local/engineVersion.js'
import type { HardwareProfile } from '../src/local/hardware.js'
import type { LmStudioEngine } from '../src/local/lmstudio.js'
import { createLocalServer, type LocalServer, type ManagedEngine, type ServerPorts, type ServerStatus, type StartOptions } from '../src/local/server.js'
import { makeTempDir } from './support/tempWorkspace.js'

let dir: string
beforeEach(async () => { dir = await makeTempDir('xerxes-local-engines-') })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
const windows24: HardwareProfile = { platform: 'win32', arch: 'x64', totalMemBytes: 24 * GIB, gpu: { vendor: 'none' } }

describe('engine versions', () => {
  test('llama.cpp releases report a version and a build; older builds only a build', () => {
    expect(parseLlamaCppVersion('version: 0.9.0 (build 11683, commit a1b2c3d)\nbuilt with clang for arm64')).toEqual({ version: '0.9.0', build: 11683 })
    expect(parseLlamaCppVersion('version: 11236 (a1b2c3d)\nbuilt with cc')).toEqual({ build: 11236 })
    expect(parseLlamaCppVersion('version: 0.9.0 (build 0, commit unknown)')).toEqual({ version: '0.9.0' }); expect(parseLlamaCppVersion('llama-server: unknown option')).toEqual({})
  })
  test('the minimum is checked by build, else by release version, else it is unknown', () => {
    const min = { build: 11_555, version: '0.7.0' }
    expect(checkLlamaCpp({ build: 11_683, version: '0.9.0' }, min)).toMatchObject({ ok: true }); expect(checkLlamaCpp({ build: 11_236 }, min)).toEqual({ ok: false, reason: 'too-old', found: 'build 11236' })
    expect(checkLlamaCpp({ version: '0.6.0' }, min)).toEqual({ ok: false, reason: 'too-old', found: '0.6.0' }); expect(checkLlamaCpp({ version: '0.7.0' }, min)).toEqual({ ok: true, found: '0.7.0' })
    expect(checkLlamaCpp({}, min)).toEqual({ ok: false, reason: 'unknown' })
  })
  test('release versions compare numerically', () => {
    expect(compareVersions('0.32.10', '0.32.2')).toBeGreaterThan(0)
  })
})

function fakeProcesses(binaries: Record<string, string>) {
  const spawned: string[][] = [], ran: string[][] = [], alive = new Map<number, string>(); let nextPid = 500
  const f = { spawned, ran, versionOutput: undefined as string | undefined, existing: new Set(Object.values(binaries)) }
  const ports: ServerPorts = {
    which: name => binaries[name], exists: async p => f.existing.has(p), fetch: async () => ({ status: 200 }), isPidAlive: pid => alive.has(pid),
    commandOf: async pid => alive.get(pid), signal: pid => { alive.delete(pid) }, portInUse: async () => false, sleep: async () => undefined, now: () => Date.now(),
    spawn(argv, { logPath }) { spawned.push([...argv]); appendFileSync(logPath, 'starting\n'); const pid = nextPid++; alive.set(pid, argv.join(' ')); return { pid, exited: new Promise<number>(() => undefined) } },
    run: async argv => { ran.push([...argv]); if (f.versionOutput === undefined) throw new Error('cannot run'); return { exitCode: 0, output: f.versionOutput } },
  }
  return Object.assign(f, { ports })
}

describe('createLocalServer for Windows', () => {
  test("llama-server's version is its own --version, and a missing binary names the Windows installer", async () => {
    const f = fakeProcesses({ 'llama-server': '/opt/bin/llama-server' }); f.versionOutput = 'version: 0.9.0 (build 11683, commit a1b2c3d)'
    expect(await createLocalServer(f.ports, { stateDir: dir }).version()).toContain('build 11683'); expect(f.ran).toEqual([['/opt/bin/llama-server', '--version']])
    expect(String(await createLocalServer(fakeProcesses({}).ports, { stateDir: dir }).start({ modelPath: '/m', port: 1, ctxSize: 1 }).catch(e => e))).toContain('Install the Windows build')
  })
})

function engineHarness(hardware: HardwareProfile, options: { catalog?: readonly CatalogEntry[] } = {}) {
  const out: string[] = [], err: string[] = [], profiles: SaveLocalProfileInput[] = [], fetched: string[] = [], starts: Record<ManagedEngine | 'lmstudio', StartOptions[]> = { 'llama-server': [], lmstudio: [] }
  const idle: ServerStatus = { running: false, healthy: false, stale: false }
  const h = { binaries: { llama: '/opt/bin/llama-server' as string | undefined, lms: '/opt/lmstudio/bin/lms' as string | undefined }, versions: { llama: 'version: 0.9.0 (build 11683, commit a1b2c3d)' as string | undefined }, statuses: { 'llama-server': { ...idle } } as Record<ManagedEngine, ServerStatus> }
  const mkServer = (engine: ManagedEngine): LocalServer => ({
    engine, findBinary: async () => h.binaries.llama, version: async () => h.versions.llama,
    start: async s => (starts[engine].push(s), (h.statuses[engine] = { running: true, healthy: true, stale: false, pid: 77, port: s.port, model: s.modelPath })),
    stop: async () => (!h.statuses[engine].running ? { stopped: false, reason: 'not-running' } : ((h.statuses[engine] = { ...idle }), { stopped: true, pid: 77, forced: false })),
    status: async () => h.statuses[engine], recover: async () => ({ recovered: false, reason: 'not-managed' as const }),
  })
  const lmstudio: LmStudioEngine = {
    findBinary: async () => h.binaries.lms, listModels: async () => [{ modelKey: 'ternary-bonsai-2-27b-mlx', maxContextLength: 262_144 }], serverInfo: async () => ({ running: false, port: 1234 }),
    start: async s => (starts.lmstudio.push({ modelPath: s.modelKey, port: 1234, ctxSize: s.contextLength ?? 0 }), { running: true, healthy: true, stale: false, port: 1234, model: s.identifier, contextLength: s.contextLength ?? 16_384 }),
    stop: async () => ({ stopped: false, reason: 'not-running' }), status: async () => ({ ...idle }), recover: async () => ({ recovered: false, reason: 'not-managed' as const }),
  }
  const ports: LocalCommandPorts = {
    hardware: async () => hardware, fetch: async url => (fetched.push(url), new Response('not the real weights', { status: 200 })),
    server: mkServer('llama-server'), lmstudio, ...(options.catalog === undefined ? {} : { catalog: () => options.catalog! }),
    saveProfile: async i => { profiles.push(i) }, stdout: t => out.push(t), stderr: t => err.push(t), config: { local: { models_dir: join(dir, 'models') } }, env: { XERXES_HOME: dir },
  }
  return Object.assign(h, { ports, out, err, profiles, fetched, starts })
}
const body = (h: ReturnType<typeof engineHarness>): Record<string, any> => JSON.parse(h.out.at(-1) ?? '{}')

describe('xerxes local picks engines in the order llama-server, LM Studio', () => {
  test('with llama-server installed it is used, and the 27B downloads from the pinned Hugging Face file', async () => {
    const h = engineHarness(windows24); expect(await run(['setup', '--json'], h.ports)).toBe(1)
    expect(h.err.join('')).toContain('Engine: llama-server'); expect(h.err.join('')).toContain('Model: ternary-bonsai-2-27b')
    expect(h.fetched).toEqual([BUILTIN_MODELS.find(e => e.id === 'ternary-bonsai-2-27b')!.source!.url])
    expect(body(h).error).toMatchObject({ code: 'SIZE_MISMATCH' }); expect(h.starts['llama-server']).toEqual([]); expect(h.profiles).toEqual([])
  })
  test('without llama-server, Windows falls through to LM Studio', async () => {
    const h = engineHarness(windows24); h.binaries.llama = undefined; expect(await run(['setup', '--json'], h.ports)).toBe(0); expect(body(h)).toMatchObject({ engine: 'lmstudio' }); expect(h.starts['llama-server']).toEqual([])
  })
  test('with no engine installed, setup names both and downloads nothing', async () => {
    const h = engineHarness(windows24); h.binaries = { llama: undefined, lms: undefined }; expect(await run(['setup', '--json'], h.ports)).toBe(1)
    expect(body(h).error).toEqual({ code: 'BINARY_NOT_FOUND', message: NO_ENGINE_HELP }); expect(h.fetched).toEqual([])
  })
  test('a llama.cpp build older than the 27B needs is refused before any download; --yes goes on', async () => {
    const h = engineHarness(windows24); h.versions.llama = 'version: 11236 (deadbee)'; expect(await run(['setup', '--json'], h.ports)).toBe(1)
    expect(body(h).error.code).toBe('ENGINE_TOO_OLD'); expect(body(h).error.message).toContain('b11555'); expect(body(h).error.message).toContain('gibberish'); expect(h.fetched).toEqual([])
    const unknown = engineHarness(windows24); unknown.versions.llama = undefined; expect(await run(['setup', '--json'], unknown.ports)).toBe(1); expect(body(unknown).error.code).toBe('ENGINE_VERSION_UNKNOWN')
    const forced = engineHarness(windows24); forced.versions.llama = 'version: 11236 (deadbee)'; expect(await run(['setup', '--yes', '--json'], forced.ports)).toBe(1)
    expect(forced.err.join('')).toContain('Continuing because of --yes'); expect(forced.fetched).toHaveLength(1)
  })
})

test('Windows refuses unsupported engines even with --yes, before any download', async () => {
  const h = engineHarness(windows24)
  expect(await run(['setup', '--engine', 'mlx', '--yes', '--json'], h.ports)).toBe(2)
  expect(h.fetched).toEqual([])
  expect(h.starts['llama-server']).toEqual([])
  expect(h.starts.lmstudio).toEqual([])
})
