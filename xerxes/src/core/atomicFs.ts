// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export interface AtomicWriteOptions {
  readonly mode?: number
  /** Restrict the exclusive temporary file before it receives any sensitive data. */
  readonly beforeWrite?: (temporaryPath: string) => void
  readonly beforeRename?: (temporaryPath: string) => void
}
export interface AtomicJsonWriteOptions extends AtomicWriteOptions { readonly spaces?: number }

export const isMissingFileError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export const isAlreadyExistsError = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST'

export const expandHome = (path: string, home = homedir()): string =>
  path === '~' ? home : (path.startsWith('~/') || path.startsWith('~\\')) ? join(home, path.slice(2)) : path

export function atomicWriteTextSync(path: string, contents: string, options: AtomicWriteOptions = {}): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  const fd = openSync(temp, 'wx', options.mode ?? 0o666)
  try {
    try {
      options.beforeWrite?.(temp)
      writeFileSync(fd, contents, 'utf8')
    } finally { closeSync(fd) }
    if (options.mode !== undefined) chmodSync(temp, options.mode)
    options.beforeRename?.(temp)
    renameSync(temp, path)
  } catch (error) { rmSync(temp, { force: true }); throw error }
}

export const atomicWriteJsonSync = (path: string, value: unknown, options: AtomicJsonWriteOptions = {}): void =>
  atomicWriteTextSync(path, `${JSON.stringify(value, null, options.spaces ?? 2)}\n`, options)

export async function atomicWriteText(path: string, contents: string, options: AtomicWriteOptions = {}): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  const handle = await open(temp, 'wx', options.mode ?? 0o666)
  try {
    try {
      options.beforeWrite?.(temp)
      await handle.writeFile(contents, 'utf8')
    } finally { await handle.close() }
    if (options.mode !== undefined) await chmod(temp, options.mode)
    options.beforeRename?.(temp)
    await rename(temp, path)
  } catch (error) { await rm(temp, { force: true }).catch(() => undefined); throw error }
}

export const atomicWriteJson = (path: string, value: unknown, options: AtomicJsonWriteOptions = {}): Promise<void> =>
  atomicWriteText(path, `${JSON.stringify(value, null, options.spaces ?? 2)}\n`, options)

export function readJsonSync<T = unknown>(path: string): T | undefined {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T } catch { return undefined }
}

export async function readJson<T = unknown>(path: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')) as T } catch { return undefined }
}
