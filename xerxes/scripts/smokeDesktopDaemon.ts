// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

/** Test the exact desktop bundle before installing it. A successful build or
 * --version invocation never reaches the daemon's runtime factory. */
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DAEMON_PROTOCOL_VERSION } from '../src/daemon/fingerprint.js'
import { DaemonRpc } from '../src/desktop/main/daemon.js'

export async function smokeDesktopDaemon(bundle: string): Promise<void> {
  const windows = process.platform === 'win32'
  const resources = resolve(bundle, windows ? 'resources' : 'Contents/Resources')
  const cli = join(resources, 'runtime', 'cli.js')
  if (windows) {
    // The daemon can start even when a Bun-only import prevents Electron
    // from opening any windows. Check the actual packaged Node entry point.
    const main = await readFile(join(resources, 'app', 'main.js'), 'utf8')
    const imports = new Bun.Transpiler({ loader: 'js', target: 'node' }).scanImports(main)
    const incompatible = imports.find(entry => entry.kind === 'import-statement' && entry.path.startsWith('bun:'))
    if (incompatible) throw new Error('Electron cannot load the static import ' + incompatible.path)
  }
  const build = (await readFile(join(resources, 'runtime', 'build-id'), 'utf8')).trim()
  if (!/^[0-9a-f]{16}$/.test(build)) throw new Error('Missing desktop runtime fingerprint')

  // Keep the socket short on macOS and never attach to an existing daemon.
  const root = await mkdtemp(join(windows ? tmpdir() : '/tmp', 'xerxes-desktop-check-'))
  const projectDir = join(root, 'project')
  const socketPath = windows ? '\\\\.\\pipe\\xerxes-test-' + randomUUID() : join(root, 'test.sock')
  try {
    await mkdir(projectDir)
    const rpc = new DaemonRpc({ projectDir, socketPath, deadlineMs: 15_000 })
    const child = Bun.spawn([
      join(resources, windows ? 'bun.exe' : 'bun'), cli, 'daemon', '--project-dir', projectDir,
      '--socket', socketPath, '--pid-file', join(root, 'test.pid'),
    ], {
      cwd: projectDir,
      env: {
        HOME: root, XERXES_HOME: join(root, '.xerxes'), TMPDIR: root,
        ...(windows ? { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, USERPROFILE: root,
          APPDATA: root, LOCALAPPDATA: root, TEMP: root, TMP: root } : { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }),
        XERXES_AUTO_INSTALL_COMPANIONS: '0', XERXES_CLAUDE_CODE_AUTOUPDATE: '0', XERXES_MODELS_DEV: '0',
      },
      stdin: 'ignore', stdout: 'ignore', stderr: 'pipe',
    })
    const diagnostics = new Response(child.stderr).text()
    try {
      const deadline = Date.now() + 15_000
      // Named pipes have no filesystem entry. Poll the actual protocol instead.
      let status: Record<string, unknown>
      for (;;) {
        if (child.exitCode !== null || child.signalCode !== null) {
          throw new Error('Packaged daemon exited before listening.\n' + (await diagnostics).slice(-1200))
        }
        if (Date.now() > deadline) throw new Error('Packaged daemon did not start within 15 seconds')
        try { status = await rpc.call('runtime.status'); break }
        catch { await Bun.sleep(100) }
      }
      if (status.ok !== true || status.pid !== child.pid || status.daemon_build_id !== build ||
          status.daemon_protocol !== DAEMON_PROTOCOL_VERSION) throw new Error('Unexpected packaged daemon identity')
      const init = await rpc.call('initialize', { session_key: 'desktop-smoke', history_limit: 0 })
      if (init.ok !== true || !init.session || init.daemon_build_id !== build) {
        throw new Error('Packaged daemon could not initialize an empty workspace')
      }
      console.log('Verified runtime.status and initialize for ' + build)
    } finally {
      rpc.dispose()
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
      try { await child.exited } finally { clearTimeout(timer) }
    }
  } finally {
    await rm(root, { force: true, recursive: true })
  }
}

if (import.meta.main) {
  const bundle = process.argv[2]
  if (!bundle) throw new Error('Pass the path to the packaged desktop directory')
  await smokeDesktopDaemon(bundle)
}
