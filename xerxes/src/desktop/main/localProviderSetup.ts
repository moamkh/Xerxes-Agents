// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { spawn } from 'node:child_process'
import { access, constants, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { errorMessage } from '../../core/parse.js'
import { mkdtempSafe } from './safeTmp.js'
import { bunBinaryOf } from './spawn.js'

export interface LocalProviderCliStatus { readonly claude: boolean; readonly codex: boolean; readonly agy: boolean }
export type LocalCliName = 'claude' | 'codex' | 'agy'
export const LOCAL_CLI_PACKAGES = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' } as const
export const AGY_INSTALL_SCRIPT_URL = 'https://antigravity.google/cli/install.sh'
export const AGY_WINDOWS_INSTALL_SCRIPT_URL = 'https://antigravity.google/cli/install.ps1'
export const AGY_TERMS_URL = 'https://antigravity.google/terms/'

const LOCAL_CLI_LABELS: Readonly<Record<LocalCliName, string>> = {
  claude: LOCAL_CLI_PACKAGES.claude, codex: LOCAL_CLI_PACKAGES.codex, agy: 'Antigravity CLI (agy)',
}

export const cliSearchDirectories = (home = homedir(), platform: NodeJS.Platform = process.platform): readonly string[] => {
  const directories = [
    join(home, '.bun', 'bin'), join(home, '.local', 'bin'), join(home, '.claude', 'local'),
    join(home, '.gemini', 'antigravity', 'bin'),
  ]
  return platform === 'win32' ? directories : [...directories, '/usr/local/bin', '/usr/bin', '/bin']
}

const pathDelimiter = (platform: NodeJS.Platform): string => platform === 'win32' ? ';' : ':'

function pathEnvironmentEntry(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform): readonly [string, string | undefined] {
  const key = platform === 'win32' ? Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'PATH' : 'PATH'
  return [key, env[key]]
}

const homeDirectory = (env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform): string =>
  platform === 'win32' ? env.USERPROFILE?.trim() || env.HOME?.trim() || homedir() : homedir()

const executable = async (path: string, platform: NodeJS.Platform): Promise<boolean> => {
  try {
    if (!(await stat(path)).isFile()) return false
    if (platform !== 'win32') await access(path, constants.X_OK)
    return true
  } catch { return false }
}

export async function findLocalCliBinary(
  name: LocalCliName | 'bun', env: Readonly<Record<string, string | undefined>>, home: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
  const [, path] = pathEnvironmentEntry(env, platform)
  const dirs = [...(path ?? '').split(pathDelimiter(platform)).filter(Boolean), ...cliSearchDirectories(home, platform)]
  const names = platform === 'win32' ? name === 'bun' ? ['bun.exe'] : [`${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name]
  for (const dir of dirs) {
    for (const candidate of names) {
      const path = join(dir, candidate)
      if (await executable(path, platform)) return path
    }
  }
  return undefined
}

async function resolveBunBinary(env: NodeJS.ProcessEnv, home?: string, platform: NodeJS.Platform = process.platform): Promise<string> {
  const configured = bunBinaryOf(env)
  if (configured !== 'bun' && await executable(configured, platform)) return configured
  return await findLocalCliBinary('bun', env, home ?? homeDirectory(env, platform), platform) ?? configured
}

function runSubprocess(binary: string, args: readonly string[], env: NodeJS.ProcessEnv, timeoutMs = 300_000): Promise<{ readonly code: number; readonly stderr: string }> {
  return new Promise(resolve => {
    let stderr = '', settled = false
    const child = spawn(binary, [...args], { env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    const finish = (code: number, fallback?: string) => {
      if (settled) return
      settled = true; clearTimeout(timer)
      resolve({ code, stderr: (stderr.trim() || fallback || '').slice(0, 300) })
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(-1, 'timed out') }, timeoutMs)
    timer.unref?.()
    child.stderr?.on('data', chunk => { if (stderr.length < 4096) stderr += String(chunk) })
    child.once('error', err => finish(-1, err.message))
    child.once('close', code => finish(code ?? -1))
  })
}

export async function probeLocalProviderClis(
  environment: NodeJS.ProcessEnv = process.env, home?: string, platform: NodeJS.Platform = process.platform,
): Promise<LocalProviderCliStatus> {
  const searchHome = home ?? homeDirectory(environment, platform)
  const found = async (name: LocalCliName): Promise<boolean> => await findLocalCliBinary(name, environment, searchHome, platform) !== undefined
  const [claude, codex, agy] = await Promise.all([found('claude'), found('codex'), found('agy')])
  return { claude, codex, agy }
}

export interface LocalProviderSetupOptions {
  readonly probe?: () => Promise<LocalProviderCliStatus>
  readonly install?: (name: LocalCliName) => Promise<void>
  readonly onProgress?: (message: string) => void
  readonly includeAgy?: boolean
}

/** Install missing automatic companions (`claude`, `codex`); `agy` is strictly opt-in (`includeAgy === true`). */
export async function ensureLocalProviderClis(options: LocalProviderSetupOptions = {}): Promise<LocalProviderCliStatus> {
  const probe = options.probe ?? (() => probeLocalProviderClis()), install = options.install ?? defaultInstall
  const before = await probe(), failures: string[] = []
  const targets: readonly LocalCliName[] = options.includeAgy === true ? ['claude', 'codex', 'agy'] : ['claude', 'codex']
  for (const name of targets) {
    if (before[name]) continue
    options.onProgress?.(`Installing ${LOCAL_CLI_LABELS[name]}…`)
    try { await install(name) } catch (e) { failures.push(`${name}: ${errorMessage(e)}`) }
  }
  const after = await probe()
  if (failures.length) throw new Error(`Provider CLI setup did not finish (${failures.join('; ')}). Install ${failures.length > 1 ? 'them' : 'it'} manually or check the network.`)
  return after
}

/** Explicitly install Google Antigravity CLI (`agy`) after user opt-in. */
export async function installLocalAgyCli(options: Omit<LocalProviderSetupOptions, 'includeAgy'> = {}): Promise<LocalProviderCliStatus> {
  const probe = options.probe ?? (() => probeLocalProviderClis()), install = options.install ?? defaultInstall
  if (!(await probe()).agy) {
    options.onProgress?.(`Installing ${LOCAL_CLI_LABELS.agy} (subject to ${AGY_TERMS_URL})…`)
    await install('agy')
  }
  const after = await probe()
  if (!after.agy) throw new Error(`Antigravity CLI (agy) installation did not make agy executable on PATH. Install it explicitly with \`xerxes install --agy\` (subject to ${AGY_TERMS_URL}).`)
  return after
}

async function defaultInstall(name: LocalCliName): Promise<void> {
  const [pathKey, path] = pathEnvironmentEntry(process.env, process.platform)
  const env: NodeJS.ProcessEnv = {
    ...process.env, [pathKey]: [...cliSearchDirectories(homeDirectory(process.env, process.platform), process.platform), path ?? ''].join(pathDelimiter(process.platform)),
  }
  if (name === 'agy') { await defaultInstallAgy(env); return }
  const res = await runSubprocess(await resolveBunBinary(env), ['add', '--global', LOCAL_CLI_PACKAGES[name]], env)
  if (res.code !== 0) throw new Error(res.stderr || `install exited ${res.code}`)
}

/** Install `agy` via official script downloaded to a temp file (never `curl | sh`). */
export async function defaultInstallAgy(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const dir = await mkdtempSafe('xerxes-agy-install-')
  try {
    if (process.platform === 'win32') {
      const script = join(dir, 'install.ps1'), response = await fetch(AGY_WINDOWS_INSTALL_SCRIPT_URL)
      if (!response.ok) throw new Error(`download failed (${response.status})`)
      await writeFile(script, await response.text(), 'utf8')
      const res = await runSubprocess('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], env)
      if (res.code !== 0) throw new Error(res.stderr || `agy installer exited ${res.code}`)
      return
    }
    const script = join(dir, 'install.sh')
    const dl = await runSubprocess('curl', ['-fsSL', AGY_INSTALL_SCRIPT_URL, '-o', script], env, 60_000)
    if (dl.code !== 0) throw new Error(dl.stderr || `could not download agy installer (exit ${dl.code})`)
    const run = await runSubprocess('bash', [script], env)
    if (run.code !== 0) throw new Error(run.stderr || `agy installer exited ${run.code}`)
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined) }
}
