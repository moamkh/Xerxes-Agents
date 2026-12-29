// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
interface PageKeyEvent { ctrl?: boolean; meta?: boolean; name?: string; shift?: boolean; super?: boolean }

const isChord = (e: PageKeyEvent, letter: string): boolean =>
  e.name === letter && e.ctrl === true && !e.meta && !e.super && !e.shift

export const isPageUpKey = (e: PageKeyEvent): boolean => e.name === 'pageup' || isChord(e, 'b')
export const isPageDownKey = (e: PageKeyEvent): boolean => e.name === 'pagedown' || isChord(e, 'f')

export const pageUpKeyLabel = (platform: NodeJS.Platform = process.platform): string => platform === 'win32' ? 'Ctrl+B' : '⌃b'
export const pageDownKeyLabel = (platform: NodeJS.Platform = process.platform): string => platform === 'win32' ? 'Ctrl+F' : '⌃f'
export const pageKeyLabel = (platform: NodeJS.Platform = process.platform): string => `${pageUpKeyLabel(platform)}/${pageDownKeyLabel(platform)}`
export const shiftTabKeyLabel = (platform: NodeJS.Platform = process.platform): string => platform === 'win32' ? 'Shift+Tab' : '⇧Tab'
export const panelResizeKeyLabel = (platform: NodeJS.Platform = process.platform): string => platform === 'win32' ? 'Shift+Ctrl+←/→' : '⇧⌘/⌃←/→'

export const PAGE_UP_KEY_LABEL = pageUpKeyLabel()
export const PAGE_DOWN_KEY_LABEL = pageDownKeyLabel()
export const PAGE_KEY_LABEL = pageKeyLabel()
export const PAGE_KEY_HINT = `${PAGE_KEY_LABEL} page`
export const SHIFT_TAB_KEY_LABEL = shiftTabKeyLabel()
export const PANEL_RESIZE_KEY_LABEL = panelResizeKeyLabel()
