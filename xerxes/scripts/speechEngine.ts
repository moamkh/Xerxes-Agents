// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

/** Copies only the on-device speech packages this platform loads, in the layout their loaders expect. */

import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { PACKAGE_DIR } from './buildCommon.js'

/** Only Windows x64 has a bundled engine in this edition. */
export async function copySpeechEngine(destination: string, host = `${process.platform}-${process.arch}`): Promise<boolean> {
  if (host !== 'win32-x64') return false
  const engine = 'win32-x64-cpu-vulkan'
  const modules = join(destination, 'node_modules')
  const binding = dirname(dirname(Bun.resolveSync('transcribe-cpp', PACKAGE_DIR)))
  const koffi = dirname(Bun.resolveSync('koffi', binding))
  const copy = async (root: string, name: string, files?: readonly string[]): Promise<void> => {
    for (const file of files ?? ['']) {
      const target = join(modules, name, file)
      await mkdir(dirname(target), { recursive: true })
      await cp(join(root, file), target, { recursive: true, dereference: true })
    }
  }
  await copy(binding, 'transcribe-cpp', ['package.json', 'LICENSE', 'dist'])
  await copy(koffi, 'koffi', ['package.json', 'LICENSE.txt', 'index.js', 'src/koffi/index.js', 'src/koffi/src/static.js'])
  for (const [name, from] of [[`@transcribe-cpp/${engine}`, binding], [`@koromix/koffi-${host}`, koffi]] as const) {
    await copy(dirname(Bun.resolveSync(`${name}/package.json`, from)), name)
  }
  return true
}
