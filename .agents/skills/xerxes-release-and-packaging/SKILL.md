---
name: xerxes-release-and-packaging
description: Use when preparing a Xerxes release, bumping version strings, syncing runtime packaging, validating npm tarballs, Windows x64 desktop ZIPs and VSIX packages.
version: 1.0
author: Xerxes-Agents
tags: [xerxes, release, packaging, windows, desktop, vscode]
---
<!-- Modified for the Windows edition. -->

# Xerxes Release & Packaging Runbook

Checklist for version bumps, npm tarball staging, portable Windows x64 ZIPs and VSIX builds. See `.agents/rules/testing-packaging-and-ci.md`.

> **Safety Gate**: Never stage, commit, tag, push, create a GitHub release, or publish to npm / VS Code Marketplace unless explicitly requested. Local builds and dry-runs are safe.

## When to use

- Bumping the release version across manifests, source, docs, and tests.
- Syncing `bun.lock` or verifying tarballs, Windows desktop ZIPs, or VSIX packages.

## Step 1: Bump All 9 Version Sites + 4 Hardcoded Tests

`releasePackage.ts` validates only `package.json` and `xerxes/package.json`; update all 13 sites together:

**9 manifests, source & docs:**
1. `package.json` (`version`)
2. `xerxes/package.json` (`version`) — also checked by dynamic builders
3. `bun.lock` (runtime workspace version and dependencies) — checked by `nativeWorkflowContract.test.ts`
4. `xerxes/src/core/version.ts` (`XERXES_VERSION`)
5. `xerxes/src/core/config.ts` (`ObservabilityConfig` `serviceVersion` default)
6. `xerxes/src/desktop/renderer/buildInfo.ts` (fallback version)
7. `xerxes/src/llms/anthropic.ts` (`User-Agent`)
8. `xerxes/src/llms/mistral.ts` (`User-Agent`)
9. `docs/changelog.md` (release heading)

**4 tests hardcoding the version (fail if unbumped):**
`xerxes/test/installerParity.test.ts`, `xerxes/test/daemonServer.test.ts`, `xerxes/test/desktopStore.test.ts`, `xerxes/test/bridgePythonParity.test.ts`.

## Step 2: Sync `bun.lock` & CI Pins

- Verify the runtime workspace version and dependencies using `nativeWorkflowContract.test.ts`.
- Keep pinned Bun (`1.3.14`) aligned across `.github/workflows/bun-ci.yml`, and `xerxes/scripts/releasePackage.ts` (`engines.bun`).
- Keep all GitHub Actions pinned to 40-char SHAs + `# vN` comments (`nativeWorkflowContract.test.ts`).

## Step 3. Verify and smoke-test the local package

Run `bun run verify`, `bun run smoke`, `bun run docs:build` and `git diff --check`. Resolve failures before packing.

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$staging = Join-Path $env:TEMP ("xerxes-pack-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $staging | Out-Null
$package = Join-Path $staging 'package'
$archive = Join-Path $staging "xerxes-agents-$version.tgz"
bun run release:prepare -- --output $package --expected-version $version
if ($LASTEXITCODE) { throw 'Preparation failed' }
Push-Location -LiteralPath $package
try {
    bun pm pack --filename $archive --ignore-scripts
    if ($LASTEXITCODE) { throw 'Packing failed' }
} finally { Pop-Location }
bun run release:check -- --package $package --archive $archive --expected-version $version
if ($LASTEXITCODE) { throw 'Package validation failed' }
bun run release:smoke -- $archive
if ($LASTEXITCODE) { throw 'Smoke test failed' }
```

`releasePackage.ts` verifies format-2 `release-manifest.json` SHA-256 hashes, `0o755` launchers (`bin/{xerxes,xerxes-agents,xerxes-acp}`), tar headers/checksums, and absence of non-redistributable skills (`powerpoint/*` except `SKILL.md`, `creative-ideation`, `research/research-paper-writing/templates`, `training/{axolotl,pytorch-fsdp,unsloth}`). `smokeReleasePackage.ts` installs via `bun add --exact`, asserts `--version`, imports `@opentui/*`, and expects `xerxes-tui: no TTY`.

## Step 4. Windows packaging

```powershell
bun test ./xerxes/test/containerDistribution.test.ts ./xerxes/test/nativeWorkflowContract.test.ts ./xerxes/test/installerParity.test.ts
bun ./node_modules/electron/install.js
bun run --cwd xerxes build:installer
bun xerxes/scripts/smokeDesktopDaemon.ts "xerxes/dist/Xerxes Agents-win32-x64"
bun run build:vscode
```

Keep the full ZIP contents together. Check the bundled Windows runtime, local daemon startup and win32-x64 extension. `installerParity.test.ts` checks `scripts/install.ps1`. `copyBundledSkills.ts` rejects links and executable files.
