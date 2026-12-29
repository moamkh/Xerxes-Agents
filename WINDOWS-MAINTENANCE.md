# Windows fork maintenance

This guide is for maintainers of the Windows-only fork at `moamkh/Xerxes-Agents`. The default branch is `windows`. Its history starts from [upstream 0.10.8](https://github.com/erfanzar/Xerxes-Agents/commit/eb59ce5a15f997b8396e48758b5622390fff0cff). The fork’s older `main` and feature branches retain their separate history. Keep them out of upstream merges.

## One-time setup

Use Windows PowerShell 5.1 or later, Git for Windows, and Bun 1.3.14 or later. Clone the fork and work from its repository root:

```powershell
git clone -b windows https://github.com/moamkh/Xerxes-Agents.git
Set-Location Xerxes-Agents
.\scripts\check-upstream.ps1
```

The checker derives the repository root from its own location and refuses to run elsewhere. It verifies that both `origin` URLs identify only the approved fork, using either `https://github.com/moamkh/Xerxes-Agents.git` or the canonical `git@github.com:moamkh/Xerxes-Agents.git` form.

It adds `upstream` as `https://github.com/erfanzar/Xerxes-Agents.git` when absent and rejects a different existing upstream fetch URL. It also sets `remote.upstream.pushurl` to `DISABLED`, `remote.pushDefault` to `origin`, and `push.default` to `simple`. These settings are local to the checkout and are safe to reapply.

The checker fetches only `main` from `upstream`, without tags or submodules. It checks ancestry before moving `upstream/main` forward. It does not merge, reset, rebase, commit, or push. It rejects unrelated histories, then reports the number and up to ten recent commits in `windows..upstream/main`.

A non-fast-forward fetch can mean that upstream history was rewritten. Stop and perform a manual review with the upstream owner. Do not force-fetch, reset, or rebase to make the checker succeed.

## Review and integrate incoming changes

Run the checker first:

```powershell
.\scripts\check-upstream.ps1
```

Start a uniquely named disposable review branch from a clean, up-to-date `windows`. Both `git status --short` commands must produce no output before continuing; replace the example branch suffix with the review date or another unique value.

```powershell
git switch windows
git status --short
git pull --ff-only origin windows
git status --short
git switch -c review/upstream-main-YYYYMMDD windows
```

Stage the incoming merge for review without committing it:

```powershell
git merge --no-ff --no-commit upstream/main
```

Review all changed files and resolve conflicts manually. Useful inspection commands include:

```powershell
git status
git diff
git diff --cc
```

After resolving each conflict, stage that resolved path with `git add -- <path>` and inspect the staged merge with `git diff --cached`.

Preserve the Windows-only direction of this fork. In particular, do not restore or re-enable macOS build, packaging, artifact, or CI targets while resolving conflicts. Run `bun test ./xerxes/test/nativeWorkflowContract.test.ts` to flag restored Apple components, installer assets, package scripts or CI targets before the full build. Inspect new code manually too. The test only recognizes known patterns.

To abandon an uncommitted merge, run the following command.

```powershell
git merge --abort
```

After resolving and reviewing the merge, install the locked dependencies and run the Windows validation set from the repository root:

```powershell
bun install --frozen-lockfile
bun ./node_modules/electron/install.js
bun run --cwd xerxes build:installer
bun xerxes/scripts/smokeDesktopDaemon.ts "./xerxes/dist/Xerxes Agents-win32-x64"
bun run build:vscode
bun run verify
bun run smoke
bun run docs:build
git diff --cached --check
git diff --check
```

If the checker reports zero incoming commits, skip the merge. Otherwise confirm the checks pass and review `git diff --cached --stat` before committing. Commit the reviewed merge, fast-forward the local `windows` branch to the reviewed result, and explicitly push only `windows` to the fork:

```powershell
git commit
git switch windows
git merge --ff-only review/upstream-main-YYYYMMDD
git push origin windows:windows
```

Do not push tags or other branches, and do not publish anything to `upstream`. The upstream push URL remains disabled intentionally.
