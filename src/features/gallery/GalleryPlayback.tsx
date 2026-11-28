import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import {
  getGalleryItem, grantGalleryPlayback, type GalleryAccessIssue, type GalleryDetail,
  type GalleryMediaSource, type GalleryPlaybackType,
} from './galleryService'

type PlaybackView =
  | { kind: 'idle' | 'requesting' | 'loaded' }
  | { kind: 'failed'; correlationId: string | null }

type PlaybackIntent = { position: number; play: boolean }
type ActivePlayback = {
  source: GalleryMediaSource
  play: boolean
  pendingSeek: number | null
  playRequest: number
}

function clearMedia(element: HTMLMediaElement) {
  if (!element.hasAttribute('src')) return
  element.pause()
  element.removeAttribute('src')
  element.load()
}

function buffered(element: HTMLMediaElement, position: number) {
  const ranges = element.buffered
  for (let index = 0; index < ranges.length; index += 1) {
    if (ranges.start(index) <= position && position < ranges.end(index)) return true
  }
  return false
}

function supportsVolume(element: HTMLMediaElement) {
  const initial = element.volume
  try {
    element.volume = initial === 0.5 ? 0.75 : 0.5
    return element.volume !== initial
  } catch {
    return false
  } finally {
    if (element.volume !== initial) element.volume = initial
  }
}

function formatTime(seconds: number) {
  const total = Math.floor(seconds)
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0')
}

function preventContextMenu(event: MouseEvent<HTMLMediaElement>) {
  event.preventDefault()
}

export function GalleryPlayback({ eventId, detail, mediaType, permission, serverNow, onAccessIssue, onDetailChange }: {
  eventId: string
  detail: GalleryDetail
  mediaType: GalleryPlaybackType
  permission: AbortSignal
  serverNow: () => number
  onAccessIssue: (issue: GalleryAccessIssue) => void
  onDetailChange: (detail: GalleryDetail, restoreFocus: boolean) => void
}) {
  const [view, setView] = useState<PlaybackView>({ kind: 'idle' })
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [mediaDuration, setMediaDuration] = useState<number | null>(null)
  const [volumeAvailable, setVolumeAvailable] = useState(false)
  const [sound, setSound] = useState({ volume: 1, muted: false })
  const element = useRef<HTMLMediaElement | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreTriggerFocus = useRef(false)
  const request = useRef<AbortController | null>(null)
  const playback = useRef<ActivePlayback | null>(null)
  const retryIntent = useRef<PlaybackIntent>({ position: 0, play: true })
  const duration = mediaDuration ?? detail.durationSeconds

  useLayoutEffect(() => {
    const media = element.current
    if (!media || permission.aborted) return
    setVolumeAvailable(supportsVolume(media))

    const stop = () => {
      request.current?.abort()
      request.current = null
      playback.current = null
      clearMedia(media)
    }

    permission.addEventListener('abort', stop)
    return () => {
      permission.removeEventListener('abort', stop)
      stop()
    }
  }, [permission])

  useLayoutEffect(() => {
    if (view.kind !== 'failed' || !restoreTriggerFocus.current) return
    restoreTriggerFocus.current = false
    trigger.current?.focus()
  }, [view.kind])

  function failure(intent: PlaybackIntent, correlationId: string | null = null) {
    if (permission.aborted) return
    restoreTriggerFocus.current = surface.current?.contains(document.activeElement) ?? false
    playback.current = null
    retryIntent.current = intent
    setPlaying(false)
    setView({ kind: 'failed', correlationId })
    if (element.current) clearMedia(element.current)
  }

  function mediaError() {
    const media = element.current
    const active = playback.current
    if (!active || !media) return
    failure({ position: active.pendingSeek ?? media.currentTime, play: active.play })
  }

  async function play(media: HTMLMediaElement, active: ActivePlayback) {
    const playRequest = ++active.playRequest
    active.play = true
    setPlaying(true)
    try {
      await media.play()
    } catch (error) {
      if (permission.aborted || playback.current !== active || active.playRequest !== playRequest) return
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        active.play = false
        setPlaying(false)
        return
      }
      mediaError()
    }
  }

  async function authorize(intent: PlaybackIntent, recheck: boolean) {
    const media = element.current
    if (permission.aborted || !media || request.current || detail.state !== 'available') return
    const active = new AbortController()
    const signal = AbortSignal.any([active.signal, permission])
    request.current = active
    setView({ kind: 'requesting' })

    async function refreshDetail() {
      const result = await getGalleryItem(eventId, detail.id, signal)
      if (signal.aborted || result.kind === 'cancelled') return false
      if (result.kind === 'access') {
        onAccessIssue(result.issue)
        return false
      }
      if (result.kind === 'failed' || result.data.mediaType !== mediaType) {
        failure(intent, result.kind === 'failed' ? result.correlationId : null)
        return false
      }
      const available = result.data.state === 'available'
      onDetailChange(result.data, !available && (surface.current?.contains(document.activeElement) ?? false))
      return available
    }

    try {
      if (recheck && !await refreshDetail()) return
      if (signal.aborted) return
      const result = await grantGalleryPlayback(eventId, detail.id, mediaType, signal)
      if (signal.aborted || result.kind === 'cancelled') return
      if (result.kind === 'access') {
        onAccessIssue(result.issue)
        return
      }
      if (result.kind === 'not-ready' && !await refreshDetail()) return
      if (signal.aborted) return
      if (result.kind !== 'ready' || result.data.expiresAt <= serverNow()) {
        failure(intent, result.kind === 'failed' ? result.correlationId : null)
        return
      }

      const next = { source: result.data, play: intent.play, pendingSeek: null, playRequest: 0 }
      playback.current = next
      media.preload = 'metadata'
      media.src = result.data.url
      setView({ kind: 'loaded' })
      if (intent.position > 0) {
        seekTo(media, next, intent.position)
        if (playback.current !== next) return
      }
      if (intent.play) void play(media, next)
    } finally {
      if (request.current === active) request.current = null
    }
  }

  function togglePlayback() {
    if (permission.aborted || request.current) return
    if (view.kind === 'failed') {
      void authorize(retryIntent.current, true)
      return
    }

    const media = element.current
    const active = playback.current
    if (!media) return
    if (!active) {
      void authorize({ position: 0, play: true }, false)
      return
    }

    if (playing) {
      active.playRequest += 1
      active.play = false
      media.pause()
      setPlaying(false)
      return
    }
    const resumeAt = media.ended ? 0 : media.currentTime
    if (active.source.expiresAt <= serverNow() && !buffered(media, resumeAt)) {
      failure({ position: resumeAt, play: true })
      return
    }
    void play(media, active)
  }

  function seekTo(media: HTMLMediaElement, active: ActivePlayback, seconds: number) {
    active.pendingSeek = seconds
    try {
      media.currentTime = seconds
      setPosition(seconds)
    } catch {
      mediaError()
    }
  }

  function seek(seconds: number) {
    const media = element.current
    const active = playback.current
    if (!media || !active || permission.aborted) return
    if (active.source.expiresAt <= serverNow() && !buffered(media, seconds)) {
      failure({ position: seconds, play: active.play })
      return
    }
    seekTo(media, active, seconds)
  }

  function updatePosition() {
    const media = element.current
    if (!media || !playback.current) return
    if (Number.isFinite(media.duration) && media.duration > 0) setMediaDuration(media.duration)
    if (Number.isFinite(media.currentTime)) setPosition(media.currentTime)
  }

  function updateSound() {
    const media = element.current
    if (media && !permission.aborted) setSound({ volume: media.volume, muted: media.muted })
  }

  function notePause() {
    const media = element.current
    const active = playback.current
    if (!active || !media?.paused || media.error) return
    active.play = false
    active.playRequest += 1
    setPlaying(false)
  }

  function ended() {
    if (!playback.current) return
    playback.current.play = false
    setPlaying(false)
    updatePosition()
  }

  const mediaProps = {
    preload: 'none' as const,
    controlsList: 'nodownload noremoteplayback nofullscreen',
    tabIndex: -1,
    onContextMenu: preventContextMenu,
    onDurationChange: updatePosition,
    onTimeUpdate: updatePosition,
    onSeeked: () => {
      if (playback.current) playback.current.pendingSeek = null
      updatePosition()
    },
    onVolumeChange: updateSound,
    onPause: notePause,
    onEnded: ended,
    onError: mediaError,
  }

  const loaded = view.kind === 'loaded'
  const requesting = view.kind === 'requesting'
  const buttonLabel = view.kind === 'failed' ? 'Tentar novamente' : playing ? 'Pausar' : 'Reproduzir'

  return (
    <div ref={surface} className="gallery-playback" role="group" aria-label={mediaType === 'audio' ? 'Reprodução de áudio' : 'Reprodução de vídeo'}>
      {mediaType === 'video'
        ? <video {...mediaProps} ref={node => { element.current = node }} className="gallery-video"
            playsInline disablePictureInPicture disableRemotePlayback />
        : <audio {...mediaProps} ref={node => { element.current = node }} />}
      {detail.state === 'available' && (
        <>
          <div className="gallery-playback-controls" aria-busy={requesting}>
            <button ref={trigger} type="button" aria-disabled={requesting} onClick={togglePlayback}>{buttonLabel}</button>
            {loaded && (
              <>
                <button type="button" className="gallery-secondary" onClick={() => {
                  const media = element.current
                  if (!media || permission.aborted) return
                  media.muted = !media.muted
                  updateSound()
                }}>{sound.muted ? 'Ativar som' : 'Silenciar'}</button>
                {volumeAvailable && (
                  <label>Volume
                    <input type="range" min={0} max={1} step={0.05} value={sound.volume}
                      aria-valuetext={Math.round(sound.volume * 100) + '%'} onChange={event => {
                        const media = element.current
                        if (!media || permission.aborted) return
                        media.volume = event.currentTarget.valueAsNumber
                        updateSound()
                      }} />
                  </label>
                )}
              </>
            )}
          </div>
          {duration !== null && duration > 0 && (
            <div className="gallery-playback-timeline">
              <p>{formatTime(position)} / {formatTime(duration)}</p>
              {loaded && (
                <label>Posição de reprodução
                  <input type="range" min={0} max={duration} step={0.1} value={Math.min(position, duration)}
                    aria-valuetext={formatTime(position)} onChange={event => seek(event.currentTarget.valueAsNumber)} />
                </label>
              )}
            </div>
          )}
          {requesting && <p role="status">Preparando reprodução…</p>}
          {view.kind === 'failed' && (
            <>
              <p role="alert">Não foi possível reproduzir. Tente novamente.</p>
              {view.correlationId && <p>Código para suporte: {view.correlationId}</p>}
            </>
          )}
        </>
      )}
    </div>
  )
}
