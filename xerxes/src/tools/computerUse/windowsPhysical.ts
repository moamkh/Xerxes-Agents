// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

/** Keep the local approval gate and Desktop focus handoff in lockstep. */
export function isWindowsPhysicalInput(inputs: Readonly<Record<string, unknown>>): boolean {
  const action = inputs.action
  if (action === 'click' || action === 'scroll') return inputs.x !== undefined || inputs.y !== undefined
  return typeof action === 'string' && ['key', 'mouse_move', 'double_click', 'triple_click', 'right_click', 'middle_click', 'drag'].includes(action)
}
