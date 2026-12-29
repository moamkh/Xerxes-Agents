// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { WINDOWS_GESTURE_SCRIPT, WINDOWS_NATIVE_GESTURES } from './win32Gestures.js'

// Keep the fixed Add-Type source separate from argv (CreateProcessW size limit).
export const WINDOWS_NATIVE_SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;
namespace Xerxes {
  public static class Native {
${WINDOWS_NATIVE_GESTURES}
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Tick; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
    public static string Activity() {
      LastInput info = new LastInput { Size = 8 };
      if (!GetLastInputInfo(ref info)) throw new InvalidOperationException();
      return "win32-last-input:" + info.Tick.ToString("x8");
    }
    [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint f, bool inherit, uint access);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h,int index,System.Text.StringBuilder name,int len,out int needed);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
    [DllImport("wtsapi32.dll")] static extern bool WTSQuerySessionInformation(IntPtr h,int session,int info,out IntPtr data,out int bytes);
    [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr data);
    public static bool Visible(IntPtr h) {return IsWindowVisible(h) && !IsIconic(h) && GetAncestor(h,2)==h;}
    public static bool Interactive() {
      IntPtr data; int bytes;
      if (!WTSQuerySessionInformation(IntPtr.Zero,-1,8,out data,out bytes)) return false;
      try { if(bytes!=4 || Marshal.ReadInt32(data)!=0) return false; } finally { WTSFreeMemory(data); }
      IntPtr d=OpenInputDesktop(0,false,1);
      if (d==IntPtr.Zero) return false;
      try {
        int n; var name=new System.Text.StringBuilder(128);
        return GetUserObjectInformation(d,2,name,256,out n) && String.Equals(name.ToString(),"Default",StringComparison.OrdinalIgnoreCase);
      } finally { CloseDesktop(d); }
    }
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll", SetLastError=true)] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
  }
}
 `

/** Fixed PowerShell 5.1 program. Runtime values arrive only as one JSON document on stdin. */
export const WINDOWS_COMPUTER_USE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$script:Failure = $null
$script:MayHaveDispatched = $false
$script:NativeByIndex = @{}

function Fail([string]$Code, [string]$Message) {
  $script:Failure = @{ code = $Code; message = $Message }
  throw $Code
}

function Limit-Text([string]$Text, [int]$Limit) {
  if ($null -eq $Text) { return '' }
  if ($Text.Length -le $Limit) { return $Text }
  return $Text.Substring(0, $Limit)
}

function Same-RuntimeId([System.Windows.Automation.AutomationElement]$A, [System.Windows.Automation.AutomationElement]$B) {
  $left = $A.GetRuntimeId()
  $right = $B.GetRuntimeId()
  if ($left.Length -ne $right.Length) { return $false }
  for ($i = 0; $i -lt $left.Length; $i++) { if ($left[$i] -ne $right[$i]) { return $false } }
  return $true
}

$blocked = @(
    'xerxes', 'xerxes agents', 'electron', 'explorer', 'cmd', 'powershell', 'pwsh', 'windowsterminal',
    'systemsettings', 'settings', 'windows security', 'securityhealthui', 'securityhealthsystray',
    'credentialuibroker', 'consent', 'logonui', 'taskmgr', 'regedit', 'control', 'mmc', 'runonce',
    'rundll32', 'msiexec', 'installer', 'cuadriver', 'code', 'cursor', 'codex', 'claude', 'kimi', 'conhost', 'openconsole',
    'bash', 'wsl', 'mintty', 'wt', 'WindowsTerminalPreview', 'mshta', 'taskhostw', 'dllhost',
    'applicationframehost', 'shellexperiencehost', 'searchhost', 'startmenuexperiencehost', 'lockapp',
    '1password', 'keepass', 'keepassxc', 'bitwarden', 'lastpass', 'credentialui', 'system'
  )
function Assert-Interactive {
  if (-not [Xerxes.Native]::Interactive()) { Fail 'refused' 'Reconnect to your unlocked Windows desktop and try again' }
}

function Get-Windows {
  Assert-Interactive
  $list = New-Object 'System.Collections.Generic.List[object]'
  $session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
  $desktop = [System.Windows.Automation.AutomationElement]::RootElement
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $node = $walker.GetFirstChild($desktop)
  for ($i=0; $null -ne $node -and $i -lt 256 -and $list.Count -lt 64; $i++) {
    $item = $node
    $node = $walker.GetNextSibling($node)
    try {
      $p = $item.Current
      if ($p.ProcessId -le 4 -or $p.ProcessId -eq $script:Request.selfPid -or $p.ProcessId -eq $PID -or $p.IsOffscreen -or -not $p.IsEnabled -or $p.IsPassword -or $p.NativeWindowHandle -le 0) { continue }
      $proc = [System.Diagnostics.Process]::GetProcessById($p.ProcessId)
      if ($proc.SessionId -ne $session -or $blocked -contains $proc.ProcessName -or $proc.ProcessName -notmatch '^[\p{L}\p{N} ._()&''-]{1,64}$') { continue }
      $name = [string]$p.Name
      if (-not $name.Trim() -or $name.Length -gt 512 -or $name -match 'password|passphrase|secure') { continue }
      if (-not [Xerxes.Native]::Visible([IntPtr]$p.NativeWindowHandle)) { continue }
      [void]$list.Add(@{ app = $proc.ProcessName; title = $name; hwnd = $p.NativeWindowHandle; pid = $p.ProcessId; started = [string]$proc.StartTime.ToUniversalTime().Ticks })
    } catch { continue }
  }
  Assert-Interactive
  return @{ ok = $true; windows = $list.ToArray() }
}

function Get-Target {
  Assert-Interactive
  $share = $script:Request.share
  $hwnd = if ($null -ne $share) { [IntPtr]([int64]$share.hwnd) } else { [Xerxes.Native]::GetForegroundWindow() }
  if ($hwnd -eq [IntPtr]::Zero) { Fail 'refused' 'No foreground window. Choose a window in Desktop > Superagent > Controls > Safety or restore the named app.' }
  if (-not [Xerxes.Native]::Visible($hwnd)) { Fail 'refused' 'Restore the selected window, or choose it again in Safety' }
  [uint32]$processId = 0
  [void][Xerxes.Native]::GetWindowThreadProcessId($hwnd, [ref]$processId)
  if ($processId -le 4) { Fail 'refused' 'System windows are not eligible' }
  if ([int64]$processId -eq [int64]$script:Request.selfPid -or [int64]$processId -eq $PID) {
    Fail 'refused' 'Xerxes and its helper processes are not eligible'
  }
  try { $process = [System.Diagnostics.Process]::GetProcessById([int]$processId) } catch {
    Fail 'refused' 'The foreground process is unavailable'
  }
  if ($process.SessionId -ne [System.Diagnostics.Process]::GetCurrentProcess().SessionId) { Fail 'refused' 'Window belongs to a different session' }
  $app = $process.ProcessName
  if ($null -ne $share -and ($share.pid -ne $processId -or $share.app -cne $app -or
      [string]$share.started -cne [string]$process.StartTime.ToUniversalTime().Ticks -or
      [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [int64]$share.expires)) {
    Fail 'refused' 'The shared window changed or expired. Choose the window again in Safety.'
  }
  if ($blocked -contains $app.ToLowerInvariant()) { Fail 'refused' 'Shell, security, system and approval surfaces are not eligible' }
  $requested = ([string]$script:Request.app) -replace '\.exe$', ''
  if (-not [string]::Equals($requested, $app, [StringComparison]::OrdinalIgnoreCase)) {
    Fail 'refused' 'The named app does not own the foreground window'
  }
  if ($null -ne $script:Request.pid -and [int64]$script:Request.pid -ne [int64]$processId) {
    Fail 'refused' 'Target process changed'
  }
  if ($null -ne $script:Request.hwnd -and [int64]$script:Request.hwnd -ne $hwnd.ToInt64()) {
    Fail 'refused' 'Target window changed'
  }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root -or $root.Current.ProcessId -ne [int]$processId -or $root.Current.IsOffscreen) {
    Fail 'refused' 'The foreground window is not visible and accessible'
  }
  if ($null -ne $share -and $share.title -cne $root.Current.Name) { Fail 'refused' 'The shared window title changed. Choose it again in Safety.' }
  return @{ Root = $root; Hwnd = $hwnd; Pid = [int64]$processId; App = $app; Title = Limit-Text $root.Current.Name 512 }
}

function Assert-Target([hashtable]$Target) {
  $current = Get-Target
  if ($current.Pid -ne $Target.Pid -or $current.Hwnd -ne $Target.Hwnd) { Fail 'refused' 'Target window changed before delivery' }
  if (-not $current.Root.Current.IsEnabled) { Fail 'refused' 'The target window is disabled' }
  if ([string]$current.Title -cne [string]$Target.Title) { Fail 'refused' 'Target window title changed before delivery' }
  if ($null -ne $script:Request.expectedTitle -and [string]$current.Title -cne [string]$script:Request.expectedTitle) {
    Fail 'refused' 'Target window title changed before delivery'
  }
}

function Get-ElementValue([System.Windows.Automation.AutomationElement]$Element, [string]$Role) {
  try {
    if ($Role -eq 'CheckBox') {
      $pattern = $Element.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
      return [int]$pattern.Current.ToggleState
    }
    if ($Role -eq 'ScrollBar') {
      $pattern = $Element.GetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern)
      $range = $pattern.Current.Maximum - $pattern.Current.Minimum
      if ($range -le 0) { return 0 }
      return [Math]::Round(($pattern.Current.Value - $pattern.Current.Minimum) / $range, 6)
    }
    if ($Role -eq 'Edit' -or $Role -eq 'Document' -or $Role -eq 'ComboBox') {
      $pattern = $Element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $text = [string]$pattern.Current.Value
      if ($text.Length -le 4096) { return $text }
      return $null
    }
  } catch { }
  return $null
}

function Walk-Tree([System.Windows.Automation.AutomationElement]$Node, [int]$Depth, [int]$MaxElements) {
  $script:NodesSeen++
  if ($script:NodesSeen -gt 4000 -or $Depth -gt 24) { Fail 'refused' 'The UI Automation tree is too complex to capture safely' }
  $current = $Node.Current
  if ($current.ProcessId -ne $script:WindowPid) { Fail 'refused' 'Cannot isolate a control owned by another process' }
  if ($current.ControlType -eq [System.Windows.Automation.ControlType]::Pane -and $current.ClassName -match '(?i)(^|\.)(EDIT|RichEdit\w*)(\.|$)') { Fail 'refused' 'This editor does not expose protected text status to Windows UI Automation' }
  $name = [string]$current.Name
  $automationId = [string]$current.AutomationId
  $className = [string]$current.ClassName
  if ($current.IsPassword -or ($name + ' ' + $automationId + ' ' + $className) -match '(?i)password|passphrase|secure') {
    Fail 'refused' 'Protected or password surfaces cannot be captured or controlled'
  }
  $role = $current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
  $allowed = @(
    'Button', 'Calendar', 'CheckBox', 'ComboBox', 'Custom', 'DataGrid', 'DataItem', 'Document', 'Edit',
    'Group', 'Header', 'HeaderItem', 'Hyperlink', 'Image', 'List', 'ListItem', 'Menu', 'MenuBar', 'MenuItem',
    'Pane', 'ProgressBar', 'RadioButton', 'ScrollBar', 'SemanticZoom', 'Separator', 'Slider', 'Spinner',
    'SplitButton', 'StatusBar', 'Tab', 'TabItem', 'Table', 'Text', 'Thumb', 'TitleBar', 'ToolBar', 'ToolTip',
    'Tree', 'TreeItem'
  )
  $rect = $current.BoundingRectangle
  if ($Depth -gt 0 -and $allowed -contains $role -and -not $current.IsOffscreen -and $rect.Width -gt 0 -and $rect.Height -gt 0 -and
      $script:NativeByIndex.Count -lt $MaxElements) {
    $index = $script:NativeByIndex.Count + 1
    $value = Get-ElementValue $Node $role
    $frame = @(
      [int64][Math]::Round($rect.X), [int64][Math]::Round($rect.Y),
      [int64][Math]::Round($rect.Width), [int64][Math]::Round($rect.Height)
    )
    $item = @{
      index = $index; role = $role; name = Limit-Text $name $(if ($role -eq 'Text' -or $role -eq 'Document') { 4096 } else { 512 })
      automationId = Limit-Text $automationId 256; runtimeId = ($Node.GetRuntimeId() -join '.')
      bounds = $frame; value = $value
    }
    if ($current.HasKeyboardFocus) { $script:FocusIndex = $index }
    $script:NativeByIndex[$index] = $Node
    [void]$script:CapturedElements.Add($item)
  }
  $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $child = $walker.GetFirstChild($Node)
  while ($null -ne $child) {
    Walk-Tree $child ($Depth + 1) $MaxElements
    $child = $walker.GetNextSibling($child)
  }
}

function Get-Screenshot([hashtable]$Target, [int]$MaxDimension) {
  $rect = $Target.Root.Current.BoundingRectangle
  $width = [int][Math]::Round($rect.Width)
  $height = [int][Math]::Round($rect.Height)
  if ($width -lt 1 -or $height -lt 1 -or [int64]$width * [int64]$height -gt 100000000) {
    Fail 'refused' 'The target window has no safe capture bounds'
  }
  $bitmap = $null
  $graphics = $null
  $stream = $null
  try {
    $bitmap = New-Object System.Drawing.Bitmap($width, $height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $hdc = $graphics.GetHdc()
    try {
      $printed = [Xerxes.Native]::PrintWindow($Target.Hwnd, $hdc, 2)
      if (-not $printed) { $printed = [Xerxes.Native]::PrintWindow($Target.Hwnd, $hdc, 0) }
    } finally { $graphics.ReleaseHdc($hdc) }
    if (-not $printed) { Fail 'refused' 'PrintWindow could not capture the isolated target window' }
    $outWidth = $width
    $outHeight = $height
    $scale = [Math]::Min(1.0, $MaxDimension / [Math]::Max($width, $height))
    if ($scale -lt 1.0) {
      $outWidth = [Math]::Max(1, [int][Math]::Round($width * $scale))
      $outHeight = [Math]::Max(1, [int][Math]::Round($height * $scale))
      $scaled = New-Object System.Drawing.Bitmap($outWidth, $outHeight)
      $scaledGraphics = [System.Drawing.Graphics]::FromImage($scaled)
      try { $scaledGraphics.DrawImage($bitmap, 0, 0, $outWidth, $outHeight) } finally { $scaledGraphics.Dispose() }
      $bitmap.Dispose()
      $bitmap = $scaled
    }
    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    return @{ pngB64 = [Convert]::ToBase64String($stream.ToArray()); width = $outWidth; height = $outHeight }
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
    if ($null -ne $graphics) { $graphics.Dispose() }
    if ($null -ne $bitmap) { $bitmap.Dispose() }
  }
}

function Read-Capture([hashtable]$Target, [bool]$IncludeScreenshot, [int]$MaxElements, [int]$MaxDimension) {
  $script:WindowPid = $Target.Pid
  $script:FocusIndex = 0
  $script:NodesSeen = 0
  $script:NativeByIndex = @{}
  $script:CapturedElements = New-Object 'System.Collections.Generic.List[object]'
  Walk-Tree $Target.Root 0 $MaxElements
  $rect = $Target.Root.Current.BoundingRectangle
  $capture = @{
    frame = @([int]$rect.X, [int]$rect.Y, [int]$rect.Width, [int]$rect.Height)
    focus = [int]$script:FocusIndex
    app = $Target.App; pid = $Target.Pid; windowId = $Target.Hwnd.ToInt64(); windowTitle = $Target.Title
    width = [int][Math]::Round($Target.Root.Current.BoundingRectangle.Width)
    height = [int][Math]::Round($Target.Root.Current.BoundingRectangle.Height)
    elements = $script:CapturedElements.ToArray()
  }
  if ($IncludeScreenshot) {
    $image = Get-Screenshot $Target $MaxDimension
    $capture.pngB64 = $image.pngB64
    $capture.width = $image.width
    $capture.height = $image.height
  }
  return $capture
}

function Find-NativeIndex([System.Windows.Automation.AutomationElement]$Element) {
  foreach ($entry in $script:NativeByIndex.GetEnumerator()) {
    if (Same-RuntimeId $entry.Value $Element) { return [int]$entry.Key }
  }
  return 0
}

function Select-ActionElement([hashtable]$Target, [hashtable]$Capture, [string]$ExpectedRuntimeId = '') {
  if ($null -ne $script:Request.element) {
    $index = [int]$script:Request.element
    if (-not $script:NativeByIndex.ContainsKey($index)) { Fail 'refused' 'The target element is no longer available' }
    $element = $script:NativeByIndex[$index]
  } else {
    if ($null -eq $script:Request.x -or $null -eq $script:Request.y) { Fail 'unsupported' 'This Windows action needs a bound element or coordinates' }
    if ($null -ne $script:Request.share) { Fail 'unsupported' 'Use a captured element number with a shared window' }
    $rect = $Target.Root.Current.BoundingRectangle
    $snapshotWidth = [double]$script:Request.snapshotWidth
    $snapshotHeight = [double]$script:Request.snapshotHeight
    $x = [double]$script:Request.x
    $y = [double]$script:Request.y
    if ($snapshotWidth -lt 1 -or $snapshotHeight -lt 1 -or $x -lt 0 -or $y -lt 0 -or $x -ge $snapshotWidth -or $y -ge $snapshotHeight) {
      Fail 'refused' 'Coordinates are outside the bound capture'
    }
    $point = [System.Windows.Point]::new(
      ($rect.Left + $x * $rect.Width / $snapshotWidth),
      ($rect.Top + $y * $rect.Height / $snapshotHeight))
    $element = [System.Windows.Automation.AutomationElement]::FromPoint($point)
    if ($null -eq $element) { Fail 'refused' 'No UI Automation element is at the bound coordinates' }
    $top = $element
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    while ($true) {
      $parent = $walker.GetParent($top)
      if ($null -eq $parent -or (Same-RuntimeId $parent ([System.Windows.Automation.AutomationElement]::RootElement))) { break }
      $top = $parent
    }
    if (-not (Same-RuntimeId $top $Target.Root)) { Fail 'refused' 'Coordinate hit-test left the bound target window' }
    $index = 0
    while ($null -ne $element -and $index -eq 0) {
      $index = Find-NativeIndex $element
      if ($index -eq 0) { $element = $walker.GetParent($element) }
    }
    if ($index -eq 0) { Fail 'unsupported' 'The coordinates did not hit a captured semantic control' }
    $element = $script:NativeByIndex[$index]
  }
  $actual = $Capture.elements[$index - 1]
  if ($null -eq $actual -or $actual.index -ne $index) { Fail 'refused' 'The target element identity is inconsistent' }
  $expected = $script:Request.expectedElement
  if ($null -eq $script:Request.element) {
    $expected = $script:Request.expectedControls[$index - 1]
    if ($null -eq $expected -or $expected.index -ne $index) { Fail 'refused' 'The hit control was not in the original capture' }
  }
  if ($null -ne $expected) {
    foreach ($field in @('runtimeId', 'role', 'name', 'automationId')) {
      if ([string]$actual.$field -cne [string]$expected.$field) { Fail 'refused' 'The target element changed before delivery' }
    }
    if ((ConvertTo-Json $actual.bounds -Compress) -cne (ConvertTo-Json $expected.bounds -Compress) -or
        (ConvertTo-Json $actual.value -Compress) -cne (ConvertTo-Json $expected.value -Compress)) {
      Fail 'refused' 'The target element state changed before delivery'
    }
  }
  if ($ExpectedRuntimeId -ne '' -and [string]$actual.runtimeId -cne $ExpectedRuntimeId) {
    Fail 'refused' 'Coordinate hit-test changed before delivery'
  }
  return @{ Element = $element; Index = $index; RuntimeId = [string]$actual.runtimeId }
}

function Start-Delivery {
  if ([Xerxes.Native]::Activity() -cne [string]$script:Request.expectedActivity) {
    Fail 'refused' 'Native mouse or keyboard activity changed before delivery'
  }
  $script:MayHaveDispatched = $true
}

function Invoke-Action([hashtable]$Target, [hashtable]$Selection) {
  $element = $Selection.Element
  if (-not $element.Current.IsEnabled -or $element.Current.IsOffscreen -or $element.Current.IsPassword -or $element.Current.ProcessId -ne $Target.Pid) {
    Fail 'refused' 'The selected control is disabled, protected or belongs to a different app'
  }
  $kind = [string]$script:Request.kind
  if ($kind -eq 'click') {
    if ([string]$script:Request.button -cne 'left' -or [int]$script:Request.clickCount -ne 1) {
      Fail 'unsupported' 'Windows supports only semantic single left click'
    }
    $toggle = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$toggle)) {
      Start-Delivery
      $toggle.Toggle()
      return
    }
    $selectionItem = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selectionItem)) {
      Start-Delivery
      $selectionItem.Select()
      return
    }
    $invoke = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
      Start-Delivery
      $invoke.Invoke()
      return
    }
    Fail 'unsupported' 'The target supports no Invoke, Toggle or SelectionItem pattern'
  }
  if ($kind -eq 'type' -or $kind -eq 'set_value') {
    try { $value = $element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) }
    catch { Fail 'unsupported' 'The target does not support ValuePattern' }
    if ($value.Current.IsReadOnly) { Fail 'refused' 'The target value is read-only' }
    $original = $script:Request.expectedElement.value
    if ($null -eq $original -or [string]$value.Current.Value -cne [string]$original) { Fail 'refused' 'Field value changed or exceeds the safe capture limit' }
    $next = if ($kind -eq 'type') { [string]$original + [string]$script:Request.text } else { [string]$script:Request.value }
    if ($next.Length -gt 1000000) { Fail 'refused' 'The requested value is too large' }
    Start-Delivery
    $value.SetValue($next)
    return
  }
  if ($kind -eq 'scroll') {
    $scroll = $null
    if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$scroll)) {
      $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
      $ancestor = $element
      while ($null -eq $scroll -and -not (Same-RuntimeId $ancestor $Target.Root)) {
        $ancestor = $walker.GetParent($ancestor)
        if ($null -eq $ancestor -or (Same-RuntimeId $ancestor ([System.Windows.Automation.AutomationElement]::RootElement))) { break }
        if ($ancestor.Current.ProcessId -ne [int]$Target.Pid) { Fail 'refused' 'Scroll target left the bound target window' }
        $scroll = $null
        [void]$ancestor.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$scroll)
      }
    }
    if ($null -eq $scroll) { Fail 'unsupported' 'The target and its bound ancestors do not support ScrollPattern' }
    $dx = [int]$script:Request.dx
    $dy = [int]$script:Request.dy
    if (($dx -ne 0 -and $dy -ne 0) -or ($dx -eq 0 -and $dy -eq 0) -or [Math]::Abs($dx) -gt 20 -or [Math]::Abs($dy) -gt 20) {
      Fail 'unsupported' 'Windows scrolling needs one axis and a magnitude from 1 to 20'
    }
    if ($dy -ne 0 -and -not $scroll.Current.VerticallyScrollable) { Fail 'unsupported' 'The target is not vertically scrollable' }
    if ($dx -ne 0 -and -not $scroll.Current.HorizontallyScrollable) { Fail 'unsupported' 'The target is not horizontally scrollable' }
    $delta = $dx + $dy
    $amount = if ($delta -gt 0) { [System.Windows.Automation.ScrollAmount]::SmallIncrement } else { [System.Windows.Automation.ScrollAmount]::SmallDecrement }
    $none = [System.Windows.Automation.ScrollAmount]::NoAmount
    for ($i = 0; $i -lt [Math]::Abs($delta); $i++) {
      Assert-Target $Target
      Start-Delivery
      if ($dy -ne 0) { $scroll.Scroll($none, $amount) } else { $scroll.Scroll($amount, $none) }
    }
    return
  }
  Fail 'unsupported' 'Unsupported Windows computer-use action'
}

${WINDOWS_GESTURE_SCRIPT}
try {
  Add-Type -AssemblyName 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System.Drawing'
  Add-Type -TypeDefinition $env:XERXES_WINDOWS_NATIVE_SOURCE
  if (-not [Xerxes.Native]::UsePixels()) { Fail 'refused' 'Physical coordinates unavailable' }
  $inputText = [Console]::In.ReadToEnd()
  if ($inputText.Length -lt 2 -or $inputText.Length -gt 2000000) { Fail 'refused' 'Invalid request size' }
  $script:Request = $inputText | ConvertFrom-Json
  if ($script:Request.operation -eq 'windows') {
    [Console]::Out.Write((ConvertTo-Json (Get-Windows) -Depth 5 -Compress))
    exit 0
  }
  if ([string]$script:Request.app -notmatch '^[\p{L}\p{N} ._()&''-]{1,64}$') { Fail 'refused' 'A plain named app is required' }
  if ($script:Request.maxElements -lt 1 -or $script:Request.maxElements -gt 300 -or
      $script:Request.maxDimension -lt 256 -or $script:Request.maxDimension -gt 8192) { Fail 'refused' 'Invalid capture bounds' }
  $operation = [string]$script:Request.operation
  if ($operation -eq 'capture') {
    $target = Get-Target
    $capture = Read-Capture $target ([bool]$script:Request.includeScreenshot) ([int]$script:Request.maxElements) ([int]$script:Request.maxDimension)
    Assert-Target $target
    $reply = @{ ok = $true; capture = $capture }
  } elseif ($operation -eq 'action' -and $script:Request.physical -eq $true) {
    $reply = Invoke-Gesture
  } elseif ($operation -eq 'preflight' -or $operation -eq 'action') {
    $target = Get-Target
    $capture = Read-Capture $target $false ([int]$script:Request.maxElements) ([int]$script:Request.maxDimension)
    if ($operation -eq 'preflight') {
      $reply = @{ ok = $true; capture = $capture }
    } else {
      $selection = Select-ActionElement $target $capture
      Assert-Target $target
      $liveTarget = Get-Target
      $liveCapture = Read-Capture $liveTarget $false ([int]$script:Request.maxElements) ([int]$script:Request.maxDimension)
      $liveSelection = Select-ActionElement $liveTarget $liveCapture $selection.RuntimeId
      Assert-Target $liveTarget
      Invoke-Action $liveTarget $liveSelection
      $reply = @{ ok = $true; result = @{ ok = $true; action = [string]$script:Request.kind; message = 'UI Automation pattern completed' } }
    }
  } else {
    Fail 'unsupported' 'Unsupported Windows computer-use operation'
  }
} catch {
  $code = if ($script:MayHaveDispatched) { 'uncertain' } elseif ($null -ne $script:Failure) { [string]$script:Failure.code } else { 'unavailable' }
  $message = if ($script:MayHaveDispatched) { 'The UI Automation outcome is uncertain' }
    elseif ($null -ne $script:Failure) { [string]$script:Failure.message } else { 'Windows UI Automation is unavailable' }
  $reply = @{ ok = $false; error = @{ code = $code; message = $message } }
}
[Console]::Out.Write((ConvertTo-Json $reply -Depth 10 -Compress))
`
