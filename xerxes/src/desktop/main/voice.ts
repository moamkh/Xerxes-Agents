// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Modified for the Windows edition.

import { OpenAiCompatibleTranscriptionPort, type TranscriptionPort } from '../../tools/transcription.js'
import type { LocalSpeech } from './localSpeech.js'
import type { WindowsSpeech } from './windowsSpeech.js'

type Environment = Readonly<Record<string, string | undefined>>
export const MAX_DICTATION_BYTES = 8 * 1024 * 1024

export function dictationPort(env: Environment): TranscriptionPort {
  const apiKey = env.XERXES_DICTATION_API_KEY, baseUrl = env.XERXES_DICTATION_BASE_URL
  if (!apiKey || !baseUrl) {
    throw new Error('Configure XERXES_DICTATION_BASE_URL and XERXES_DICTATION_API_KEY for a transcription provider, then relaunch. Dictation does not use your chat model credentials.')
  }
  return new OpenAiCompatibleTranscriptionPort({ apiKey, baseUrl, defaultModel: env.XERXES_DICTATION_MODEL || 'whisper-1' })
}

export async function transcribeDictation(value: unknown, port: TranscriptionPort, signal: AbortSignal): Promise<string> {
  if (!value || typeof value !== 'object') throw new Error('Invalid recording')
  const row = value as Record<string, unknown>
  if (!(row.bytes instanceof Uint8Array) || !row.bytes.length || row.bytes.length > MAX_DICTATION_BYTES) throw new Error('Recording must contain 1 byte to 8 MiB')
  if (typeof row.mediaType !== 'string' || !/^audio\/(webm|ogg|mp4)(;codecs=[a-z0-9.-]+)?$/.test(row.mediaType)) throw new Error('Unsupported recording format')
  const ext = row.mediaType.split('/')[1]!.split(';')[0]
  return (await port.transcribe({
    audio: { bytes: row.bytes, mediaType: row.mediaType, filename: `dictation.${ext}` },
    ...(row.language ? { language: dictationLanguage(row.language).split('-')[0]! } : {}),
  }, signal)).text
}

export function dictationLanguage(value: unknown): string {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(value)) throw new Error('Invalid dictation language')
  return value
}

export function voiceOptions(env: Environment) {
  let host = ''
  if (env.XERXES_DICTATION_BASE_URL && env.XERXES_DICTATION_API_KEY) {
    try { host = new URL(env.XERXES_DICTATION_BASE_URL).hostname } catch {}
  }
  return { host, model: host ? env.XERXES_DICTATION_MODEL || 'whisper-1' : '' }
}

function microphonePcm(row: Record<string, unknown>): Uint8Array {
  if (row.mediaType !== 'audio/pcm' || !(row.bytes instanceof Uint8Array) || !row.bytes.length
    || row.bytes.length % 2 !== 0 || row.bytes.length > 16000 * 2 * 301) {
    throw new Error('Invalid microphone audio. Record up to five minutes.')
  }
  return row.bytes
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(new Error('Dictation stopped.'))
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export async function desktopDictation(
  action: 'check' | 'transcribe', value: unknown, signal: AbortSignal,
  env: Environment,
  parakeet: Pick<LocalSpeech, 'warm' | 'transcribe'> | null = null,
  windows: Pick<WindowsSpeech, 'check' | 'transcribe'> | null = null,
): Promise<string | boolean> {
  if (!value || typeof value !== 'object') throw new Error('Invalid dictation request')
  const row = value as Record<string, unknown>, language = dictationLanguage(row.language)
  if (row.engine === 'parakeet') {
    if (!parakeet) throw new Error('This build does not include the Parakeet speech engine.')
    if (action === 'check') { await untilAborted(parakeet.warm(), signal); return true }
    return untilAborted(parakeet.transcribe(microphonePcm(row)), signal)
  }
  if (row.engine === 'windows') {
    if (!windows) throw new Error('Windows Speech requires Windows and an installed speech recognition language. Install one in Settings → Time & language → Speech, then relaunch Xerxes.')
    if (action === 'check') return windows.check(language, signal)
    return windows.transcribe(microphonePcm(row), language, signal)
  }
  if (row.engine !== 'provider') throw new Error('Choose Windows Speech, Parakeet, or a configured transcription provider in Settings → Voice.')
  const port = dictationPort(env)
  return action === 'check' ? true : transcribeDictation(value, port, signal)
}
