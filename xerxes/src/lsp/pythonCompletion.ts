// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { mkdir, mkdtemp, rename, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { LspHost, type LspCompletionItem, type LspHostOptions } from './host.js'
import { LspManager } from './manager.js'
import { findVenvBin, isRegularFile } from './ruffFormat.js'

export const PYTHON_LSP_NODE_VERSION = 'v22.21.1', BASEDPYRIGHT_VERSION = '1.40.2', PYTHON_LSP_INSTALL_BYTES = 220 * 1024 * 1024, PYTHON_LSP_MIN_FREE_BYTES = 3 * 1024 ** 3
// https://nodejs.org/dist/v22.21.1/SHASUMS256.txt
const NODE_SHA256: Readonly<Record<string, string>> = { 'win32-x64': '3c624e9fbe07e3217552ec52a0f84e2bdc2e6ffa7348f3fdfb9fbf8f42e23fcf' }
const BASEDPYRIGHT_SHA256 = '5d1073a0e61a1adc6b40b2bed4489017aa5c1336aa8e6fdcb7157b9bf26f3fab'
export interface PythonLspPorts { readonly fetch?: (url: string, init: { signal: AbortSignal }) => Promise<Response>; readonly freeBytes?: (directory: string) => Promise<number>; readonly extract?: (archive: string, destination: string, members: readonly string[]) => Promise<void>; readonly platform?: string; readonly arch?: string; readonly digests?: { readonly node?: Readonly<Record<string, string>>; readonly basedpyright?: string }; readonly start?: (options: LspHostOptions, signal: AbortSignal) => Promise<LspHost> }
export interface PythonLspPaths { readonly root: string; readonly target: string; readonly node: string; readonly server: string }
export interface PythonCompletionRequest { readonly filePath: string; readonly text: string; readonly line: number; readonly character: number }
export interface PythonCompletion { complete(root: string, request: PythonCompletionRequest, signal?: AbortSignal): Promise<{ readonly items: readonly LspCompletionItem[]; readonly incomplete: boolean }>; close(): Promise<void> }

export function pythonLspPaths(home: string, platform: string = process.platform, arch: string = process.arch): PythonLspPaths {
  const target = `${platform}-${arch}`, root = join(home, 'lsp', 'python')
  return { root, target, node: join(root, `node-${PYTHON_LSP_NODE_VERSION}-${target}`, 'node.exe'), server: join(root, `basedpyright-${BASEDPYRIGHT_VERSION}`, 'package', 'langserver.index.js') }
}
async function installArchive(root: string, url: string, digest: string, final: string, members: readonly string[], inner: string | undefined, ports: PythonLspPorts, signal: AbortSignal): Promise<void> {
  const stage = await mkdtemp(join(root, '.stage-'))
  try {
    const archive = join(stage, url.endsWith('.zip') ? 'download.zip' : 'download.tgz'), out = join(stage, 'out'), res = await (ports.fetch ?? ((i, init) => fetch(i, init)))(url, { signal })
    if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`)
    const hasher = new Bun.CryptoHasher('sha256'), sink = Bun.file(archive).writer(), reader = res.body.getReader()
    let size = 0
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; if ((size += value.byteLength) > 100 * 1024 * 1024) throw new Error('Download is larger than expected; nothing was installed'); hasher.update(value); sink.write(value) } }
    finally { await sink.end() }
    if (hasher.digest('hex') !== digest) throw new Error('Download checksum mismatch; nothing was installed')
    await mkdir(out)
    await (ports.extract ?? (async (a, d, m) => { if (await Bun.spawn([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), '-xf', a, '-C', d, ...m], { windowsHide: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).exited !== 0) throw new Error('Could not unpack the downloaded archive') }))(archive, out, members)
    await rm(final, { recursive: true, force: true }); await rename(inner ? join(out, inner) : out, final)
  } finally { await rm(stage, { recursive: true, force: true }) }
}
/** Install the pinned Node and basedpyright under <home>/lsp/python unless already there. */
export async function installPythonLsp(home: string, ports: PythonLspPorts = {}, signal: AbortSignal = AbortSignal.timeout(300_000)): Promise<PythonLspPaths> {
  const paths = pythonLspPaths(home, ports.platform, ports.arch), nodeDigest = (ports.digests?.node ?? NODE_SHA256)[paths.target]
  if (paths.target !== 'win32-x64' || !nodeDigest) throw new Error(`Python completion is not available on ${paths.target}`)
  const haveNode = await isRegularFile(paths.node), haveServer = await isRegularFile(paths.server)
  if (haveNode && haveServer) return paths
  await mkdir(paths.root, { recursive: true, mode: 0o700 })
  const free = await (ports.freeBytes ?? (async d => { const i = await statfs(d); return Number(i.bavail) * Number(i.bsize) }))(paths.root)
  if (free - PYTHON_LSP_INSTALL_BYTES < PYTHON_LSP_MIN_FREE_BYTES) throw new Error(`Python completion needs about ${Math.round(PYTHON_LSP_INSTALL_BYTES / 1024 ** 2)} MB and would leave less than 3 GB free (${(free / 1024 ** 3).toFixed(1)} GB free now). Nothing was installed.`)
  if (!haveNode) {
    const name = `node-${PYTHON_LSP_NODE_VERSION}-win-x64`
    await installArchive(paths.root, `https://nodejs.org/dist/${PYTHON_LSP_NODE_VERSION}/${name}.zip`, nodeDigest,
      join(paths.root, `node-${PYTHON_LSP_NODE_VERSION}-${paths.target}`), [`${name}/node.exe`], name, ports, signal)
  }
  if (!haveServer) await installArchive(paths.root, `https://registry.npmjs.org/basedpyright/-/basedpyright-${BASEDPYRIGHT_VERSION}.tgz`, ports.digests?.basedpyright ?? BASEDPYRIGHT_SHA256, join(paths.root, `basedpyright-${BASEDPYRIGHT_VERSION}`), [], undefined, ports, signal)
  if (!await isRegularFile(paths.node) || !await isRegularFile(paths.server)) throw new Error('Python completion install is incomplete; retry')
  return paths
}
export async function pythonInterpreter(root: string): Promise<string | undefined> { return (await findVenvBin(root, 'python')) ?? Bun.which('python3') ?? Bun.which('python') ?? undefined }
export function pythonConfiguration(python: string | undefined): Readonly<Record<string, unknown>> {
  const analysis = { diagnosticMode: 'openFilesOnly', typeCheckingMode: 'off', autoImportCompletions: true }
  return { python: python ? { pythonPath: python } : {}, basedpyright: { analysis }, 'basedpyright.analysis': analysis }
}
export function createPythonCompletion(home: string, ports: PythonLspPorts = {}): PythonCompletion {
  const paths = pythonLspPaths(home, ports.platform, ports.arch), start = ports.start ?? LspHost.start
  let install: Promise<PythonLspPaths> | undefined
  const ensure = () => install ??= installPythonLsp(home, ports).catch(e => { install = undefined; throw e })
  const manager = new LspManager({ servers: [{ name: 'python', command: paths.node, args: [paths.server, '--stdio'], languageId: 'python', extensions: ['.py', '.pyi'], timeoutMs: 60_000 }] }, async (o, s) => { await ensure(); return start({ ...o, configuration: pythonConfiguration(await pythonInterpreter(o.cwd)) }, s) })
  return { complete: (root, request, signal) => manager.complete(root, request, signal), close: () => manager.close() }
}
