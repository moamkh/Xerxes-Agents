// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'

import { checkForAppUpdate, installerAssetName } from '../src/desktop/main/appUpdate.js'
import { installWindowsAppUpdate, validateWindowsPackage, windowsSwapScript, type WindowsInstallOptions } from '../src/desktop/main/windowsAppUpdate.js'

const CURRENT = '0.8.9', NEXT = '0.9.0', TAG = `v${NEXT}`
const ASSET_NAME = `Xerxes-Agents-${NEXT}-Windows-x64.zip`
const ASSET_URL = `https://github.com/moamkh/Xerxes-Agents/releases/download/${TAG}/${ASSET_NAME}`
const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

const CRC_TABLE = Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  return crc >>> 0
})
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

interface Entry {
  readonly name: string
  readonly data?: string | Buffer
  readonly directory?: boolean
  readonly method?: 0 | 8
  readonly external?: number
  readonly madeBy?: number
  readonly declaredSize?: number
  readonly crc?: number
}

function zip(entries: readonly Entry[]): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8'), plain = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? '')
    const method = entry.method ?? 0, compressed = method === 8 ? deflateRawSync(plain) : plain, crc = entry.crc ?? crc32(plain), size = entry.declaredSize ?? plain.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(entry.madeBy ?? 0, 4); header.writeUInt16LE(20, 6); header.writeUInt16LE(0x800, 8); header.writeUInt16LE(method, 10)
    header.writeUInt32LE(crc, 16); header.writeUInt32LE(compressed.length, 20); header.writeUInt32LE(size, 24); header.writeUInt16LE(name.length, 28)
    header.writeUInt32LE((entry.external ?? (entry.directory ? 0x10 : 0)) >>> 0, 38); header.writeUInt32LE(offset, 42)
    locals.push(local, name, compressed); central.push(header, name)
    offset += local.length + name.length + compressed.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

function packageEntries(version = NEXT, marker = 'Xerxes Agents'): Entry[] {
  return [
    { name: './', directory: true }, { name: './resources/', directory: true }, { name: './resources/app/', directory: true }, { name: './resources/runtime/', directory: true },
    { name: './.xerxes-windows-package', data: marker, method: 8 },
    { name: './resources/app/package.json', data: JSON.stringify({ productName: 'Xerxes Agents', version, main: 'main.js' }), method: 8 },
    { name: './resources/app/main.js', data: 'main', method: 8 }, { name: './Xerxes Agents.exe', data: 'electron', method: 8 },
    { name: './resources/bun.exe', data: 'bun', method: 8 }, { name: './resources/runtime/cli.js', data: 'cli', method: 8 },
    { name: './resources/runtime/build-id', data: '7a1b2c3d4e5f6071\n' },
  ]
}

async function writePackage(root: string, version = CURRENT, marker = 'Xerxes Agents'): Promise<void> {
  await mkdir(join(root, 'resources', 'app'), { recursive: true }); await mkdir(join(root, 'resources', 'runtime'), { recursive: true })
  await Promise.all([
    writeFile(join(root, '.xerxes-windows-package'), marker),
    writeFile(join(root, 'resources', 'app', 'package.json'), JSON.stringify({ productName: 'Xerxes Agents', version, main: 'main.js' })),
    writeFile(join(root, 'resources', 'app', 'main.js'), 'old-main'), writeFile(join(root, 'Xerxes Agents.exe'), 'old-electron'),
    writeFile(join(root, 'resources', 'bun.exe'), 'old-bun'), writeFile(join(root, 'resources', 'runtime', 'cli.js'), 'old-cli'),
    writeFile(join(root, 'resources', 'runtime', 'build-id'), '561c7d4612e23e8d\n'),
  ])
}

async function installed(marker = 'Xerxes Agents'): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'xerxes-windows-update-test-')); roots.push(root)
  const install = join(root, 'Xerxes Agents-win32-x64'); await mkdir(install); await writePackage(install, CURRENT, marker)
  return install
}

function options(installRoot: string, payload: Buffer, spawned: string[][], over: Partial<WindowsInstallOptions> = {}): WindowsInstallOptions {
  return {
    asset: { name: ASSET_NAME, url: ASSET_URL, size: payload.length, sha256: createHash('sha256').update(payload).digest('hex') },
    installRoot, currentVersion: CURRENT, releaseVersion: NEXT, releaseTag: TAG, pid: 4242,
    ports: { fetch: async () => new Response(new Uint8Array(payload)), spawnDetached: argv => { spawned.push([...argv]) } }, ...over,
  }
}

function release(extra: Record<string, unknown> = {}) {
  return {
    tag_name: TAG, draft: false, prerelease: false, html_url: `https://github.com/moamkh/Xerxes-Agents/releases/tag/${TAG}`, body: 'Windows update', assets: [{ name: ASSET_NAME, browser_download_url: ASSET_URL, size: 1234, digest: `sha256:${'a'.repeat(64)}` }], ...extra,
  }
}
const github = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

describe('Windows release selection', () => {
  test('offers only the exact newer stable x64 artifact from the trusted repository', async () => {
    expect(installerAssetName(NEXT, 'win32', 'x64')).toBe(ASSET_NAME)
    expect(installerAssetName(NEXT, 'win32', 'arm64')).toBeUndefined()
    expect(await checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release()) })).toMatchObject({ kind: 'available', release: { version: NEXT, tag: TAG, asset: { name: ASSET_NAME, url: ASSET_URL, sha256: 'a'.repeat(64) } } })
    expect(await checkForAppUpdate({ currentVersion: NEXT, platform: 'win32', arch: 'x64', fetch: github(release()) })).toEqual({ kind: 'current', version: NEXT })
    for (const extra of [{ draft: true }, { prerelease: true }]) expect(await checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release(extra)) })).toMatchObject({ kind: 'current' })
    await expect(checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release({ tag_name: 'v0.9.0-rc.1' })) })).rejects.toThrow('unexpected tag')
  })

  test('rejects upstream ZIP assets, oversized metadata, and downgrades', async () => {
    const options = { currentVersion: CURRENT, platform: 'win32', arch: 'x64' }
    const asset = { name: ASSET_NAME, browser_download_url: ASSET_URL, size: 1234, digest: `sha256:${'a'.repeat(64)}` }
    const upstream = { ...asset, browser_download_url: ASSET_URL.replace('/moamkh/', '/erfanzar/') }
    await expect(checkForAppUpdate({ ...options, fetch: github(release({ assets: [upstream] })) })).rejects.toThrow('trusted moamkh/Xerxes-Agents')
    for (const size of [0, -1, 123.5, 1024 ** 3 + 1]) {
      await expect(checkForAppUpdate({ ...options, fetch: github(release({ assets: [{ ...asset, size }] })) })).rejects.toThrow('size')
    }
    expect(await checkForAppUpdate({ ...options, currentVersion: '1.0.0', fetch: github(release()) })).toEqual({ kind: 'current', version: '1.0.0' })
  })

  test('reports a missing artifact and rejects an untrusted URL or missing GitHub digest', async () => {
    const missing = await checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release({ assets: [] })) })
    expect(missing).toMatchObject({ kind: 'available', release: { version: NEXT } })
    expect(missing.kind === 'available' && missing.release.asset).toBeUndefined()
    await expect(checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release({ assets: [{ name: ASSET_NAME, browser_download_url: 'https://example.com/update.zip', size: 1234, digest: `sha256:${'a'.repeat(64)}` }] })) })).rejects.toThrow('trusted moamkh/Xerxes-Agents')
    await expect(checkForAppUpdate({ currentVersion: CURRENT, platform: 'win32', arch: 'x64', fetch: github(release({ assets: [{ name: ASSET_NAME, browser_download_url: ASSET_URL, size: 1234 }] })) })).rejects.toThrow('SHA-256 digest')
  })
})

describe('Windows package install', () => {
  test('accepts tar-style ./ entries, verifies and stages beside the install, then arms the fixed hidden helper', async () => {
    const install = await installed(), payload = zip(packageEntries()), spawned: string[][] = [], progress: number[] = []
    await installWindowsAppUpdate(options(install, payload, spawned, { onProgress: received => progress.push(received) }))
    expect(spawned).toHaveLength(1); expect(progress.at(-1)).toBe(payload.length)
    const argv = spawned[0]!
    expect(argv.slice(1, 8)).toEqual(['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', expect.any(String), '-OldPid'])
    const value = (name: string) => argv[argv.indexOf(name) + 1]!
    expect(value('-InstallRoot')).toBe(install); expect(value('-OldPid')).toBe('4242'); expect(value('-ExpectedVersion')).toBe(NEXT)
    expect(dirname(value('-Stage'))).toBe(dirname(install)); expect(dirname(value('-Backup'))).toBe(dirname(install)); expect(dirname(value('-Work'))).toBe(dirname(install))
    expect(await readFile(join(value('-Stage'), '.xerxes-windows-package'), 'utf8')).toBe('Xerxes Agents')
    expect(await validateWindowsPackage(value('-Stage'), NEXT)).toBe(NEXT)
    expect(await validateWindowsPackage(install, CURRENT)).toBe(CURRENT)
    expect(await readFile(value('-File'), 'utf8')).toBe(windowsSwapScript())
    expect(windowsSwapScript()).not.toContain(install)
  })

  test('missing digest, bad digest, wrong package identity and invalid existing installs never arm a helper', async () => {
    const install = await installed(), payload = zip(packageEntries()), spawned: string[][] = [], base = options(install, payload, spawned)
    const { sha256: _digest, ...withoutDigest } = base.asset
    await expect(installWindowsAppUpdate({ ...base, asset: withoutDigest })).rejects.toThrow('SHA-256')
    await expect(installWindowsAppUpdate({ ...base, asset: { ...base.asset, sha256: 'b'.repeat(64) } })).rejects.toThrow('checksum')
    await expect(installWindowsAppUpdate({ ...base, asset: { ...base.asset, size: payload.length + 1 } })).rejects.toThrow('incomplete')
    await expect(installWindowsAppUpdate({ ...base, asset: { ...base.asset, size: 1024 * 1024 * 1024 + 1 } })).rejects.toThrow('size')
    for (const url of ['https://example.com/update.zip', ASSET_URL.replace('/moamkh/', '/erfanzar/')]) {
      await expect(installWindowsAppUpdate({ ...base, asset: { ...base.asset, url } })).rejects.toThrow('trusted URL')
    }
    await expect(installWindowsAppUpdate(options(install, zip(packageEntries('0.9.1')), spawned))).rejects.toThrow(`version is not ${NEXT}`)
    const invalid = await installed('Xerxes Agents\n')
    let fetched = false
    await expect(installWindowsAppUpdate(options(invalid, payload, spawned, { ports: { fetch: async () => { fetched = true; return new Response(new Uint8Array(payload)) }, spawnDetached: () => undefined } }))).rejects.toThrow('marker')
    expect(fetched).toBe(false); expect(spawned).toEqual([])
  })

  for (const bad of [
    { label: 'zip slip', entry: { name: '../outside' } },
    { label: 'absolute path', entry: { name: '/outside' } },
    { label: 'reserved name', entry: { name: './resources/CON.exe' } },
    { label: 'alternate data stream', entry: { name: './resources/app/main.js:update' } },
    { label: 'trailing dot', entry: { name: './resources/app/main.js.' } },
    { label: 'case-insensitive duplicate', entry: { name: './XERXES AGENTS.EXE' } },
    { label: 'symlink', entry: { name: './resources/link', madeBy: 3 << 8, external: (0o120777 << 16) >>> 0 } },
    { label: 'oversized entry', entry: { name: './resources/oversized', declaredSize: 512 * 1024 * 1024 + 1 } },
    { label: 'bad CRC', entry: { name: './resources/corrupt', data: 'bad', crc: 123 } },
  ]) test(`rejects ${bad.label} without helper execution`, async () => {
    const install = await installed(), spawned: string[][] = []
    await expect(installWindowsAppUpdate(options(install, zip([...packageEntries(), bad.entry]), spawned))).rejects.toThrow()
    expect(spawned).toEqual([])
    expect(await readdir(dirname(install))).toEqual([install.slice(dirname(install).length + 1)])
    expect(await validateWindowsPackage(install, CURRENT)).toBe(CURRENT)
  })

  test('a helper launch failure cleans only staging and leaves the installed package untouched', async () => {
    const install = await installed(), payload = zip(packageEntries())
    await expect(installWindowsAppUpdate(options(install, payload, [], { ports: { fetch: async () => new Response(new Uint8Array(payload)), spawnDetached: () => { throw new Error('not started') } } }))).rejects.toThrow('not started')
    expect(await readdir(dirname(install))).toEqual([install.slice(dirname(install).length + 1)])
    expect(await validateWindowsPackage(install, CURRENT)).toBe(CURRENT)
  })
})

test('the static helper waits for the old PID, preserves a backup, rolls back, relaunches and never kills or elevates', () => {
  const script = windowsSwapScript()
  for (const expected of ['Wait-Process -Id $OldPid', '[IO.Directory]::Move($install, $backup)', '[IO.Directory]::Move($stage, $install)', '[IO.Directory]::Move($install, $stage)', '[IO.Directory]::Move($backup, $install)', 'Start-Process -FilePath', 'Update paths must be siblings', 'Assert-Package $install $CurrentVersion', 'Assert-Package $stage $ExpectedVersion', 'Assert-Package $backup $CurrentVersion']) expect(script).toContain(expected)
  for (const forbidden of ['Stop-Process', 'kill ', '-Verb RunAs', 'Invoke-Expression', 'Remove-Item -LiteralPath $backup']) expect(script).not.toContain(forbidden)
})
