// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { expect, test } from 'bun:test'

import type { JsonObject } from '../src/types/toolCalls.js'
import { ComputerUseSession, ComputerUseUnavailableError, type ActionResult, type ComputerUsePort } from '../src/tools/computerUse/backend.js'
import { MacOSComputerUseHost } from '../src/tools/computerUse/host.js'
import { computerUse, formatCaptureResult } from '../src/tools/computerUse/tool.js'
import { WindowsWindowSelection } from '../src/tools/computerUse/windowsSelection.js'
import { Win32ComputerUseBackend } from '../src/tools/computerUse/win32.js'
import { windowsInputActivityStamp } from '../src/tools/computerUse/win32InputSafety.js'
import {
  WindowsPowerShellComputerUseRunner,
  resolveWindowsPowerShellPath,
  windowsPowerShellArguments,
  windowsPowerShellProcessOptions,
  type WindowsChildProcess,
  type WindowsComputerUseRunner,
} from '../src/tools/computerUse/win32PowerShell.js'
import { WINDOWS_COMPUTER_USE_SCRIPT, WINDOWS_NATIVE_SOURCE } from '../src/tools/computerUse/win32Script.js'

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const stream = (text: string): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({
  start(controller) { controller.enqueue(new TextEncoder().encode(text)); controller.close() },
})
const child = (output: string, exitCode = 0): WindowsChildProcess => ({
  stdout: stream(output), stderr: stream(''), exited: Promise.resolve(exitCode), kill: () => {},
})
const rawCapture = (): JsonObject => ({
  app: 'Notepad', pid: 42, windowId: 1001, windowTitle: 'Untitled', width: 640, height: 480, frame: [-640, 0, 640, 480], focus: 1,
  elements: [{ index: 1, role: 'Document', name: 'Body', automationId: 'Editor', runtimeId: '42.7.1', bounds: [0, 0, 640, 480], value: 'memo' }],
})

class FakeRunner implements WindowsComputerUseRunner {
  readonly requests: JsonObject[] = []
  state = rawCapture()
  beforePreflight?: () => void
  onAction?: () => void
  isAvailable() { return true }
  async run(request: JsonObject): Promise<unknown> {
    this.requests.push(request)
    if (request.operation === 'action') {
      this.onAction?.()
      if (request.kind === 'cursor_position') return { ok: true, result: { ok: true, action: request.kind, meta: { x: 23, y: 30, secret: 'private' } } }
      if (request.kind === 'type') {
        const element = (this.state.elements as JsonObject[])[0]
        if (element) element.value = String(element.value ?? '') + String(request.text ?? '')
      }
      return { ok: true, result: { ok: true, action: request.kind, message: 'UI Automation pattern completed' } }
    }
    if (request.operation === 'preflight') this.beforePreflight?.()
    return { ok: true, capture: this.state }
  }
}

test('Windows host routing preserves owner sessions and never initializes CuaDriver', async () => {
  let driverCreated = false, stopped = 0
  const action = (name: string): ActionResult => ({ ok: true, action: name })
  const port: ComputerUsePort = {
    isAvailable: () => true,
    capture: request => ({ mode: request.mode, width: 1, height: 1 }),
    click: () => action('click'), doubleClick: () => action('double_click'), rightClick: () => action('right_click'), middleClick: () => action('middle_click'),
    drag: () => action('drag'), scroll: () => action('scroll'), type: () => action('type'), key: () => action('key'), setValue: () => action('set_value'),
    wait: () => action('wait'), listApps: () => action('list_apps'), focusApp: () => action('focus_app'), stop: () => { stopped++ },
  }
  const host = new MacOSComputerUseHost({
    platform: 'win32', inputActivity: () => 'win32-last-input:00000001', createPort: () => port,
    createDriver: () => { driverCreated = true; throw new Error('must not initialize') },
    createWindowsRunner: () => new FakeRunner(),
  })
  const options = host.toolOptions({}, {})
  expect(options?.requireOwner).toBe(true)
  expect(options?.session).toBeDefined()
  const second = await options?.resolveSession?.({ sessionId: 'other', metadata: {} })
  expect(second).not.toBe(options?.session)
  await options?.session?.start()
  await second?.start()
  expect(driverCreated).toBe(false)
  expect(new MacOSComputerUseHost({ platform: 'linux' }).toolOptions({}, {})).toBeUndefined()
  await host.dispose()
  expect(stopped).toBe(2)
})

test('PowerShell transport uses a trusted absolute executable, fixed script, JSON stdin and hidden bounded processes', async () => {
  const resolved = resolveWindowsPowerShellPath({ SystemRoot: 'C:\\Windows' })
  expect(resolved.path).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const args = windowsPowerShellArguments()
  expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
  expect(args[3]).toBe(WINDOWS_COMPUTER_USE_SCRIPT)
  expect(args.join(' ')).not.toContain('Notepad')
  expect(args.join(' ').length).toBeLessThan(30_000)
  const options = windowsPowerShellProcessOptions('{"operation":"capture"}', resolved.systemRoot)
  expect(options.env.XERXES_WINDOWS_NATIVE_SOURCE).toBe(WINDOWS_NATIVE_SOURCE)
  expect(WINDOWS_NATIVE_SOURCE.length).toBeLessThan(30_000)
  expect(options.windowsHide).toBe(true)
  expect(options.stdout).toBe('pipe'); expect(options.stderr).toBe('pipe')
  expect(await options.stdin.text()).toBe('{"operation":"capture"}')

  let launched: { path: string; args: readonly string[]; input: string } | undefined
  const runner = new WindowsPowerShellComputerUseRunner({
    path: resolved.path, fileExists: () => true,
    spawn: (path, spawnArgs, input) => {
      launched = { path, args: spawnArgs, input }
      return child('{"ok":true,"value":1}')
    },
  })
  expect(runner.isAvailable()).toBe(true)
  expect(await runner.run({ operation: 'capture', app: 'Notepad' })).toEqual({ ok: true, value: 1 })
  expect(launched).toEqual({ path: resolved.path, args, input: '{"operation":"capture","app":"Notepad"}' })
})

test('PowerShell transport kills on timeout, bounds output and never retries', async () => {
  let killed = 0, calls = 0
  const pending = new WindowsPowerShellComputerUseRunner({
    path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', fileExists: () => true, timeoutMs: 5,
    spawn: () => {
      calls++
      return {
        stdout: new ReadableStream<Uint8Array>({ start: () => {} }), stderr: stream(''), exited: new Promise<number>(() => {}),
        kill: () => { killed++ },
      }
    },
  })
  await expect(pending.run({ operation: 'capture', app: 'Notepad' })).rejects.toThrow(/timed out.*no action was retried/)
  expect(calls).toBe(1); expect(killed).toBeGreaterThan(0)

  const oversized = new WindowsPowerShellComputerUseRunner({
    path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', fileExists: () => true, maxOutputBytes: 1024,
    spawn: () => child('x'.repeat(1025)),
  })
  await expect(oversized.run({ operation: 'capture', app: 'Notepad' })).rejects.toThrow('output exceeded its bound')
})

test('fixed native script contains isolated PrintWindow and guarded native gestures without hooks or clipboard', () => {
  expect(WINDOWS_NATIVE_SOURCE).toContain('GetForegroundWindow')
  expect(WINDOWS_NATIVE_SOURCE).toContain('GetWindowThreadProcessId')
  expect(WINDOWS_NATIVE_SOURCE).toContain('PrintWindow')
  expect(WINDOWS_COMPUTER_USE_SCRIPT).toContain('InvokePattern')
  expect(WINDOWS_COMPUTER_USE_SCRIPT).toContain('ValuePattern')
  expect(WINDOWS_COMPUTER_USE_SCRIPT).toContain('ScrollPattern')
  expect(WINDOWS_NATIVE_SOURCE).toContain('GetLastInputInfo')
  expect(WINDOWS_COMPUTER_USE_SCRIPT).toContain('Request.expectedActivity')
  expect(WINDOWS_NATIVE_SOURCE).toContain('!Ready(hwnd,pid,true)')
  expect(WINDOWS_NATIVE_SOURCE).toContain('!Inside(hwnd,pid,q)')
  expect(WINDOWS_NATIVE_SOURCE).toContain('Activity()!=stamp')
  expect(WINDOWS_COMPUTER_USE_SCRIPT + WINDOWS_NATIVE_SOURCE).not.toMatch(/SendKeys|SetCursorPos|mouse_event|keybd_event|SetWindowsHookEx|CopyFromScreen|Clipboard|Start-Process|Invoke-Expression/)
})

test('UIA captures map to stable InputSafety elements and type uses ValuePattern through the existing session', async () => {
  const runner = new FakeRunner()
  const backend = new Win32ComputerUseBackend(runner, { platform: 'win32', selfPid: 7 })
  const session = new ComputerUseSession({ port: backend, inputActivity: () => 'stable' })
  const capture = await session.capture({ app: 'Notepad', mode: 'ax' })
  expect(capture).toMatchObject({ app: 'Notepad', backend: 'win32-uia', pid: 42, windowId: 1001 })
  expect(capture.elements?.[0]).toMatchObject({
    role: 'AXTextArea', label: 'Body', pid: 42, windowId: 1001,
    attributes: { driverIndex: '42.7.1', identifier: 'Editor', reportedWindow: true, value: 'memo' },
  })
  const result = await session.type({ element: 1, text: '!', captureAfter: false })
  expect(result).toMatchObject({ ok: true, dispatch: 'acknowledged', outcome: 'verified' })
  const action = runner.requests.find(request => request.operation === 'action')
  expect(action).toMatchObject({ kind: 'type', element: 1, pid: 42, hwnd: 1001, text: '!', selfPid: 7 })
  expect(action?.expectedElement).toMatchObject({ runtimeId: '42.7.1', role: 'Document', value: 'memo' })
  expect(runner.requests.map(request => request.operation)).toEqual(['capture', 'preflight', 'action', 'preflight'])
})

test('password surfaces and unnamed screenshots fail closed before content is returned', async () => {
  const runner = new FakeRunner()
  ;(runner.state.elements as JsonObject[])[0]!.name = 'Password'
  const backend = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  await expect(backend.capture({ app: 'Notepad', mode: 'ax' })).rejects.toThrow('Protected or password surfaces')
  await expect(backend.capture({ mode: 'vision' })).rejects.toThrow('plain named foreground app')
  expect(runner.requests).toHaveLength(1)
})

test('PID+HWND drift during preflight prevents delivery', async () => {
  const runner = new FakeRunner()
  runner.beforePreflight = () => { runner.state.windowId = 1002 }
  const session = new ComputerUseSession({ port: new Win32ComputerUseBackend(runner, { platform: 'win32' }), inputActivity: () => 'stable' })
  await session.capture({ app: 'Notepad', mode: 'ax' })
  await expect(session.click({ element: 1, button: 'left', clickCount: 1, captureAfter: false })).rejects.toThrow('Target window changed')
  expect(runner.requests.some(request => request.operation === 'action')).toBe(false)
})

test('screenshots are isolated named captures and coordinates remain a semantic hit-test request', async () => {
  const runner = new FakeRunner()
  runner.state.pngB64 = PNG_1PX
  const backend = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  const capture = await backend.capture({ app: 'Notepad.exe', mode: 'vision' })
  expect(capture).toMatchObject({ mode: 'vision', app: 'Notepad', mediaType: 'image/png', pngB64: PNG_1PX, elements: [] })
  expect(runner.requests[0]).toMatchObject({ operation: 'capture', app: 'Notepad.exe', includeScreenshot: true })
  await backend.click({ x: 10, y: 10, button: 'left', clickCount: 1, captureAfter: false })
  const action = runner.requests.at(-1)
  expect(action).toMatchObject({ operation: 'action', kind: 'click', x: 10, y: 10, snapshotWidth: 640, snapshotHeight: 480 })
  expect(action).not.toHaveProperty('expectedElement')
  expect(action?.expectedControls).toEqual(rawCapture().elements)
})

test('unbound gestures fail without spawning the native helper', async () => {
  const runner = new FakeRunner()
  const backend = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  await expect(backend.key({ key: 'Enter', captureAfter: false })).rejects.toThrow(/capture/)
  await expect(backend.doubleClick({ captureAfter: false })).rejects.toThrow(/capture/)
  await expect(backend.focusApp('Notepad')).rejects.toThrow('Bring the intended app to the foreground yourself')
  await expect(backend.scroll({ dx: 0, dy: 100, captureAfter: false })).rejects.toThrow('magnitude from 1 to 20')
  expect(runner.requests).toEqual([])
})

test('last-input activity accepts the full unsigned tick range without wraparound comparisons', () => {
  expect(windowsInputActivityStamp(0)).toBe('win32-last-input:00000000')
  expect(windowsInputActivityStamp(0xffff_ffff)).toBe('win32-last-input:ffffffff')
  expect(() => windowsInputActivityStamp(-1)).toThrow('Native input activity unavailable')
  expect(() => windowsInputActivityStamp(0x1_0000_0000)).toThrow('Native input activity unavailable')
})

test('availability and transport errors remain typed unavailable failures', async () => {
  const unavailable = new Win32ComputerUseBackend({ isAvailable: () => false, run: async () => { throw new Error('must not run') } }, { platform: 'win32' })
  await expect(unavailable.start()).rejects.toBeInstanceOf(ComputerUseUnavailableError)
  const wrongPlatform = new Win32ComputerUseBackend(new FakeRunner(), { platform: 'darwin' })
  expect(await wrongPlatform.isAvailable()).toBe(false)
})

test('host-injected capture results still pass ComputerUseSession normalization', async () => {
  const runner = new FakeRunner()
  runner.state.pngB64 = 'not-a-png'
  const session = new ComputerUseSession({ port: new Win32ComputerUseBackend(runner, { platform: 'win32' }), inputActivity: () => 'stable' })
  const pending = session.capture({ app: 'Notepad', mode: 'som' })
  await expect(pending).rejects.toThrow(/PNG base64|screenshot bytes|image format/)
})

const windowList = {
  isAvailable: () => true,
  run: async () => ({ ok: true, windows: [{ app: 'Notepad', pid: 42, hwnd: 1001, started: '123', title: 'Untitled' }] }),
}

test('Windows shares expose opaque one-use choices and expire closed until explicitly cleared', async () => {
  let now = 10
  const windows = new WindowsWindowSelection(() => now)
  await expect(windows.list(windowList, 1, () => 2)).rejects.toThrow(/changed/)
  const choices = await windows.list(windowList, 2, () => 2)
  expect(choices).toEqual([{ app: 'Notepad', title: 'Untitled', id: expect.any(String) }])
  const first = choices[0]!.id
  expect(() => windows.select('1001')).toThrow(/expired/)
  now += 60_000
  expect(() => windows.select(first)).toThrow(/expired/)
  const second = (await windows.list(windowList, 2, () => 2))[0]!.id
  windows.select(second)
  expect(() => windows.select(second)).toThrow(/expired/)
  const shared = windows.read()!
  expect(windows.status()).toEqual({ app: 'Notepad', expires: now + 600_000 })
  now += 600_000
  expect(() => windows.read()).toThrow(/expired/)
  windows.clear()
  expect(shared.signal.aborted).toBe(true)
  expect(windows.read()).toBeUndefined()
})

test('Windows shares reject a changed title, a different app or a revoked observation', async () => {
  const selection = new WindowsWindowSelection(), runner = new FakeRunner()
  selection.select((await selection.list(windowList, 1, () => 1))[0]!.id)
  const port = new Win32ComputerUseBackend(runner, { platform: 'win32', selection })
  await expect(port.capture({ mode: 'ax', app: 'Paint' })).rejects.toThrow(/requested app/)
  expect(runner.requests).toHaveLength(0)
  runner.state.windowTitle = 'Other'
  await expect(port.capture({ mode: 'ax', app: 'Notepad' })).rejects.toThrow(/identity/)
  runner.state.windowTitle = 'Untitled'
  await port.capture({ mode: 'ax', app: 'Notepad' })
  runner.beforePreflight = () => selection.clear()
  await expect(port.preflight({ element: 1 })).rejects.toThrow(/changed/)
  expect(runner.requests.some(r => r.operation === 'action')).toBe(false)
})

test('Windows accepts valid signed multi-monitor origins and refuses invalid sizes', async () => {
  const runner = new FakeRunner(), port = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  const field = (runner.state.elements as JsonObject[])[0]!
  field.bounds = [-1420, -180, 640, 480]
  expect((await port.capture({ mode: 'ax', app: 'Notepad' })).elements?.[0]?.bounds).toEqual([-1420, -180, 640, 480])
  field.bounds = [-1420, -180, -1, 480]
  await expect(port.capture({ mode: 'ax', app: 'Notepad' })).rejects.toThrow()
})

test.skipIf(process.platform !== 'win32')('a repeated Windows app name asserts identity without retargeting the input', async () => {
  const runner = new FakeRunner()
  const session = new ComputerUseSession({ port: new Win32ComputerUseBackend(runner, { platform: 'win32' }), inputActivity: () => 'stable' })
  const use = (inputs: JsonObject) => computerUse(inputs, { metadata: {} }, { session })
  const input = { action: 'type', app: 'Notepad.exe', element: 1, text: '!' }
  await expect(use(input)).rejects.toThrow(/current capture/)
  await use({ action: 'capture', app: 'Notepad', mode: 'ax' })
  await expect(use({ ...input, app: 'Paint' })).rejects.toThrow(/current capture/)
  expect(runner.requests).toHaveLength(1)
  await use(input)
  expect(runner.requests.filter(r => r.operation === 'action')).toHaveLength(1)
  await session.stop()
})

test('Windows approvals do not report an unsent click after revocation during dispatch', async () => {
  const selection = new WindowsWindowSelection(), runner = new FakeRunner()
  selection.select((await selection.list(windowList, 1, () => 1))[0]!.id)
  const port = new Win32ComputerUseBackend(runner, { platform: 'win32', selection })
  await port.capture({ mode: 'ax', app: 'Notepad' })
  runner.onAction = () => selection.clear()
  await expect(port.click({ element: 1, clickCount: 1, button: 'left', captureAfter: false })).rejects.toThrow(/uncertain.*do not retry/)
  expect(runner.requests.filter(r => r.operation === 'action')).toHaveLength(1)
})

test('Windows coordinates refuse a changed control or an index from a screenshot-only capture', async () => {
  const runner = new FakeRunner(), port = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  runner.state.pngB64 = PNG_1PX
  await port.capture({ app: 'Notepad', mode: 'vision' })
  const field = (runner.state.elements as JsonObject[])[0]!
  field.runtimeId = 'changed'
  await expect(port.preflight({ x: 10, y: 10 })).rejects.toThrow(/changed since capture/)
  await expect(port.click({ element: 1, clickCount: 1, button: 'left', captureAfter: false })).rejects.toThrow(/accessible elements/)
  expect(runner.requests.some(r => r.operation === 'action')).toBe(false)
})

test('Windows controls with matching labels require distinct stable identities and expose bounded state', async () => {
  const runner = new FakeRunner(), port = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  const session = new ComputerUseSession({ port, inputActivity: () => 'stable' })
  const fields = runner.state.elements as JsonObject[], field = fields[0]!
  field.name = ''
  fields.push({ ...field, index: 2, automationId: 'Second', runtimeId: '42.7.2', bounds: [0, 480, 640, 24], value: 'x'.repeat(200) },
    { ...field, role: 'CheckBox', index: 3, name: 'Test box', runtimeId: '42.7.3', automationId: 'Toggle', value: 1 })
  const read = () => session.capture({ app: 'Notepad', mode: 'ax' })
  const formatted = formatCaptureResult(await read())
  if (!('result' in formatted)) throw new Error('Expected an accessibility capture')
  expect(formatted.result).toContain('Control "Editor"')
  expect(formatted.result).toContain('Value "memo"')
  expect(formatted.result).toContain('Checked')
  expect(formatted.result).not.toContain('x'.repeat(161))
  expect((await session.type({ element: 1, text: '!', captureAfter: true })).outcome).toBe('verified')
  fields[1]!.automationId = field.automationId!
  await read()
  await expect(session.type({ element: 1, text: '!', captureAfter: false })).rejects.toThrow(/ambiguous/)
  expect(runner.requests.filter(r => r.operation === 'action')).toHaveLength(1)
  await session.stop()
})

async function sharedWindow() {
  const selection = new WindowsWindowSelection(), runner = new FakeRunner()
  selection.select((await selection.list(windowList, 1, () => 1))[0]!.id)
  const port = new Win32ComputerUseBackend(runner, { platform: 'win32', selection })
  const session = new ComputerUseSession({ port, inputActivity: () => 'stable' })
  const read = () => session.capture({ mode: 'ax', app: 'Notepad' })
  await read()
  return { port, session, read, runner, selection }
}

test('Windows physical actions require an explicit share and a current observation', async () => {
  const runner = new FakeRunner()
  const port = new Win32ComputerUseBackend(runner, { platform: 'win32' })
  await port.capture({ mode: 'ax', app: 'Notepad' })
  await expect(port.key({ key: 'ctrl+a', captureAfter: false })).rejects.toThrow(/Share/)
  expect(runner.requests).toHaveLength(1)
  const { session, runner: native } = await sharedWindow()
  expect((await session.cursorPosition()).meta).toEqual({ x: 23, y: 30 })
  await session.key({ key: 'Ctrl+Shift+Left', captureAfter: false })
  expect(native.requests.at(-1)).toMatchObject({
    kind: 'key', physical: true, keys: [17, 16, 37], expectedFocus: 1,
    expectedFrame: [-640, 0, 640, 480], expectedControls: rawCapture().elements, share: { pid: 42, hwnd: 1001 },
  })
  await expect(session.cursorPosition()).rejects.toThrow(/capture/i)
  await expect(session.key({ key: 'Enter', captureAfter: false })).rejects.toThrow(/decision/)
})

test('Windows binds each gesture to the shared capture, including mixed drag endpoints', async () => {
  const { runner, session } = await sharedWindow()
  const pixel = { x: 13, y: 45, captureAfter: true }
  await session.mouseMove(pixel)
  await session.doubleClick({ element: 1, captureAfter: true })
  await session.tripleClick(pixel)
  await session.rightClick(pixel)
  await session.middleClick(pixel)
  await session.scroll({ ...pixel, dx: -1, dy: 0 })
  await session.click({ ...pixel, button: 'left', clickCount: 1 })
  await session.drag({ startElement: 1, endX: 123, endY: 87, captureAfter: false })
  const actions = runner.requests.filter(r => r.operation === 'action')
  expect(actions.map(r => r.kind)).toEqual(['mouse_move', 'double_click', 'triple_click', 'right_click', 'middle_click', 'scroll', 'click', 'drag'])
  expect(actions.every(r => r.physical === true && r.hwnd === 1001)).toBe(true)
  expect(actions.at(-1)).toMatchObject({ startElement: 1, endX: 123, endY: 87 })
})

test('Windows refuses bad endpoints, changed geometry and reserved shortcuts before sending input', async () => {
  const { runner, session, read } = await sharedWindow()
  await expect(session.drag({ startX: 640, startY: 0, endElement: 1, captureAfter: false })).rejects.toThrow(/inside/)
  await read()
  await expect(session.drag({ startElement: 1, endElement: 1, captureAfter: false })).rejects.toThrow(/different/)
  await read()
  await expect(session.key({ key: 'alt+tab', captureAfter: false })).rejects.toThrow(/system chord/)
  await read()
  runner.beforePreflight = () => { runner.state.frame = [0, 0, 640, 480] }
  await expect(session.mouseMove({ x: 10, y: 0, captureAfter: false })).rejects.toThrow(/changed/)
  expect(runner.requests.some(r => r.operation === 'action')).toBe(false)
})

test('Windows shortcuts require captured keyboard focus or an explicit focused element', async () => {
  const { session, runner, read } = await sharedWindow()
  const capture = formatCaptureResult(await read())
  expect('result' in capture && capture.result).toContain('Keyboard focus')
  runner.state.focus = 0
  await read()
  await expect(session.key({ key: 'Enter', captureAfter: false })).rejects.toThrow(/focused element/)
  expect(runner.requests.some(r => r.operation === 'action')).toBe(false)
  await read()
  await computerUse({ action: 'key', element: 1, key: 'ctrl+a' }, { metadata: {} }, { session, backend: 'win32-uia' })
  expect(runner.requests.find(r => r.operation === 'action')).toMatchObject({ keys: [17, 65], expectedFocus: 1 })
})
