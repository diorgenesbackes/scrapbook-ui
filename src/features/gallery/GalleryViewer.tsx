import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { GalleryItemMetadata } from './GalleryItemMetadata'
import { restoreGalleryPosition, type GalleryPosition } from './galleryNavigation'
import { getGalleryItem, type GalleryAccessIssue, type GalleryDetail } from './galleryService'

type DetailView =
  | { kind: 'loading' }
  | { kind: 'ready'; data: GalleryDetail }
  | { kind: 'failed'; correlationId: string | null }

export function GalleryViewer({ eventId, itemId, permission, surface, positionToRestore, onBack, onAccessIssue }: {
  eventId: string
  itemId: string
  permission: AbortSignal
  surface: RefObject<HTMLElement | null>
  positionToRestore: RefObject<GalleryPosition | null>
  onBack: () => void
  onAccessIssue: (issue: GalleryAccessIssue) => void
}) {
  const [view, setView] = useState<DetailView>({ kind: 'loading' })
  const heading = useRef<HTMLHeadingElement>(null)
  const request = useRef<AbortController | null>(null)

  const loadItem = useCallback(async () => {
    request.current?.abort()
    if (permission.aborted) return
    const active = new AbortController()
    request.current = active
    const signal = AbortSignal.any([permission, active.signal])
    setView({ kind: 'loading' })
    const result = await getGalleryItem(eventId, itemId, signal)
    if (signal.aborted || result.kind === 'cancelled') return
    if (result.kind === 'access') onAccessIssue(result.issue)
    else setView(result)
  }, [eventId, itemId, onAccessIssue, permission])

  useEffect(() => {
    void loadItem()
    return () => request.current?.abort()
  }, [loadItem])

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: positionToRestore.current !== null })
  }, [positionToRestore])

  useLayoutEffect(() => {
    if (view.kind === 'loading' || !positionToRestore.current) return
    restoreGalleryPosition(positionToRestore.current, heading.current)
    positionToRestore.current = null
  }, [positionToRestore, view.kind])

  function back() {
    request.current?.abort()
    onBack()
  }

  return (
    <section ref={surface} className="gallery-viewer" aria-label="Visualizar lembrança">
      <h2 id="gallery-viewer-title" ref={heading} tabIndex={-1}>Visualizar lembrança</h2>
      <button id="gallery-back" type="button" className="gallery-secondary" onClick={back}>Voltar à galeria</button>
      <div aria-busy={view.kind === 'loading'}>
        {view.kind === 'loading' && <p role="status">Carregando lembrança…</p>}
        {view.kind === 'failed' && (
          <>
            <p role="alert">Não foi possível carregar a lembrança.</p>
            {view.correlationId && <p>Código para suporte: {view.correlationId}</p>}
            <button type="button" onClick={() => void loadItem()}>Tentar novamente</button>
          </>
        )}
        {view.kind === 'ready' && (
          <article className="gallery-viewer-item">
            <h3>{view.data.senderName}</h3>
            <GalleryItemMetadata item={view.data} />
            {view.data.text !== null && <p className="gallery-viewer-text">{view.data.text}</p>}
          </article>
        )}
      </div>
    </section>
  )
}
