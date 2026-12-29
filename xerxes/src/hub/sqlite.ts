// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { Database, type SQLQueryBindings, type Statement } from 'bun:sqlite'

export interface HubSqliteOptions {
  readonly create?: boolean
  readonly foreignKeys?: boolean
  readonly busyTimeoutMs?: number
  readonly cacheSizeKiB?: number
}

/** Configure a Bun SQLite handle with fast WAL durability and in-memory temp tables. */
export function tuneHubSqlite(db: Database, options: HubSqliteOptions = {}): Database {
  const busyTimeout = options.busyTimeoutMs ?? 5000
  const cacheKiB = options.cacheSizeKiB ?? 16_000
  db.exec(
    `PRAGMA journal_mode = WAL;` +
    `PRAGMA synchronous = NORMAL;` +
    `PRAGMA temp_store = MEMORY;` +
    `PRAGMA cache_size = -${cacheKiB};` +
    `PRAGMA busy_timeout = ${busyTimeout};` +
    (options.foreignKeys ? 'PRAGMA foreign_keys = ON;' : ''),
  )
  return db
}

// Bun only finalizes its small query cache on close. On Windows, statements
// retained by longer-lived stores keep the WAL and database files locked.
// Track live statements without keeping transient queries alive until shutdown.
type Query = Pick<Statement, 'finalize'>
class WindowsHubDatabase extends Database {
  private readonly statements = new Set<WeakRef<Query>>()
  private readonly seen = new WeakSet<Query>()
  private readonly dropped = new FinalizationRegistry<WeakRef<Query>>(ref => this.statements.delete(ref))

  private track<T extends Query>(stmt: T): T {
    if (!this.seen.has(stmt)) {
      const ref = new WeakRef(stmt)
      this.seen.add(stmt)
      this.statements.add(ref)
      this.dropped.register(stmt, ref)
    }
    return stmt
  }

  override query<R, P extends SQLQueryBindings | SQLQueryBindings[]>(sql: string) {
    return this.track(super.query<R, P>(sql))
  }

  override prepare<R, P extends SQLQueryBindings | SQLQueryBindings[]>(sql: string, params?: P) {
    return this.track(params === undefined ? super.prepare<R, P>(sql) : super.prepare<R, P>(sql, params))
  }

  override close(throwOnError = false): void {
    try {
      for (const ref of this.statements) ref.deref()?.finalize()
    } finally {
      this.statements.clear()
      super.close(throwOnError)
    }
  }
}

export function openHubDatabase(path: string, options: HubSqliteOptions = {}): Database {
  const Connection = process.platform === 'win32' ? WindowsHubDatabase : Database
  const db = new Connection(path, { create: options.create ?? true, strict: true })
  return tuneHubSqlite(db, options)
}
