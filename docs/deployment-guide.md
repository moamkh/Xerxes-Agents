# Deploy the Windows edition

Use [Git for Windows](https://gitforwindows.org/) and [Bun](https://bun.sh/) 1.3.12 or newer on Windows x64. From PowerShell, clone this fork and install the locked dependencies.

```powershell
git clone --branch windows https://github.com/moamkh/Xerxes-Agents.git Xerxes-Agents-Windows
Set-Location Xerxes-Agents-Windows
bun install --frozen-lockfile
bun run build
bun run xerxes doctor
```

## CLI and daemon

The terminal client uses OpenTUI. Rebuild just that client with `bun run --cwd xerxes build:ui` after editing files under `xerxes/src/ui/`.

```powershell
bun run xerxes
bun run xerxes "Summarize this repository"
bun run xerxes daemon --project-dir .
bun run xerxes acp --project-dir .
```

One local daemon serves workspaces in each Xerxes home. The local control protocol uses a Windows named pipe. Run `bun run xerxes doctor` to check the platform, providers, PowerShell and command shell.

## Optional launchers

Inspect and run [the PowerShell installer](../scripts/install.ps1) to install the locked workspace and add `xerxes.cmd` and `xerxes-acp.cmd` to your user PATH. Set `XERXES_SOURCE_DIRECTORY` to use your current Windows checkout.

```powershell
$env:XERXES_SOURCE_DIRECTORY = (Get-Location).Path
.\scripts\install.ps1
```

Open a new PowerShell window and run `Get-Command xerxes` to confirm which copy will run. To choose another launcher directory, set `XERXES_BIN_DIRECTORY` before installation.

## Desktop and VS Code

```powershell
bun ./node_modules/electron/install.js
bun run --cwd xerxes build:installer
bun run build:vscode
```

The desktop ZIP and Windows x64 VSIX appear under `xerxes/dist`. Extract the ZIP before starting **Xerxes Agents.exe**. For the extension, use **Extensions: Install from VSIX…** in VS Code. See [Desktop workspace](desktop-workspace.md) for first-run setup and Windows permissions.

## Host requirements

- **Terminal sessions.** Interactive PTYs depend on support in your installed Bun version. Use non-interactive commands when PTY creation is unavailable.
- **MCP servers.** For a `.cmd` shim such as `npx.cmd`, Xerxes invokes `cmd.exe /d /s /c`. Arguments containing `%` are rejected because Windows can expand environment variables even within quoted arguments.
- **Command sandbox.** Docker Desktop must be running with Linux containers, and the [pinned image](../xerxes/src/security/windowsCommandSandbox.ts) must be cached locally. The sandbox mounts a read-only workspace. Review requests that require access outside this sandbox.
- **Channels and remote services.** Provide channel and provider credentials explicitly and store them outside source control. Keep the local daemon and its control channel private.

## Verify and update

Run `bun run verify`, `bun run smoke` and `bun run docs:build` before packaging changes. Test the packaged daemon with `bun xerxes/scripts/smokeDesktopDaemon.ts './xerxes/dist/Xerxes Agents-win32-x64'`. For live input tests, run `bun xerxes/scripts/smokeWindowsComputerUse.ts` on an unlocked desktop and keep the keyboard and mouse idle while its test window is open.

To update an unmodified source checkout, use `git pull --ff-only origin windows` on the `windows` branch, then repeat the install and build commands. Maintainers should use the [upstream review workflow](../WINDOWS-MAINTENANCE.md) to bring changes from the original project into the fork.
