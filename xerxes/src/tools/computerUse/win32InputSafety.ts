// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { dlopen, FFIType, ptr } from 'bun:ffi'

import { InputRefused } from './inputSafety.js'

let user32: ReturnType<typeof openUser32> | undefined
function openUser32() {
  return dlopen('user32.dll', { GetLastInputInfo: { args: [FFIType.ptr], returns: FFIType.i32 } })
}

export function windowsInputActivityStamp(tick: number): string {
  if (!Number.isInteger(tick) || tick < 0 || tick > 0xffff_ffff) throw new InputRefused('Native input activity unavailable')
  return `win32-last-input:${tick.toString(16).padStart(8, '0')}`
}

/** Timestamp only: no event contents, hooks, cursor position, keyboard state or global input. */
export function windowsInputActivity(): string {
  if (process.platform !== 'win32') throw new InputRefused('Native input activity unavailable')
  try {
    const info = new ArrayBuffer(8), view = new DataView(info)
    view.setUint32(0, 8, true)
    if ((user32 ??= openUser32()).symbols.GetLastInputInfo(ptr(info)) === 0) throw new InputRefused('Native input activity unavailable')
    return windowsInputActivityStamp(view.getUint32(4, true))
  } catch (error) {
    if (error instanceof InputRefused) throw error
    throw new InputRefused('Native input activity unavailable')
  }
}
