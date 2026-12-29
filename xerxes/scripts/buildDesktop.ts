// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

/** Build the desktop app into `dist/desktop` with generated theme.css from ui/theme.ts. */

import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { DAEMON_PROTOCOL_VERSION } from '../src/daemon/fingerprint.js'
import { themeStylesheet } from '../src/desktop/tokens.js'
import { DIST_DIR, PACKAGE_DIR, REPO_ROOT, readPackageVersion, requireDaemonBuildId, runBunBuild } from './buildCommon.js'
import { copySpeechEngine } from './speechEngine.js'
import { buildVoiceAssets } from './buildVoice.js'

const outputDirectory = join(DIST_DIR, 'desktop')
const rendererOutput = join(outputDirectory, 'renderer')

async function buildDesktop(): Promise<void> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build the Windows desktop on Windows x64')
  // Rebuild the generated directory so obsolete helpers cannot leak into a package.
  await rm(outputDirectory, { recursive: true, force: true })
  await mkdir(rendererOutput, { recursive: true })

  const desktopVersion = await readPackageVersion(PACKAGE_DIR, 'desktop build')
  const expectedDaemonBuildId = await requireDaemonBuildId(PACKAGE_DIR, { checkDistStamp: true, label: 'desktop build' })

  const speechEngine = join(outputDirectory, 'speech')
  if (await copySpeechEngine(speechEngine)) {
    await runBunBuild({
      entrypoints: [join(PACKAGE_DIR, 'src/desktop/main/speechWorker.ts')],
      outdir: speechEngine, target: 'node', format: 'esm', naming: 'worker.js', minify: true, external: ['transcribe-cpp'],
    }, 'Desktop speech worker build')
  } else console.warn(`No on-device Parakeet engine is available for ${process.platform}-${process.arch}.`)

  await Promise.all([
    runBunBuild({
      entrypoints: ['main', 'orb', 'artemis', 'screenLook'].map(name => join(PACKAGE_DIR, `src/desktop/renderer/${name}.tsx`)),
      outdir: rendererOutput, target: 'browser', format: 'esm', splitting: true, minify: true,
      define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        __XERXES_SLACK_BROKER_ORIGIN__: JSON.stringify(process.env.XERXES_DESKTOP_SLACK_BROKER_ORIGIN ?? ''),
        __XERXES_DESKTOP_VERSION__: JSON.stringify(desktopVersion),
        __XERXES_DESKTOP_PROTOCOL__: String(DAEMON_PROTOCOL_VERSION),
        __XERXES_EXPECTED_DAEMON_BUILD_ID__: JSON.stringify(expectedDaemonBuildId),
      },
    }, 'desktop renderer build', { prodReactLabel: 'Desktop renderer' }),
    buildVoiceAssets(rendererOutput),
    runBunBuild({
      entrypoints: [join(PACKAGE_DIR, 'src/desktop/main.ts')],
      outdir: outputDirectory, target: 'node', format: 'esm', minify: true, external: ['electron'],
    }, 'desktop main-process build'),
    // Sandboxed preload must be CJS: package.json sets "type": "module".
    runBunBuild({
      entrypoints: ['preload', 'orbPreload', 'artemisPreload', 'screenLookPreload'].map(name => join(PACKAGE_DIR, `src/desktop/${name}.ts`)),
      outdir: outputDirectory, target: 'node', format: 'cjs', minify: true, external: ['electron'],
    }, 'desktop preload build'),
  ])

  const rendererSrc = join(PACKAGE_DIR, 'src/desktop/renderer')
  await Promise.all([
    writeFile(join(outputDirectory, 'package.json'), `${JSON.stringify({
      name: 'xerxes-agents-desktop', productName: 'Xerxes Agents', version: desktopVersion, private: true, type: 'module', main: 'main.js',
    }, null, 2)}\n`, 'utf8'),
    writeFile(join(rendererOutput, 'theme.css'), themeStylesheet(), 'utf8'),
    ...['orb.html', 'orb.css', 'artemis.html', 'artemis.css', 'screenLook.html', 'screenLook.css'].map(a => cp(join(rendererSrc, a), join(rendererOutput, a))),
    ...['index.html', 'app.css', 'atelier.css', 'layout.css', 'vibes.css', 'neo.css'].map(a => cp(join(rendererSrc, a), join(rendererOutput, a))),
    cp(join(rendererSrc, 'backgrounds'), join(rendererOutput, 'backgrounds'), { recursive: true }),
    cp(join(PACKAGE_DIR, 'node_modules/@xterm/xterm/css/xterm.css'), join(rendererOutput, 'xterm.css')),
    cp(join(REPO_ROOT, 'assets/logo-128.png'), join(rendererOutput, 'logo-128.png')),
  ])

  console.log(`built ${outputDirectory}`)
}

if (import.meta.main) await buildDesktop()
