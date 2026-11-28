import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GalleryImage } from './GalleryImage'
import { GalleryItemMetadata, galleryMediaName } from './GalleryItemMetadata'
import { GalleryViewer } from './GalleryViewer'
import {
  adjacentGalleryItem, firstGalleryPage, preserveGalleryNavigation, restoreGalleryPosition, toSequencePage,
  type GalleryDirection, type GalleryNavigation, type GallerySequencePage,
} from './galleryNavigation'
import { getGalleryPage, type GalleryAccessIssue, type GalleryFilter, type GalleryMediaSource, type GalleryPage } from './galleryService'
import './gallery.css'

const filters: ReadonlyArray<{ value: GalleryFilter; label: string }> = [
  { value: 'all', label: 'Tudo' },
  { value: 'testimonial', label: 'Depoimentos' },
  { value: 'moment', label: 'Momentos' },
]

type PageView = {
  filter: GalleryFilter
  cursors: (string | null)[]
} & (
  | { kind: 'loading' }
  | { kind: 'ready'; data: GalleryPage }
  | { kind: 'failed'; correlationId: string | null }
)

type SequenceFeedback =
  | { kind: 'idle' | 'loading' }
  | { kind: 'failed'; correlationId: string | null }
  | { kind: 'boundary'; direction: GalleryDirection }

export function EventGallery({ eventId, initialNavigation, permission, serverNow, onSuspend, onAccessIssue }: {
  eventId: string
  initialNavigation: GalleryNavigation | null
  permission: AbortSignal
  serverNow: () => number
  onSuspend: (navigation: GalleryNavigation) => void
  onAccessIssue: (issue: GalleryAccessIssue, filter: GalleryFilter) => void
}) {
  const [initial] = useState(() => initialNavigation ?? firstGalleryPage())
  const [page, setPage] = useState<PageView>({ kind: 'loading', filter: initial.filter, cursors: initial.cursors })
  const [selection, setSelection] = useState(initial.selection)
  const [sequencePage, setSequencePage] = useState<GallerySequencePage | null>(null)
  const [feedback, setFeedback] = useState<SequenceFeedback>({ kind: 'idle' })
  const [itemScope, setItemScope] = useState(() => ({ controller: new AbortController(), revision: 0 }))
  const itemPermission = useMemo(() => AbortSignal.any([permission, itemScope.controller.signal]), [permission, itemScope])
  const visitedPages = useRef(new Map<string | null, GallerySequencePage>())
  const request = useRef<AbortController | null>(null)
  const sequenceRequest = useRef<AbortController | null>(null)
  const positionToRestore = useRef(initial.position)
  const surface = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const resetItemScope = useCallback(() => {
    setItemScope(current => ({ controller: new AbortController(), revision: current.revision + 1 }))
  }, [])

  const loadPage = useCallback(async (filter: GalleryFilter, cursors: (string | null)[]) => {
    request.current?.abort()
    if (permission.aborted) return
    const active = new AbortController()
    request.current = active
    const signal = AbortSignal.any([permission, active.signal])
    const cursor = cursors.at(-1) ?? null
    setPage({ kind: 'loading', filter, cursors })
    const result = await getGalleryPage(eventId, filter, cursor, signal)
    if (signal.aborted || result.kind === 'cancelled') return
    if (result.kind === 'access') onAccessIssue(result.issue, filter)
    else {
      if (result.kind === 'ready') visitedPages.current.set(cursor, toSequencePage(result.data))
      setPage({ ...result, filter, cursors })
    }
  }, [eventId, onAccessIssue, permission])

  useEffect(() => {
    if (!request.current) void loadPage(initial.filter, initial.cursors)
    return () => {
      request.current?.abort()
      request.current = null
      sequenceRequest.current?.abort()
      sequenceRequest.current = null
      visitedPages.current.clear()
    }
  }, [initial, loadPage])

  useLayoutEffect(() => {
    function suspend() {
      visitedPages.current.clear()
      if (permission.reason !== preserveGalleryNavigation) return
      const active = document.activeElement
      const focusId = active && surface.current?.contains(active) ? active.id || null : null
      onSuspend({ filter: page.filter, cursors: page.cursors, selection,
        position: positionToRestore.current ?? { focusId, scrollTop: window.scrollY } })
    }

    permission.addEventListener('abort', suspend)
    return () => permission.removeEventListener('abort', suspend)
  }, [onSuspend, page.cursors, page.filter, permission, selection])

  useLayoutEffect(() => {
    if (selection !== null || page.kind !== 'ready' || !positionToRestore.current) return
    restoreGalleryPosition(positionToRestore.current, heading.current)
    positionToRestore.current = null
  }, [selection, page.kind])

  const reportDetailIssue = useCallback((issue: GalleryAccessIssue) => {
    onAccessIssue(issue, page.filter)
  }, [onAccessIssue, page.filter])

  const loadSequencePage = useCallback(async (
    cursors: (string | null)[],
    onPage: (data: GallerySequencePage) => void,
    onSettled?: () => void,
  ) => {
    if (permission.aborted || sequenceRequest.current) return
    const active = new AbortController()
    sequenceRequest.current = active
    const signal = AbortSignal.any([permission, active.signal])
    const cursor = cursors.at(-1) ?? null
    setFeedback({ kind: 'loading' })
    const result = await getGalleryPage(eventId, page.filter, cursor, signal)
    if (sequenceRequest.current === active) sequenceRequest.current = null
    if (signal.aborted || result.kind === 'cancelled') return
    onSettled?.()
    if (result.kind === 'access') reportDetailIssue(result.issue)
    else if (result.kind === 'failed') setFeedback(result)
    else {
      const sequence = toSequencePage(result.data)
      visitedPages.current.set(cursor, sequence)
      setFeedback({ kind: 'idle' })
      onPage(sequence)
    }
  }, [eventId, page.filter, permission, reportDetailIssue])

  useEffect(() => {
    if (!selection || sequencePage || page.kind !== 'ready') return
    if (selection.cursors.at(-1) === page.cursors.at(-1)) {
      setSequencePage(toSequencePage(page.data))
    } else {
      void loadSequencePage(selection.cursors, setSequencePage)
    }
  }, [loadSequencePage, page, selection, sequencePage])

  function showItem(itemId: string) {
    if (page.kind !== 'ready' || permission.aborted) return
    setSequencePage(toSequencePage(page.data))
    setSelection({ itemId, cursors: page.cursors,
      returnPosition: { focusId: 'gallery-item-' + itemId, scrollTop: window.scrollY } })
  }

  function back() {
    sequenceRequest.current?.abort()
    sequenceRequest.current = null
    itemScope.controller.abort()
    resetItemScope()
    positionToRestore.current = selection?.returnPosition ?? null
    setSelection(null)
    setSequencePage(null)
    setFeedback({ kind: 'idle' })
  }

  function changeFilter(filter: GalleryFilter) {
    if (filter === page.filter) return
    visitedPages.current.clear()
    positionToRestore.current = null
    void loadPage(filter, [null])
  }

  function step(direction: GalleryDirection) {
    if (!selection || !sequencePage || sequenceRequest.current || permission.aborted) return
    const currentIndex = sequencePage.itemIds.indexOf(selection.itemId)
    if (currentIndex === -1) return
    const next = direction === 'next'
    const withinPage = sequencePage.itemIds[currentIndex + (next ? 1 : -1)]
    if (withinPage !== undefined) {
      itemScope.controller.abort()
      resetItemScope()
      setFeedback({ kind: 'idle' })
      setSelection({ ...selection, itemId: withinPage })
      return
    }

    const cursor = sequencePage.nextCursor
    if (next ? cursor === null : selection.cursors.length < 2) return
    const cursors = next && cursor !== null ? [...selection.cursors, cursor] : selection.cursors.slice(0, -1)
    const currentSelection = selection
    const currentPage = sequencePage
    function selectFrom(data: GallerySequencePage) {
      const itemId = adjacentGalleryItem(currentPage, data, direction)
      if (itemId === undefined) {
        setFeedback({ kind: 'boundary', direction })
      } else {
        setFeedback({ kind: 'idle' })
        setSequencePage(data)
        setSelection({ ...currentSelection, itemId, cursors })
      }
    }

    itemScope.controller.abort()
    const previous = next ? undefined : visitedPages.current.get(cursors.at(-1) ?? null)
    if (previous) {
      resetItemScope()
      selectFrom(previous)
    } else {
      void loadSequencePage(cursors, selectFrom, resetItemScope)
    }
  }

  function navigatePage(cursors: (string | null)[]) {
    heading.current?.focus()
    void loadPage(page.filter, cursors)
  }

  function removeThumbnail(itemId: string, source: GalleryMediaSource) {
    setPage(current => {
      if (current.kind !== 'ready') return current
      const items = current.data.items.map(item =>
        item.id === itemId && item.thumbnail === source ? { ...item, thumbnail: null } : item)
      return { ...current, data: { ...current.data, items } }
    })
  }

  if (selection !== null && page.kind === 'ready') {
    const currentIndex = sequencePage?.itemIds.indexOf(selection.itemId) ?? -1
    const hasPrevious = currentIndex >= 0 && (currentIndex > 0 || selection.cursors.length > 1)
    const hasNext = sequencePage !== null && currentIndex >= 0
      && (currentIndex < sequencePage.itemIds.length - 1 || sequencePage.nextCursor !== null)
    return (
      <GalleryViewer key={eventId + '/' + selection.itemId} eventId={eventId} itemId={selection.itemId}
        permission={itemPermission} revision={itemScope.revision} serverNow={serverNow}
        surface={surface} positionToRestore={positionToRestore} onBack={back} onAccessIssue={reportDetailIssue}>
        <nav className="gallery-controls" aria-label="Sequência de lembranças" aria-busy={feedback.kind === 'loading'}>
          <button id="gallery-previous-item" type="button" className="gallery-secondary"
            disabled={!hasPrevious || (feedback.kind === 'boundary' && feedback.direction === 'previous')}
            aria-disabled={feedback.kind === 'loading' || undefined} onClick={() => step('previous')}>Anterior</button>
          <button id="gallery-next-item" type="button"
            disabled={!hasNext || (feedback.kind === 'boundary' && feedback.direction === 'next')}
            aria-disabled={feedback.kind === 'loading' || undefined} onClick={() => step('next')}>Próximo</button>
        </nav>
        {feedback.kind === 'loading' && <p role="status">Consultando a sequência…</p>}
        {feedback.kind === 'boundary' && <p role="status">Nenhuma lembrança nessa direção.</p>}
        {feedback.kind === 'failed' && (
          <>
            <p role="alert">Não foi possível consultar a sequência. Tente novamente.</p>
            {feedback.correlationId && <p>Código para suporte: {feedback.correlationId}</p>}
            {!sequencePage && (
              <button type="button" onClick={() => void loadSequencePage(selection.cursors, setSequencePage)}>
                Atualizar sequência
              </button>
            )}
          </>
        )}
      </GalleryViewer>
    )
  }

  const nextCursor = page.kind === 'ready' ? page.data.nextCursor : null
  const hasPrevious = page.cursors.length > 1
  const missingThumbnails = page.kind === 'ready' && page.data.items.some(item =>
    item.mediaType === 'photo' && item.state === 'available' && item.thumbnail === null)
  return (
    <section ref={surface} aria-label="Galeria de lembranças" className="event-gallery">
      <h2 id="gallery-title" ref={heading} tabIndex={-1}>Galeria de lembranças</h2>
      <div role="group" aria-label="Filtrar lembranças" className="gallery-controls">
        {filters.map(filter => (
          <button key={filter.value} id={'gallery-filter-' + filter.value} type="button" className="gallery-secondary"
            aria-pressed={page.filter === filter.value} onClick={() => changeFilter(filter.value)}>
            {filter.label}
          </button>
        ))}
      </div>
      <div aria-busy={page.kind === 'loading'}>
        {page.kind === 'loading' && <p role="status">Carregando lembranças…</p>}
        {page.kind === 'failed' && (
          <>
            <p role="alert">Não foi possível carregar as lembranças.</p>
            {page.correlationId && <p>Código para suporte: {page.correlationId}</p>}
            <button type="button" onClick={() => navigatePage(page.cursors)}>Tentar novamente</button>
          </>
        )}
        {page.kind === 'ready' && (page.data.items.length === 0
          ? <p role="status">Nenhuma lembrança neste filtro.</p>
          : (
            <ul className="gallery-grid">
              {page.data.items.map(item => (
                <li className="gallery-item" key={item.id}>
                  <h3>{item.senderName}</h3>
                  <GalleryItemMetadata item={item} />
                  {item.mediaType === 'photo' && item.state === 'available' && (item.thumbnail
                    ? <GalleryImage source={item.thumbnail} permission={permission} serverNow={serverNow} thumbnail alt={'Miniatura da foto de ' + item.senderName}
                        onUnavailable={source => removeThumbnail(item.id, source)} />
                    : <p className="gallery-item-state gallery-thumbnail gallery-thumbnail-placeholder">Miniatura indisponível.</p>)}
                  <button id={'gallery-item-' + item.id} type="button" className="gallery-secondary"
                    aria-label={'Abrir ' + galleryMediaName(item.mediaType) + ' de ' + item.senderName}
                    onClick={() => showItem(item.id)}>Abrir</button>
                </li>
              ))}
            </ul>
          ))}
      </div>
      {missingThumbnails && (
        <button type="button" className="gallery-secondary" onClick={() => navigatePage(page.cursors)}>
          Atualizar miniaturas
        </button>
      )}
      {page.kind !== 'loading' && (hasPrevious || nextCursor !== null) && (
        <nav aria-label="Paginação das lembranças" className="gallery-controls">
          {hasPrevious && <button id="gallery-previous" type="button" className="gallery-secondary"
            onClick={() => navigatePage(page.cursors.slice(0, -1))}>Página anterior</button>}
          {nextCursor !== null && <button id="gallery-next" type="button"
            onClick={() => navigatePage([...page.cursors, nextCursor])}>Próxima página</button>}
        </nav>
      )}
    </section>
  )
}
