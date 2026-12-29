// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { expect, test } from 'bun:test'

import { defaultLocalSandboxHost } from '../src/security/defaultLocalSandboxHost.js'

test('default local sandbox host reports platform and probe results', async () => {
  expect(defaultLocalSandboxHost.platform).toBe(process.platform)

  const acl = await defaultLocalSandboxHost.probe('windows-acl')
  expect(typeof acl.available).toBe('boolean')
  expect(acl.enforcement).toBe(acl.available ? 'partial' : 'none')
  expect(typeof acl.filesystemIsolation).toBe('boolean')
  expect(acl.networkIsolation).toBeFalse()
  expect(typeof acl.processIsolation).toBe('boolean')
  expect(Array.isArray(acl.limitations)).toBeTrue()
})

test('default local sandbox host execute fails closed without an injected executor', async () => {
  await expect(
    defaultLocalSandboxHost.execute(
      'bubblewrap',
      { arguments: {}, toolName: 'echo', context: { agentId: 'test', metadata: {} } },
      { environment: {}, memoryLimitMb: 128, mountPaths: {}, mountReadonly: true, networkAccess: false, timeoutMs: 5_000 },
    ),
  ).rejects.toThrow('Default host does not execute commands')
})
