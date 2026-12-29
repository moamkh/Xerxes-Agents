// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { resolve } from 'node:path'

import { expect, test } from 'bun:test'

import {
  BUN_POWERSHELL_INSTALL_SNIPPET, TERMUX_UNSUPPORTED_PACKAGES,
  detectPlatform, filterTermuxDependencies, isTermuxUnsupportedPackage, resolveTuiEntry,
} from '../src/runtime/distribution.js'

test('TUI entry resolution supports staged packages and source workspaces', () => {
  const pkgBin = '/tmp/xerxes-release/bin', pkgEntry = resolve(pkgBin, '../ui/entry.js')
  const wsMod = '/workspace/xerxes/dist', wsEntry = resolve(wsMod, 'ui/entry.js')
  const srcMod = '/workspace/xerxes/src', srcBundle = resolve(srcMod, '../dist/ui/entry.js'), srcEntry = resolve(srcMod, 'ui/opentui/entry.tsx')
  expect(resolveTuiEntry(pkgBin, p => p === pkgEntry)).toBe(pkgEntry)
  expect(resolveTuiEntry(wsMod, p => p === wsEntry)).toBe(wsEntry)
  expect(resolveTuiEntry(srcMod, p => p === srcBundle)).toBe(srcBundle)
  expect(resolveTuiEntry(srcMod, p => p === srcEntry)).toBe(srcEntry)
  expect(resolveTuiEntry(srcMod, p => p === srcBundle || p === srcEntry)).toBe(srcBundle)
  expect(resolveTuiEntry(pkgBin, () => false)).toBeUndefined()
})

test('Bun platform detection identifies Termux and WSL from injected host values', () => {
  const termux = detectPlatform({
    bunVersion: '1.3.12', environment: { PREFIX: '/data/data/com.termux/files/usr' }, platform: 'linux', release: '6.1.0-android',
  })
  expect(termux).toEqual({
    bunVersion: '1.3.12', isLinux: true, isTermux: true, isWindows: false, isWsl: false, platform: 'linux', release: '6.1.0-android',
  })
  expect(Object.isFrozen(termux)).toBe(true)
  expect(detectPlatform({
    bunVersion: '1.3.12', environment: { WSL_DISTRO_NAME: 'Ubuntu-24.04' }, platform: 'linux', release: '6.6.87.2-microsoft-standard-WSL2',
  })).toMatchObject({ isLinux: true, isTermux: false, isWsl: true })
  expect(detectPlatform({ bunVersion: '1.3.12', platform: 'win32', release: '10.0.26100' }))
    .toMatchObject({ isLinux: false, isWindows: true })
})

test('Termux filtering copies npm dependency maps and only removes declared unsupported packages', () => {
  const deps = { '@playwright/test': '^1.52.0', fastify: '^5.3.0', 'onnxruntime-node': '^1.22.0', playwright: '^1.52.0' }
  const filtered = filterTermuxDependencies(deps)
  expect(filtered).toEqual({ fastify: '^5.3.0' })
  expect(deps).toHaveProperty('playwright', '^1.52.0')
  expect(isTermuxUnsupportedPackage('PLAYWRIGHT_CORE')).toBe(true)
  expect(isTermuxUnsupportedPackage('fastify')).toBe(false)
  expect(TERMUX_UNSUPPORTED_PACKAGES).toContain('@playwright/test')
  expect(Object.isFrozen(filtered)).toBe(true)
})

test('Windows install instructions use the Windows branch of the fork', () => {
  expect(BUN_POWERSHELL_INSTALL_SNIPPET).toContain("'https://raw.githubusercontent.com/moamkh/Xerxes-Agents/windows/scripts/install.ps1'")
  expect(BUN_POWERSHELL_INSTALL_SNIPPET).toContain("$ErrorActionPreference = 'Stop'")
  expect(BUN_POWERSHELL_INSTALL_SNIPPET).not.toContain('bun add --global')
  expect(BUN_POWERSHELL_INSTALL_SNIPPET).not.toContain('erfanzar/')
})
