---
name: release-prep
description: Audit version sync across all 9 files and 4 tests, verify workspace lockfile parity, run CI-parity verification, and stage/check/smoke the Bun release tarball without publishing.
tags: [release, packaging, version, ci]
---
<!-- Modified for the Windows edition. -->

# Release Readiness & Version-Sync Audit

Run a thorough release readiness audit for target version or mode: `$ARGUMENTS` (pass a semver like `0.8.57`, or `audit` / empty to validate the current version in `package.json`).

**Hard safety rule**: NEVER stage, commit, tag, push, create a GitHub release, or publish npm/Marketplace/VSIX artifacts unless the user explicitly asks you to execute that release action.

## 1. Version-Sync Audit (All 9 Sites + 4 Hardcoded Tests)

Confirm every file below matches the exact target semver (note: `releasePackage.ts` only checks `package.json` and `xerxes/package.json` — the other sites must be verified explicitly):

- **Manifests (3)**:
  1. `package.json` (`version`)
  2. `xerxes/package.json` (`version`)
  3. `bun.lock` (`version`)
- **Source Constants & Headers (5)**:
  4. `xerxes/src/core/version.ts` (`XERXES_VERSION`)
  5. `xerxes/src/core/config.ts` (`ObservabilityConfig` `serviceVersion` default)
  6. `xerxes/src/desktop/renderer/buildInfo.ts` (fallback version string)
  7. `xerxes/src/llms/anthropic.ts` (`User-Agent`)
  8. `xerxes/src/llms/mistral.ts` (`User-Agent`)
- **Docs (1)**:
  9. `docs/changelog.md` (release heading entry)
- **Hardcoded Tests (4 — fail if unbumped)**:
  10. `xerxes/test/installerParity.test.ts`
  11. `xerxes/test/daemonServer.test.ts`
  12. `xerxes/test/desktopStore.test.ts`
  13. `xerxes/test/bridgePythonParity.test.ts`

## 2. Runtime Packaging, Skills & CI Contract Audit

1. Check the `xerxes` workspace version and dependencies in `bun.lock` against `xerxes/package.json`.
2. **Bun-only & image catalog hygiene**: Run `bun run repo:check` (zero `.py`/`.pyc`/legacy Python metadata) and `bun run --cwd xerxes check:image-catalog` (if stale, regenerate via `bun run --cwd xerxes generate:image-catalog`).
3. **Windows CI, Installer & Bundled Skill Contracts**:
   ```bash
   bun test xerxes/test/nativeWorkflowContract.test.ts xerxes/test/containerDistribution.test.ts xerxes/test/installerParity.test.ts xerxes/test/bundledSkillsLint.test.ts xerxes/test/bundledSkillAssets.test.ts
   ```
   Confirm all GitHub Actions in `.github/workflows/` remain pinned to 40-char SHAs, Bun remains `1.3.14`, and `xerxes/skills/` + `xerxes/src/agents/default/` contain zero symlinks, executable bits (`0o111`), `.py` files, or non-redistributable directories.

## 3. Full CI-Parity Verification Gate

```bash
bun run verify
bun run smoke
bun run docs:build
git diff --check
```

## 4. Stage, Pack, Check & Smoke the Release Tarball

Run from the root of your Windows checkout.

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

Verify `release:prepare` writes `release-manifest.json` with SHA-256 digests and excludes blocked non-redistributable skills, `release:check` passes tar checksum + mode validation, and `release:smoke` installs cleanly into a temp project and outputs `--version` plus `xerxes-tui: no TTY`.

## 5. Optional Surface Packaging Checks (Run When Requested or Applicable)

- Run `bun run build:vscode` and verify the win32-x64 VSIX.
- Run `bun ./node_modules/electron/install.js` then `bun run --cwd xerxes build:installer`. Extract the ZIP into a new directory and open `Xerxes Agents.exe`.

## 6. Report Format

Present a concise readiness report with:
- Version-sync checklist (13/13 items: match vs drift).
- Verification gate results (`verify`, `smoke`, `docs:build`, `git diff --check`).
- Tarball pipeline results (`prepare`, `pack`, `check`, `smoke`).
- Blocking gaps before tagging/publishing.
