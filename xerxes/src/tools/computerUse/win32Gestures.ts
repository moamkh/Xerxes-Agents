// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

// Fixed C# compiled by the Windows-only helper. A request can select one
// complete gesture. Press and release are never separate agent operations.
export const WINDOWS_NATIVE_GESTURES = String.raw`
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Gui {
      public int size, flags;
      public IntPtr active,focus,capture,menu,move,caret;
      public Rect rect;
    }
    [StructLayout(LayoutKind.Sequential)] struct Mouse {
      public int x,y;
      public uint data,flags,time;
      public UIntPtr extra;
    }
    [StructLayout(LayoutKind.Sequential)] struct Keyboard {
      public ushort vk,scan;
      public uint flags,time;
      public UIntPtr extra;
    }
    [StructLayout(LayoutKind.Explicit)] struct Payload {
      [FieldOffset(0)] public Mouse mouse;
      [FieldOffset(0)] public Keyboard key;
    }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Payload data; }

    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int metric);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd, ref Point point);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] entries, int size);

    public static bool UsePixels() {
      return SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero;
    }
    static bool Owned(IntPtr hwnd, uint pid, IntPtr child) {
      uint owner;
      return child != IntPtr.Zero && GetAncestor(child,2)==hwnd &&
             GetWindowThreadProcessId(child,out owner)!=0 && owner==pid;
    }
    static bool Ready(IntPtr hwnd, uint pid, bool requireFocus) {
      Gui g = new Gui { size=Marshal.SizeOf(typeof(Gui)) };
      if (!GetGUIThreadInfo(0,ref g) || (g.flags & 30)!=0 || g.menu!=IntPtr.Zero ||
          g.capture!=IntPtr.Zero || g.move!=IntPtr.Zero || !Visible(hwnd) || !Owned(hwnd,pid,hwnd)) return false;
      foreach (int k in new int[]{1,2,4,5,6,16,17,18,91,92}) if (GetAsyncKeyState(k)<0) return false;
      return !requireFocus || (GetForegroundWindow()==hwnd && g.active==hwnd && Owned(hwnd,pid,g.focus));
    }
    public static bool Activate(IntPtr hwnd,uint pid,string stamp) {
      if (!Ready(hwnd,pid,false) || Activity()!=stamp) return false;
      if (GetForegroundWindow()!=hwnd) {
        if (!SetForegroundWindow(hwnd)) return false;
        System.Threading.Thread.Sleep(80);
      }
      return Ready(hwnd,pid,true);
    }
    static bool Inside(IntPtr hwnd, uint pid, Point p) {
      Rect r;
      return Owned(hwnd,pid,WindowFromPoint(p)) && GetClientRect(hwnd,out r) &&
        ScreenToClient(hwnd,ref p) && p.x>=0 && p.y>=0 && p.x<r.right && p.y<r.bottom;
    }
    public static int[] Cursor(IntPtr hwnd,uint pid) {
      Point p;
      return GetCursorPos(out p) && Inside(hwnd,pid,p) ? new int[]{p.x,p.y} : null;
    }
    static Input Key(int code,bool up) {
      bool extended=(code>=33 && code<=46) || code==111;
      Input input=new Input { type=1 };
      input.data.key=new Keyboard {vk=(ushort)code,flags=(up ? 2u : 0u) | (extended ? 1u : 0u)};
      return input;
    }
    static Input Button(uint flags,int delta) {
      Input input=new Input();
      input.data.mouse=new Mouse {flags=flags,data=unchecked((uint)delta)};
      return input;
    }
    // Aim at the center of a pixel, including displays with negative origins.
    static int Absolute(int value,int origin,int size) {
      if (size<1 || size>65536 || value<origin || value>=origin+size) throw new ArgumentOutOfRangeException();
      return (int)(((value-origin)+0.5)*65536/size);
    }
    static Input Move(Point p) {
      Input input=new Input();
      input.data.mouse=new Mouse {
        x=Absolute(p.x,GetSystemMetrics(76),GetSystemMetrics(78)),
        y=Absolute(p.y,GetSystemMetrics(77),GetSystemMetrics(79)),
        flags=0xE001 // ABSOLUTE | VIRTUALDESK | MOVE_NOCOALESCE | MOVE
      };
      return input;
    }
    public static int Dispatch(IntPtr hwnd,uint pid,string stamp,long expires,string kind,int[] keys,
                               int[] from,int[] to,int dx,int dy) {
      var batch=new System.Collections.Generic.List<Input>();
      if (kind=="key") {
        if (keys==null || keys.Length<1 || keys.Length>4) return -1;
        foreach (int key in keys) {
          if (key<8 || key>254 || key==91 || key==92 || GetAsyncKeyState(key)<0) return -1;
          batch.Add(Key(key,false));
        }
        for (int i=keys.Length-1;i>=0;i--) batch.Add(Key(keys[i],true));
      } else {
        Point p=new Point { x=from[0], y=from[1] };
        if (!Inside(hwnd,pid,p)) return -1;
        batch.Add(Move(p));
        if (kind=="drag") {
          int sx=to[0]-p.x, sy=to[1]-p.y;
          int steps=Math.Max(Math.Abs(sx),Math.Abs(sy));
          if (steps<1 || steps>32768) return -1;
          batch.Add(Button(2,0));
          int stride=Math.Max(1,steps/64);
          for(int i=1;i<=steps;i++) {
            Point q=new Point {x=p.x+(int)Math.Round((double)sx*i/steps), y=p.y+(int)Math.Round((double)sy*i/steps)};
            if (!Inside(hwnd,pid,q)) return -1;
            if (i%stride==0 || i==steps) batch.Add(Move(q));
          }
          batch.Add(Button(4,0));
        } else if (kind=="scroll") {
          if ((dx==0)==(dy==0) || Math.Abs(dx)>20 || Math.Abs(dy)>20) return -1;
          batch.Add(dx==0 ? Button(0x0800,-120*dy) : Button(0x1000,120*dx));
        } else if (kind!="mouse_move") {
          uint down=2;
          int times=1;
          switch (kind) {
            case "click": break;
            case "double_click": times=2; break;
            case "triple_click": times=3; break;
            case "right_click": down=8; break;
            case "middle_click": down=32; break;
            default: return -1;
          }
          for(int i=0;i<times;i++) { batch.Add(Button(down,0)); batch.Add(Button(down*2,0)); }
        }
      }
      Input[] all=batch.ToArray();
      int size=Marshal.SizeOf(typeof(Input));
      if (!Interactive() || !Ready(hwnd,pid,true) || DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()>=expires ||
          Activity()!=stamp) return -1;
      int sent=(int)SendInput((uint)all.Length,all,size);
      if (sent==all.Length) return 1;
      // A partial insertion is uncertain. Only release keys/buttons whose
      // matching press made it into the queue. Never replay the gesture.
      if (sent>0) {
        if (kind=="key") {
          int held=Math.Min(sent,all.Length-sent);
          var release=new Input[held];
          Array.Copy(all,all.Length-held,release,0,held);
          SendInput((uint)held,release,size);
        } else if ((kind=="drag" && sent>=2) || (kind.EndsWith("click") && sent%2==0)) {
          SendInput(1,new Input[]{all[all.Length-1]},size);
        }
      }
      return 0;
    }
`

export const WINDOWS_GESTURE_SCRIPT = String.raw`
function Get-Point($Index, $X, $Y, $View) {
  $r = $script:Request
  if ($null -ne $Index) {
    $node = $script:NativeByIndex[[int]$Index]
    if ($null -eq $node -or -not $node.Current.IsEnabled) { Fail 'refused' 'Missing or disabled target' }
    $b = $node.Current.BoundingRectangle
    $cx = [int]($b.Left + $b.Width/2)
    $cy = [int]($b.Top + $b.Height/2)
    $hit = [System.Windows.Automation.AutomationElement]::FromPoint([System.Windows.Point]::new($cx,$cy))
    for ($i=0; $i -lt 25 -and $null -ne $hit; $i++) {
      if ($hit.Current.ProcessId -ne $r.pid -or $hit.Current.IsPassword) { break }
      if (Same-RuntimeId $node $hit) { return @($cx,$cy) }
      $hit = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($hit)
    }
    Fail 'refused' 'Another control covers the selected element'
  }
  if ($null -eq $X -or $null -eq $Y -or $X -lt 0 -or $Y -lt 0 -or $X -ge $r.snapshotWidth -or $Y -ge $r.snapshotHeight) {
    Fail 'refused' 'Point outside capture'
  }
  return @(
    [int]($View.frame[0] + [Math]::Floor(($X + 0.5) * $View.width / $r.snapshotWidth)),
    [int]($View.frame[1] + [Math]::Floor(($Y + 0.5) * $View.height / $r.snapshotHeight))
  )
}

function Invoke-Gesture {
  $r = $script:Request
  $kind = [string]$r.kind
  if ($null -eq $r.share) { Fail 'refused' 'Share a window in Safety before using input' }
  $target = Get-Target
  Assert-Target $target
  $h = $target.Hwnd
  if ($kind -ne 'cursor_position' -and -not [Xerxes.Native]::Activate($h,$target.Pid,$r.expectedActivity)) {
    Fail 'refused' 'Bring the shared window forward, release all keys and buttons and capture again'
  }
  $view = Read-Capture $target $false $r.maxElements $r.maxDimension
  Assert-Target $target
  if (($view.frame -join ',') -cne ($r.expectedFrame -join ',')) { Fail 'refused' 'Shared window moved or resized' }
  if ($kind -eq 'cursor_position') {
    $p = [Xerxes.Native]::Cursor($h,$target.Pid)
    if ($null -eq $p) { Fail 'refused' 'Pointer is outside the visible shared window' }
    $x = [Math]::Floor(($p[0] - $view.frame[0]) * $r.snapshotWidth / $view.width)
    $y = [Math]::Floor(($p[1] - $view.frame[1]) * $r.snapshotHeight / $view.height)
    return @{ ok = $true; result = @{ok = $true; action = $kind; message = 'Capture-relative pointer'; meta = @{x=$x; y=$y} } }
  }
  if ($view.elements.Count -ne $r.expectedControls.Count) { Fail 'refused' 'Control count changed' }
  foreach ($e in $view.elements) {
    $old = $r.expectedControls[$e.index - 1]
    foreach ($field in @('index','runtimeId','role','name','automationId')) {
      if ([string]$e.$field -cne [string]$old.$field) { Fail 'refused' 'Control identity changed' }
    }
    if (($e.bounds -join ',') -cne ($old.bounds -join ',') -or
        (ConvertTo-Json $e.value -Compress) -cne (ConvertTo-Json $old.value -Compress)) {
      Fail 'refused' 'Control state changed'
    }
  }
  $from = $null
  $to = $null
  if ($kind -eq 'key') {
    $focus = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focus -or $focus.Current.IsPassword -or -not $focus.Current.IsEnabled -or
        $focus.Current.ProcessId -ne $target.Pid) { Fail 'refused' 'No safe keyboard focus' }
    $index = Find-NativeIndex $focus
    if ($index -eq 0 -or $r.expectedFocus -ne $index) {
      Fail 'refused' 'Keyboard focus is missing or changed. Focus a captured control first.'
    }
  } elseif ($kind -eq 'drag') {
    $from = Get-Point $r.startElement $r.startX $r.startY $view
    $to = Get-Point $r.endElement $r.endX $r.endY $view
  } else {
    $from = Get-Point $r.element $r.x $r.y $view
  }
  Assert-Target $target
  if ($kind -eq 'key' -and -not $focus.Current.HasKeyboardFocus) { Fail 'refused' 'Keyboard focus changed' }
  Start-Delivery
  $status = [Xerxes.Native]::Dispatch($h,$target.Pid,$r.expectedActivity,$r.share.expires,$kind,
    [int[]]$r.keys,[int[]]$from,[int[]]$to,[int]$r.dx,[int]$r.dy)
  if ($status -lt 0) {
    $script:MayHaveDispatched = $false
    Fail 'refused' 'Shared window lost focus, point was covered or input changed'
  }
  if ($status -eq 0) { throw 'Incomplete delivery' }
  return @{ ok = $true; result = @{ok = $true; action = $kind; message = 'Input sent to shared window'} }
}
`
