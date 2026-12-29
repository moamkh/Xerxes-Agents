// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition: gate the native host to Windows.

import { existsSync } from 'node:fs'

import { ConfigurationError } from '../../core/errors.js'
import { ComputerUseSession, type ComputerUsePort } from './backend.js'
import { checkActiveScreenConsent, type ComputerUseToolsOptions } from './tool.js'
import { WindowsWindowSelection } from './windowsSelection.js'
import { Win32ComputerUseBackend } from './win32.js'
import { windowsInputActivity } from './win32InputSafety.js'
import { WindowsPowerShellComputerUseRunner, type WindowsComputerUseRunner } from './win32PowerShell.js'

type Settings = Readonly<Record<string, unknown>>
type Environment = Readonly<Record<string, string | undefined>>

const DEFAULT_MAX_CAPTURE_EDGE = 1568, MIN_CAPTURE_EDGE = 256, MAX_CAPTURE_EDGE = 8_192
export const computerUseFlag = (environment: Environment): string => environment.XERXES_COMPUTER_USE?.trim().toLowerCase() ?? ''
export const computerUseDisabled = (settings: Settings, environment: Environment = process.env): boolean =>
  settings.computer_use_enabled === false || ['0', 'false', 'no', 'off'].includes(computerUseFlag(environment))

export interface WindowsComputerUseHostOptions {
  readonly inputActivity?: () => string
  readonly platform?: string
  readonly fileExists?: (path: string) => boolean
  readonly hostAvailable?: () => boolean
  /** Test seam: replaces the platform backend itself. */
  readonly createPort?: () => ComputerUsePort
  /** Test seam: replaces the fixed Windows PowerShell transport. */
  readonly createWindowsRunner?: () => WindowsComputerUseRunner
}

export function resolveComputerUseMaxEdge(settings: Settings, environment: Environment = process.env): number {
  const raw = environment['XERXES_COMPUTER_USE_MAX_EDGE'] ?? settings['computer_use_max_edge']
  if (raw === undefined || raw === null || raw === '') return DEFAULT_MAX_CAPTURE_EDGE
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isInteger(value) || value < MIN_CAPTURE_EDGE || value > MAX_CAPTURE_EDGE) {
    throw new ConfigurationError('computer_use_max_edge', `must be an integer between ${MIN_CAPTURE_EDGE} and ${MAX_CAPTURE_EDGE}; got ${JSON.stringify(raw)}`)
  }
  return value
}

/** One owner per runtime, outside runner/registry rebuilds. Construction never spawns. Fixed PowerShell/UIA serves Windows only. */
export class WindowsComputerUseHost {
  private readonly sessions = new Map<string, ComputerUseSession>()
  private disposed = false
  readonly windowsSelection = new WindowsWindowSelection()

  constructor(private readonly options: WindowsComputerUseHostOptions = {}) {}

  toolOptions(settings: Settings, environment: Environment = process.env): ComputerUseToolsOptions | undefined {
    if (computerUseDisabled(settings, environment)) return undefined
    if (this.disposed) throw new ConfigurationError('computer_use', 'runtime computer-use host is disposed')
    const platform = this.options.platform ?? process.platform
    if (platform !== 'win32') return undefined
    const forced = settings['computer_use_enabled'] === true || ['1', 'true', 'yes', 'on'].includes(computerUseFlag(environment))
    if (!forced && !(this.options.hostAvailable?.() ?? true)) return undefined
    const maxDimension = resolveComputerUseMaxEdge(settings, environment)
    const cfg = JSON.stringify(['win32', maxDimension])
    const resolve = (owner: string): ComputerUseSession => {
      if (this.disposed) throw new ConfigurationError('computer_use', 'runtime computer-use host is disposed')
      const key = JSON.stringify([cfg, owner])
      let session = this.sessions.get(key)
      if (!session) {
        const checkConsent = (): void => checkActiveScreenConsent(native)
        const runner = this.options.createWindowsRunner?.() ?? new WindowsPowerShellComputerUseRunner({
          environment, fileExists: this.options.fileExists ?? existsSync,
        })
        const port: ComputerUsePort = this.options.createPort?.() ?? new Win32ComputerUseBackend(runner, {
          maxDimension, maxElements: 300, platform: 'win32', checkConsent, selection: this.windowsSelection,
        })
        const activity = this.options.inputActivity ?? windowsInputActivity
        const native = new ComputerUseSession({
          port,
          inputActivity: () => {
            checkActiveScreenConsent(native)
            const stamp = activity()
            checkActiveScreenConsent(native)
            return stamp
          },
        })
        session = native
        this.sessions.set(key, session)
      }
      return session
    }
    return {
      backend: 'win32-uia', requireOwner: true,
      session: resolve(JSON.stringify(['default', 'default'])),
      resolveSession: context => resolve(JSON.stringify([context.sessionId ?? 'default', context.agentId ?? 'default'])),
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.windowsSelection.clear()
    try { await Promise.all([...this.sessions.values()].map(s => s.stop())) }
    finally { this.sessions.clear() }
  }
}

/** Standalone convenience; long-lived runtimes should own WindowsComputerUseHost. */
export function createWindowsComputerUseToolOptions(
  settings: Settings,
  environment: Environment = process.env,
  hostAvailable?: () => boolean,
): (ComputerUseToolsOptions & { readonly dispose: () => Promise<void> }) | undefined {
  const host = new WindowsComputerUseHost({ ...(hostAvailable ? { hostAvailable } : {}) })
  const options = host.toolOptions(settings, environment)
  return options ? { ...options, dispose: () => host.dispose() } : undefined
}
