// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { chmod, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { protectNewWindowsPath } from '../../../security/windowsPrivate.js'

export async function makeRemoteFixture(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  protectNewWindowsPath(root, true)
  return root
}

// The hosted Git for Windows distribution may omit unzip. Its shell converts
// MSYS paths for Windows' built-in bsdtar. Exercise real archive extraction
// with the same argument shapes the remote installer sends to each tool.
export async function exposeWindowsExtractor(directory: string, name: 'unzip' | 'bsdtar'): Promise<void> {
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  if (!await Bun.file(tar).exists()) throw new Error('Windows tar.exe is required for archive tests')
  const target = join(directory, name)
  const executable = "'" + tar.replaceAll('\\', '/').replaceAll("'", "'\\''") + "'"
  const args = name === 'unzip'
    ? '[ "$#" = 4 ] && [ "$1" = -oq ] && [ "$3" = -d ] || exit 2\nexec ' + executable + ' -xf "$2" -C "$4"'
    : 'exec ' + executable + ' "$@"'
  await Bun.write(target, '#!/bin/sh\nset -eu\n' + args + '\n')
  await chmod(target, 0o755)
}
