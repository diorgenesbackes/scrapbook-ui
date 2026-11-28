import type { GalleryFilter, GalleryPage } from './galleryService'

export const preserveGalleryNavigation = Symbol('preserve gallery navigation')

export type GalleryPosition = { focusId: string | null; scrollTop: number }
export type GallerySelection = { itemId: string; cursors: (string | null)[]; returnPosition: GalleryPosition }
export type GallerySequencePage = { itemIds: string[]; nextCursor: string | null }
export type GalleryDirection = 'previous' | 'next'
export type GalleryNavigation = {
  filter: GalleryFilter
  cursors: (string | null)[]
  selection: GallerySelection | null
  position: GalleryPosition | null
}

export function firstGalleryPage(filter: GalleryFilter = 'all'): GalleryNavigation {
  return { filter, cursors: [null], selection: null, position: null }
}

export function restoreGalleryPosition(position: GalleryPosition, fallback: HTMLElement | null) {
  const target = position.focusId ? document.getElementById(position.focusId) : null
  const focus = target ?? fallback
  focus?.focus({ preventScroll: true })
  if (window.scrollY !== position.scrollTop) window.scrollTo(0, position.scrollTop)
}

export function toSequencePage(page: GalleryPage): GallerySequencePage {
  return { itemIds: page.items.map(item => item.id), nextCursor: page.nextCursor }
}

export function adjacentGalleryItem(current: GallerySequencePage, adjacent: GallerySequencePage, direction: GalleryDirection) {
  const boundary = direction === 'next' ? current.itemIds.at(-1) : current.itemIds[0]
  const boundaryIndex = boundary === undefined ? -1 : adjacent.itemIds.indexOf(boundary)
  if (boundaryIndex !== -1) {
    return adjacent.itemIds[boundaryIndex + (direction === 'next' ? 1 : -1)]
  }

  const candidates = adjacent.itemIds.filter(id => !current.itemIds.includes(id))
  return direction === 'next' ? candidates[0] : candidates.at(-1)
}
