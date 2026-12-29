// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
import { spawn } from 'node:child_process'
import { win32 } from 'node:path'

import { isRecord } from '../../core/parse.js'

// Windows may deny foreground activation from a background daemon. A child
// of the approving Desktop window can request it through the ordinary OS API.
// No input is sent here. The daemon still performs every delivery check.
const ACTIVATE = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
$w=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ApprovedWindow {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Tick; }
  public static bool Unchanged(string stamp) {
    var info=new LastInput {Size=8};
    return GetLastInputInfo(ref info) && stamp=="win32-last-input:"+info.Tick.ToString("x8");
  }
}
'@
$h=[IntPtr]([int64]$w.hwnd)
[uint32]$owner=0
[uint32]$active=0
[void][ApprovedWindow]::GetWindowThreadProcessId([ApprovedWindow]::GetForegroundWindow(),[ref]$active)
[void][ApprovedWindow]::GetWindowThreadProcessId($h,[ref]$owner)
if ($owner -ne $w.pid -or $active -ne $w.desktop -or [ApprovedWindow]::IsIconic($h) -or -not [ApprovedWindow]::IsWindowVisible($h)) { exit 1 }
$p=[Diagnostics.Process]::GetProcessById($owner)
if ($p.ProcessName -cne $w.app -or [string]$p.StartTime.ToUniversalTime().Ticks -cne $w.started -or
    $p.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or
    [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $w.expires -or -not [ApprovedWindow]::Unchanged($w.stamp)) { exit 1 }
[void][ApprovedWindow]::SetForegroundWindow($h)
`

export function activateApprovedWindow(target: unknown): void {
  if (process.platform !== 'win32' || !isRecord(target) || !Number.isSafeInteger(target.hwnd) ||
    !Number.isSafeInteger(target.pid) || typeof target.started !== 'string' || typeof target.app !== 'string' ||
    typeof target.expires !== 'number' || target.expires <= Date.now() || typeof target.stamp !== 'string') return
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  if (!win32.isAbsolute(root)) return
  const system = win32.join(root, 'System32')
  const child = spawn(win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', ACTIVATE], {
      windowsHide: true, timeout: 5000, stdio: ['pipe', 'ignore', 'ignore'],
      env: { SystemRoot: root, windir: root, PATH: system, TEMP: process.env.TEMP, TMP: process.env.TMP },
    })
  const failed = () => console.warn('Windows could not request focus. Bring the shared window forward and capture again.')
  child.once('error', failed)
  child.stdin.once('error', failed)
  child.stdin.end(JSON.stringify({ ...target, desktop: process.pid }))
}
