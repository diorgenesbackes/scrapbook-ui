import { environment } from '../../config/environment'
import { getJson, postJson } from '../../lib/httpClient'

export type GalleryCategory = 'testimonial' | 'moment'
export type GalleryFilter = 'all' | GalleryCategory
export type GalleryPlaybackType = 'audio' | 'video'
export type GalleryMediaType = 'text' | 'photo' | GalleryPlaybackType
export type GalleryItem = {
  id: string
  category: GalleryCategory
  mediaType: GalleryMediaType
  receivedAt: string
  senderName: string
  caption: string | null
  state: 'available' | 'processing' | 'unavailable'
}
export type GalleryMediaSource = { url: string; expiresAt: number }
type GalleryPageItem = GalleryItem & { thumbnail: GalleryMediaSource | null }
export type GalleryPage = { items: GalleryPageItem[]; nextCursor: string | null }
export type GalleryDetail = GalleryItem & { text: string | null; durationSeconds: number | null }
export type GalleryAccessIssue = 'expired' | 'locked' | 'not-found' | 'invalid-cursor'

type GalleryResult<T> =
  | { kind: 'ready'; data: T }
  | { kind: 'access'; issue: GalleryAccessIssue }
  | { kind: 'cancelled' }
  | { kind: 'failed'; correlationId: string | null }

type GalleryMediaResult = GalleryResult<GalleryMediaSource> | { kind: 'not-ready' }
type JsonResult = Awaited<ReturnType<typeof getJson>>

const civilPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?$/
const mediaExpiryPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?(Z|\+00:00)$/
const correlationPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function parseItem(item: Record<string, unknown> | null): GalleryItem | null {
  if (!item) return null
  const { id, recordId, category, mediaType, receivedAt, senderName, caption, state } = item
  if (typeof id !== 'string' || !/^(text|file)-[1-9][0-9]*$/.test(id)
      || typeof recordId !== 'string' || !/^[1-9][0-9]*$/.test(recordId)
      || (category !== 'testimonial' && category !== 'moment')
      || (mediaType !== 'text' && mediaType !== 'photo' && mediaType !== 'audio' && mediaType !== 'video')
      || typeof receivedAt !== 'string' || !civilPattern.test(receivedAt) || !Number.isFinite(Date.parse(receivedAt + 'Z'))
      || typeof senderName !== 'string' || (caption !== null && typeof caption !== 'string')
      || (state !== 'available' && state !== 'processing' && state !== 'unavailable')) return null
  if (!id.startsWith(mediaType === 'text' ? 'text-' : 'file-')) return null
  return { id, category, mediaType, receivedAt, senderName, caption, state }
}

function parseMediaSource(payload: unknown): GalleryMediaSource | null {
  const value = object(payload)
  const origin = environment.galleryMediaOrigin
  if (!origin || typeof value?.url !== 'string' || !value.url.startsWith(origin + '/')
      || typeof value.expiresAt !== 'string' || !mediaExpiryPattern.test(value.expiresAt)) return null
  const expiresAt = Date.parse(value.expiresAt)
  if (!Number.isFinite(expiresAt) || /[\s\\#]/.test(value.url)) return null
  try {
    const url = new URL(value.url)
    return url.origin === origin && url.search ? { url: value.url, expiresAt } : null
  } catch {
    return null
  }
}

function parsePage(payload: unknown): GalleryPage | null {
  const page = object(payload)
  if (!page || !Array.isArray(page.items) || page.items.length > 10) return null
  const { nextCursor, hasMore } = page
  if (hasMore === true) {
    if (typeof nextCursor !== 'string' || nextCursor.length === 0 || nextCursor.length > 512) return null
  } else if (hasMore !== false || nextCursor !== null) return null

  const items: GalleryPageItem[] = []
  for (const value of page.items) {
    const entry = object(value)
    const item = parseItem(entry)
    if (!item) return null
    const thumbnail = item.mediaType === 'photo' && item.state === 'available' ? parseMediaSource(entry?.thumbnail) : null
    items.push({ ...item, thumbnail })
  }
  return { items, nextCursor }
}

function parseDetail(payload: unknown, itemId: string): GalleryDetail | null {
  const value = object(payload)
  const item = parseItem(value)
  if (!value || !item || item.id !== itemId) return null
  const { text, durationSeconds } = value
  if (item.mediaType === 'text' && typeof text === 'string') return { ...item, text, durationSeconds: null }
  if (item.mediaType === 'photo' && text === null) return { ...item, text, durationSeconds: null }
  if ((item.mediaType === 'audio' || item.mediaType === 'video') && text === null
      && (durationSeconds === null || (typeof durationSeconds === 'number'
        && Number.isFinite(durationSeconds) && durationSeconds >= 0))) return { ...item, text, durationSeconds }
  return null
}

function failure(response: JsonResult, cursor: string | null = null): GalleryResult<never> {
  if (response.kind === 'cancelled') return { kind: 'cancelled' }
  const problem = response.kind === 'http' ? object(response.payload) : null
  if (response.kind === 'http') {
    if (response.status === 401) return { kind: 'access', issue: 'expired' }
    if (response.status === 403 && problem?.code === 'EVENT_CONTENT_LOCKED') return { kind: 'access', issue: 'locked' }
    if (response.status === 404) return { kind: 'access', issue: 'not-found' }
    if (response.status === 400 && cursor !== null) return { kind: 'access', issue: 'invalid-cursor' }
  }
  const id = problem?.correlationId
  return { kind: 'failed', correlationId: typeof id === 'string' && correlationPattern.test(id) ? id : null }
}

function galleryPath(eventId: string) {
  return '/api/v1/events/' + encodeURIComponent(eventId) + '/gallery'
}

export async function getGalleryPage(eventId: string, filter: GalleryFilter, cursor: string | null, signal: AbortSignal): Promise<GalleryResult<GalleryPage>> {
  const query = new URLSearchParams({ filter })
  if (cursor !== null) query.set('cursor', cursor)
  const response = await getJson(galleryPath(eventId) + '?' + query, signal)
  const data = response.kind === 'ok' ? parsePage(response.payload) : null
  return data ? { kind: 'ready', data } : failure(response, cursor)
}

function itemPath(eventId: string, itemId: string) {
  return galleryPath(eventId) + '/' + encodeURIComponent(itemId)
}

export async function getGalleryItem(eventId: string, itemId: string, signal: AbortSignal): Promise<GalleryResult<GalleryDetail>> {
  const response = await getJson(itemPath(eventId, itemId), signal)
  const data = response.kind === 'ok' ? parseDetail(response.payload, itemId) : null
  return data ? { kind: 'ready', data } : failure(response)
}

export function grantGalleryImage(eventId: string, itemId: string, signal: AbortSignal) {
  return grantGalleryMedia(eventId, itemId, 'image', 'image/jpeg', signal)
}

export function grantGalleryPlayback(eventId: string, itemId: string, mediaType: GalleryPlaybackType, signal: AbortSignal) {
  return grantGalleryMedia(eventId, itemId, 'playback', mediaType + '/mp4', signal)
}

async function grantGalleryMedia(eventId: string, itemId: string, variant: 'image' | 'playback', contentType: string, signal: AbortSignal): Promise<GalleryMediaResult> {
  const response = await postJson(itemPath(eventId, itemId) + '/media-access', { variant }, undefined, signal)
  if (response.kind === 'ok' && object(response.payload)?.contentType === contentType) {
    const data = parseMediaSource(response.payload)
    if (data) return { kind: 'ready', data }
  }
  if (response.kind === 'http' && response.status === 409 && object(response.payload)?.code === 'GALLERY_MEDIA_NOT_READY') {
    return { kind: 'not-ready' }
  }
  return failure(response)
}
