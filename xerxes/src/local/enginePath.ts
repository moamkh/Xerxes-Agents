// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

type Environment = Readonly<Record<string, string | undefined>>

export function engineSearchPath(environment: Environment = process.env): string {
  const home = environment.USERPROFILE?.trim() || environment.HOME?.trim() || homedir()
  const pathKey = Object.keys(environment).find(key => key.toLowerCase() === 'path') ?? 'PATH'
  const extra = [join(home, '.local', 'bin'), join(home, '.lmstudio', 'bin')]
  return [...new Set([...(environment[pathKey] ?? '').split(delimiter), ...extra].filter(Boolean))].join(delimiter)
}

export const whichEngine = (name: string, environment: Environment = process.env): string | undefined =>
  Bun.which(name, { PATH: engineSearchPath(environment) }) ?? undefined
