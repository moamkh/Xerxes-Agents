// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

// Native Git, PowerShell and the daemon can each exceed Bun's five-second
// default on Windows. Individual deadlines in test cases still take priority.
const timeout = process.platform === 'win32' ? ['--timeout', '30000'] : []
const child = Bun.spawn([process.execPath, 'test', ...timeout, './test', ...process.argv.slice(2)], {
  stdin: 'inherit', stdout: 'inherit', stderr: 'inherit',
})
process.exitCode = await child.exited
export {}
