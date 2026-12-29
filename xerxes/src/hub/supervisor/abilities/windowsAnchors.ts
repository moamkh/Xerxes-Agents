// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { dlopen, FFIType, ptr } from 'bun:ffi'
import { opendirSync } from 'node:fs'
import { win32 } from 'node:path'

const { ptr: p, i64: h, u32: u, i32: i } = FFIType
function loadKernel() {
  return dlopen('kernel32.dll', {
    CreateFileW: { args: [p, u, u, p, u, u, h], returns: h },
    GetFileInformationByHandle: { args: [h, p], returns: i },
    SetFilePointerEx: { args: [h, h, p, u], returns: i },
    ReadFile: { args: [h, p, u, p, p], returns: i },
    CloseHandle: { args: [h], returns: i },
  }).symbols
}
let kernel: ReturnType<typeof loadKernel> | undefined

function validPart(part: string) {
  return !!part && !/[\\/:*?"<>|\x00-\x1f]|[ .]$/.test(part)
    && !/^(?:con|nul|prn|aux|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part)
}

// Pin every directory until the operation ends. No share-delete means a
// component cannot be renamed out from underneath the subsequent open.
export function pinWindowsPath(root: string, relative: string, directory: boolean) {
  if (!/^[a-z]:[\\/]/i.test(root) || relative.length > 4096) throw new Error('Invalid workspace anchor')
  const base = root.slice(3).replace(/[\\/]$/, '')
  const parts = [...(base ? base.split(/[\\/]/) : []), ...(relative === '.' ? [] : relative.split('/'))]
  if (!parts.every(validPart) || parts.length > 512 || (!directory && relative === '.')) throw new Error('Invalid anchored path')
  const api = kernel ??= loadKernel()
  const handles: bigint[] = []
  const close = () => { while (handles.length) api.CloseHandle(handles.pop()!) }
  const stat = (handle: bigint) => {
    const data = Buffer.alloc(52)
    if (!api.GetFileInformationByHandle(handle, ptr(data))) throw new Error('Could not inspect Windows anchor')
    return data
  }
  let path = root.slice(0, 2) + '\\'
  try {
    let before: Buffer = Buffer.alloc(0)
    for (let index = -1; index < parts.length; index++) {
      if (index >= 0) path = win32.join(path, parts[index]!)
      const dir = directory || index !== parts.length - 1
      // OPEN_EXISTING, OPEN_REPARSE_POINT, BACKUP_SEMANTICS. Do not follow junctions.
      const name = Buffer.from('\\\\?\\' + path + '\0', 'utf16le')
      const handle = api.CreateFileW(ptr(name), dir ? 0x80 : 0x80000000, dir ? 3 : 1, null, 3, 0x02200000, 0n)
      if (handle === -1n || !handle) throw new Error('Inaccessible Windows workspace component')
      handles.push(handle)
      before = stat(handle)
      const flags = before.readUInt32LE(0)
      if (flags & 0x440) throw new Error('Anchored path refused a reparse point or device')
      if (!dir && (flags & 0x10)) throw new Error('Only regular, non-hardlinked anchored files can be read')
      if (dir && !(flags & 0x10)) throw new Error('Expected an anchored directory')
      if (!dir && before.readUInt32LE(40) !== 1) throw new Error('Only regular, non-hardlinked anchored files can be read')
    }
    const handle = handles.at(-1)!
    const size = before.readUInt32LE(32) * 2 ** 32 + before.readUInt32LE(36)
    return {
      close, size, path,
      read(offset: number, target: Uint8Array) {
        if (directory || !handles.length) throw new Error('Invalid anchor')
        const count = new Uint32Array(1)
        if (!api.SetFilePointerEx(handle, BigInt(offset), null, 0)
          || !api.ReadFile(handle, ptr(target), target.byteLength, ptr(count), null)) throw new Error('Could not read anchored file')
        return count[0]!
      },
      verify() {
        const after = stat(handle)
        if (!after.subarray(20).equals(before.subarray(20))) throw new Error('File changed while reading')
      },
    }
  } catch (error) { close(); throw error }
}

export function listWindowsAnchor(root: string, relative: string) {
  const anchor = pinWindowsPath(root, relative, true)
  try {
    const directory = opendirSync(anchor.path)
    const entries: { name: string; kind: 'directory' | 'file' | 'symlink' | 'other' }[] = []
    try {
      for (let item = directory.readSync(); item; item = directory.readSync()) {
        entries.push({ name: item.name, kind: item.isSymbolicLink() ? 'symlink' : item.isDirectory() ? 'directory' : item.isFile() ? 'file' : 'other' })
        if (entries.length > 10000) throw new Error('Directory observation exceeds 10000 entries')
      }
      return entries
    } finally { directory.closeSync() }
  } finally { anchor.close() }
}
