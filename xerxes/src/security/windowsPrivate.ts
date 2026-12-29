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
    GetAce: { args: [p, u, p], returns: i },
    IsValidAcl: { args: [p], returns: i },
    IsValidSid: { args: [p], returns: i },
    ConvertStringSecurityDescriptorToSecurityDescriptorW: { args: [p, u, p, p], returns: i },
    GetSecurityDescriptorOwner: { args: [p, p, p], returns: i },
    GetSecurityDescriptorDacl: { args: [p, p, p, p], returns: i },
    SetNamedSecurityInfoW: { args: [p, u, u, p, p, p, p], returns: u },
  }).symbols

  // GetCurrentProcessToken pseudo handle (-4), TokenUser (1).
  const token = Buffer.alloc(512), length = new Uint32Array(1)
  if (!api.GetTokenInformation(-4n, 1, ptr(token), token.length, ptr(length))) throw new Error('Cannot identify the Windows user')
  function sidString(pointer: Pointer): string {
    const sid = slot()
    if (!pointer || !api.IsValidSid(pointer) || !api.ConvertSidToStringSidW(pointer, ptr(sid))) throw new Error('Invalid Windows SID')
    try {
      let value = ''
      for (let n = 0; n < 184; n++) {
        const c = new Uint16Array(toArrayBuffer(address(sid), n * 2, 2))[0]!
        if (!c) return value
        value += String.fromCharCode(c)
      }
      throw new Error('Invalid Windows SID length')
    } finally { kernel.LocalFree(address(sid)) }
  }
  const user = sidString(Number(token.readBigUInt64LE()) as Pointer)
  if (!/^S-1-5-[0-9-]+$/.test(user)) throw new Error('Unsupported Windows user')
  return { api, kernel, user, ptr, toArrayBuffer, sidString }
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
  if (windowsPrivate(path)) return
  execFileSync(join(system, 'icacls.exe'), [path, '/setowner', '*' + sid], options)
  if (!windowsPrivate(path)) throw new Error('Cannot verify private Windows storage')
}

// Compare numeric SIDs. SDDL can abbreviate a local account differently
// from TokenUser, even when both refer to the same security principal.
interface AccessRule { readonly sid: string; readonly mask: number }
interface PrivateAccess { readonly user: string; readonly owner: string; readonly rules: readonly AccessRule[] }
function verifiedAccess({ user, owner, rules }: PrivateAccess, writableOnly: boolean): boolean {
  if (!/^S-1-5-[0-9-]+$/.test(user) || owner !== user || !Array.isArray(rules)) return false
  let found = false
  for (const rule of rules) {
    if (!rule || typeof rule.sid !== 'string' || !Number.isInteger(rule.mask)) return false
    if (rule.sid === user) { found = true; continue }
    if (rule.sid === 'S-1-5-18' || rule.sid === 'S-1-5-32-544') continue
    if (writableOnly && (rule.mask === 0x1200a9 || rule.mask === 0x120089)) continue
    return false
  }
  return found
}

/** Use .NET's raw ACL reader under Electron. Script and arguments are fixed. */
function electronDescriptor(file: string): PrivateAccess {
  const cmd = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = execFileSync(cmd, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference='Stop'
    $user=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $bytes=[IO.File]::GetAccessControl($env:XERXES_ACL_PATH).GetSecurityDescriptorBinaryForm()
    $sd=[Security.AccessControl.RawSecurityDescriptor]::new($bytes,0)
    if ($null -eq $sd.DiscretionaryAcl) { exit 1 }
    [Console]::WriteLine($user)
    [Console]::WriteLine($sd.Owner.Value)
    foreach ($ace in $sd.DiscretionaryAcl) {
      if (([int]$ace.AceFlags -band 8) -or [int]$ace.AceType -eq 1) { continue }
      if ([int]$ace.AceType -ne 0) { exit 1 }
      [Console]::WriteLine($ace.SecurityIdentifier.Value + ' ' + $ace.AccessMask)
    }
  `], { env: { SystemRoot: process.env.SystemRoot, XERXES_ACL_PATH: file }, windowsHide: true, timeout: 5000, encoding: 'utf8' })
  const [user, owner, ...entries] = result.trim().split(/\r?\n/)
  if (!user || !owner) throw new Error('Cannot read private Windows storage')
  return { user, owner, rules: entries.map(entry => {
    const pair = /^(S-1-[0-9-]+) (-?\d+)$/.exec(entry)
    if (!pair?.[1]) throw new Error('Invalid Windows access rule')
    return { sid: pair[1], mask: Number(pair[2]) }
  }) }
}

function nativeDescriptor(file: string): PrivateAccess {
  const { api, kernel, user, ptr, toArrayBuffer, sidString } = security ??= openSecurity()
  const path = wide(file), owner = slot(), acl = slot(), sd = slot()
  const code = api.GetNamedSecurityInfoW(ptr(path), 1, 5, ptr(owner), null, ptr(acl), null, ptr(sd))
  if (code !== 0) throw new Error('Cannot read Windows storage permissions (code ' + code + ')')
  try {
    if (!address(acl) || !api.IsValidAcl(address(acl))) throw new Error('Invalid Windows access list')
    const count = new DataView(toArrayBuffer(address(acl), 0, 8)).getUint16(4, true)
    const rules: AccessRule[] = [], ace = slot()
    for (let index = 0; index < count; index++) {
      if (!api.GetAce(address(acl), index, ptr(ace)) || !address(ace)) throw new Error('Missing Windows access rule')
      const header = new DataView(toArrayBuffer(address(ace), 0, 4))
      const type = header.getUint8(0), flags = header.getUint8(1), size = header.getUint16(2, true)
      if (type === 1 || (flags & 8)) continue // ACCESS_DENIED_ACE or INHERIT_ONLY_ACE
      if (type !== 0 || size < 16) throw new Error('Unsupported Windows access rule')
      // ACCESS_ALLOWED_ACE: 4-byte header, 4-byte mask, then the trustee SID.
      const fields = new DataView(toArrayBuffer(address(ace), 0, size))
      if (16 + 4 * fields.getUint8(9) > size) throw new Error('Truncated Windows access rule')
      rules.push({ sid: sidString((address(ace) + 8) as Pointer), mask: fields.getUint32(4, true) })
    }
    return { user, owner: sidString(address(owner)), rules }
  } finally { kernel.LocalFree(address(sd)) }
}

/** Verify ownership and access on a local file or directory. Reject unknown ACEs. */
export function windowsPrivate(file: string, writableOnly = false): boolean {
  if (process.platform !== 'win32') return false
  try {
    const path = localPath(file)
    return verifiedAccess(typeof Bun === 'undefined' ? electronDescriptor(path) : nativeDescriptor(path), writableOnly)
  } catch { return false }
}

/** Only for files and directories just created exclusively by Xerxes. */
export function protectNewWindowsPath(file: string, directory = false): void {
  if (process.platform !== 'win32') return
  const checked = localPath(file)
  if (typeof Bun === 'undefined') {
    return protectWithSystemTools(checked, directory)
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
