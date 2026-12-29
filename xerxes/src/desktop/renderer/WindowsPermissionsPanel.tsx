// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.

import { useState, type ReactElement } from 'react'
import { SettingsRow, SettingsSection } from './panelPrimitives.js'

export function WindowsPermissionsCard(): ReactElement {
  const [error, setError] = useState('')
  const bridge = typeof window === 'undefined' ? undefined : window.xerxes
  const openSettings = (open: (() => Promise<boolean>) | undefined): void => {
    if (!open) return
    setError('')
    void open().then(opened => {
      if (!opened) setError('Windows Settings could not be opened. Open Settings manually to review microphone and notification access.')
    }).catch(() => setError('Windows Settings could not be opened. Open Settings manually to review microphone and notification access.'))
  }
  return <>
    <h2 className="modal__title">Windows permissions</h2>
    <p className="modal__sub">Review microphone and notification access in Windows Settings.</p>
    <SettingsSection title="Privacy & notifications">
      <div className="rowlist settings-group">
        <SettingsRow title="Microphone privacy" subtitle="Manage microphone access for Xerxes Agents under Privacy & security → Microphone in Windows Settings."
          control={<button type="button" className="btn btn--ghost" disabled={!bridge?.openMicrophoneSettings} onClick={() => openSettings(bridge?.openMicrophoneSettings)}>Open microphone settings</button>} />
        <SettingsRow title="Notifications" subtitle="Manage notifications, banners and sounds for Xerxes Agents under System → Notifications in Windows Settings."
          control={<button type="button" className="btn btn--ghost" disabled={!bridge?.openNotificationSettings} onClick={() => openSettings(bridge?.openNotificationSettings)}>Open notification settings</button>} />
      </div>
    </SettingsSection>
    {error && <p role="alert" className="studio-error">{error}</p>}
  </>
}
