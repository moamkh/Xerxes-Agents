// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

/** Explicit local smoke test. Requires an unlocked desktop and .NET Framework 4.x. */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ComputerUseSession } from '../src/tools/computerUse/backend.js'
import { Win32ComputerUseBackend } from '../src/tools/computerUse/win32.js'
import { windowsInputActivity } from '../src/tools/computerUse/win32InputSafety.js'
import { resolveWindowsPowerShellPath, WindowsPowerShellComputerUseRunner } from '../src/tools/computerUse/win32PowerShell.js'
import { WindowsWindowSelection } from '../src/tools/computerUse/windowsSelection.js'

if (process.platform !== 'win32') {
  console.log('Skipped Windows UI Automation smoke test on ' + process.platform)
  process.exit(0)
}

const framework = join(resolveWindowsPowerShellPath().systemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
const source = join(import.meta.dir, '../test/fixtures/desktop/ComputerUseWindow.cs')
const dir = await mkdtemp(join(tmpdir(), 'xerxes-window-'))
const app = 'XerxesUITest' + randomUUID()
const exe = join(dir, app + '.exe')
const events = join(dir, 'events.log')
const selection = new WindowsWindowSelection(), runner = new WindowsPowerShellComputerUseRunner()
const port = new Win32ComputerUseBackend(runner, { selection })
const session = new ComputerUseSession({ port, inputActivity: windowsInputActivity })
let fixture: Bun.Subprocess | undefined
let consumed = 0

// Assert what WPF actually received independently of the driver's acknowledgement.
async function expectEvents(expected: string[]): Promise<void> {
  const deadline = performance.now() + 2000
  for (;;) {
    const observed = (await readFile(events, 'utf8')).split('\n').filter(Boolean).slice(consumed)
    if (observed.length >= expected.length || performance.now() >= deadline) {
      assert.deepEqual(observed, expected, 'Unexpected input received by the disposable window')
      console.log('Verified', observed.join(', '))
      consumed += observed.length
      return
    }
    await Bun.sleep(25)
  }
}

async function share(title: string): Promise<void> {
  const choices = await selection.list(runner, 1, () => 1)
  const target = choices.find(win => win.app === app && win.title === title)
  assert(target, 'Missing the disposable test window with title ' + title)
  selection.select(target.id)
  assert.equal(selection.read()?.pid, fixture?.pid, 'Unexpected test process')
}

try {
  const compile = Bun.spawnSync([join(framework, 'csc.exe'), '/nologo', '/t:winexe', '/out:' + exe,
    '/lib:' + join(framework, 'WPF'), '/r:WindowsBase.dll,PresentationCore.dll,PresentationFramework.dll,System.Xaml.dll', source],
    { windowsHide: true, cwd: dir })
  assert.equal(compile.exitCode, 0, 'Could not compile the test window. ' + compile.stdout.toString())
  await Bun.write(events, '')
  fixture = Bun.spawn([exe], { cwd: dir, stdout: 'ignore', stderr: 'ignore' })
  await Bun.sleep(1500)
  await share('Xerxes UI Automation self-test')
  const image = await session.capture({ mode: 'som', app })
  assert.equal(image.pid, fixture.pid)
  assert(image.pngB64 && image.width > 0 && image.height > 0)
  const read = () => session.capture({ mode: 'ax', app })
  assert((await session.key({ key: 'ctrl+a', captureAfter: false })).ok)
  await expectEvents(['ctrl+a'])

  // The borderless fixture places its pad across 75% of the window height.
  // Derive coordinates from each capture to account for desktop DPI scaling.
  async function pointerTarget() {
    const view = await read()
    assert.equal(view.pid, fixture?.pid)
    assert(view.elements?.some(e => e.label === 'Pointer test'), 'Missing pointer test pad')
    return { x: Math.round(view.width / 2), y: Math.round(view.height * 0.75), captureAfter: false }
  }
  const target = await pointerTarget()
  assert((await session.mouseMove(target)).ok)
  await read()
  const cursor = await session.cursorPosition()
  assert(cursor.ok)
  assert(typeof cursor.meta?.x === 'number' && Math.abs(cursor.meta.x - target.x) <= 2, 'Unexpected cursor x')
  assert(typeof cursor.meta.y === 'number' && Math.abs(cursor.meta.y - target.y) <= 2, 'Unexpected cursor y')
  assert((await session.doubleClick(await pointerTarget())).ok)
  await expectEvents(['Left-down-1', 'Left-up', 'Left-down-2', 'Left-up'])
  assert((await session.rightClick(await pointerTarget())).ok)
  await expectEvents(['Right-down-1', 'Right-up'])
  assert((await session.middleClick(await pointerTarget())).ok)
  await expectEvents(['Middle-down-1', 'Middle-up'])
  assert((await session.tripleClick(await pointerTarget())).ok)
  await expectEvents(['Left-down-1', 'Left-up', 'Left-down-2', 'Left-up', 'Left-down-3', 'Left-up'])
  assert((await session.scroll({ ...await pointerTarget(), dx: 0, dy: 1 })).ok)
  await expectEvents(['wheel-down'])
  assert((await session.scroll({ ...await pointerTarget(), dx: 0, dy: -1 })).ok)
  await expectEvents(['wheel-up'])
  const { x, y } = await pointerTarget()
  assert((await session.drag({
    startX: Math.round(x / 2), startY: y, endX: Math.round(x * 1.5), endY: y, captureAfter: false,
  })).ok)
  await expectEvents(['drag-down', 'Left-down-1', 'drag-move', 'drag-up', 'Left-up'])

  const field = (await read()).elements?.find(e => e.label === 'Sample' && e.attributes?.value === 'hello')
  assert(field, 'Missing initial editor')
  const typed = await session.type({ element: field.index, text: '!', captureAfter: true })
  assert.equal(typed.outcome, 'verified')
  assert.equal(typed.capture?.elements?.find(e => e.index === field.index)?.attributes?.value, 'hello!')
  const changed = await session.setValue({ element: field.index, value: 'Control ✓', captureAfter: true })
  assert.equal(changed.outcome, 'verified')
  const toggle = changed.capture?.elements?.find(e => e.role === 'AXCheckBox')
  assert(toggle)
  const checked = await session.click({ element: toggle.index, button: 'left', clickCount: 1, captureAfter: true })
  assert.equal(checked.outcome, 'verified')
  const row = checked.capture?.elements?.find(e => e.role === 'AXListItem')
  assert(row)
  const moved = await session.scroll({ element: row.index, dx: 0, dy: 3, captureAfter: true })
  const first = moved.capture?.elements?.find(e => e.role === 'AXListItem')
  assert(first && first.label !== row.label, 'List did not scroll')
  const button = moved.capture?.elements?.find(e => e.role === 'AXButton' && e.label === 'Check')
  assert(button)
  assert((await session.click({ element: button.index, button: 'left', clickCount: 1, captureAfter: false })).ok)
  await Bun.sleep(350)
  await assert.rejects(read(), /title changed/i)
  await share('Confirmed')
  await assert.rejects(read(), /protected|password/i)
  console.log('Verified isolated capture, Ctrl+A, pointer movement and position, double/right/middle/triple clicks, drag, typing, Unicode replacement, toggle, scroll, click, title change and password refusal.')
} finally {
  selection.clear()
  await session.stop()
  if (fixture) {
    if (fixture.exitCode === null) fixture.kill()
    await fixture.exited
  }
  await rm(exe, { force: true })
  await rm(events, { force: true })
  await rmdir(dir)
}
