import { useCallback, useState } from 'react'
import { EventGallery } from '../gallery/EventGallery'
import { firstGalleryPage, type GalleryNavigation } from '../gallery/galleryNavigation'
import type { GalleryAccessIssue, GalleryFilter } from '../gallery/galleryService'
import { showCivil } from '../../utils/showCivil'
import { useEventOpeningStatus } from './useEventOpeningStatus'
import './events.css'

type GalleryRecovery = {
  verification: number
  issue: 'locked' | 'not-found'
}

function plural(count: number, unit: string) {
  return count + ' ' + unit + (count === 1 ? '' : 's')
}

function countdown(milliseconds: number) {
  const minutes = Math.ceil(milliseconds / 60_000)
  return [
    plural(Math.floor(minutes / 1440), 'dia'),
    plural(Math.floor(minutes / 60) % 24, 'hora'),
    plural(minutes % 60, 'minuto'),
  ].join(', ')
}

export function EventMemoriesPage({ eventId }: { eventId: string }) {
  const [navigation, setNavigation] = useState<GalleryNavigation | null>(null)
  const clearNavigation = useCallback(() => setNavigation(null), [])
  const { view, verification, retry, expire } = useEventOpeningStatus(eventId, clearNavigation)
  const [recovery, setRecovery] = useState<GalleryRecovery | null>(null)
  const currentRecovery = recovery?.verification === verification ? recovery : null

  const handleAccessIssue = useCallback((issue: GalleryAccessIssue, filter: GalleryFilter) => {
    if (issue === 'expired') {
      expire()
      return
    }
    const newVerification = retry()
    if (issue === 'invalid-cursor') {
      setNavigation(firstGalleryPage(filter))
    } else {
      clearNavigation()
      if (newVerification !== undefined) setRecovery({ verification: newVerification, issue })
    }
  }, [clearNavigation, expire, retry])

  return (
    <main id="conteudo" className="main event-page" tabIndex={-1}>
      {view.kind === 'expired' || view.kind === 'not-found'
        ? <a href="/meus-eventos">Voltar a Meus eventos</a>
        : <a href={'/meus-eventos/' + eventId}>Voltar ao evento</a>}
      <h1>Lembranças</h1>
      {view.kind === 'open' ? (
        currentRecovery ? (
          <section aria-label="Acesso às lembranças">
            <p role="alert">{currentRecovery.issue === 'not-found' ? 'Lembrança indisponível.' : 'Não foi possível consultar as lembranças.'}</p>
            <button type="button" onClick={retry}>Tentar novamente</button>
          </section>
        ) : (
          <EventGallery key={verification} eventId={eventId} initialNavigation={navigation}
            permission={view.permission} serverNow={view.serverNow} onSuspend={setNavigation} onAccessIssue={handleAccessIssue} />
        )
      ) : (
        <section aria-label="Abertura das lembranças" aria-busy={view.kind === 'loading'}>
          {view.kind === 'loading' && <p role="status">Verificando a abertura…</p>}
          {view.kind === 'closed' && (
            <>
              <h2>Lembranças guardadas</h2>
              <p>Abertura em <time dateTime={view.opensOn}>{showCivil(view.opensOn)}</time> à meia-noite de Brasília.</p>
              <p role="timer" aria-label="Tempo até a abertura">{countdown(view.remaining)}</p>
            </>
          )}
          {view.kind === 'expired' && <p role="alert">Sua sessão terminou. Entre novamente.</p>}
          {view.kind === 'not-found' && <p role="alert">Evento indisponível para esta conta.</p>}
          {view.kind === 'failed' && (
            <>
              <p role="alert">Não foi possível consultar a abertura.</p>
              <button type="button" onClick={retry}>Tentar novamente</button>
            </>
          )}
        </section>
      )}
    </main>
  )
}
