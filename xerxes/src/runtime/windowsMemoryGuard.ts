// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { dlopen, FFIType, ptr } from 'bun:ffi'
import type { MemoryGuardPorts, ProcessRow } from './memoryGuard.js'

const QUERY = 0x1000 // PROCESS_QUERY_LIMITED_INFORMATION
const TERMINATE = 0x0001
const SNAP_PROCESS = 0x0002

function loadKernel() {
  const { ptr: p, i64: h, u32: u, i32: i } = FFIType
  return dlopen('kernel32.dll', {
    CreateToolhelp32Snapshot: { args: [u, u], returns: h },
    Process32FirstW: { args: [h, p], returns: i },
    Process32NextW: { args: [h, p], returns: i },
    GetSystemTimePreciseAsFileTime: { args: [p], returns: FFIType.void },
    OpenProcess: { args: [u, i, u], returns: h },
    GetProcessTimes: { args: [h, p, p, p, p], returns: i },
    K32GetProcessMemoryInfo: { args: [h, p, u], returns: i },
    TerminateProcess: { args: [h, u], returns: i },
    CloseHandle: { args: [h], returns: i },
  }).symbols
}

type Kernel = ReturnType<typeof loadKernel>
let kernel: Kernel | undefined

function createdAt(api: Kernel, handle: bigint): bigint | undefined {
  const times = new BigUint64Array(4)
  if (api.GetProcessTimes(handle, ptr(times), ptr(times, 8), ptr(times, 16), ptr(times, 24))) return times[0]
  return undefined
}

// A snapshot can retain an orphan's original parent PID after Windows has
// recycled that PID. Accept only chains rooted in this daemon with ordered
// creation times. Reject any PID reassigned during or after enumeration.
function descendants(api: Kernel, identities: Map<number, bigint>): ProcessRow[] {
  const cutoff = new BigUint64Array(1)
  api.GetSystemTimePreciseAsFileTime(ptr(cutoff))
  const snapshot = api.CreateToolhelp32Snapshot(SNAP_PROCESS, 0)
  if (snapshot === -1n) throw new Error('Cannot snapshot Windows processes for the memory guard')
  const children = new Map<number, ProcessRow[]>()
  try {
    // PROCESSENTRY32W on 64-bit Windows. The executable starts at byte 44.
    const entry = Buffer.alloc(568)
    entry.writeUInt32LE(entry.length, 0)
    for (let ok = api.Process32FirstW(snapshot, ptr(entry)); ok; ok = api.Process32NextW(snapshot, ptr(entry))) {
      const pid = entry.readUInt32LE(8), ppid = entry.readUInt32LE(32)
      if (!pid || pid === process.pid || !ppid) continue
      const rows = children.get(ppid) ?? []
      rows.push({ pid, ppid, command: entry.toString('utf16le', 44, 564).split('\0', 1)[0]! })
      children.set(ppid, rows)
    }
  } finally { api.CloseHandle(snapshot) }
  const owned: ProcessRow[] = []
  if (!children.has(process.pid)) return owned
  const daemon = createdAt(api, -1n) // GetCurrentProcess pseudo-handle
  if (daemon === undefined) return owned
  const queue = [{ pid: process.pid, created: daemon }]
  for (let i = 0; i < queue.length; i++) {
    const parent = queue[i]!
    for (const child of children.get(parent.pid) ?? []) {
      if (identities.has(child.pid)) continue
      const handle = api.OpenProcess(QUERY, 0, child.pid)
      if (!handle) continue
      try {
        const created = createdAt(api, handle)
        if (created === undefined || created < parent.created || created > cutoff[0]!) continue
        identities.set(child.pid, created)
        queue.push({ pid: child.pid, created })
        owned.push(child)
      } finally { api.CloseHandle(handle) }
    }
  }
  return owned
}

export function windowsMemoryGuardPorts(): MemoryGuardPorts {
  const api = kernel ??= loadKernel()
  const identities = new Map<number, bigint>()
  return {
    async listProcesses() {
      identities.clear()
      return descendants(api, identities)
    },
    footprintBytes(pid) {
      const handle = api.OpenProcess(QUERY, 0, pid)
      if (!handle) return undefined
      try {
        const expected = identities.get(pid)
        if (expected !== undefined && createdAt(api, handle) !== expected) return undefined
        // PROCESS_MEMORY_COUNTERS_EX.PrivateUsage counts committed private bytes,
        // so shared DLL mappings are not charged to every process in a tree.
        const counters = Buffer.alloc(80)
        if (api.K32GetProcessMemoryInfo(handle, ptr(counters), counters.length)) return Number(counters.readBigUInt64LE(72))
        return undefined
      } finally { api.CloseHandle(handle) }
    },
    kill(pid, signal) {
      // TerminateProcess is already a hard stop. Never retry by numeric PID
      // after the grace period, when even the snapshot may have changed.
      if (signal === 'SIGKILL') return
      const expected = identities.get(pid)
      if (expected === undefined) return
      const handle = api.OpenProcess(QUERY | TERMINATE, 0, pid)
      if (!handle) return
      try {
        if (createdAt(api, handle) === expected) api.TerminateProcess(handle, 137)
      } finally { api.CloseHandle(handle) }
    },
  }
}
