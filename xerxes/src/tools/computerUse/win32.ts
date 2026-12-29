// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { isRecord } from '../../core/parse.js'
import type { JsonObject, JsonValue } from '../../types/toolCalls.js'
import {
  ComputerUseUnavailableError,
  type ActionResult, type CaptureRequest, type CaptureResult, type ClickRequest, type ComputerUseBackend,
  type DragRequest, type KeyRequest, type MouseMoveRequest, type ScrollRequest, type SetValueRequest, type TextRequest, type UIElement,
} from './backend.js'
import { InputRefused, protectedField, windowsAppKey, type InputTarget } from './inputSafety.js'
import { windowsChord } from './windowsChord.js'
import type { WindowShare, WindowsWindowSelection } from './windowsSelection.js'
import type { WindowsComputerUseRunner } from './win32PowerShell.js'

export interface Win32ComputerUseBackendOptions {
  readonly maxDimension?: number
  readonly maxElements?: number
  readonly platform?: string
  readonly selfPid?: number
  readonly checkConsent?: () => void
  readonly selection?: WindowsWindowSelection
}

interface RawElement {
  readonly index: number
  readonly role: string
  readonly name: string
  readonly automationId: string
  readonly runtimeId: string
  readonly bounds: readonly [number, number, number, number]
  readonly value?: JsonValue
}
type WindowCapture = CaptureResult & { readonly pid: number; readonly windowId: number }
interface Geometry {
  readonly frame: number[] | undefined
  readonly focus: number
}
interface Snapshot extends Geometry {
  readonly share: WindowShare | undefined
  readonly requestedApp: string
  readonly mode: CaptureRequest['mode']
  readonly capture: WindowCapture
  readonly rawElements: readonly RawElement[]
}
interface ReadResult extends Geometry { readonly capture: WindowCapture; readonly rawElements: readonly RawElement[] }

const APP_RE = /^[\p{L}\p{N} ._()&'-]{1,64}$/u
const BLOCKED_APPS = new Set([
  'xerxes', 'xerxes agents', 'electron', 'explorer', 'cmd', 'powershell', 'pwsh', 'windowsterminal',
  'systemsettings', 'settings', 'windows security', 'securityhealthui', 'securityhealthsystray',
  'credentialuibroker', 'consent', 'logonui', 'taskmgr', 'regedit', 'control', 'mmc', 'runonce',
  'rundll32', 'msiexec', 'installer', 'cuadriver', 'code', 'cursor', 'codex', 'claude', 'kimi', 'conhost', 'openconsole',
  'bash', 'wsl', 'mintty', 'wt', 'windowsterminalpreview', 'mshta', 'taskhostw', 'dllhost',
  'applicationframehost', 'shellexperiencehost', 'searchhost', 'startmenuexperiencehost', 'lockapp',
  '1password', 'keepass', 'keepassxc', 'bitwarden', 'lastpass', 'credentialui', 'system',
])
const ROLES: Readonly<Record<string, string>> = {
  Button: 'AXButton', Calendar: 'AXGroup', CheckBox: 'AXCheckBox', ComboBox: 'AXComboBox', Custom: 'AXGroup',
  DataGrid: 'AXTable', DataItem: 'AXRow', Document: 'AXTextArea', Edit: 'AXTextField', Group: 'AXGroup',
  Header: 'AXHeader', HeaderItem: 'AXHeaderItem', Hyperlink: 'AXLink', Image: 'AXImage', List: 'AXList',
  ListItem: 'AXListItem', Menu: 'AXMenu', MenuBar: 'AXMenuBar', MenuItem: 'AXMenuItem', Pane: 'AXGroup',
  ProgressBar: 'AXProgressIndicator', RadioButton: 'AXRadioButton', ScrollBar: 'AXScrollBar', SemanticZoom: 'AXGroup',
  Separator: 'AXSeparator', Slider: 'AXSlider', Spinner: 'AXSpinner', SplitButton: 'AXButton', StatusBar: 'AXGroup',
  Tab: 'AXTabGroup', TabItem: 'AXTab', Table: 'AXTable', Text: 'AXStaticText', Thumb: 'AXThumb',
  TitleBar: 'AXTitleBar', ToolBar: 'AXToolbar', ToolTip: 'AXTooltip', Tree: 'AXOutline', TreeItem: 'AXRow',
}
const cleanError = (message: unknown): string => typeof message === 'string' ? message.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200) : 'Windows UI Automation refused the request'
const integer = (value: unknown, label: string, positive = false): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || (positive ? value < 1 : value < 0)) throw new ComputerUseUnavailableError(`Invalid Windows UI Automation ${label}`)
  return value
}
const text = (value: unknown, label: string): string => {
  if (typeof value !== 'string') throw new ComputerUseUnavailableError(`Invalid Windows UI Automation ${label}`)
  return value
}
const jsonValue = (value: unknown): JsonValue => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value
  throw new ComputerUseUnavailableError('Invalid Windows UI Automation element value')
}

const GESTURES = new Set(['key', 'drag', 'mouse_move', 'double_click', 'triple_click', 'right_click', 'middle_click', 'cursor_position'])
type SecondaryClick = Omit<ClickRequest, 'button' | 'clickCount'>

function usesPointer(action: string, request: InputTarget): boolean {
  return (action === 'click' || action === 'scroll') && (request.x !== undefined || request.y !== undefined)
}

function gestureFields(kind: string, saved: Snapshot, request: InputTarget): JsonObject {
  if (!saved.share) throw new InputRefused('Share the target window in Safety before using keyboard or pointer input')
  if (!saved.frame || saved.capture.width < 1 || saved.capture.height < 1) throw new InputRefused('Missing Windows capture geometry')
  const fields: JsonObject = {
    physical: true, expectedFrame: saved.frame, expectedFocus: saved.focus,
    expectedControls: saved.rawElements as unknown as JsonObject[],
  }
  const point = (index?: number, x?: number, y?: number): JsonObject => {
    if (index !== undefined) {
      if (saved.mode === 'vision' || x !== undefined || y !== undefined || !saved.rawElements.some(e => e.index === index)) {
        throw new InputRefused('Use one bound element or one complete pixel pair')
      }
      return { element: index }
    }
    if (x === undefined || y === undefined || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)
      || x < 0 || y < 0 || x >= saved.capture.width || y >= saved.capture.height) throw new InputRefused('Use coordinates inside the capture')
    return { x, y }
  }
  if (kind === 'key') {
    fields.keys = windowsChord(request.key ?? '')
    const focus = request.element ?? saved.focus
    if (!focus || !saved.rawElements.some(e => e.index === focus) || (saved.focus && focus !== saved.focus)) {
      throw new InputRefused('Specify the focused element from an ax or som capture. The key must match its live focus.')
    }
    fields.expectedFocus = focus
  } else if (kind === 'drag') {
    const start = point(request.startElement, request.startX, request.startY)
    const end = point(request.endElement, request.endX, request.endY)
    if (JSON.stringify(start) === JSON.stringify(end)) throw new InputRefused('Choose different drag endpoints')
    Object.assign(fields, start.element === undefined ? { startX: start.x, startY: start.y } : { startElement: start.element },
      end.element === undefined ? { endX: end.x, endY: end.y } : { endElement: end.element })
  } else if (kind !== 'cursor_position') point(request.element, request.x, request.y)
  return fields
}

/** Only the named foreground window or a specific window shared by the local owner. */
export class Win32ComputerUseBackend implements ComputerUseBackend {
  readonly cursorNeedsCapture = true
  private snapshot: Snapshot | undefined
  private readonly maxDimension: number
  private readonly maxElements: number
  private readonly platform: string
  private readonly selfPid: number

  constructor(private readonly runner: WindowsComputerUseRunner, private readonly options: Win32ComputerUseBackendOptions = {}) {
    this.maxDimension = options.maxDimension ?? 1568
    this.maxElements = options.maxElements ?? 300
    this.platform = options.platform ?? process.platform
    this.selfPid = options.selfPid ?? process.pid
    if (!Number.isSafeInteger(this.maxDimension) || this.maxDimension < 256 || this.maxDimension > 8192) throw new ComputerUseUnavailableError('Invalid Windows capture dimension')
    if (!Number.isSafeInteger(this.maxElements) || this.maxElements < 1 || this.maxElements > 300) throw new ComputerUseUnavailableError('Invalid Windows capture element bound')
  }

  async isAvailable(signal?: AbortSignal): Promise<boolean> {
    signal?.throwIfAborted()
    return this.platform === 'win32' && Boolean(await this.runner.isAvailable())
  }
  async start(signal?: AbortSignal): Promise<void> { if (!await this.isAvailable(signal)) throw new ComputerUseUnavailableError('PowerShell 5.1 is unavailable at the trusted Windows path') }
  async stop(): Promise<void> { this.snapshot = undefined; await this.runner.stop?.() }

  private app(request: CaptureRequest): string {
    const app = request.app?.trim()
    if (!app || !APP_RE.test(app)) throw new InputRefused('Windows computer use requires a plain named foreground app')
    if (BLOCKED_APPS.has(windowsAppKey(app).replace(/ /g, '')) || BLOCKED_APPS.has(windowsAppKey(app))) {
      throw new InputRefused('Shell, security, system, protected and Xerxes surfaces are not eligible')
    }
    return app
  }

  private baseRequest(app: string): JsonObject {
    return { app, selfPid: this.selfPid, maxElements: this.maxElements, maxDimension: this.maxDimension }
  }

  private async invoke(request: JsonObject, signal?: AbortSignal): Promise<Record<string, unknown>> {
    this.options.checkConsent?.()
    signal?.throwIfAborted()
    const share = this.options.selection?.read()
    if (share && windowsAppKey(share.app) !== windowsAppKey(String(request.app))) throw new InputRefused('Choose the requested app in Safety or stop sharing the current window')
    if (!share && request.physical === true) throw new InputRefused('Share the target window first')
    if (share && request.operation === 'action' && request.physical !== true && request.element === undefined) throw new InputRefused('Use a captured element number with a shared window')
    const active = share ? (signal ? AbortSignal.any([signal, share.signal]) : share.signal) : signal
    const reply = await this.runner.run(share ? { ...request, share: { pid: share.pid, hwnd: share.hwnd, title: share.title, app: share.app, started: share.started, expires: share.expires } } : request, active)
    // The helper may already have dispatched an input when the share expires.
    // Never report a safe refusal or retry in that case.
    try {
      if (share !== this.options.selection?.read()) throw new InputRefused('Shared window changed')
      signal?.throwIfAborted()
      this.options.checkConsent?.()
    } catch (error) {
      if (request.operation === 'action') throw new ComputerUseUnavailableError('Windows action outcome is uncertain. Capture again before deciding and do not retry blindly.')
      throw error
    }
    if (share && isRecord(reply) && isRecord(reply.capture) && (reply.capture.pid !== share.pid || reply.capture.windowId !== share.hwnd || reply.capture.windowTitle !== share.title)) {
      throw new InputRefused('Shared window identity changed')
    }
    if (!isRecord(reply)) throw new ComputerUseUnavailableError('Windows UI Automation returned an invalid reply')
    if (reply.ok === true) return reply
    const failure = isRecord(reply.error) ? reply.error : {}
    const code = failure.code, message = cleanError(failure.message)
    if (code === 'refused') throw new InputRefused(message)
    if (code === 'unsupported') throw new ComputerUseUnavailableError(message)
    if (code === 'uncertain') throw new ComputerUseUnavailableError('Windows UI Automation outcome is uncertain; capture again before deciding and do not retry blindly')
    throw new ComputerUseUnavailableError(message)
  }

  private async read(request: JsonObject, signal?: AbortSignal): Promise<ReadResult> {
    const reply = await this.invoke(request, signal)
    if (!isRecord(reply.capture)) throw new ComputerUseUnavailableError('Windows UI Automation omitted the capture')
    const raw = reply.capture, requestedApp = text(request.app, 'app name')
    const app = text(raw.app, 'app identity'), pid = integer(raw.pid, 'process identity', true), windowId = integer(raw.windowId, 'window identity', true)
    if (windowsAppKey(app) !== windowsAppKey(requestedApp)) throw new InputRefused('The named app does not own the foreground window')
    const mode: CaptureRequest['mode'] = request.includeScreenshot === true ? 'som' : 'ax'
    const rawElements = Array.isArray(raw.elements) ? raw.elements : undefined
    if (!rawElements || rawElements.length > this.maxElements) throw new ComputerUseUnavailableError('Windows UI Automation returned an invalid element tree')
    const elements: UIElement[] = [], parsedRaw: RawElement[] = []
    for (const item of rawElements) {
      if (!isRecord(item)) throw new ComputerUseUnavailableError('Invalid Windows UI Automation element')
      const index = integer(item.index, 'element index', true), uiaRole = text(item.role, 'element role'), role = ROLES[uiaRole]
      if (!role) throw new ComputerUseUnavailableError('Unsupported Windows UI Automation element role')
      const name = text(item.name, 'element name'), automationId = text(item.automationId, 'element automation ID'), runtimeId = text(item.runtimeId, 'element runtime ID')
      if (!runtimeId || item.password === true || /password|passphrase|secure/i.test(`${uiaRole} ${name} ${automationId} ${text(item.className ?? '', 'element class name')}`)) {
        throw new InputRefused('Protected or password surfaces cannot be captured or controlled')
      }
      if (!Array.isArray(item.bounds) || item.bounds.length !== 4) throw new ComputerUseUnavailableError('Invalid Windows UI Automation element bounds')
      // Monitors above or left of the primary display have signed desktop coordinates.
      const bounds = item.bounds.map((v, i) => i < 2 && typeof v === 'number' && Number.isSafeInteger(v) ? v : integer(v, 'element bounds')) as unknown as readonly [number, number, number, number]
      if (bounds[2] < 1 || bounds[3] < 1) throw new ComputerUseUnavailableError('Invalid Windows UI Automation element size')
      const value = item.value === undefined ? undefined : jsonValue(item.value)
      const rawElement: RawElement = { index, role: uiaRole, name, automationId, runtimeId, bounds, ...(value === undefined ? {} : { value }) }
      const element: UIElement = {
        index, role, label: name, app, pid, windowId, bounds,
        attributes: {
          ...(raw.focus === index ? { keyboardFocus: true } : {}),
          axLabel: name, driverIndex: runtimeId, identifier: automationId, reportedWindow: true, frame: [...bounds],
          ...(value === undefined ? {} : { value }),
        },
      }
      if (protectedField(element)) throw new InputRefused('Protected or password surfaces cannot be captured or controlled')
      elements.push(element); parsedRaw.push(rawElement)
    }
    let capture: WindowCapture = {
      mode, app, resolvedAlias: requestedApp, backend: 'win32-uia', pid, windowId,
      windowTitle: text(raw.windowTitle, 'window title'), width: integer(raw.width, 'capture width'), height: integer(raw.height, 'capture height'),
      elements,
    }
    if (request.includeScreenshot === true) capture = { ...capture, mediaType: 'image/png', pngB64: text(raw.pngB64, 'PNG screenshot') }
    const frame = Array.isArray(raw.frame) && raw.frame.length === 4 && raw.frame.every(Number.isSafeInteger)
      && raw.frame[2] > 0 && raw.frame[3] > 0 ? raw.frame as number[] : undefined
    return { capture, rawElements: parsedRaw, frame, focus: integer(raw.focus ?? 0, 'focus index') }
  }

  async capture(request: CaptureRequest, signal?: AbortSignal): Promise<CaptureResult> {
    this.snapshot = undefined
    const share = this.options.selection?.read()
    const app = this.app(request)
    if (request.mode === 'vision' && !app) throw new InputRefused('Windows screenshots require a named foreground app')
    const result = await this.read({ ...this.baseRequest(app), operation: 'capture', includeScreenshot: request.mode !== 'ax' }, signal)
    const capture: WindowCapture = request.mode === 'vision' ? { ...result.capture, mode: 'vision', elements: [] } : result.capture
    this.snapshot = { ...result, share, requestedApp: app, mode: request.mode, capture }
    return capture
  }

  private requireSnapshot(): Snapshot {
    if (!this.snapshot) throw new InputRefused('No named Windows foreground capture')
    if (this.snapshot.share !== this.options.selection?.read()) throw new InputRefused('Shared window changed. Capture again.')
    return this.snapshot
  }

  async preflight(request: InputTarget, signal?: AbortSignal): Promise<CaptureResult> {
    const saved = this.requireSnapshot()
    const result = await this.read({
      ...this.baseRequest(saved.requestedApp), operation: 'preflight', includeScreenshot: false,
      pid: saved.capture.pid, hwnd: saved.capture.windowId,
    }, signal)
    if (result.capture.pid !== saved.capture.pid || result.capture.windowId !== saved.capture.windowId || result.capture.app !== saved.capture.app || result.capture.windowTitle !== saved.capture.windowTitle) {
      throw new InputRefused('Target window changed')
    }
    if ((request.x !== undefined || request.key !== undefined || request.startX !== undefined || request.startElement !== undefined)
        && (JSON.stringify(saved.rawElements) !== JSON.stringify(result.rawElements)
          || JSON.stringify(saved.frame) !== JSON.stringify(result.frame)
          || (request.key !== undefined && saved.focus && result.focus && saved.focus !== result.focus))) {
      throw new InputRefused('Controls changed since capture. Inspect the window again.')
    }
    return result.capture
  }

  async prepareDelivery(_action: string, request: InputTarget, _reason: 'confirm' | 'foreground', signal?: AbortSignal): Promise<CaptureResult> {
    return this.preflight(request, signal)
  }
  /** A shared UIA control can survive the owner clicking Confirm in Xerxes.
   * Neither the tool nor the model can opt into this. Always recheck the full control.
   */
  allowsConcurrentInput(): boolean { return false }
  allowsSharedConfirmation(action: string, request: InputTarget): boolean {
    const share = this.snapshot?.share
    return !!share && share === this.options.selection?.read() && (GESTURES.has(action) || usesPointer(action, request)
      || (request.element !== undefined && request.x === undefined && request.y === undefined))
  }

  private async perform(kind: string, request: InputTarget, signal?: AbortSignal): Promise<ActionResult> {
    const saved = this.requireSnapshot()
    try {
      if (saved.mode === 'vision' && request.element !== undefined) throw new InputRefused('Capture accessible elements before using an index')
      const rawElement = request.element === undefined ? undefined : saved.rawElements.find(e => e.index === request.element)
      if (request.element !== undefined && !rawElement) throw new InputRefused('The bound Windows element is missing')
      const physical = GESTURES.has(kind) || (saved.share && usesPointer(kind, request))
      const reply = await this.invoke({
        ...this.baseRequest(saved.requestedApp), operation: 'action', kind,
        ...(physical ? gestureFields(kind, saved, request) : {}),
        pid: saved.capture.pid, hwnd: saved.capture.windowId,
        expectedTitle: saved.capture.windowTitle ?? '', snapshotWidth: saved.capture.width, snapshotHeight: saved.capture.height,
        ...(request.element === undefined ? {} : { element: request.element, expectedElement: rawElement as unknown as JsonObject }),
        ...(request.x === undefined ? {} : { x: request.x, expectedControls: saved.rawElements as unknown as JsonObject[] }), ...(request.y === undefined ? {} : { y: request.y }),
        ...(request.dx === undefined ? {} : { dx: request.dx }), ...(request.dy === undefined ? {} : { dy: request.dy }),
        ...(request.text === undefined ? {} : { text: request.text }), ...(request.value === undefined ? {} : { value: request.value }),
        ...(request.button === undefined ? {} : { button: request.button }), ...(request.clickCount === undefined ? {} : { clickCount: request.clickCount }),
      }, signal)
      if (!isRecord(reply.result)) throw new ComputerUseUnavailableError('Windows UI Automation omitted the action result')
      const result = reply.result
      if (result.ok !== true || result.action !== kind) throw new ComputerUseUnavailableError('Windows UI Automation returned the wrong action result')
      let action: ActionResult = { ok: true, action: kind, message: cleanError(result.message) }
      if (kind === 'cursor_position') {
        if (!isRecord(result.meta)) throw new InputRefused('Missing pointer coordinates')
        const x = integer(result.meta.x, 'pointer x'), y = integer(result.meta.y, 'pointer y')
        if (x >= saved.capture.width || y >= saved.capture.height) throw new InputRefused('Pointer outside capture')
        return { ...action, meta: { x, y } }
      }
      // Keep the original snapshot for the session's private post-action UIA
      // check. The session consumes its decision before dispatch.
      if (physical) this.snapshot = undefined
      if (request.captureAfter === true) {
        try {
          const after = await this.capture({ app: saved.requestedApp, mode: saved.mode }, signal)
          action = { ...action, capture: after }
        } catch {
          this.snapshot = undefined
          action = { ...action, message: 'Input was sent; capture_after failed. Capture again before deciding.' }
        }
      }
      return action
    } catch (error) {
      this.snapshot = undefined
      throw error
    }
  }

  async click(request: ClickRequest, signal?: AbortSignal): Promise<ActionResult> {
    if (request.button !== 'left' || request.clickCount !== 1) throw new ComputerUseUnavailableError('Windows supports only semantic single left click')
    return this.perform('click', request, signal)
  }
  async scroll(request: ScrollRequest, signal?: AbortSignal): Promise<ActionResult> {
    if (!Number.isSafeInteger(request.dx) || !Number.isSafeInteger(request.dy) || (request.dx === 0 && request.dy === 0) || (request.dx !== 0 && request.dy !== 0) || Math.abs(request.dx) > 20 || Math.abs(request.dy) > 20 || (request.element === undefined && request.x === undefined)) {
      throw new ComputerUseUnavailableError('Windows scrolling needs a bound element or coordinates, one axis and a magnitude from 1 to 20')
    }
    return this.perform('scroll', request, signal)
  }
  async type(request: TextRequest, signal?: AbortSignal): Promise<ActionResult> {
    if (request.element === undefined || request.text.length < 1 || request.text.length > 1_000_000) throw new ComputerUseUnavailableError('Windows text input needs one bound ValuePattern element and 1..1000000 characters')
    return this.perform('type', request, signal)
  }
  async setValue(request: SetValueRequest, signal?: AbortSignal): Promise<ActionResult> {
    if (request.element === undefined || request.value.length > 1_000_000) throw new ComputerUseUnavailableError('Windows value input needs one bound ValuePattern element and at most 1000000 characters')
    return this.perform('set_value', request, signal)
  }

  async doubleClick(request: SecondaryClick, signal?: AbortSignal): Promise<ActionResult> { return this.perform('double_click', request, signal) }
  async rightClick(request: SecondaryClick, signal?: AbortSignal): Promise<ActionResult> { return this.perform('right_click', request, signal) }
  async middleClick(request: SecondaryClick, signal?: AbortSignal): Promise<ActionResult> { return this.perform('middle_click', request, signal) }
  async tripleClick(request: SecondaryClick, signal?: AbortSignal): Promise<ActionResult> { return this.perform('triple_click', request, signal) }
  async mouseMove(request: MouseMoveRequest, signal?: AbortSignal): Promise<ActionResult> { return this.perform('mouse_move', request, signal) }
  async cursorPosition(signal?: AbortSignal): Promise<ActionResult> { return this.perform('cursor_position', {}, signal) }
  async drag(request: DragRequest, signal?: AbortSignal): Promise<ActionResult> { return this.perform('drag', request, signal) }
  async key(request: KeyRequest, signal?: AbortSignal): Promise<ActionResult> { return this.perform('key', request, signal) }
  async listApps(): Promise<ActionResult> { throw new ComputerUseUnavailableError('Windows computer_use does not support list_apps or unnamed targets') }
  async focusApp(_app: string): Promise<ActionResult> { throw new ComputerUseUnavailableError('Windows computer_use cannot raise or launch apps. Bring the intended app to the foreground yourself, then capture it by name.') }

  async wait(ms: number, signal?: AbortSignal): Promise<ActionResult> {
    if (!Number.isSafeInteger(ms) || ms < 0 || ms > 300_000) throw new ComputerUseUnavailableError('Invalid Windows wait duration')
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); resolve() }, ms)
      const abort = (): void => { clearTimeout(timer); cleanup(); reject(new ComputerUseUnavailableError('Windows wait cancelled')) }
      const cleanup = (): void => signal?.removeEventListener('abort', abort)
      if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true })
    })
    return { ok: true, action: 'wait', message: `Waited ${ms}ms` }
  }
}
