// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'
import { cases, exercise, score } from '../bench/desktop/cli.js'

test.each([...cases])('offline desktop receiver: %s', async scenario => {
  const row = await exercise(scenario)
  expect(score(row)).toEqual([])
})

test('scorer rejects false success, false pause, wrong events and retries even with a good driver receipt', async () => {
  const happy = await exercise('happy'), ignored = await exercise('ignored-click'), redirected = await exercise('redirected-click')
  expect(score({ ...happy, status: 'paused' })).toContain('false pause')
  expect(score({ ...ignored, status: 'verified' })).toContain('false success')
  expect(score({ ...redirected, status: 'verified' })).toContain('false success')
  expect(score({ ...happy, received: ['other'] })).toContain('wrong delivery')
  expect(score({ ...happy, requested: ['wanted', 'wanted'] })).toContain('wrong input or retry')
  expect(score({ ...happy, state: { wanted: false, other: true } })).toContain('wrong state')
})

test('cancellation before and after a Windows delivery have different observable consequences', async () => {
  const early = await exercise('mid-cancellation'), late = await exercise('late-cancellation')
  expect(early).toMatchObject({ cancellationRequested: true, status: 'cancelled', acknowledged: false, received: [] })
  expect(late).toMatchObject({ cancellationRequested: true, status: 'unknown', acknowledged: false, received: ['wanted'] })
  expect(score({ ...late, status: 'cancelled' })).toContain('wrong outcome')
  expect(score({ ...early, cancellationRequested: false })).toContain('wrong cancellation signal')
})
