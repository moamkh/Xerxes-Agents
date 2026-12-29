// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

/** Builds the VS Code extension for Windows x64 with the Bun runtime bundled inside. */

import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { DAEMON_PROTOCOL_VERSION } from '../src/daemon/fingerprint.js'
import { copyDesktopRuntimeAssets, DIST_DIR, PACKAGE_DIR, readPackageVersion, REPO_ROOT, requireDaemonBuildId, runBunBuild } from './buildCommon.js'

export const VSCODE_TARGET = 'win32-x64'

const SHEET_ICONS: Partial<Record<string, string>> = {
  artifacts: '$(layers)', activity: '$(pulse)', usage: '$(graph)',
}
const SHEETS: ReadonlyArray<readonly [string, string]> = [
  ['artifacts', 'Artifacts'], ['activity', 'Activity'], ['usage', 'Usage'],
  ['subagents', 'Subagents'], ['swarm', 'Immortals Board'], ['extensions', 'Skills & Tools'], ['agents', 'Agents'],
  ['schedules', 'Scheduled Jobs'], ['outputs', 'Outputs'], ['snapshots', 'Snapshots'], ['background', 'Background'],
]
const COLOR_THEMES = [
  'xerxes', 'obsidian', 'paseo', 'zinc', 'rose', 'grove', 'ocean', 'copper', 'iris', 'claude', 'nous', 'github',
  'catppuccin', 'everforest', 'solarized', 'nous-alt', 'midnight', 'ember', 'mono', 'slate', 'cyberpunk',
  'toxic-forest', 'electric-night', 'afterglow', 'mahogany',
]

export function manifest(version: string): Record<string, unknown> {
  return {
    name: 'xerxes-agents', displayName: 'Xerxes Agents for Windows', version, publisher: 'moamkh', license: 'Apache-2.0',
    description: 'Multi-agent coding with Xerxes: tasks, agents, goals, approvals and providers in VS Code, with the runtime built in.',
    icon: 'media/icon.png', main: './extension.js', extensionKind: ['workspace'], activationEvents: ['onStartupFinished'],
    repository: { type: 'git', url: 'https://github.com/moamkh/Xerxes-Agents' },
    homepage: 'https://github.com/moamkh/Xerxes-Agents',
    bugs: { url: 'https://github.com/moamkh/Xerxes-Agents/issues' },
    engines: { vscode: '^1.95.0' },
    categories: ['AI', 'Chat', 'Programming Languages'],
    keywords: ['agents', 'ai', 'coding agent', 'multi-agent', 'xerxes'],
    contributes: {
      viewsContainers: { activitybar: [{ id: 'xerxes', title: 'Xerxes', icon: 'media/xerxes.svg' }] },
      views: { xerxes: [{ type: 'webview', id: 'xerxes.chat', name: 'Xerxes' }] },
      commands: [
        { command: 'xerxes.newTask', title: 'New Task', category: 'Xerxes', icon: '$(add)' },
        { command: 'xerxes.history', title: 'Task History', category: 'Xerxes', icon: '$(history)' },
        { command: 'xerxes.settings', title: 'Settings', category: 'Xerxes', icon: '$(settings-gear)' },
        { command: 'xerxes.sendSelection', title: 'Send Selection to Xerxes', category: 'Xerxes' },
        { command: 'xerxes.search', title: 'Search Message History', category: 'Xerxes', icon: '$(search)' },
        { command: 'xerxes.palette', title: 'Command Palette', category: 'Xerxes' },
        { command: 'xerxes.exportTranscript', title: 'Export Transcript', category: 'Xerxes', icon: '$(export)' },
        { command: 'xerxes.toggleStyle', title: 'Switch Style (Vibes / Neo)', category: 'Xerxes', icon: '$(color-mode)' },
        ...SHEETS.map(([name, title]) => ({ command: `xerxes.panel.${name}`, title, category: 'Xerxes', ...(SHEET_ICONS[name] ? { icon: SHEET_ICONS[name] } : {}) })),
      ],
      configuration: {
        title: 'Xerxes',
        properties: {
          'xerxes.style': {
            type: 'string', enum: ['vibes', 'neo', 'classic', 'shading'], default: 'vibes',
            enumDescriptions: [
              'Quiet tonal charcoal and paper surfaces, borderless Inbox sidebar, concentric composer, and crisp status dots.',
              'Terminal-console layout with monospace typography, crisp square corners, and cobalt accents.',
              'Retired. Opens as Vibes.', 'Retired. Opens as Vibes.',
            ],
            description: "How the Xerxes view looks. High-contrast themes always keep VS Code's colours.",
          },
          'xerxes.theme': {
            type: 'string', enum: ['system', 'dark', 'light'], default: 'system',
            enumDescriptions: ["Follow VS Code's active light or dark theme.", "Always use dark mode (or a colour theme's dark variant).", "Always use light mode (or a colour theme's light variant)."],
            description: "Follow VS Code's appearance or lock light or dark mode.",
          },
          'xerxes.fontSize': {
            type: 'string', enum: ['11', '12', '13', '15', '17'], enumDescriptions: ['XS (11px)', 'S (12px)', 'M (13px)', 'L (15px)', 'XL (17px)'], default: '12',
            description: 'Interface text size for chrome, messages, and code readability across Xerxes.',
          },
          'xerxes.sidebarLayout': {
            type: 'string', enum: ['folders', 'inbox'], default: 'inbox',
            enumDescriptions: ['Projects — groups tasks by project folder.', 'Inbox — flat chronological feed with Active and Settled shelves.'],
            description: 'How tasks are organized in the Xerxes task switcher.',
          },
          'xerxes.uiScale': { type: 'number', enum: [90, 100, 110, 125, 150, 175], default: 100, description: 'UI zoom scale (%) for the Xerxes panel.' },
          'xerxes.sessionDensity': { type: 'string', enum: ['compact', 'comfortable', 'detailed'], default: 'comfortable', description: 'How much detail each task row shows in the Xerxes task list.' },
          'xerxes.terminalFont': { type: 'string', default: '', description: "An installed font (e.g. MesloLGS NF) for command output and code blocks in Xerxes. Leave blank to inherit VS Code's editor font." },
          'xerxes.colorTheme': {
            type: 'string', enum: COLOR_THEMES, default: 'xerxes',
            description: "Colour theme for Xerxes surfaces. Xerxes (pure black) is the default; Obsidian follows VS Code's own colours; high-contrast themes always keep VS Code's colours.",
          },
        },
      },
      menus: {
        'editor/context': [{ command: 'xerxes.sendSelection', when: 'editorHasSelection', group: 'xerxes@1' }],
        'view/title': [
          { command: 'xerxes.newTask', when: 'view == xerxes.chat', group: 'navigation@1' },
          { command: 'xerxes.settings', when: 'view == xerxes.chat', group: 'navigation@2' },
          { command: 'xerxes.search', when: 'view == xerxes.chat', group: '1_actions@1' },
          { command: 'xerxes.exportTranscript', when: 'view == xerxes.chat', group: '1_actions@2' },
          { command: 'xerxes.palette', when: 'view == xerxes.chat', group: '1_actions@3' },
        ],
      },
      keybindings: [{ command: 'xerxes.sendSelection', key: 'ctrl+alt+x', when: 'editorTextFocus' }],
    },
  }
}

function activityIcon(): string {
  const dots = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2
    return `<circle cx="${(12 + Math.cos(a) * 8).toFixed(2)}" cy="${(12 + Math.sin(a) * 8).toFixed(2)}" r="${i % 2 ? 1 : 1.4}"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">${dots}</svg>\n`
}

export async function buildExtensionHost(): Promise<Bun.BuildArtifact> {
  // Bun resolves import.meta.url to a source URL when bundling for Node/CommonJS.
  // Resolve it from the installed extension.js instead, only in the extension host.
  const result = await runBunBuild({
    entrypoints: [join(PACKAGE_DIR, 'src/vscode/extension.ts')], target: 'node', format: 'cjs', minify: true, external: ['vscode'],
    define: { 'import.meta.url': '__xerxesExtensionModuleUrl' },
    banner: 'const __xerxesExtensionModuleUrl = require("node:url").pathToFileURL(__filename).href;',
  }, 'extension host build')
  const [artifact] = result.outputs
  if (!artifact || result.outputs.length !== 1) throw new Error('Expected exactly one VS Code extension host bundle')
  if ((await artifact.text()).includes('file:///')) throw new Error('VS Code extension host contains an absolute file URL')
  return artifact
}

export async function buildChatView(extensionVersion: string, buildId: string): Promise<Bun.BuildArtifact> {
  const result = await runBunBuild({
    entrypoints: [join(PACKAGE_DIR, 'src/vscode/ui/main.tsx')], naming: 'chat.[ext]', target: 'browser', format: 'iife', minify: true,
    define: {
      // The shared markdown renderer has a Bun-only synchronous KaTeX path.
      // Classic webview scripts cannot parse import.meta, even inside a dead branch.
      'import.meta.require': 'undefined',
      'process.env.NODE_ENV': JSON.stringify('production'),
      __XERXES_DESKTOP_VERSION__: JSON.stringify(extensionVersion),
      __XERXES_DESKTOP_PROTOCOL__: String(DAEMON_PROTOCOL_VERSION),
      __XERXES_EXPECTED_DAEMON_BUILD_ID__: JSON.stringify(buildId),
    },
  }, 'chat view build')
  const [artifact] = result.outputs
  if (!artifact || result.outputs.length !== 1) throw new Error('Expected exactly one VS Code chat bundle')
  return artifact
}

async function build(target: string): Promise<string> {
  if (target !== VSCODE_TARGET || process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('The VS Code extension requires Windows x64 and target win32-x64')
  }
  const extensionVersion = await readPackageVersion(PACKAGE_DIR, 'vscode build')
  const buildId = await requireDaemonBuildId(PACKAGE_DIR, { label: 'vscode build' })
  const out = join(DIST_DIR, 'vscode', target)
  const runtime = join(out, 'runtime')
  await rm(out, { recursive: true, force: true })
  await Promise.all([mkdir(join(out, 'media'), { recursive: true }), mkdir(runtime, { recursive: true })])

  await Promise.all([
    buildExtensionHost().then(artifact => Bun.write(join(out, 'extension.js'), artifact)),
    runBunBuild({ entrypoints: [join(PACKAGE_DIR, 'src/vscode/webview.ts')], outdir: join(out, 'media'), target: 'browser', format: 'iife', minify: true }, 'webview bridge build'),
    buildChatView(extensionVersion, buildId).then(artifact => Bun.write(join(out, 'media/chat.js'), artifact)),
    cp(join(PACKAGE_DIR, 'src/vscode/ui/vscode.css'), join(out, 'media/vscode.css')),
    cp(join(DIST_DIR, 'desktop/renderer'), join(out, 'media/renderer'), { recursive: true }),
    cp(join(REPO_ROOT, 'assets/logo-128.png'), join(out, 'media/icon.png')),
    writeFile(join(out, 'media/xerxes.svg'), activityIcon(), 'utf8'),
    cp(join(DIST_DIR, 'cli.js'), join(runtime, 'cli.js')),
    cp(join(DIST_DIR, 'build-id'), join(runtime, 'build-id')),
    copyDesktopRuntimeAssets(DIST_DIR, runtime),
    cp(join(PACKAGE_DIR, 'assets/notices/Bun-LICENSE.md'), join(runtime, 'Bun-LICENSE.md')),
    writeFile(join(out, 'package.json'), `${JSON.stringify(manifest(extensionVersion), null, 2)}\n`, 'utf8'),
    cp(join(REPO_ROOT, 'LICENSE'), join(out, 'LICENSE')),
    cp(join(PACKAGE_DIR, 'src/vscode/README.md'), join(out, 'README.md')),
  ])

  await cp(process.execPath, join(runtime, 'bun.exe'))

  const vsix = join(DIST_DIR, `xerxes-agents-${extensionVersion}-${target}.vsix`)
  const vsce = Bun.spawnSync([process.execPath, join(PACKAGE_DIR, 'node_modules/@vscode/vsce/vsce'), 'package', '--target', target, '--no-dependencies', '--out', vsix], { cwd: out, stdout: 'inherit', stderr: 'inherit' })
  if (vsce.exitCode !== 0) throw new Error(`vsce package failed for ${target}`)
  return vsix
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const named = args.indexOf('--target')
  const target = named < 0 ? VSCODE_TARGET : args[named + 1]
  if (!target) throw new Error('--target requires win32-x64')
  console.log(`VS Code extension ready: ${await build(target)}`)
}
