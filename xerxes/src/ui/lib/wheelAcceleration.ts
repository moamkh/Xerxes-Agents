// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition: use wheel timing to preserve single-notch precision.

/** A fresh instance belongs to each scroll box. Reset on a new gesture or direction change. */
export function createWheelAcceleration() {
  let last: number | undefined
  let multiplier = 1
  return {
    tick(now = performance.now()): number {
      const elapsed = last === undefined ? Infinity : now - last
      last = now
      if (elapsed < 0 || elapsed >= 90) multiplier = 1
      else multiplier = Math.min(5, multiplier + (90 - elapsed) / 90)
      return multiplier
    },
    reset(): void {
      last = undefined
      multiplier = 1
    },
  }
}
