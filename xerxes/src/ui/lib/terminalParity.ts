// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { detectVSCodeLikeTerminal, type FileOps, isRemoteShellSession, shouldPromptForTerminalSetup } from './terminalSetup.js'

export type TerminalHint = { key: string; message: string; tone: 'info' | 'warn' }
export type TerminalContext = { isRemote: boolean; isTmux: boolean; vscodeLike: null | 'cursor' | 'vscode' | 'windsurf' }

export const detectTerminalContext = (env: NodeJS.ProcessEnv = process.env): TerminalContext => ({
  isRemote: isRemoteShellSession(env),
  isTmux: Boolean(env['TMUX']),
  vscodeLike: detectVSCodeLikeTerminal(env),
})

export async function terminalParityHints(
  env: NodeJS.ProcessEnv = process.env,
  options?: { fileOps?: Partial<FileOps>; homeDir?: string; platform?: NodeJS.Platform },
): Promise<TerminalHint[]> {
  const ctx = detectTerminalContext(env), hints: TerminalHint[] = [], platform = options?.platform ?? process.platform
  if (ctx.vscodeLike && (await shouldPromptForTerminalSetup({ env, fileOps: options?.fileOps, homeDir: options?.homeDir, platform }))) {
    hints.push({ key: 'ide-setup', tone: 'info', message: `Detected ${ctx.vscodeLike} terminal · run /terminal-setup for best Ctrl+Enter / Ctrl+Z undo parity` })
  }
  if (ctx.isTmux) {
    hints.push({ key: 'tmux', tone: 'warn', message: 'tmux detected · clipboard copy/paste uses passthrough when available; allow-passthrough improves OSC52 reliability' })
  }
  if (ctx.isRemote) {
    hints.push({ key: 'remote', tone: 'warn', message: 'SSH session detected · text clipboard can bridge via OSC52, but image clipboard and local screenshot paths still depend on the machine running Xerxes' })
  }
  return hints
}
