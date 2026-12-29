<!-- Modified for the Windows edition. -->
# Computer control status

## Windows native control

Turn on screen control in **Superagent → Controls → Safety**. Windows UI Automation can inspect a named foreground app or a window you explicitly share. A native agent can click a button, append text, set a value or scroll using a captured element. Private Superagent chat has a separate path that limits input to verified Notepad controls.

For keyboard or mouse input, select **Choose window → Share window**. Sharing limits control to that window for ten minutes. Keep it open and restored. A title change requires a new selection. Every physical action needs a new confirmation, even with autonomous control enabled. Xerxes must bring the exact shared window to the foreground before delivery. Leave the mouse and keyboard idle until the action finishes.

- Use `key` for one shortcut per capture. Supported keys include letters, digits, navigation keys and F1–F24 with Ctrl, Shift or Alt. Windows key and app-switching combinations are blocked.
- Use `mouse_move`, coordinate `click`, `double_click`, `triple_click`, `right_click`, `middle_click`, `drag` or coordinate `scroll` for physical mouse actions. `cursor_position` reads the pointer position after a capture without moving it.
- Check the result using `capture_after` or capture again before sending another input. See the [native computer-use guide](../xerxes/skills/computer-use/SKILL.md) for action arguments.

## Requirements and troubleshooting

Use an unlocked, interactive Windows desktop with Windows PowerShell 5.1. Only share content you intend to send to your provider. Keep the target open and restored. If focus, title or identity changes, capture again and review the new target. If a gesture might already have run, check the result before attempting another one.

**Stop sharing** ends the window-specific grant. **Turn off** revokes screen control. Closing the target, pressing Escape or intervening during input can interrupt a gesture. Protected fields and unrestricted global input are unavailable.

## Verification

Run the offline Windows control tests from the repository root.

```powershell
bun test --timeout 30000 xerxes/test/computerUseWin32.test.ts xerxes/test/windowsChord.test.ts
```

For a live check, run `bun xerxes/scripts/smokeWindowsComputerUse.ts` with .NET Framework 4.x on an unlocked desktop. The test opens a temporary window. Keep your hands off the keyboard and mouse until the window closes.
