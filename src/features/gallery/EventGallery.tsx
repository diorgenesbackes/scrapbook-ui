import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GalleryImage } from './GalleryImage'
import { GalleryItemMetadata, galleryMediaName } from './GalleryItemMetadata'
import { GalleryViewer } from './GalleryViewer'
import { firstGalleryPage, restoreGalleryPosition, type GalleryNavigation, type GallerySelection } from './galleryNavigation'
import { getGalleryPage, type GalleryAccessIssue, type GalleryFilter, type GalleryImageSource, type GalleryPage } from './galleryService'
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
  const [itemId, setItemId] = useState(initial.selection?.itemId ?? null)
  const request = useRef<AbortController | null>(null)
  const selection = useRef<GallerySelection | null>(initial.selection)
  const positionToRestore = useRef(initial.position)
  const surface = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const loadPage = useCallback(async (filter: GalleryFilter, cursors: (string | null)[]) => {
    request.current?.abort()
    if (permission.aborted) return
    const active = new AbortController()
    request.current = active
    const signal = AbortSignal.any([permission, active.signal])
    setPage({ kind: 'loading', filter, cursors })
    const result = await getGalleryPage(eventId, filter, cursors.at(-1) ?? null, signal)
    if (signal.aborted || result.kind === 'cancelled') return
    if (result.kind === 'access') onAccessIssue(result.issue, filter)
    else setPage({ ...result, filter, cursors })
  }, [eventId, onAccessIssue, permission])

  useEffect(() => {
    if (!request.current) void loadPage(initial.filter, initial.cursors)
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [initial, loadPage])

  useLayoutEffect(() => {
    function suspend() {
      const active = document.activeElement
      const focusId = active && surface.current?.contains(active) ? active.id || null : null
      onSuspend({ filter: page.filter, cursors: page.cursors, selection: selection.current,
        position: positionToRestore.current ?? { focusId, scrollTop: window.scrollY } })
    }

    permission.addEventListener('abort', suspend)
    return () => permission.removeEventListener('abort', suspend)
  }, [onSuspend, page.cursors, page.filter, permission])

  useLayoutEffect(() => {
    if (itemId !== null || page.kind !== 'ready' || !positionToRestore.current) return
    restoreGalleryPosition(positionToRestore.current, heading.current)
    positionToRestore.current = null
  }, [itemId, page.kind])

  const reportDetailIssue = useCallback((issue: GalleryAccessIssue) => {
    onAccessIssue(issue, page.filter)
  }, [onAccessIssue, page.filter])

  function showItem(selectedItemId: string) {
    selection.current = { itemId: selectedItemId,
      returnPosition: { focusId: 'gallery-item-' + selectedItemId, scrollTop: window.scrollY } }
    setItemId(selectedItemId)
  }

  function back() {
    positionToRestore.current = selection.current?.returnPosition ?? null
    selection.current = null
    setItemId(null)
  }

  function changeFilter(filter: GalleryFilter) {
    if (filter === page.filter) return
    positionToRestore.current = null
    selection.current = null
    setItemId(null)
    void loadPage(filter, [null])
  }

  function navigatePage(cursors: (string | null)[]) {
    heading.current?.focus()
    void loadPage(page.filter, cursors)
  }

  function removeThumbnail(itemId: string, source: GalleryImageSource) {
    setPage(current => {
      if (current.kind !== 'ready') return current
      const items = current.data.items.map(item =>
        item.id === itemId && item.thumbnail === source ? { ...item, thumbnail: null } : item)
      return { ...current, data: { ...current.data, items } }
    })
  }

  if (itemId !== null && page.kind === 'ready') {
    return <GalleryViewer eventId={eventId} itemId={itemId} permission={permission} serverNow={serverNow} surface={surface}
      positionToRestore={positionToRestore} onBack={back} onAccessIssue={reportDetailIssue} />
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
