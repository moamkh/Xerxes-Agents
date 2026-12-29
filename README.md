<!-- Modified for the Windows edition. -->
# Xerxes Agents for Windows

Use coding agents from PowerShell, the desktop app, or VS Code. The three clients share a local daemon, so you can open a terminal conversation in the desktop app, review its changes, and continue the task there.

This is the **Windows x64 edition** maintained in [moamkh/Xerxes-Agents](https://github.com/moamkh/Xerxes-Agents/tree/windows). It builds on [Erfan Zare Chavoshi’s original project](https://github.com/erfanzar/Xerxes-Agents). This fork ships its own source, Windows packaging, and update configuration. Its maintained branch is `windows`.

## Start from PowerShell

Install [Git for Windows](https://gitforwindows.org/) and [Bun](https://bun.sh/) 1.3.14 or newer. Run the following in a folder where you want to keep the checkout.

```powershell
git clone --branch windows https://github.com/moamkh/Xerxes-Agents.git Xerxes-Agents-Windows
Set-Location Xerxes-Agents-Windows
bun install --frozen-lockfile
bun run build
bun run xerxes doctor
```

Choose a provider. For Codex, run `bun run xerxes auth login codex --browser` and finish the browser sign-in. To import an existing Codex CLI sign-in instead, use `bun run xerxes auth login codex --from-cli`. See the [configuration guide](docs/configuration-guide.md) for other providers and local models.

```powershell
bun run xerxes
```

For a single request, try `bun run xerxes "Explain the project layout"`. To see the available commands, run `bun run xerxes --help`. The [deployment guide](docs/deployment-guide.md) covers the optional `xerxes.cmd` and `xerxes-acp.cmd` launchers.

## Desktop app

Install the Electron binary once after installing the locked dependencies. To build and open the desktop app, run these commands from the repository root.

```powershell
bun ./node_modules/electron/install.js
bun run --cwd xerxes desktop
```

For a portable copy, run `bun run --cwd xerxes build:installer`. Extract the entire `xerxes/dist/Xerxes-Agents-<version>-Windows-x64.zip` to a new folder and run **Xerxes Agents.exe**. The local build is unsigned. Keep its runtime and resources together.

- **Computer control** starts off. Enable it under **Superagent → Controls → Safety**. Use **Choose window → Share window** for keyboard shortcuts, mouse actions and dragging. The share expires after ten minutes. Each physical action needs a separate confirmation. [Read the control limits](docs/computer-control-status.md) before sharing sensitive windows.
- **Voice** uses installed Windows voices and recognizers. Check microphone access in Windows settings before trying dictation. Wake-word listening is optional.
- **Sandboxed commands** require Docker Desktop with Linux containers and the [pinned image](xerxes/src/security/windowsCommandSandbox.ts) cached locally. This sandbox disables networking and mounts the workspace read-only.

## VS Code

Run `bun run build:vscode` from the repository root. In VS Code, open the Command Palette with **Ctrl+Shift+P**, choose **Extensions: Install from VSIX…**, and select the `win32-x64.vsix` package under `xerxes/dist`.

## Update the Windows edition

Save local changes, check that `origin` points to `moamkh/Xerxes-Agents`, and run these commands on the `windows` branch.

```powershell
git switch windows
git pull --ff-only origin windows
bun install --frozen-lockfile
bun run build
```

Rebuild any desktop ZIP or VSIX you use. Desktop update checks use this fork’s releases and require a matching Windows ZIP with a valid SHA-256 digest. If no suitable release exists, use the source build above.

Maintainers can [review and integrate upstream updates](WINDOWS-MAINTENANCE.md) while keeping Windows-specific changes separate. The original project’s package registry and release downloads follow its own development cycle.

## Verify a build

```powershell
bun run verify
bun run smoke
bun run docs:build
```

After building the desktop package, test its daemon with `bun xerxes/scripts/smokeDesktopDaemon.ts './xerxes/dist/Xerxes Agents-win32-x64'`. For live input tests, run `bun xerxes/scripts/smokeWindowsComputerUse.ts` on an unlocked desktop with .NET Framework 4.x. This opens a temporary test window. Leave the mouse and keyboard idle until it closes.

## Guides

[Desktop workspace](docs/desktop-workspace.md) · [Configuration](docs/configuration-guide.md) · [Immortals swarms](docs/swarm.md) · [Hub protocol](docs/hub-protocol.md) · [Architecture](docs/system-architecture.md) · [Testing](docs/testing-guide.md)

## Acknowledgements

This Windows fork modifies Xerxes Agents by Erfan Zare Chavoshi and contributors. The source retains the original copyright notices and [Apache License 2.0](LICENSE).

Xerxes' OpenTUI presentation was informed by [superagent-ai/grok-cli](https://github.com/superagent-ai/grok-cli) (MIT License).

## Trademark & Non-Affiliation Notice

Xerxes-Agents is an independent, unofficial open-source project and is not affiliated with, endorsed by, or sponsored by Google (Google Antigravity, Gemini), Anthropic (Claude, Claude Code), OpenAI (Codex), or xAI (Grok). All product names, trademarks, and brands are the property of their respective owners and are referenced solely for compatibility and identification.

## License

Licensed under the [Apache License 2.0](LICENSE).

Created by [Erfan Zare Chavoshi](https://github.com/erfanzar).
