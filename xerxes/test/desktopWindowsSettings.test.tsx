// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { createBridge } from '../src/desktop/bridgeApi.js'
import { WindowsPermissionsCard } from '../src/desktop/renderer/WindowsPermissionsPanel.js'

describe('Windows permissions settings', () => {
  test('shows local Windows settings actions without claiming permission state', () => {
    const markup = renderToStaticMarkup(<WindowsPermissionsCard />)
    expect(markup).toContain('Windows permissions')
    expect(markup).toContain('Microphone privacy')
    expect(markup).toContain('Notifications')
    expect(markup).toContain('Open microphone settings')
    expect(markup).toContain('Open notification settings')
    expect(markup).not.toContain('granted')
  })

  test('invokes only the fixed microphone settings channel', async () => {
    const calls: unknown[][] = []
    const bridge = createBridge({
      invoke: (channel, ...args) => { calls.push([channel, ...args]); return Promise.resolve(true) },
      on: () => () => {},
      setZoomFactor: () => {},
    })
    await expect(bridge.openMicrophoneSettings()).resolves.toBe(true)
    expect(calls).toEqual([['native:microphone:open-settings']])
  })
})
