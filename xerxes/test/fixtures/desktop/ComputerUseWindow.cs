// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

using System;
using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

// A disposable native target. No input is sent to any existing application.
class ComputerUseWindow {
    static void Record(string action) {
        File.AppendAllText("events.log", action + "\n");
    }

    // Read queued coordinates on this window only. A fast drag can be over by
    // the time WPF queries the current pointer position in a MouseMove handler.
    static void WatchDrag(Window window, FrameworkElement pad) {
        var source = (HwndSource)PresentationSource.FromVisual(window);
        var origin = window.PointToScreen(new Point());
        var top = pad.PointToScreen(new Point()).Y - origin.Y;
        var bottom = pad.PointToScreen(new Point(0, pad.ActualHeight)).Y - origin.Y;
        var width = window.PointToScreen(new Point(window.ActualWidth, 0)).X - origin.X;
        bool dragging = false, crossed = false;
        source.AddHook(delegate(IntPtr hwnd, int message, IntPtr buttons, IntPtr coords, ref bool handled) {
            const int WM_MOUSEMOVE = 0x200, WM_LBUTTONDOWN = 0x201, WM_LBUTTONUP = 0x202, MK_LBUTTON = 1;
            int x = (short)coords.ToInt64(), y = (short)(coords.ToInt64() >> 16);
            bool inside = y > top && y < bottom;
            if (message == WM_LBUTTONDOWN) {
                dragging = inside && Math.Abs(x / width - 0.25) < 0.05;
                crossed = false;
                if (dragging) Record("drag-down");
            } else if (message == WM_MOUSEMOVE && dragging && !crossed && inside &&
                       (buttons.ToInt64() & MK_LBUTTON) != 0 && Math.Abs(x / width - 0.5) < 0.15) {
                Record("drag-move");
                crossed = true;
            } else if (message == WM_LBUTTONUP && dragging) {
                if (inside && crossed && Math.Abs(x / width - 0.75) < 0.05) Record("drag-up");
                dragging = false;
            }
            return IntPtr.Zero;
        });
    }

    [STAThread]
    static void Main() {
        var app = new Application();
        var window = new Window {
            Title = "Xerxes UI Automation self-test", Width = 440, Height = 300,
            WindowStyle = WindowStyle.None, ResizeMode = ResizeMode.NoResize, Topmost = true,
            WindowStartupLocation = WindowStartupLocation.CenterScreen
        };
        var grid = new StackPanel { Margin = new Thickness(10) };
        var box = new TextBox { Text = "hello", Height = 27 };
        AutomationProperties.SetName(box, "Sample");
        bool selectAll = false;
        box.PreviewKeyDown += (sender, e) => {
            selectAll = e.Key == Key.A && Keyboard.Modifiers == ModifierKeys.Control;
        };
        box.SelectionChanged += (sender, e) => {
            if (selectAll && box.SelectedText == "hello") Record("ctrl+a");
            selectAll = false;
        };
        var toggle = new CheckBox { Content = "Toggle", Height = 30 };
        var button = new Button { Content = "Check", Height = 30 };
        var list = new ListBox { Height = 100 };
        AutomationProperties.SetName(list, "Items");
        for (int i = 1; i <= 38; i++) list.Items.Add("Row " + i);
        button.Click += (sender, e) => {
            window.Title = box.Text == "Control \u2713" && toggle.IsChecked == true ? "Confirmed" : "Unexpected input";
            grid.Children.Add(new PasswordBox());
        };
        grid.Children.Add(box);
        grid.Children.Add(toggle);
        grid.Children.Add(button);
        grid.Children.Add(list);
        // The pad spans the line 75% down the borderless window.
        var pad = new TextBlock { Text = "Pointer test", Height = 60, Background = Brushes.LightGray };
        AutomationProperties.SetName(pad, "Pointer test");
        pad.MouseDown += (sender, e) => Record(e.ChangedButton + "-down-" + e.ClickCount);
        pad.MouseUp += (sender, e) => Record(e.ChangedButton + "-up");
        pad.PreviewMouseWheel += (sender, e) => Record(e.Delta < 0 ? "wheel-down" : "wheel-up");
        grid.Children.Add(pad);
        window.Content = grid;
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(300) };
        timer.Tick += (sender, e) => window.Close();
        window.Loaded += (sender, e) => {
            timer.Start();
            WatchDrag(window, pad);
            window.Activate();
            box.Focus();
        };
        app.Run(window);
    }
}
