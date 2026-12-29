// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import type { SpeechPipe } from './localSpeech.js'

/** NDJSON phrase accumulator; volatile text stays uncommitted on EOF. */
export class SpeechPhrases {
  private stable = ''
  private volatile = ''
  private buffer = ''
  private changed = false

  push(chunk: string): void {
    this.buffer += chunk
    if (this.buffer.length > 256 * 1024) throw new Error('Invalid speech response')
    for (let end; (end = this.buffer.indexOf('\n')) >= 0;) {
      const row = JSON.parse(this.buffer.slice(0, end)) as { text?: unknown; final?: unknown }
      this.buffer = this.buffer.slice(end + 1)
      if (!row || typeof row.text !== 'string' || typeof row.final !== 'boolean' || row.text.length + this.stable.length > 128 * 1024) {
        throw new Error('Invalid speech phrase')
      }
      if (row.final) this.stable += row.text
      this.volatile = row.final ? '' : row.text
      this.changed = true
    }
  }

  preview(): string | null {
    if (!this.changed) return null
    this.changed = false
    return (this.stable + this.volatile).trim()
  }

  final(): string {
    if (this.buffer.length) throw new Error('Incomplete speech response')
    return this.stable.trim()
  }
}

/** Scoped to one renderer. Late chunks or cancellation cannot touch a new take. */
export class LiveSpeech {
  private active: { id: string; pipe: SpeechPipe } | undefined
  get busy(): boolean { return Boolean(this.active) }
  cancel(): void { const cur = this.active; this.active = undefined; cur?.pipe.cancel() }

  async handle(action: string, value: unknown, parakeet?: () => SpeechPipe): Promise<string | null> {
    if (!value || typeof value !== 'object') throw new Error('Invalid voice request.')
    const { id, engine, bytes } = value as Record<string, unknown>
    if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new Error('Invalid voice session.')
    if (action === 'stream-start') {
      if (this.active) throw new Error('Already dictating.')
      const pipe = engine === 'parakeet' ? parakeet?.() : undefined
      if (!pipe) throw new Error('Live dictation requires Parakeet. Windows Speech transcribes after recording.')
      this.active = { id, pipe }
      const clear = () => { if (this.active?.pipe === pipe) this.active = undefined }
      void pipe.done.then(clear, clear)
      return null
    }
    if (action === 'stream-cancel') { if (this.active?.id === id) this.cancel(); return null }
    if (this.active?.id !== id) throw new Error('Voice session ended.')
    if (action === 'stream-audio') return this.active.pipe.write(bytes)
    if (action === 'stream-finish') return this.active.pipe.finish()
    throw new Error('Unknown voice action.')
  }
}
