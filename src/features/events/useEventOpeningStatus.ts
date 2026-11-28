import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { preserveGalleryNavigation } from '../gallery/galleryNavigation'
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
type CheckKind = 'routine' | 'revalidation'
type CheckRequest = { controller: AbortController; kind: CheckKind }
type NavigationScope = 'preserve' | 'discard'

export function useEventOpeningStatus(eventId: string, onAccessLost: () => void) {
  const [check, setCheck] = useState<OpeningCheck>({ eventId, verification: 0, view: { kind: 'loading' } })
  const revision = useRef(0)
  const controls = useRef<OpeningControls | null>(null)

  useLayoutEffect(() => {
    let request: CheckRequest | undefined
    let refreshTimer: number | undefined
    let countdownTimer: number | undefined
    let permission: AbortController | undefined
    let pageSuspended = false
    let serverAnchorTime = 0
    let serverAnchorReceivedAt = 0

    function serverNow() {
      return serverAnchorTime + Math.max(0, performance.now() - serverAnchorReceivedAt)
    }

    function show(view: OpeningView) {
      setCheck({ eventId, verification: revision.current, view })
    }

    function stopChecks() {
      request?.controller.abort()
      request = undefined
      window.clearTimeout(refreshTimer)
      window.clearInterval(countdownTimer)
      refreshTimer = undefined
      countdownTimer = undefined
    }

    function clearPermission(navigation: NavigationScope) {
      permission?.abort(navigation === 'preserve' ? preserveGalleryNavigation : undefined)
      permission = undefined
      if (navigation === 'discard') onAccessLost()
      revision.current += 1
    }

    function quarantine(navigation: NavigationScope, view: OpeningView = { kind: 'loading' }) {
      flushSync(() => {
        stopChecks()
        clearPermission(navigation)
        show(view)
      })
    }

    async function refresh(kind: CheckKind) {
      if (pageSuspended || document.hidden || request) return
      stopChecks()
      const active = { controller: new AbortController(), kind }
      request = active
      const result = await getEventOpeningStatus(eventId, active.controller.signal)
      if (request !== active) return
      request = undefined
      if (document.hidden) {
        quarantine('preserve')
        return
      }
      if (result.kind !== 'ready') {
        quarantine('discard', result)
        return
      }

      const data = result.data
      if (data.contentState === 'open') {
        serverAnchorTime = data.serverTime
        serverAnchorReceivedAt = performance.now()
        permission ??= new AbortController()
        show({ kind: 'open', permission: permission.signal, serverNow })
        refreshTimer = window.setTimeout(() => void refresh('routine'), pollMilliseconds)
        return
      }

      const { opensOn, opensAt, serverTime } = data
      const receivedAt = performance.now()
      const duration = opensAt - serverTime
      function updateCountdown() {
        const remaining = Math.max(0, duration - (performance.now() - receivedAt))
        show(remaining === 0 ? { kind: 'loading' } : { kind: 'closed', opensOn, remaining })
      }

      flushSync(() => {
        clearPermission('discard')
        updateCountdown()
      })
      countdownTimer = window.setInterval(updateCountdown, 1_000)
      const delay = Math.min(pollMilliseconds, Math.max(boundaryRetryMilliseconds, duration))
      refreshTimer = window.setTimeout(() => {
        if (duration <= pollMilliseconds) quarantine('discard')
        void refresh('routine')
      }, delay)
    }

    function resume() {
      if (pageSuspended || document.hidden || request?.kind === 'revalidation') return
      quarantine('preserve')
      void refresh('revalidation')
    }

    function retry() {
      quarantine('discard')
      void refresh('revalidation')
      return revision.current
    }

    function expire() {
      quarantine('discard', { kind: 'expired' })
    }

    function leave() {
      pageSuspended = true
      quarantine('discard')
    }

    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return
      if (!pageSuspended) quarantine('discard')
      pageSuspended = false
      void refresh('revalidation')
    }

    function changeVisibility() {
      if (pageSuspended) return
      if (document.hidden) quarantine('preserve')
      else resume()
    }

    controls.current = { retry, expire }
    const channel = openEventOpeningChannel()
    if (channel) channel.onmessage = message => {
      if (message.data !== eventId || pageSuspended) return
      quarantine('preserve')
      void refresh('revalidation')
    }

    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', restore)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', changeVisibility)
    onAccessLost()
    void refresh('routine')

    return () => {
      stopChecks()
      permission?.abort()
      controls.current = null
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', changeVisibility)
      if (channel) {
        channel.onmessage = null
        channel.close()
      }
    }
  }, [eventId, onAccessLost])

  const retry = useCallback(() => controls.current?.retry(), [])
  const expire = useCallback(() => controls.current?.expire(), [])
  const view: OpeningView = check.eventId === eventId ? check.view : { kind: 'loading' }
  return { view, verification: check.verification, retry, expire }
}
