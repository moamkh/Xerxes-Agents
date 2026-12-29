// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AgentPresetRoster } from '../src/agents/presets.js'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const roster = () => {
  const home = mkdtempSync(join(tmpdir(), 'xerxes-presets-'))
  roots.push(home)
  return new AgentPresetRoster({ home, projectDirectory: home, userDirectory: join(home, 'agents'), settingsPath: join(home, 'agent-presets.json') })
}

describe('AgentPresetRoster', () => {
  test('lists live built-ins with the deployment default', () => {
    const presets = roster().list()
    expect(presets.some(r => r.id === 'default' && r.trust === 'system' && r.isDefault)).toBe(true)
    expect(presets.some(r => r.id === 'objective' && r.trust === 'system')).toBe(true)
  })

  test('duplicates a preset as an editable self-contained user composition', () => {
    const presets = roster(), copy = presets.copy('default', 'my-agent', 'My Agent')
    expect(copy).toMatchObject({ id: 'my-agent', name: 'My Agent', trust: 'user', manageable: true })
    expect(copy.path).toEndWith(join('agents', 'my-agent', 'agent.yaml'))
    const { content } = presets.read('my-agent')
    for (const s of ['name: "my-agent"', 'system_prompt: |-', 'subagents:', 'path: "./subagents/knowledge-curator.yaml"']) expect(content).toContain(s)
    const childPath = join(dirname(copy.path!), 'subagents', 'knowledge-curator.yaml')
    expect(readFileSync(childPath, 'utf8')).toContain('name: "my-agent-knowledge-curator"')
    expect(presets.definition('my-agent')?.subagents?.['knowledge-curator']?.path).toBe(childPath)
    expect(presets.validate('my-agent').broken).toBeUndefined()
  })

  test('keeps colliding sanitized subagent aliases in distinct portable files', () => {
    const presets = roster(), directory = join(presets.projectDirectory, '.xerxes', 'agents')
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'first.yaml'), 'version: 1\nagent:\n  name: first\n  system_prompt: First child\n')
    writeFileSync(join(directory, 'second.yaml'), 'version: 1\nagent:\n  name: second\n  system_prompt: Second child\n')
    writeFileSync(join(directory, 'agent.yaml'), `version: 1
agent:
  name: collision-source
  system_prompt: Parent
  subagents:
    research_assistant:
      path: ./first.yaml
      description: First alias
    research-assistant:
      path: ./second.yaml
      description: Second alias
`)
    const copy = presets.copy('collision-source', 'collision-copy')
    const { content } = presets.read('collision-copy')
    expect(content).toContain('"research_assistant":\n      path: "./subagents/research-assistant.yaml"')
    expect(content).toContain('"research-assistant":\n      path: "./subagents/research-assistant-2.yaml"')
    const first = readFileSync(join(dirname(copy.path!), 'subagents', 'research-assistant.yaml'), 'utf8')
    const second = readFileSync(join(dirname(copy.path!), 'subagents', 'research-assistant-2.yaml'), 'utf8')
    expect(first).toContain('name: "collision-copy-research-assistant"')
    expect(first).toContain('First child')
    expect(second).toContain('name: "collision-copy-research-assistant-2"')
    expect(second).toContain('Second child')
    expect(presets.validate('collision-copy').broken).toBeUndefined()
  })

  test('persists the default and clears it when that user preset is removed', () => {
    const presets = roster()
    presets.copy('default', 'my-agent'); presets.setDefault('my-agent')
    expect(presets.defaultId).toBe('my-agent')
    expect(presets.list().find(r => r.id === 'my-agent')?.isDefault).toBe(true)
    presets.remove('my-agent')
    expect(presets.defaultId).toBe('default')
    expect(presets.list().some(r => r.id === 'my-agent')).toBe(false)
  })

  test('validates writes before replacing the working composition', () => {
    const presets = roster(), copy = presets.copy('default', 'my-agent'), before = readFileSync(copy.path!, 'utf8')
    expect(() => presets.write('my-agent', 'version: 1\nagent:\n  name: other\n')).toThrow()
    expect(readFileSync(copy.path!, 'utf8')).toBe(before)
  })

  test('refuses to mutate shipped presets and duplicate identifiers', () => {
    const presets = roster()
    expect(() => presets.remove('default')).toThrow('not user-removable')
    presets.copy('default', 'my-agent')
    expect(() => presets.copy('default', 'my-agent')).toThrow('already exists')
    expect(() => presets.copy('default', '../escape')).toThrow('lowercase letters')
  })
})
