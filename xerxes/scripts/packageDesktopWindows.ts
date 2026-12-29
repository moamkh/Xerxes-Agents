// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { copyDesktopRuntimeAssets, DIST_DIR, PACKAGE_DIR, REPO_ROOT, readPackageVersion, runCommand } from './buildCommon.js'

const product = 'Xerxes Agents'
const marker = '.xerxes-windows-package'
const output = process.env.XERXES_DESKTOP_PACKAGE_DIR?.trim()
const directory = output ? resolve(output) : DIST_DIR
export const windowsBundle = join(directory, product + '-win32-' + process.arch)

export async function assertPackageTarget(path: string): Promise<void> {
  const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
    return undefined
  })
  if (!stat) return
  if (!stat.isDirectory() || stat.isSymbolicLink() || await readFile(join(path, marker), 'utf8').catch(() => '') !== product) {
    throw new Error('Refusing to replace an unrecognized desktop package: ' + path)
  }
}

/** Build alongside the destination so a locked executable cannot leave a partial update. */
export async function packageDesktopWindows(): Promise<void> {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows desktop packaging requires Windows x64')
  const electron = join(dirname(Bun.resolveSync('electron', PACKAGE_DIR)), 'dist')
  if (!await Bun.file(join(electron, 'electron.exe')).exists()) {
    throw new Error('Install Electron from the repository root with bun ./node_modules/electron/install.js')
  }
  await mkdir(directory, { recursive: true })
  await assertPackageTarget(windowsBundle)
  const stage = await mkdtemp(join(directory, '.xerxes-win-'))
  const resources = join(stage, 'resources')
  const runtime = join(resources, 'runtime')
  try {
    await cp(electron, stage, { recursive: true })
    await rename(join(stage, 'electron.exe'), join(stage, product + '.exe'))
    await rm(join(resources, 'default_app.asar'), { force: true })
    await cp(join(DIST_DIR, 'desktop'), join(resources, 'app'), { recursive: true, dereference: true })
    await mkdir(runtime)
    for (const name of ['cli.js', 'build-id']) await cp(join(DIST_DIR, name), join(runtime, name))
    await copyDesktopRuntimeAssets(DIST_DIR, runtime)
    if (await Bun.file(join(DIST_DIR, 'mobile/index.html')).exists()) {
      await cp(join(DIST_DIR, 'mobile'), join(runtime, 'mobile'), { recursive: true })
    }
    await cp(process.execPath, join(resources, 'bun.exe'))
    await cp(join(PACKAGE_DIR, 'assets/notices/Bun-LICENSE.md'), join(resources, 'Bun-LICENSE.md'))
    await cp(join(REPO_ROOT, 'LICENSE'), join(resources, 'Xerxes-LICENSE'))
    await writeFile(join(resources, 'Bun-version.txt'), Bun.version + '\nhttps://github.com/oven-sh/bun/tree/bun-v' + Bun.version + '\n')
    await writeFile(join(stage, marker), product)

    const previous = windowsBundle + '.previous-' + randomUUID()
    await assertPackageTarget(windowsBundle)
    let moved = false
    try { await rename(windowsBundle, previous); moved = true }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    try { await rename(stage, windowsBundle) }
    catch (e) { if (moved) await rename(previous, windowsBundle); throw e }
    if (moved) await rm(previous, { recursive: true }).catch(() => console.warn('Close the running app and remove ' + previous))
    console.log('Packaged ' + windowsBundle)
  } finally { await rm(stage, { recursive: true, force: true }) }
}

export function installerName(version: string, arch: string): string {
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw new Error('Invalid installer version')
  if (arch !== 'x64') throw new Error('Unsupported installer architecture')
  return `Xerxes-Agents-${version}-Windows-x64.zip`
}

export async function zipDesktopWindows(): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Windows desktop packaging requires Windows x64')
  const version = await readPackageVersion(PACKAGE_DIR, 'Windows packaging')
  const archive = join(directory, installerName(version, process.arch))
  await assertPackageTarget(windowsBundle)
  if (!await Bun.file(join(windowsBundle, product + '.exe')).exists()) throw new Error('Desktop executable missing from package')
  const temporary = archive + '.' + randomUUID() + '.zip'
  try {
    await runCommand(['tar.exe', '-a', '-cf', temporary, '-C', windowsBundle, '.'], { label: 'Package portable Windows ZIP' })
    await rename(temporary, archive)
    return archive
  } finally { await rm(temporary, { force: true }) }
}

if (import.meta.main) await packageDesktopWindows()
