import { getJson } from '../../lib/httpClient'

export type GalleryCategory = 'testimonial' | 'moment'
export type GalleryFilter = 'all' | GalleryCategory
export type GalleryMediaType = 'text' | 'photo' | 'audio' | 'video'
export type GalleryItem = {
  id: string
  category: GalleryCategory
  mediaType: GalleryMediaType
  receivedAt: string
  senderName: string
  caption: string | null
  state: 'available' | 'processing' | 'unavailable'
}
export type GalleryPage = { items: GalleryItem[]; nextCursor: string | null }
export type GalleryDetail = GalleryItem & { text: string | null }
export type GalleryAccessIssue = 'expired' | 'locked' | 'not-found' | 'invalid-cursor'

type GalleryResult<T> =
  | { kind: 'ready'; data: T }
  | { kind: 'access'; issue: GalleryAccessIssue }
  | { kind: 'cancelled' }
  | { kind: 'failed'; correlationId: string | null }

type JsonResult = Awaited<ReturnType<typeof getJson>>

const civilPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?$/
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
  return { id, category, mediaType, receivedAt, senderName, caption, state }
}

function parsePage(payload: unknown): GalleryPage | null {
  const page = object(payload)
  if (!page || !Array.isArray(page.items) || page.items.length > 10) return null
  const { nextCursor, hasMore } = page
  if (hasMore === true) {
    if (typeof nextCursor !== 'string' || nextCursor.length === 0 || nextCursor.length > 512) return null
  } else if (hasMore !== false || nextCursor !== null) return null

  const items: GalleryItem[] = []
  for (const value of page.items) {
    const item = parseItem(object(value))
    if (!item) return null
    items.push(item)
  }
  return { items, nextCursor }
}

function parseDetail(payload: unknown, itemId: string): GalleryDetail | null {
  const value = object(payload)
  const item = parseItem(value)
  if (!value || !item || item.id !== itemId) return null
  const { text } = value
  if (item.mediaType === 'text' && typeof text === 'string') return { ...item, text }
  if (item.mediaType !== 'text' && text === null) return { ...item, text }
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

export async function getGalleryItem(eventId: string, itemId: string, signal: AbortSignal): Promise<GalleryResult<GalleryDetail>> {
  const response = await getJson(galleryPath(eventId) + '/' + encodeURIComponent(itemId), signal)
  const data = response.kind === 'ok' ? parseDetail(response.payload, itemId) : null
  return data ? { kind: 'ready', data } : failure(response)
}
