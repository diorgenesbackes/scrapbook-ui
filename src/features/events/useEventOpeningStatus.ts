import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { openEventOpeningChannel } from './eventOpeningUpdates'
import { getEventOpeningStatus, type OpeningStatusResult } from './eventService'

const pollMilliseconds = 15_000
const boundaryRetryMilliseconds = 250

type OpeningView =
  | { kind: 'loading' }
  | Exclude<OpeningStatusResult, { kind: 'ready' }>
  | { kind: 'open'; permission: AbortSignal; serverNow: () => number }
  | { kind: 'closed'; opensOn: string; remaining: number }

type OpeningCheck = { eventId: string; verification: number; view: OpeningView }
type OpeningControls = { retry: () => number; expire: () => void }

export function useEventOpeningStatus(eventId: string, onAccessLost: () => void) {
  const [check, setCheck] = useState<OpeningCheck>({ eventId, verification: 0, view: { kind: 'loading' } })
  const revision = useRef(0)
  const controls = useRef<OpeningControls | null>(null)

  useEffect(() => {
    let request: AbortController | undefined
    let refreshTimer: number | undefined
    let countdownTimer: number | undefined
    let permission = new AbortController()
    let serverAnchorTime = 0
    let serverAnchorReceivedAt = 0

    function serverNow() {
      return serverAnchorTime + Math.max(0, performance.now() - serverAnchorReceivedAt)
    }

    function show(view: OpeningView) {
      setCheck({ eventId, verification: revision.current, view })
    }

    function stop() {
      request?.abort()
      window.clearTimeout(refreshTimer)
      window.clearInterval(countdownTimer)
    }

    function invalidate() {
      stop()
      permission.abort()
      permission = new AbortController()
      revision.current += 1
      show({ kind: 'loading' })
    }

    function discardPermission() {
      permission.abort()
      onAccessLost()
    }

    async function refresh(clearView: boolean) {
      if (clearView || document.hidden) invalidate()
      else stop()
      if (document.hidden) return
      const active = new AbortController()
      request = active
      const result = await getEventOpeningStatus(eventId, active.signal)
      if (active.signal.aborted) return
      if (result.kind !== 'ready') {
        discardPermission()
        show(result)
        return
      }

      const data = result.data
      if (data.contentState === 'open') {
        serverAnchorTime = data.serverTime
        serverAnchorReceivedAt = performance.now()
        if (permission.signal.aborted) {
          permission = new AbortController()
          revision.current += 1
        }
        show({ kind: 'open', permission: permission.signal, serverNow })
        refreshTimer = window.setTimeout(() => void refresh(false), pollMilliseconds)
        return
      }

      discardPermission()
      const { opensOn, opensAt, serverTime } = data
      const receivedAt = performance.now()
      const duration = opensAt - serverTime
      function updateCountdown() {
        const remaining = Math.max(0, duration - (performance.now() - receivedAt))
        if (remaining === 0) {
          show({ kind: 'loading' })
        } else {
          show({ kind: 'closed', opensOn, remaining })
        }
      }

      updateCountdown()
      countdownTimer = window.setInterval(updateCountdown, 1_000)
      const delay = Math.min(pollMilliseconds, Math.max(boundaryRetryMilliseconds, duration))
      refreshTimer = window.setTimeout(() => void refresh(duration <= pollMilliseconds), delay)
    }

    function resume() {
      void refresh(true)
      return revision.current
    }

    function expire() {
      stop()
      discardPermission()
      revision.current += 1
      show({ kind: 'expired' })
    }

    controls.current = { retry: resume, expire }
    const channel = openEventOpeningChannel()
    if (channel) channel.onmessage = message => {
      if (message.data === eventId) resume()
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) resume()
    }

    function hide() {
      flushSync(invalidate)
    }

    function changeVisibility() {
      if (document.hidden) hide()
      else resume()
    }

    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', restore)
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', changeVisibility)
    onAccessLost()
    resume()

    return () => {
      stop()
      permission.abort()
      controls.current = null
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', changeVisibility)
      channel?.close()
    }
  }, [eventId, onAccessLost])

  const retry = useCallback(() => controls.current?.retry(), [])
  const expire = useCallback(() => controls.current?.expire(), [])
  const view: OpeningView = check.eventId === eventId ? check.view : { kind: 'loading' }
  return { view, verification: check.verification, retry, expire }
}
