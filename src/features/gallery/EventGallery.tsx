import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GalleryItemMetadata, galleryMediaName } from './GalleryItemMetadata'
import { GalleryViewer } from './GalleryViewer'
import { getGalleryPage, type GalleryAccessIssue, type GalleryFilter, type GalleryPage } from './galleryService'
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

type ReturnPosition = { itemId: string; scrollTop: number }

export function EventGallery({ eventId, initialFilter, permission, onAccessIssue }: {
  eventId: string
  initialFilter: GalleryFilter
  permission: AbortSignal
  onAccessIssue: (issue: GalleryAccessIssue, filter: GalleryFilter) => void
}) {
  const [page, setPage] = useState<PageView>({ kind: 'loading', filter: initialFilter, cursors: [null] })
  const [itemId, setItemId] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const returnPosition = useRef<ReturnPosition | null>(null)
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
    void loadPage(initialFilter, [null])
    return () => request.current?.abort()
  }, [initialFilter, loadPage])

  useLayoutEffect(() => {
    if (itemId !== null || !returnPosition.current) return
    const { itemId: previousItem, scrollTop } = returnPosition.current
    returnPosition.current = null
    document.getElementById('gallery-item-' + previousItem)?.focus({ preventScroll: true })
    if (window.scrollY !== scrollTop) window.scrollTo(0, scrollTop)
  }, [itemId])

  const reportDetailIssue = useCallback((issue: GalleryAccessIssue) => {
    onAccessIssue(issue, page.filter)
  }, [onAccessIssue, page.filter])

  function showItem(selectedItemId: string) {
    returnPosition.current = { itemId: selectedItemId, scrollTop: window.scrollY }
    setItemId(selectedItemId)
  }

  function navigatePage(cursors: (string | null)[]) {
    heading.current?.focus()
    void loadPage(page.filter, cursors)
  }

  if (itemId !== null) {
    return <GalleryViewer eventId={eventId} itemId={itemId} permission={permission}
      onBack={() => setItemId(null)} onAccessIssue={reportDetailIssue} />
  }

  const nextCursor = page.kind === 'ready' ? page.data.nextCursor : null
  const hasPrevious = page.cursors.length > 1
  return (
    <section aria-label="Galeria de lembranças" className="event-gallery">
      <h2 ref={heading} tabIndex={-1}>Galeria de lembranças</h2>
      <div role="group" aria-label="Filtrar lembranças" className="gallery-controls">
        {filters.map(filter => (
          <button key={filter.value} type="button" className="gallery-secondary" aria-pressed={page.filter === filter.value}
            onClick={() => { if (filter.value !== page.filter) void loadPage(filter.value, [null]) }}>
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
                  <button id={'gallery-item-' + item.id} type="button" className="gallery-secondary"
                    aria-label={'Abrir ' + galleryMediaName(item.mediaType) + ' de ' + item.senderName}
                    onClick={() => showItem(item.id)}>Abrir</button>
                </li>
              ))}
            </ul>
          ))}
      </div>
      {page.kind !== 'loading' && (hasPrevious || nextCursor !== null) && (
        <nav aria-label="Paginação das lembranças" className="gallery-controls">
          {hasPrevious && <button type="button" className="gallery-secondary"
            onClick={() => navigatePage(page.cursors.slice(0, -1))}>Página anterior</button>}
          {nextCursor !== null && <button type="button"
            onClick={() => navigatePage([...page.cursors, nextCursor])}>Próxima página</button>}
        </nav>
      )}
    </section>
  )
}
