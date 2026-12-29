// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import type { Pointer } from 'bun:ffi'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { lstatSync, realpathSync } from 'node:fs'
import { resolve, join } from 'node:path'

const slot = () => new BigUint64Array(1)
const address = (out: BigUint64Array) => Number(out[0]) as Pointer
const wide = (text: string) => Buffer.from(text + '\0', 'utf16le')

function openSecurity() {
  // Electron and the CLI share ProfileStore. Only the Bun daemon can load FFI.
  const { dlopen, FFIType, ptr, toArrayBuffer } = createRequire(import.meta.url)('bun:ffi') as typeof import('bun:ffi')
  const p = FFIType.ptr, u = FFIType.u32, i = FFIType.i32
  const kernel = dlopen('kernel32.dll', {
    LocalFree: { args: [p], returns: p },
  }).symbols
  const api = dlopen('advapi32.dll', {
    GetTokenInformation: { args: [FFIType.i64, u, p, u, p], returns: i },
    ConvertSidToStringSidW: { args: [p, p], returns: i },
    GetNamedSecurityInfoW: { args: [p, u, u, p, p, p, p, p], returns: u },
    ConvertSecurityDescriptorToStringSecurityDescriptorW: { args: [p, u, u, p, p], returns: i },
    ConvertStringSecurityDescriptorToSecurityDescriptorW: { args: [p, u, p, p], returns: i },
    GetSecurityDescriptorOwner: { args: [p, p, p], returns: i },
    GetSecurityDescriptorDacl: { args: [p, p, p, p], returns: i },
    SetNamedSecurityInfoW: { args: [p, u, u, p, p, p, p], returns: u },
  }).symbols

  // GetCurrentProcessToken pseudo handle (-4), TokenUser (1).
  const token = Buffer.alloc(512), length = new Uint32Array(1), sid = slot()
  if (!api.GetTokenInformation(-4n, 1, ptr(token), token.length, ptr(length)) ||
      !api.ConvertSidToStringSidW(Number(token.readBigUInt64LE()) as Pointer, ptr(sid))) throw new Error('Cannot identify the Windows user')
  let user = ''
  try {
    for (let n = 0; n < 184; n++) {
      const c = new Uint16Array(toArrayBuffer(address(sid), n * 2, 2))[0]!
      if (!c) break
      user += String.fromCharCode(c)
    }
  } finally { kernel.LocalFree(address(sid)) }
  if (!/^S-1-5-[0-9-]+$/.test(user)) throw new Error('Unsupported Windows user')
  return { api, kernel, user, ptr, toArrayBuffer }
}

let security: ReturnType<typeof openSecurity> | undefined
const localPath = (file: string) => {
  const path = resolve(file)
  const info = lstatSync(path)
  if (!/^[a-z]:\\/i.test(path) || info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) ||
      realpathSync(path).toLowerCase() !== path.toLowerCase()) throw new Error('Unsafe Windows private path')
  return path
}

/** Electron runs Node. Apply the same user and SYSTEM grants without invoking a shell. */
function protectWithSystemTools(path: string, directory: boolean): void {
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const options = { windowsHide: true, timeout: 5000, encoding: 'utf8' } as const
  const identity = execFileSync(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)
  const sid = identity.match(/"(S-1-\d+(?:-\d+)+)"\s*$/i)?.[1]
  if (!sid) throw new Error('Cannot identify the Windows user')
  const grant = directory ? ':(OI)(CI)F' : ':F'
  execFileSync(join(system, 'icacls.exe'), [path, '/inheritance:r', '/grant:r', '*' + sid + grant, '*S-1-5-18' + grant], options)
  if (!windowsPrivate(path)) execFileSync(join(system, 'icacls.exe'), [path, '/setowner', '*' + sid], options)
}

/** Electron cannot use Bun FFI. Read the descriptor with a fixed script and
 * the literal path passed as data. Share the same ACL checks with the daemon. */
function electronDescriptor(file: string): { user: string; value: string } {
  const cmd = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = execFileSync(cmd, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop';[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;" +
    "[IO.File]::GetAccessControl($env:XERXES_ACL_PATH).GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]'Owner,Access')",
  ], { env: { SystemRoot: process.env.SystemRoot, XERXES_ACL_PATH: localPath(file) }, windowsHide: true, timeout: 5000, encoding: 'utf8' })
  const [user, value] = result.trim().split(/\r?\n/)
  if (!user || !/^S-1-5-[0-9-]+$/.test(user) || !value) throw new Error('Cannot verify private Windows storage')
  return { user, value }
}

/** Verify ownership and access on a local file or directory. Reject unknown ACEs. */
export function windowsPrivate(file: string, writableOnly = false): boolean {
  if (process.platform !== 'win32') return false
  try {
    if (typeof Bun === 'undefined') return privateDescriptor(electronDescriptor(file), writableOnly)
    const { api, kernel, user, ptr, toArrayBuffer } = security ??= openSecurity()
    const path = wide(localPath(file)), owner = slot(), acl = slot(), sd = slot(), text = slot(), size = new Uint32Array(1)
    if (api.GetNamedSecurityInfoW(ptr(path), 1, 5, ptr(owner), null, ptr(acl), null, ptr(sd)) !== 0) return false
    try {
      if (!address(acl) || !api.ConvertSecurityDescriptorToStringSecurityDescriptorW(address(sd), 1, 5, ptr(text), ptr(size))) return false
      const value = Buffer.from(toArrayBuffer(address(text), 0, size[0]! * 2)).toString('utf16le').replace(/\0+$/, '')
      return privateDescriptor({ user, value }, writableOnly)
    } finally {
      if (address(text)) kernel.LocalFree(address(text))
      kernel.LocalFree(address(sd))
    }
  } catch { return false }
}

/** Only for files and directories just created exclusively by Xerxes. */
export function protectNewWindowsPath(file: string, directory = false): void {
  if (process.platform !== 'win32') return
  const checked = localPath(file)
  if (typeof Bun === 'undefined') {
    protectWithSystemTools(checked, directory)
    if (!windowsPrivate(checked)) throw new Error('Cannot verify private Windows storage')
    return
  }
  const { api, kernel, user, ptr } = security ??= openSecurity()
  const path = wide(checked), sd = slot(), acl = slot(), present = new Int32Array(1), defaulted = new Int32Array(1)
  const flags = directory ? 'OICI' : ''
  // Elevated accounts can create objects owned by Administrators. Set the token
  // user as owner and verify the protected ACL and owner together.
  const owner = slot()
  const sddl = wide('O:' + user + 'D:P(A;' + flags + ';FA;;;' + user + ')(A;' + flags + ';FA;;;SY)')
  if (!api.ConvertStringSecurityDescriptorToSecurityDescriptorW(ptr(sddl), 1, ptr(sd), null)) throw new Error('Cannot construct private Windows permissions')
  try {
    if (!api.GetSecurityDescriptorOwner(address(sd), ptr(owner), ptr(defaulted)) || !address(owner) ||
        !api.GetSecurityDescriptorDacl(address(sd), ptr(present), ptr(acl), ptr(defaulted)) || !present[0] || !address(acl)) {
      throw new Error('Cannot read private Windows permissions')
    }
    // A user with Modify may lack WRITE_OWNER until the new object's DACL
    // grants full control. Restrict access first, then correct the owner if needed.
    const aclCode = api.SetNamedSecurityInfoW(ptr(path), 1, 0x80000004, null, null, address(acl), null)
    if (aclCode !== 0) throw new Error('Cannot protect Windows storage (code ' + aclCode + ')')
    if (!windowsPrivate(checked)) {
      const ownerCode = api.SetNamedSecurityInfoW(ptr(path), 1, 1, address(owner), null, null, null)
      if (ownerCode !== 0) throw new Error('Cannot set private Windows storage owner (code ' + ownerCode + ')')
      if (!windowsPrivate(checked)) throw new Error('Cannot verify private Windows storage')
    }
  } finally { kernel.LocalFree(address(sd)) }
}

function privateDescriptor({ user, value }: { user: string; value: string }, writableOnly: boolean): boolean {
  if (!value.startsWith('O:' + user + 'D:')) return false
  let found = false
  for (const match of value.matchAll(/\(([^()]*)\)/g)) {
    const [type, flags, rights, , , trustee] = match[1]!.split(';')
    if (type === 'D' || flags?.includes('IO')) continue
    if (type !== 'A') return false
    if (trustee === user) { found = true; continue }
    if (trustee === 'SY' || trustee === 'BA') continue
    if (writableOnly && rights && /^(?:FR|FRFX|0x1200a9|0x120089)$/.test(rights)) continue
    return false
  }
  return found
}
