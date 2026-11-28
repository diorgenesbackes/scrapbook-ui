import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { GalleryImage, type GalleryImageIssue } from './GalleryImage'
import { GalleryPlayback } from './GalleryPlayback'
import { GalleryItemMetadata } from './GalleryItemMetadata'
import { restoreGalleryPosition, type GalleryPosition } from './galleryNavigation'
import { getGalleryItem, grantGalleryImage, type GalleryAccessIssue, type GalleryDetail, type GalleryMediaSource } from './galleryService'

type PhotoView =
  | { kind: 'idle' | 'loading' | 'expired' | 'not-ready' }
  | { kind: 'ready'; source: GalleryMediaSource }
  | { kind: 'failed'; correlationId: string | null }

type DetailView =
  | { kind: 'loading' | 'interrupted' }
  | { kind: 'ready'; data: GalleryDetail; photo: PhotoView }
  | { kind: 'failed'; correlationId: string | null }

export function GalleryViewer({ eventId, itemId, permission, revision, serverNow, surface, positionToRestore, onBack, onAccessIssue, children }: {
  eventId: string
  itemId: string
  permission: AbortSignal
  revision: number
  serverNow: () => number
  surface: RefObject<HTMLElement | null>
  positionToRestore: RefObject<GalleryPosition | null>
  onBack: () => void
  onAccessIssue: (issue: GalleryAccessIssue) => void
  children: ReactNode
}) {
  const [view, setView] = useState<DetailView>({ kind: 'loading' })
  const heading = useRef<HTMLHeadingElement>(null)
  const request = useRef<AbortController | null>(null)
  const initialPermission = useRef(permission)

  const loadItem = useCallback(async (permission: AbortSignal) => {
    request.current?.abort()
    if (permission.aborted) return
    const active = new AbortController()
    request.current = active
    const signal = AbortSignal.any([permission, active.signal])
    setView({ kind: 'loading' })
    async function consultDetail() {
      const result = await getGalleryItem(eventId, itemId, signal)
      if (signal.aborted || result.kind === 'cancelled') return
      if (result.kind === 'ready') return result.data
      if (result.kind === 'access') onAccessIssue(result.issue)
      else setView(result)
    }

    const detail = await consultDetail()
    if (!detail || signal.aborted) return
    if (detail.mediaType !== 'photo' || detail.state !== 'available') {
      setView({ kind: 'ready', data: detail, photo: { kind: 'idle' } })
      return
    }

    setView({ kind: 'ready', data: detail, photo: { kind: 'loading' } })
    const result = await grantGalleryImage(eventId, itemId, signal)
    if (signal.aborted || result.kind === 'cancelled') return
    if (result.kind === 'access') {
      onAccessIssue(result.issue)
    } else if (result.kind === 'not-ready') {
      setView({ kind: 'loading' })
      const updated = await consultDetail()
      if (updated && !signal.aborted) {
        const photo: PhotoView = updated.state === 'available' ? { kind: 'not-ready' } : { kind: 'idle' }
        setView({ kind: 'ready', data: updated, photo })
      }
    } else {
      const photo: PhotoView = result.kind === 'ready' ? { kind: 'ready', source: result.data } : result
      setView({ kind: 'ready', data: detail, photo })
    }
  }, [eventId, itemId, onAccessIssue])

  useEffect(() => {
    void loadItem(initialPermission.current)
    return () => request.current?.abort()
  }, [loadItem])

  useLayoutEffect(() => {
    function discardMedia() {
      setView(current => {
        if (current.kind === 'loading') return { kind: 'interrupted' }
        if (current.kind !== 'ready' || current.photo.kind === 'idle') return current
        return { ...current, photo: { kind: 'idle' } }
      })
    }

    permission.addEventListener('abort', discardMedia)
    return () => permission.removeEventListener('abort', discardMedia)
  }, [permission])

  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: positionToRestore.current !== null })
  }, [positionToRestore])

  useLayoutEffect(() => {
    if (view.kind === 'loading' || !positionToRestore.current) return
    restoreGalleryPosition(positionToRestore.current, heading.current)
    positionToRestore.current = null
  }, [positionToRestore, view.kind])

  function retry() {
    heading.current?.focus()
    void loadItem(permission)
  }

  function removeImage(source: GalleryMediaSource, issue: GalleryImageIssue) {
    setView(current => {
      if (current.kind !== 'ready' || current.photo.kind !== 'ready' || current.photo.source !== source) return current
      const photo: PhotoView = issue === 'expired' ? { kind: 'expired' } : { kind: 'failed', correlationId: null }
      return { ...current, photo }
    })
  }

  function updateDetail(data: GalleryDetail, restoreFocus: boolean) {
    if (restoreFocus) heading.current?.focus()
    setView(current => current.kind === 'ready' ? { ...current, data } : current)
  }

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
        {view.kind === 'interrupted' && !permission.aborted && (
          <button type="button" className="gallery-secondary" onClick={retry}>Consultar novamente</button>
        )}
        {view.kind === 'failed' && (
          <>
            <p role="alert">Não foi possível carregar a lembrança.</p>
            {view.correlationId && <p>Código para suporte: {view.correlationId}</p>}
            <button type="button" onClick={retry}>Tentar novamente</button>
          </>
        )}
        {view.kind === 'ready' && (
          <article className="gallery-viewer-item">
            <h3>{view.data.senderName}</h3>
            <GalleryItemMetadata item={view.data} />
            {view.data.text !== null && <p className="gallery-viewer-text">{view.data.text}</p>}
            {!permission.aborted && (view.data.mediaType === 'audio' || view.data.mediaType === 'video') && (
              view.data.state === 'available' ? (
                <GalleryPlayback key={revision} eventId={eventId} detail={view.data} mediaType={view.data.mediaType}
                  permission={permission} serverNow={serverNow} onAccessIssue={onAccessIssue} onDetailChange={updateDetail} />
              ) : <button type="button" className="gallery-secondary" onClick={retry}>Consultar novamente</button>
            )}
            {!permission.aborted && view.data.mediaType === 'photo' && (
              <div className="gallery-photo-content" aria-busy={view.photo.kind === 'loading'}>
                {view.photo.kind === 'loading' && <p role="status">Carregando foto…</p>}
                {view.photo.kind === 'ready' && (
                  <GalleryImage source={view.photo.source} permission={permission} serverNow={serverNow} alt={'Foto de ' + view.data.senderName}
                    onUnavailable={removeImage} />
                )}
                {view.photo.kind === 'expired' && <p role="alert">A autorização para ver a foto expirou.</p>}
                {view.photo.kind === 'failed' && (
                  <>
                    <p role="alert">Não foi possível carregar a foto.</p>
                    {view.photo.correlationId && <p>Código para suporte: {view.photo.correlationId}</p>}
                  </>
                )}
                {view.photo.kind === 'not-ready' && <p role="status">Mídia temporariamente indisponível.</p>}
                {view.photo.kind !== 'loading' && view.photo.kind !== 'ready' && (
                  <button type="button" className="gallery-secondary" onClick={retry}>Tentar novamente</button>
                )}
              </div>
            )}
          </article>
        )}
      </div>
      {children}
    </section>
  )
}
