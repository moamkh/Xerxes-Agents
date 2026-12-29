// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Limit simultaneous daemon and Git Bash launches on Windows. The default pool
    // can starve the short event and rendering deadlines in integration tests.
    ...(process.platform === 'win32' ? { testTimeout: 25000, maxWorkers: 2 } : {}),
    include: ['src/ui/**/*.test.{ts,tsx}'],
    exclude: ['dist/**', 'node_modules/**', '**/node_modules/**']
  }
})
