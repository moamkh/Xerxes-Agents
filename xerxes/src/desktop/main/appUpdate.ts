// Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
// Licensed under the Apache License, Version 2.0.
// Windows edition: app updates use only moamkh/Xerxes-Agents Windows ZIP releases.

/** Consent-gated Windows desktop update discovery (Electron-free, port-injected). */

export const RELEASES_REPOSITORY = 'moamkh/Xerxes-Agents'
export const RELEASES_PAGE = `https://github.com/${RELEASES_REPOSITORY}/releases`
export const MAX_WINDOWS_UPDATE_BYTES = 1024 * 1024 * 1024
const MAX_NOTES_CHARS = 12_000

export interface ReleaseAsset { readonly name: string; readonly url: string; readonly size: number; readonly sha256?: string }
export interface AvailableRelease {
  readonly version: string; readonly tag: string; readonly notes: string
  readonly publishedAt?: string; readonly pageUrl: string; readonly asset?: ReleaseAsset
}
export type UpdateCheck =
  | { readonly kind: 'current'; readonly version: string }
  | { readonly kind: 'available'; readonly release: AvailableRelease }

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** Compare dotted numeric versions ("0.6.10" > "0.6.9"); prereleases sort before releases. */
export function compareVersions(left: string, right: string): number {
  const parse = (v: string) => {
    const [core = '', pre] = v.replace(/^v/i, '').split('-', 2)
    return { parts: core.split('.').map(p => Number.parseInt(p, 10) || 0), pre }
  }
  const a = parse(left), b = parse(right)
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (a.pre && !b.pre) return -1
  if (!a.pre && b.pre) return 1
  return (a.pre ?? '').localeCompare(b.pre ?? '')
}

export const installerAssetName = (version: string, platform: string, arch: string): string | undefined =>
  platform === 'win32' && arch === 'x64' ? `Xerxes-Agents-${version}-Windows-x64.zip` : undefined

/** Ask the fork for its latest stable release and whether it is newer than this app. */
export async function checkForAppUpdate(options: {
  readonly currentVersion: string; readonly platform: string; readonly arch: string
  readonly fetch: Fetch; readonly repository?: string; readonly signal?: AbortSignal
}): Promise<UpdateCheck> {
  const repo = options.repository ?? RELEASES_REPOSITORY
  if (repo !== RELEASES_REPOSITORY) throw new Error(`Windows updates are available only from ${RELEASES_REPOSITORY}`)
  if (options.platform !== 'win32') throw new Error('Desktop app updates are available only in the Windows edition')
  const res = await options.fetch(`https://api.github.com/repos/${RELEASES_REPOSITORY}/releases/latest`, {
    redirect: 'error', headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'xerxes-agents-desktop' },
    ...(options.signal ? { signal: options.signal } : {}),
  })
  if (res.status === 404) return { kind: 'current', version: options.currentVersion }
  if (!res.ok) throw new Error(`GitHub answered ${res.status} when checking for an update`)
  const body: unknown = await res.json()
  if (!body || typeof body !== 'object') throw new Error('GitHub returned an unreadable release')
  const rel = body as Record<string, unknown>
  const tag = typeof rel.tag_name === 'string' ? rel.tag_name : '', version = tag.replace(/^v/, '')
  if (!/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) throw new Error(`The latest release has an unexpected tag: ${tag || '(none)'}`)
  if (rel.draft === true || rel.prerelease === true || compareVersions(version, options.currentVersion) <= 0) {
    return { kind: 'current', version: options.currentVersion }
  }
  const wanted = installerAssetName(version, options.platform, options.arch)
  const assets = Array.isArray(rel.assets) ? rel.assets.filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === 'object') : []
  const match = wanted ? assets.find(i => i.name === wanted) : undefined
  const digest = typeof match?.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(match.digest) ? match.digest.slice(7).toLowerCase() : undefined
  if (options.arch === 'x64' && match) {
    const expectedUrl = `https://github.com/${RELEASES_REPOSITORY}/releases/download/${tag}/${wanted}`
    if (match.browser_download_url !== expectedUrl) throw new Error('The Windows installer is not at the trusted moamkh/Xerxes-Agents release URL')
    if (!digest) throw new Error('The Windows installer has no valid GitHub SHA-256 digest')
    if (typeof match.size !== 'number' || !Number.isSafeInteger(match.size) || match.size <= 0 || match.size > MAX_WINDOWS_UPDATE_BYTES) {
      throw new Error('The Windows installer size is missing or exceeds the safety limit')
    }
  }
  const notes = typeof rel.body === 'string' ? rel.body.trim() : ''
  return {
    kind: 'available',
    release: {
      version, tag, notes: notes.length > MAX_NOTES_CHARS ? `${notes.slice(0, MAX_NOTES_CHARS - 1)}…` : notes,
      ...(typeof rel.published_at === 'string' ? { publishedAt: rel.published_at } : {}),
      pageUrl: `${RELEASES_PAGE}/tag/${tag}`,
      ...(match && typeof match.browser_download_url === 'string' && typeof match.size === 'number'
        ? { asset: { name: String(match.name), url: match.browser_download_url, size: match.size, ...(digest ? { sha256: digest } : {}) } } : {}),
    },
  }
}
