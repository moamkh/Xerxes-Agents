// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { createProductionRiskHost } from '../src/hub/supervisor/abilities/riskHost.js'

test('Windows updates require the Desktop consent flow, never a generic agent action', async () => {
  const host = createProductionRiskHost({ resolveWorkspaceRoot: () => undefined })
  expect(host.autonomous?.('w1', 'app.update', 'xerxes-app')).toBe(false)
  expect(host.revision('w1', 'xerxes-app')).toBeUndefined()
  await expect(host.prepare!('w1', 'xerxes-app', { operation: 'app.update' })).rejects.toThrow('app.update is not available on this host')
  await expect(host.prepare!('w1', 'C:\\app', { operation: 'app.update' })).rejects.toThrow('needs a xerxes-app target')
  await expect(host.prepare!('w1', 'xerxes-app', { operation: 'service.control' })).rejects.toThrow('can only be used with app.update')
})
