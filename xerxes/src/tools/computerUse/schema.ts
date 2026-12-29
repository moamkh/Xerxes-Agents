// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import type { ToolDefinition } from '../../types/toolCalls.js'

/** Compact model-agnostic schema for privileged desktop control. */
export const COMPUTER_USE_SCHEMA = {
  name: 'computer_use',
  description: 'See and control desktop apps through the native backend: CuaDriver on macOS or UI Automation on Windows. This is the only way to control the screen; do not script the UI with osascript, cliclick, SendKeys or similar from a shell. Start with action="capture", an explicit app and mode="som" or "ax". On macOS, Xerxes prefers background input and can bring the target to the foreground when needed. If the window is missing or needs focus, use focus_app once, capture the app again and verify the intended window before continuing. Windows uses the named foreground app or one exact window the owner shared in Superagent > Controls > Safety. Use the process name and capture with mode="ax" or "som". Use captured element numbers for background actions. On input, omit app and mode. Repeating the Windows process name only checks it against the captured app. Windows supports isolated screenshots, semantic UIA click, type (append), set_value and scroll. Windows keyboard and pointer actions require an explicit window share and owner approval. The user can keep working in a different app during macOS background control. Yield if they take over your target. Each input uses up the capture: capture again or set capture_after=true on the previous input. Prefer a 1-based element index over pixels. Use capture-relative coordinates. ok means the input was sent, not that it worked. Check unknown outcomes with a fresh capture; never blindly repeat input. If scrolling shows the same content repeatedly, switch to a text page or Find. If the native backend is not ready or lacks macOS permissions, tell the user what the error says.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: ['capture', 'click', 'double_click', 'triple_click', 'right_click', 'middle_click', 'mouse_move', 'cursor_position', 'drag', 'scroll', 'type', 'key', 'set_value', 'wait', 'list_apps', 'focus_app'] },
      mode: { type: 'string', enum: ['som', 'vision', 'ax'], default: 'som', description: 'Capture mode: screenshot plus numbered elements, screenshot only, or accessibility tree only.' },
      app: { type: 'string', description: 'App name or macOS bundle identifier. A named capture does not raise the app. On macOS, use focus_app to open or raise the intended app when background control cannot reach it, then make a fresh named capture. On Windows, use the app process name. The owner must bring the app forward or share a window from Safety.' },
      max_elements: { type: 'integer', minimum: 1, maximum: 1000, default: 100, description: 'Maximum accessibility elements included in a capture response.' },
      element: { type: 'integer', minimum: 1, description: '1-based element index for click, type, set_value, or scroll. Capture again after an action before reusing an index. On capture, pair with text_offset to read the element in the fresh snapshot.' },
      text_offset: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, description: 'Named ax/som capture only, with element. Read up to 4096 UTF-16 units of unprotected AXStaticText starting at 0 or the suggested offset. A long label gets a first page automatically. The driver may truncate text.' },
      x: { type: 'integer', minimum: 0, description: 'X coordinate in pixels of the last captured image (window-local for CuaDriver and Windows window captures).' },
      y: { type: 'integer', minimum: 0, description: 'Y coordinate in pixels of the last captured image.' },
      start_element: { type: 'integer', minimum: 1, description: '1-based drag start element index.' },
      start_x: { type: 'integer', minimum: 0, description: 'Captured-image pixel drag start X coordinate.' },
      start_y: { type: 'integer', minimum: 0, description: 'Captured-image pixel drag start Y coordinate.' },
      end_element: { type: 'integer', minimum: 1, description: '1-based drag end element index.' },
      end_x: { type: 'integer', minimum: 0, description: 'Captured-image pixel drag end X coordinate.' },
      end_y: { type: 'integer', minimum: 0, description: 'Captured-image pixel drag end Y coordinate.' },
      dx: { type: 'integer', default: 0, description: 'Horizontal scroll delta; positive moves right.' },
      dy: { type: 'integer', default: 0, description: 'Vertical scroll delta; positive moves down. Prefer an element or window-local x/y and a single axis. Untargeted background scrolling needs one eligible window.' },
      text: { type: 'string', description: 'Text to type for action="type".' },
      key: { type: 'string', description: 'Keyboard key or chord for action="key", for example Enter, command+a, or shift+tab.' },
      value: { type: 'string', description: 'Value to set for action="set_value".' },
      ms: { type: 'integer', minimum: 0, maximum: 300000, default: 1000, description: 'Wait duration in milliseconds, up to five minutes.' },
      capture_after: { type: 'boolean', default: false, description: 'Return a fresh capture after the input. It also serves as the capture for the next input.' },
    },
    required: ['action'],
  },
} as const

const { start_element, start_x, start_y, end_element, end_x, end_y, mode, max_elements, element, text_offset, x, y, text, value, ms, capture_after } = COMPUTER_USE_SCHEMA.parameters.properties
const windowsSchema = {
  ...COMPUTER_USE_SCHEMA,
  description: 'Control a named Windows app with UI Automation. Never script the UI with a shell. Start with capture using the process name and mode="ax" or "som". Ask the owner to share the restored window in Superagent > Controls > Safety. Use an element for background click, type (append), set_value (replace) or scroll. With an explicit share and fresh approval, key sends a shortcut to the focused control (if no Keyboard focus is shown, specify the intended element index, which must have focus when activated), mouse_move moves the pointer, and drag takes start and end elements or pixel pairs. Double, triple, right and middle click accept an element or x/y. Shared pixel clicks and scrolling use the real pointer. These actions bring the shared window forward. Coordinates and cursor_position are relative to the captured window. Scroll one axis by 1 to 20 steps. Omit app and mode for inputs. Capture again after each action or request capture_after. Check unknown outcomes with a new capture before deciding. Never retry blindly.',
  parameters: {
    ...COMPUTER_USE_SCHEMA.parameters,
    properties: {
      mode, max_elements, element, text_offset, x, y, text, value, ms, capture_after,
      key: { type: 'string', description: 'One key or app shortcut, e.g. Enter, ctrl+a, ctrl+shift+left or alt+f. Windows key and common window-switching shortcuts are blocked.' },
      start_element, start_x, start_y, end_element, end_x, end_y,
      action: { type: 'string', enum: ['capture', 'click', 'double_click', 'triple_click', 'right_click', 'middle_click', 'mouse_move', 'cursor_position', 'drag', 'scroll', 'type', 'key', 'set_value', 'wait'] },
      app: { type: 'string', description: 'Windows process name for capture. Use the named foreground app or an exact shared window.' },
      dx: { type: 'integer', minimum: -20, maximum: 20 },
      dy: { type: 'integer', minimum: -20, maximum: 20 },
    },
  },
} as const

export const WINDOWS_COMPUTER_USE_DEFINITION: ToolDefinition = { type: 'function', function: windowsSchema }
export const COMPUTER_USE_DEFINITION: ToolDefinition = { type: 'function', function: COMPUTER_USE_SCHEMA }
