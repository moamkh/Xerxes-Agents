// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { existsSync } from 'node:fs'
import { release as osRelease } from 'node:os'
import { resolve } from 'node:path'

export interface PlatformInfo {
  readonly bunVersion: string; readonly isLinux: boolean; readonly isTermux: boolean
  readonly isWindows: boolean; readonly isWsl: boolean; readonly platform: string; readonly release: string
}
export interface DetectPlatformOptions {
  readonly bunVersion?: string; readonly environment?: Readonly<Record<string, string | undefined>>
  readonly platform?: string; readonly release?: string
}

export const resolveTuiEntry = (moduleDirectory: string, fileExists: (path: string) => boolean = existsSync): string | undefined =>
  ['../ui/entry.js', 'ui/entry.js', '../dist/ui/entry.js', 'ui/opentui/entry.tsx']
    .map(p => resolve(moduleDirectory, p))
    .find(fileExists)

export function detectPlatform(options: DetectPlatformOptions = {}): PlatformInfo {
  const platform = options.platform ?? process.platform
  const release = options.release ?? osRelease()
  const env = options.environment ?? process.env
  const normRel = release.toLowerCase()
  return Object.freeze({
    bunVersion: options.bunVersion ?? Bun.version,
    isLinux: platform === 'linux', isWindows: platform === 'win32',
    isTermux: (env.PREFIX ?? '').startsWith('/data/data/com.termux/') || normRel.includes('termux') || env.TERMUX_VERSION !== undefined,
    isWsl: normRel.includes('microsoft') || env.WSL_DISTRO_NAME !== undefined,
    platform, release,
  })
}

export const TERMUX_UNSUPPORTED_PACKAGES: ReadonlySet<string> = new Set([
  '@playwright/test', 'onnxruntime-node', 'playwright', 'playwright-core',
])

export const isTermuxUnsupportedPackage = (packageName: string): boolean =>
  TERMUX_UNSUPPORTED_PACKAGES.has(packageName.trim().toLowerCase().replaceAll('_', '-'))

export function filterTermuxDependencies(dependencies: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const filtered: Record<string, string> = {}
  for (const [name, version] of Object.entries(dependencies)) if (!isTermuxUnsupportedPackage(name)) filtered[name] = version
  return Object.freeze(filtered)
}

/** Run the Windows branch's existing source installer in the current PowerShell session. */
export const BUN_POWERSHELL_INSTALL_SNIPPET = `$ErrorActionPreference = 'Stop'
$installer = Invoke-RestMethod -Uri 'https://raw.githubusercontent.com/moamkh/Xerxes-Agents/windows/scripts/install.ps1'
& ([scriptblock]::Create($installer))
`
