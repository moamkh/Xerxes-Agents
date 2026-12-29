// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { randomUUID } from 'node:crypto'
import { isRecord } from '../../core/parse.js'
import { InputRefused } from './inputSafety.js'
import type { WindowsComputerUseRunner } from './win32PowerShell.js'

export interface WindowsTarget {
  readonly app: string
  readonly hwnd: number
  readonly pid: number
  readonly started: string
  readonly title: string
}

export type WindowsWindowList = readonly { readonly id: string; readonly app: string; readonly title: string }[]
export interface WindowShare extends WindowsTarget {
  readonly expires: number
  readonly signal: AbortSignal
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const short = (s: unknown, n: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= n && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s)

/** Runtime-only. The owner picks a one-use opaque identifier, never a tool-supplied PID or handle. */
export class WindowsWindowSelection {
  private choices = new Map<string, WindowsTarget>()
  private deadline = 0
  private active?: WindowShare
  private cancel = new AbortController()
  private generation = 0

  constructor(private readonly now: () => number = Date.now) {}

  async list(runner: WindowsComputerUseRunner, epoch: number, current: () => number): Promise<WindowsWindowList> {
    const generation = ++this.generation
    this.choices.clear()
    const result = await runner.run({ operation: 'windows', selfPid: process.pid })
    if (generation !== this.generation || epoch !== current()) throw new Error('Screen control changed. Refresh the window list.')
    if (!isRecord(result) || result.ok !== true || !Array.isArray(result.windows) || result.windows.length > 64) {
      throw new Error('Could not list windows. Reconnect to your unlocked Windows desktop and try again.')
    }
    const choices = new Map<string, WindowsTarget>()
    for (const w of result.windows) {
      if (!isRecord(w) || !positive(w.hwnd) || !positive(w.pid) || w.pid === process.pid || w.pid <= 4 ||
        !short(w.title, 512) || !short(w.app, 64) || !short(w.started, 22) || !/^\d+$/.test(w.started)) continue
      choices.set(randomUUID(), { app: w.app, pid: w.pid, hwnd: w.hwnd, title: w.title, started: w.started })
    }
    this.choices = choices
    this.deadline = this.now() + 60_000
    return Array.from(choices, ([id, { app, title }]) => ({ id, app, title }))
  }

  select(id: string): void {
    const target = this.choices.get(id)
    if (!target || this.now() >= this.deadline) throw new Error('The window list expired. Choose a window again.')
    this.clear()
    const expires = this.now() + 10 * 60_000
    this.active = { ...target, expires, signal: AbortSignal.any([this.cancel.signal, AbortSignal.timeout(10 * 60_000)]) }
  }

  clear(): void {
    this.generation++
    this.choices.clear()
    this.cancel.abort()
    this.cancel = new AbortController()
    delete this.active
  }

  status() {
    const share = this.active
    return share ? { app: share.app, expires: share.expires } : undefined
  }

  /** An expired selection must never silently turn into access to another window. */
  read(): WindowShare | undefined {
    if (this.active && (this.active.signal.aborted || this.now() >= this.active.expires)) {
      throw new InputRefused('Shared window expired. Choose a window again or stop sharing in Safety.')
    }
    return this.active
  }
}
