// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

/** Consent-gated Windows x64 portable package updates. All host effects are bounded and injectable. */

import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { inflateRawSync } from 'node:zlib'

import { compareVersions, installerAssetName, MAX_WINDOWS_UPDATE_BYTES, RELEASES_REPOSITORY, type ReleaseAsset } from './appUpdate.js'

const PRODUCT = 'Xerxes Agents'
const MARKER = '.xerxes-windows-package'
const MAX_ENTRIES = 4096
const MAX_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024
const MAX_FILE_BYTES = 512 * 1024 * 1024
const MAX_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface WindowsInstallPorts {
  readonly fetch: Fetch
  readonly spawnDetached: (argv: readonly string[]) => void | Promise<void>
}

export interface WindowsInstallOptions {
  readonly asset: ReleaseAsset
  readonly installRoot: string
  readonly currentVersion: string
  readonly releaseVersion: string
  readonly releaseTag: string
  readonly pid: number
  readonly ports: WindowsInstallPorts
  readonly onProgress?: (received: number, total: number) => void
  readonly signal?: AbortSignal
}

interface ZipEntry {
  readonly rawName: Buffer
  readonly name: string
  readonly directory: boolean
  readonly flags: number
  readonly method: number
  readonly crc: number
  readonly compressedSize: number
  readonly size: number
  readonly offset: number
}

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

function zipName(raw: string): { readonly name: string; readonly directory: boolean } {
  if (!raw || raw.length > 1024 || raw.includes('\\') || raw.includes('\0') || raw.startsWith('/')) throw new Error('The update archive contains an unsafe path')
  const directory = raw.endsWith('/')
  const parts: string[] = []
  const input = raw.split('/')
  for (let index = 0; index < input.length; index++) {
    const part = input[index]!
    if (!part) {
      if (index === input.length - 1 && directory) continue
      throw new Error('The update archive contains an empty path segment')
    }
    if (part === '.') continue
    if (part === '..' || /[:\x00-\x1f]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)(?:\.|$)/i.test(part)) {
      throw new Error(`The update archive contains an unsafe path: ${raw.slice(0, 160)}`)
    }
    parts.push(part)
  }
  const name = parts.join('/')
  if (!name && (!directory || raw !== './')) throw new Error('The update archive contains an empty path')
  return { name, directory }
}

async function readAt(file: Awaited<ReturnType<typeof open>>, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await file.read(buffer, 0, length, offset)
  if (bytesRead !== length) throw new Error('The update archive is truncated')
  return buffer
}

async function readZipEntries(archive: string): Promise<{ readonly file: Awaited<ReturnType<typeof open>>; readonly entries: readonly ZipEntry[] }> {
  const file = await open(archive, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size < 22 || info.size > MAX_WINDOWS_UPDATE_BYTES) throw new Error('The update archive has an invalid size')
    const tailLength = Math.min(info.size, 65_557)
    const tail = await readAt(file, info.size - tailLength, tailLength)
    let eocd = -1
    for (let offset = tail.length - 22; offset >= 0; offset--) {
      if (tail.readUInt32LE(offset) === 0x06054b50) { eocd = offset; break }
    }
    if (eocd < 0 || eocd + 22 + tail.readUInt16LE(eocd + 20) !== tail.length) throw new Error('The update archive has no valid end record')
    const entriesOffset = info.size - tailLength + eocd
    if (tail.readUInt16LE(eocd + 4) !== 0 || tail.readUInt16LE(eocd + 6) !== 0) throw new Error('Multi-disk update archives are not supported')
    const count = tail.readUInt16LE(eocd + 10), centralSize = tail.readUInt32LE(eocd + 12), centralOffset = tail.readUInt32LE(eocd + 16)
    if (count === 0 || count > MAX_ENTRIES || count !== tail.readUInt16LE(eocd + 8) || centralSize > MAX_CENTRAL_DIRECTORY_BYTES ||
        centralOffset + centralSize !== entriesOffset || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('The update archive directory is invalid or unsupported')
    const central = await readAt(file, centralOffset, centralSize)
    const entries: ZipEntry[] = [], names = new Set<string>(), files = new Set<string>(), directories = new Set<string>()
    let cursor = 0, total = 0
    const decoder = new TextDecoder('utf-8', { fatal: true })
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50) throw new Error('The update archive has a malformed directory entry')
      const madeBy = central.readUInt16LE(cursor + 4), flags = central.readUInt16LE(cursor + 8), method = central.readUInt16LE(cursor + 10)
      const crc = central.readUInt32LE(cursor + 16), compressedSize = central.readUInt32LE(cursor + 20), size = central.readUInt32LE(cursor + 24)
      const nameLength = central.readUInt16LE(cursor + 28), extraLength = central.readUInt16LE(cursor + 30), commentLength = central.readUInt16LE(cursor + 32)
      const external = central.readUInt32LE(cursor + 38), offset = central.readUInt32LE(cursor + 42), end = cursor + 46 + nameLength + extraLength + commentLength
      if (end > central.length || central.readUInt16LE(cursor + 34) !== 0 || (flags & 1) !== 0 || (flags & ~0x080e) !== 0 ||
          (method !== 0 && method !== 8) || compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) {
        throw new Error('The update archive uses an unsupported or unsafe ZIP feature')
      }
      const rawName = central.subarray(cursor + 46, cursor + 46 + nameLength)
      let decoded: string
      try { decoded = decoder.decode(rawName) } catch { throw new Error('The update archive contains a non-UTF-8 path') }
      const parsed = zipName(decoded), unixMode = external >>> 16, kind = unixMode & 0o170000
      const unixEntry = (madeBy >>> 8) === 3 && kind !== 0
      if ((external & 0x440) !== 0 || (unixEntry && kind !== 0o040000 && kind !== 0o100000)) throw new Error('The update archive contains a link or reparse point')
      const directory = parsed.directory || (external & 0x10) !== 0 || (unixEntry && kind === 0o040000)
      if (directory && (size !== 0 || compressedSize !== 0 || method !== 0)) throw new Error('The update archive contains a non-empty directory')
      if (size > MAX_FILE_BYTES || compressedSize > MAX_WINDOWS_UPDATE_BYTES) throw new Error('An update archive entry exceeds the safety limit')
      total += size
      if (total > MAX_EXTRACTED_BYTES) throw new Error('The update archive expands beyond the safety limit')
      const local = await readAt(file, offset, 30)
      if (local.readUInt32LE(0) !== 0x04034b50 || local.readUInt16LE(6) !== flags || local.readUInt16LE(8) !== method) throw new Error('The update archive headers disagree')
      const localNameLength = local.readUInt16LE(26), localExtraLength = local.readUInt16LE(28), dataOffset = offset + 30 + localNameLength + localExtraLength
      const localName = await readAt(file, offset + 30, localNameLength)
      if (!localName.equals(rawName) || dataOffset + compressedSize > centralOffset) throw new Error('The update archive has an invalid local entry')
      if (parsed.name) {
        const key = parsed.name.toLowerCase()
        if (names.has(key)) throw new Error(`The update archive contains a duplicate path: ${parsed.name}`)
        names.add(key)
        if (directory) directories.add(key)
        else files.add(key)
        entries.push({ rawName, name: parsed.name, directory, flags, method, crc, compressedSize, size, offset: dataOffset })
      } else if (!directory) throw new Error('The update archive has an invalid root entry')
      cursor = end
    }
    if (cursor !== central.length) throw new Error('The update archive has trailing directory data')
    for (const file of files) {
      if (directories.has(file)) throw new Error('The update archive contains conflicting file and directory paths')
      const segments = file.split('/')
      for (let part = 1; part < segments.length; part++) if (files.has(segments.slice(0, part).join('/'))) throw new Error('The update archive contains a file inside another file')
    }
    return { file, entries }
  } catch (error) {
    await file.close()
    throw error
  }
}

async function makeDirectory(path: string): Promise<void> {
  try { await mkdir(path) }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
  }
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Unsafe extraction directory: ${path}`)
}

async function extractZip(archive: string, stage: string): Promise<void> {
  const { file, entries } = await readZipEntries(archive)
  try {
    for (const entry of entries) {
      const destination = join(stage, ...entry.name.split('/'))
      if (entry.directory) { await makeDirectory(destination); continue }
      await makeDirectory(dirname(destination))
      const compressed = await readAt(file, entry.offset, entry.compressedSize)
      const bytes = entry.method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size + 1) })
      if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new Error(`The update archive entry is corrupt: ${entry.name}`)
      const output = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600)
      try { await output.writeFile(bytes) } finally { await output.close() }
    }
  } finally { await file.close() }
}

async function plainFile(path: string, maxBytes: number): Promise<Buffer> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > maxBytes) throw new Error(`Missing, redirected, or oversized package file: ${path}`)
  return readFile(path)
}

/** Revalidates the marker, package identity, executable and bundled runtime without executing them. */
export async function validateWindowsPackage(root: string, expectedVersion: string | undefined): Promise<string> {
  const info = await lstat(root)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The Windows update package is not a plain directory')
  if ((await plainFile(join(root, MARKER), 64)).toString('utf8') !== PRODUCT) throw new Error('The Windows package marker is not exactly Xerxes Agents')
  const raw = (await plainFile(join(root, 'resources', 'app', 'package.json'), 64 * 1024)).toString('utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The Windows package metadata is invalid')
  const metadata = parsed as Record<string, unknown>
  if (metadata.productName !== PRODUCT || metadata.main !== 'main.js' || typeof metadata.version !== 'string' || !VERSION_RE.test(metadata.version)) {
    throw new Error('The Windows package product, entry point, or stable version is invalid')
  }
  if (expectedVersion !== undefined && metadata.version !== expectedVersion) throw new Error(`The Windows package version is not ${expectedVersion}`)
  for (const relative of ['Xerxes Agents.exe', 'resources/app/main.js', 'resources/bun.exe', 'resources/runtime/cli.js']) {
    await plainFile(join(root, ...relative.split('/')), MAX_FILE_BYTES)
  }
  const buildId = (await plainFile(join(root, 'resources', 'runtime', 'build-id'), 256)).toString('utf8').trim()
  if (!/^[a-f0-9]{16,64}$/.test(buildId)) throw new Error('The Windows package runtime build id is invalid')
  return metadata.version
}

export function windowsSwapScript(): string {
  return String.raw`param(
  [Parameter(Mandatory=$true)][int]$OldPid,
  [Parameter(Mandatory=$true)][string]$InstallRoot,
  [Parameter(Mandatory=$true)][string]$Stage,
  [Parameter(Mandatory=$true)][string]$Backup,
  [Parameter(Mandatory=$true)][string]$Work,
  [Parameter(Mandatory=$true)][string]$CurrentVersion,
  [Parameter(Mandatory=$true)][string]$ExpectedVersion
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Full-Path([string]$Path) {
  if (-not [IO.Path]::IsPathRooted($Path)) { throw 'Update paths must be absolute' }
  return [IO.Path]::GetFullPath($Path).TrimEnd('\')
}
function Assert-PackageFile([string]$Path, [long]$Maximum = 536870912) {
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -le 0 -or $item.Length -gt $Maximum) { throw 'Unsafe package file' }
}
function Assert-Package([string]$Root, [string]$Version) {
  $item = Get-Item -LiteralPath $Root -Force
  if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe package directory' }
  $marker = Join-Path $Root '.xerxes-windows-package'
  Assert-PackageFile $marker 64
  if ([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($marker)) -cne 'Xerxes Agents') { throw 'Wrong package marker' }
  $package = Join-Path $Root 'resources\app\package.json'
  Assert-PackageFile $package 65536
  $metadata = [IO.File]::ReadAllText($package, [Text.UTF8Encoding]::new($false, $true)) | ConvertFrom-Json
  if ($metadata.productName -cne 'Xerxes Agents' -or $metadata.main -cne 'main.js' -or [string]$metadata.version -cne $Version -or [string]$metadata.version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'Wrong package identity' }
  foreach ($relative in @('Xerxes Agents.exe', 'resources\app\main.js', 'resources\bun.exe', 'resources\runtime\cli.js')) { Assert-PackageFile (Join-Path $Root $relative) }
  $build = Join-Path $Root 'resources\runtime\build-id'
  Assert-PackageFile $build 256
  if ([IO.File]::ReadAllText($build).Trim() -notmatch '^[a-f0-9]{16,64}$') { throw 'Wrong runtime build id' }
}
$install = Full-Path $InstallRoot
$stage = Full-Path $Stage
$backup = Full-Path $Backup
$work = Full-Path $Work
$parent = [IO.Path]::GetDirectoryName($install)
if (-not $parent) { throw 'Invalid install parent' }
foreach ($path in @($stage, $backup, $work)) {
  if (-not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetDirectoryName($path), $parent)) { throw 'Update paths must be siblings' }
}
if ((@($install, $stage, $backup, $work) | Select-Object -Unique).Count -ne 4) { throw 'Update paths must be distinct' }
$runningExe = Join-Path $install 'Xerxes Agents.exe'
$movedOld = $false
$launched = $false
try {
  Assert-Package $install $CurrentVersion
  Assert-Package $stage $ExpectedVersion
  $old = Get-Process -Id $OldPid -ErrorAction SilentlyContinue
  if ($old -and -not [StringComparer]::OrdinalIgnoreCase.Equals($old.Path, $runningExe)) { throw 'The old PID belongs to another process' }
  if ($old) { Wait-Process -Id $OldPid -ErrorAction Stop }
  Assert-Package $install $CurrentVersion
  Assert-Package $stage $ExpectedVersion
  if ([IO.Directory]::Exists($backup) -or [IO.File]::Exists($backup)) { throw 'Backup path already exists' }
  [IO.Directory]::Move($install, $backup)
  $movedOld = $true
  [IO.Directory]::Move($stage, $install)
  Assert-Package $install $ExpectedVersion
  Start-Process -FilePath (Join-Path $install 'Xerxes Agents.exe') -WorkingDirectory $install
  $launched = $true
} catch {
  if ($movedOld) {
    if ([IO.Directory]::Exists($install) -and -not [IO.Directory]::Exists($stage)) { [IO.Directory]::Move($install, $stage) }
    if ([IO.Directory]::Exists($backup) -and -not [IO.Directory]::Exists($install)) {
      Assert-Package $backup $CurrentVersion
      [IO.Directory]::Move($backup, $install)
    }
  }
  $old = Get-Process -Id $OldPid -ErrorAction SilentlyContinue
  if (-not $launched -and -not $old -and [IO.File]::Exists((Join-Path $install 'Xerxes Agents.exe'))) {
    Assert-Package $install $CurrentVersion
    Start-Process -FilePath (Join-Path $install 'Xerxes Agents.exe') -WorkingDirectory $install
  }
  throw
} finally {
  if ([IO.Directory]::Exists($work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}`
}

function validateRequest(options: WindowsInstallOptions): void {
  const { asset, releaseTag, releaseVersion } = options
  if (!VERSION_RE.test(releaseVersion) || !VERSION_RE.test(options.currentVersion) || (releaseTag !== releaseVersion && releaseTag !== `v${releaseVersion}`)) throw new Error('The Windows release or installed version is not a stable semantic version')
  const name = installerAssetName(releaseVersion, 'win32', 'x64')
  const url = `https://github.com/${RELEASES_REPOSITORY}/releases/download/${releaseTag}/${name}`
  if (!name || asset.name !== name || asset.url !== url || !asset.sha256 || !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_WINDOWS_UPDATE_BYTES) throw new Error('The Windows installer name, trusted URL, SHA-256 digest, or size is invalid')
  if (!Number.isSafeInteger(options.pid) || options.pid <= 1 || !isAbsolute(options.installRoot) || dirname(options.installRoot) === options.installRoot) throw new Error('The Windows update PID or install path is invalid')
}

async function download(options: WindowsInstallOptions, destination: string): Promise<void> {
  const response = await options.ports.fetch(options.asset.url, { headers: { 'User-Agent': 'xerxes-agents-desktop' }, ...(options.signal ? { signal: options.signal } : {}) })
  if (!response.ok || !response.body) throw new Error(`The download failed (${response.status})`)
  const reader = response.body.getReader(), output = createWriteStream(destination, { flags: 'wx' }), hash = createHash('sha256')
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > options.asset.size || received > MAX_WINDOWS_UPDATE_BYTES) throw new Error('The download exceeds its published size')
      hash.update(value)
      if (!output.write(value)) await new Promise<void>(resolve => output.once('drain', () => resolve()))
      options.onProgress?.(received, options.asset.size)
    }
  } finally {
    await new Promise<void>((resolve, reject) => output.end((error?: Error | null) => error ? reject(error) : resolve()))
  }
  if (received !== options.asset.size) throw new Error(`The download is incomplete (${received} of ${options.asset.size} bytes)`)
  if (hash.digest('hex') !== options.asset.sha256) throw new Error('The download does not match the checksum GitHub published for it')
}

/** Downloads and verifies a sibling-staged package, then arms only the fixed hidden PowerShell helper. */
export async function installWindowsAppUpdate(options: WindowsInstallOptions): Promise<void> {
  validateRequest(options)
  const installedVersion = await validateWindowsPackage(options.installRoot, options.currentVersion)
  if (compareVersions(options.releaseVersion, installedVersion) <= 0) throw new Error('The Windows release is not newer than the installed app')
  const parent = dirname(options.installRoot)
  try { await access(parent, constants.W_OK) } catch { throw new Error(`${parent} is not writable by this user; the update will not request elevation`) }
  const work = await mkdtemp(join(parent, '.xerxes-windows-update-'))
  let stage: string | undefined
  try {
    stage = await mkdtemp(join(parent, '.xerxes-windows-stage-'))
    const archive = join(work, 'update.zip')
    await download(options, archive)
    options.signal?.throwIfAborted()
    await extractZip(archive, stage)
    await validateWindowsPackage(stage, options.releaseVersion)
    const suffix = basename(work).replace(/^\.xerxes-windows-update-/, '')
    if (!suffix) throw new Error('The Windows update transaction has no unique suffix')
    const backup = join(parent, `.${basename(options.installRoot)}.previous-${suffix}`)
    if (dirname(stage) !== parent || dirname(backup) !== parent) throw new Error('The Windows update paths are not absolute siblings')
    const script = join(work, 'swap.ps1'), source = windowsSwapScript()
    await writeFile(script, source, { encoding: 'utf8', flag: 'wx', mode: 0o700 })
    if (await readFile(script, 'utf8') !== source) throw new Error('The update helper changed after it was written')
    options.signal?.throwIfAborted()
    await options.ports.spawnDetached([
      POWERSHELL, '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', script,
      '-OldPid', String(options.pid), '-InstallRoot', options.installRoot, '-Stage', stage, '-Backup', backup, '-Work', work,
      '-CurrentVersion', options.currentVersion, '-ExpectedVersion', options.releaseVersion,
    ])
  } catch (error) {
    if (stage) await rm(stage, { recursive: true, force: true })
    await rm(work, { recursive: true, force: true })
    throw error
  }
}
