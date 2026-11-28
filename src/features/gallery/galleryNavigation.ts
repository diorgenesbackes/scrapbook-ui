import type { GalleryFilter } from './galleryService'

export type GalleryPosition = { focusId: string | null; scrollTop: number }
export type GallerySelection = { itemId: string; returnPosition: GalleryPosition }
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
