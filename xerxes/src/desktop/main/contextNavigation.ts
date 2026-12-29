// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import type { RemoteTarget } from './remote.js'

export interface ContextSession {
  id: string; cwd: string; title: string; status: string
  provider?: string; turnStartedAt?: number; activeAt?: number; branch?: string
}
export interface WorkspaceContext {
  id: number; label: string; workspace: string; remote: boolean; sessions: ContextSession[]
  saved?: boolean; alias?: string; workspacePath?: string
  availability?: 'online' | 'offline' | 'no-runtime'; reason?: string
}

export const contextScope = (remote: RemoteTarget | null | undefined): string => (remote ? `ssh:${remote.target}` : 'local')
export const cleanFolder = (path: string): string => {
  const clean = path.replace(/\/+$/, '')
  return /^[A-Za-z]:$/.test(clean) && /^[A-Za-z]:[\\/]/.test(path) ? `${clean}/` : clean || '/'
}

const windowsFolder = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(path)

function canonicalFolder(path: string): string {
  if (!windowsFolder(path)) return cleanFolder(path)
  const root = path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return /^[a-z]:$/.test(root) ? `${root}/` : root
}

export function inFolder(cwd: string, folder: string): boolean {
  const root = canonicalFolder(folder), path = canonicalFolder(cwd)
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`)
}

export const contextKey = (remote: RemoteTarget | null | undefined): string =>
  remote ? `ssh:${remote.target}:${canonicalFolder(remote.workspacePath)}` : 'local'

export function contextLabel(alias: string, folder: string): string {
  const name = cleanFolder(folder).split(windowsFolder(folder) ? /[\\/]/ : '/').filter(Boolean).at(-1)
  return name ? `${alias} · ${name}` : `${alias} · SSH`
}

export function ownerFolder(cwd: string, folders: readonly string[]): string | undefined {
  let best: string | undefined
  for (const folder of folders.map(cleanFolder)) {
    if (inFolder(cwd, folder) && (best === undefined || canonicalFolder(folder).length > canonicalFolder(best).length)) best = folder
  }
  return best ?? (folders[0] === undefined ? undefined : cleanFolder(folders[0]))
}

export function sessionsFor(rows: readonly ContextSession[], folder: string, folders: readonly string[]): ContextSession[] {
  const distinct = [...new Map([...folders, folder].map(cleanFolder).map(path => [canonicalFolder(path), path])).values()]
  if (distinct.length <= 1) return [...rows]
  const own = canonicalFolder(folder)
  return rows.filter(row => {
    const owner = ownerFolder(row.cwd, distinct)
    return owner !== undefined && canonicalFolder(owner) === own
  })
}

export const latestSessionIn = (rows: readonly ContextSession[], folder: string): string | undefined =>
  rows.find(row => inFolder(row.cwd, folder))?.id

export const sameRemote = (left: RemoteTarget | null | undefined, right: RemoteTarget): boolean =>
  Boolean(left) && left!.target === right.target && canonicalFolder(left!.workspacePath) === canonicalFolder(right.workspacePath)

const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const windowsDevicePath = /^(?:[\\/]{2}(?:[.?]|\?\?)[\\/]|[\\/]\?\?[\\/])/
const absoluteSessionPath = (path: string): boolean =>
  !windowsDevicePath.test(path) && (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(path))

function sanitizeEpochMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value > 1e11 ? Math.round(value) : Math.round(value * 1000)
  if (typeof value === 'string' && value.trim()) { const ms = Date.parse(value); if (Number.isFinite(ms) && ms > 0) return ms }
  return undefined
}

function sanitizeProvider(row: Record<string, unknown>): string | undefined {
  const binding = asObj(row.acp_binding) ?? asObj(row.saved_acp_binding)
  if (binding && typeof binding.transport === 'string' && binding.transport.trim().toLowerCase() === 'native') return undefined
  const raw = (binding && (typeof binding.provider === 'string' && binding.provider.trim() ? binding.provider : binding.agent_id))
    ?? row.provider ?? row.acp_provider ?? row.acp_agent_id
  if (typeof raw !== 'string') return undefined
  const clean = raw.trim().toLowerCase()
  return clean && clean !== 'xerxes' && /^[a-z0-9._-]{1,64}$/.test(clean) ? clean : undefined
}

function sanitizeBranch(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const t = value.trim()
  return t && t.length <= 200 && !/[\x00-\x1f\x7f]/.test(t) ? t : undefined
}

/** Keep remote/local session identities separate; live state wins within one endpoint. */
export function contextSessions(saved: unknown, live: unknown): ContextSession[] {
  const rows = new Map<string, ContextSession>()
  for (const value of [...(Array.isArray(saved) ? saved.slice(0, 200) : []), ...(Array.isArray(live) ? live.slice(0, 200) : [])]) {
    if (!value || typeof value !== 'object') continue
    const row = value as Record<string, unknown>, id = row.id ?? row.session_id, kind = row.kind ?? row.session_kind ?? 'main'
    if (kind !== 'main' || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)
      || typeof row.cwd !== 'string' || !absoluteSessionPath(row.cwd) || row.cwd.length > 4096 || /[\x00-\x1f\x7f]/.test(row.cwd)) continue
    const prev = rows.get(id)
    const title = typeof row.title === 'string' ? row.title.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 512).trim() : ''
    const status = row.active_turn_id || row.status === 'working' || row.status === 'acting' ? 'working' : row.status === 'failed' ? 'failed' : 'idle'
    const provider = sanitizeProvider(row) ?? prev?.provider
    const rawStart = sanitizeEpochMs(asObj(row.inflight)?.started_at ?? row.turnStartedAt ?? row.turn_started_at)
    const turnStartedAt = status === 'working' ? (rawStart ?? prev?.turnStartedAt) : undefined
    const activeAt = sanitizeEpochMs(row.activeAt ?? row.updated_at ?? row.last_active) ?? prev?.activeAt
    const branch = sanitizeBranch(row.branch) ?? prev?.branch
    rows.set(id, {
      id, cwd: row.cwd, title: title || prev?.title || `Session ${id.slice(0, 8)}`, status,
      ...(provider ? { provider } : {}), ...(turnStartedAt !== undefined ? { turnStartedAt } : {}),
      ...(activeAt !== undefined ? { activeAt } : {}), ...(branch ? { branch } : {}),
    })
  }
  return [...rows.values()]
}
