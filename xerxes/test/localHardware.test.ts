// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'

import { BUILTIN_MODELS, GIB, catalogWithConfig, launchCtxSize, parseLocalConfig, selectModel } from '../src/local/catalog.js'
import { parseNvidiaSmi, probeHardware, type HardwarePorts, type HardwareProfile } from '../src/local/hardware.js'

const ports = (over: { platform: NodeJS.Platform; arch: string; mem?: number }, answers: Record<string, { exitCode: number; stdout: string } | 'throw'>): HardwarePorts => ({
  platform: over.platform, arch: over.arch, totalMemBytes: () => over.mem ?? 8 * GIB,
  async run(argv) { const a = answers[argv.join(' ')]; if (a === undefined || a === 'throw') throw new Error(`spawn ${argv[0]} ENOENT`); return a },
})

const hw = (over: Partial<HardwareProfile> & { totalMemBytes: number }): HardwareProfile =>
  ({ platform: 'win32', arch: 'x64', gpu: { vendor: 'none' }, ...over })

describe('probeHardware', () => {
  test('Windows uses native RAM figures even when the GPU tool is unavailable', async () => {
    for (const arch of ['x64', 'arm64']) {
      const out = await probeHardware(ports({ platform: 'win32', arch, mem: 24 * GIB }, {}))
      expect(out).toEqual({ platform: 'win32', arch, totalMemBytes: 24 * GIB, gpu: { vendor: 'none' } })
    }
  })

  test('NVIDIA VRAM is parsed from MiB and the largest GPU wins', async () => {
    const out = await probeHardware(ports({ platform: 'win32', arch: 'x64', mem: 32 * GIB }, {
      'nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits': { exitCode: 0, stdout: 'NVIDIA GeForce RTX 3060, 12288\nNVIDIA RTX 4090, 24564\n' },
    }))
    expect(out.gpu).toEqual({ vendor: 'nvidia', name: 'NVIDIA RTX 4090', vramBytes: 24564 * 1024 * 1024 }); expect(out.totalMemBytes).toBe(32 * GIB)
  })

  test('a missing probe binary means no GPU and never throws', async () => {
    const out = await probeHardware(ports({ platform: 'linux', arch: 'x64', mem: 16 * GIB }, {}))
    expect(out.gpu).toEqual({ vendor: 'none' }); expect(out.totalMemBytes).toBe(16 * GIB)
  })

  test('parseNvidiaSmi ignores junk lines', () => { expect(parseNvidiaSmi('garbage\n, 100\nGPU, abc\n')).toBeUndefined() })
})

describe('selectModel', () => {
  const catalog = BUILTIN_MODELS

  test('Windows selects from system RAM when no dedicated GPU is detected', () => {
    const pick = (gib: number) => selectModel(hw({ totalMemBytes: gib * GIB }), catalog)
    const at16 = pick(16), at20 = pick(20)
    expect(at16.ok && at16.entry.id).toBe('bonsai-9b')
    expect(at20.ok && at20.entry.id).toBe('ternary-bonsai-2-27b')
    expect(pick(11).ok).toBe(false)
  })

  test('NVIDIA uses VRAM, not system RAM', () => {
    const refused = selectModel(hw({ totalMemBytes: 128 * GIB, gpu: { vendor: 'nvidia', vramBytes: 8 * GIB } }), catalog)
    expect(refused.ok).toBe(false); expect(refused.basis).toBe('vram')
    const roomy = selectModel(hw({ totalMemBytes: 16 * GIB, gpu: { vendor: 'nvidia', vramBytes: 24 * GIB } }), catalog)
    expect(roomy.ok && roomy.entry.id).toBe('ternary-bonsai-2-27b')
  })

  test('other machines use system RAM and below 12 GiB suggest a cloud profile', () => {
    const fits = selectModel(hw({ totalMemBytes: 12 * GIB }), catalog), small = selectModel(hw({ totalMemBytes: 8 * GIB }), catalog)
    expect(fits.ok && fits.entry.id).toBe('bonsai-9b'); expect(small.ok).toBe(false)
    if (!small.ok) { expect(small.reason).toContain('cloud provider profile'); expect(small.basis).toBe('system-memory') }
  })
})

describe('catalog', () => {
  test('a built-in source is only a pinned Hugging Face file with its sha256 and size', () => {
    const big = BUILTIN_MODELS.find(m => m.id === 'ternary-bonsai-2-27b')
    expect(big?.source).toEqual({
      url: 'https://huggingface.co/prism-ml/Ternary-Bonsai-2-27B-gguf/resolve/839bd57023c1558945afea70a74fa83c054f35f9/Ternary-Bonsai-2-27B-Q2_0.gguf',
      sha256: '4f99aed01b8a877e153f9aa6569a4440fe17c59701cc0953e36d7f460549e70e', bytes: 7_626_008_928,
    })
    expect(big?.minLlamaCpp).toEqual({ build: 11_555, version: '0.7.0' })
    expect(BUILTIN_MODELS.find(m => m.id === 'bonsai-9b')?.source).toBeUndefined()
    expect(BUILTIN_MODELS.map(m => m.minMemoryBytes)).toEqual([12 * GIB, 20 * GIB])
  })

  test('config sources merge onto matching entries only', () => {
    const cfg = parseLocalConfig({ local: { models: { 'bonsai-9b': { url: 'https://example.test/b.gguf', sha256: 'A'.repeat(64), bytes: 10 } } } }, { XERXES_HOME: '/tmp/xh' })
    const merged = catalogWithConfig(cfg)
    expect(merged.find(m => m.id === 'bonsai-9b')?.source).toEqual({ url: 'https://example.test/b.gguf', sha256: 'a'.repeat(64), bytes: 10 })
    expect(merged.find(m => m.id === 'ternary-bonsai-2-27b')?.source?.url).toStartWith('https://huggingface.co/prism-ml/')
  })
})

describe('parseLocalConfig', () => {
  test('defaults', () => {
    const cfg = parseLocalConfig({}, { XERXES_HOME: '/tmp/xh' })
    expect(cfg.modelsDir).toBe(resolve('/tmp/xh', 'local', 'models')); expect(cfg.port).toBe(11581); expect(cfg.llamaServerPath).toBeUndefined(); expect(cfg.models).toEqual({})
  })

  test('env wins over the file', () => {
    const cfg = parseLocalConfig({ local: { port: 9000, llama_server_path: '/a/llama-server', models_dir: '/data/models' } }, { XERXES_LOCAL_PORT: '9100', XERXES_LOCAL_LLAMA_SERVER: '/b/llama-server', XERXES_LOCAL_MODELS_DIR: '/env/models' })
    expect(cfg).toMatchObject({ port: 9100, llamaServerPath: '/b/llama-server', modelsDir: '/env/models' })
  })

  test('invalid values are ValidationErrors naming the key', () => {
    for (const [runtime, key] of [
      [{ local: { port: 99999 } }, 'local.port'], [{ local: { nope: 1 } }, 'local.nope'],
      [{ local: { models: { 'bonsai-9b': { url: 'http://x.test/m.gguf', sha256: 'a'.repeat(64) } } } }, 'local.models.bonsai-9b.url'],
      [{ local: { models: { 'bonsai-9b': { url: 'https://x.test/m.gguf', sha256: 'zz' } } } }, 'local.models.bonsai-9b.sha256'],
      [{ local: { models: { 'made-up': { url: 'https://x.test/m.gguf', sha256: 'a'.repeat(64) } } } }, 'local.models.made-up'],
      [{ local: { models_dir: 'relative/dir' } }, 'local.models_dir'],
    ] as const) expect(() => parseLocalConfig(runtime, {})).toThrow(key)
  })
})

test("local.ctx_size raises the launch window up to the model's own, and refuses more", () => {
  const twentySeven = BUILTIN_MODELS.find(e => e.id === 'ternary-bonsai-2-27b')
  if (twentySeven === undefined) throw new Error('Ternary Bonsai 2 27B is missing from the catalog')
  expect(twentySeven.nativeContext).toBe(262144); expect(launchCtxSize(twentySeven, {})).toBe(16384)
  expect(launchCtxSize(twentySeven, parseLocalConfig({ local: { ctx_size: 131072 } }, {}))).toBe(131072)
  expect(parseLocalConfig({ local: { ctx_size: 4096 } }, { XERXES_LOCAL_CTX_SIZE: '65536' }).ctxSize).toBe(65536)
  expect(() => launchCtxSize(twentySeven, { ctxSize: 524288 })).toThrow(/262144-token window/)
  expect(() => parseLocalConfig({ local: { ctx_size: 100 } }, {})).toThrow(/local\.ctx_size/)
  expect(() => parseLocalConfig({}, { XERXES_LOCAL_CTX_SIZE: 'big' })).toThrow(/XERXES_LOCAL_CTX_SIZE/)
})
