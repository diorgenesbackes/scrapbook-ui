import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { GalleryImageSource } from './galleryService'

export type GalleryImageIssue = 'expired' | 'failed'

export function GalleryImage({ source, permission, serverNow, alt, thumbnail = false, onUnavailable }: {
  source: GalleryImageSource
  permission: AbortSignal
  serverNow: () => number
  alt: string
  thumbnail?: boolean
  onUnavailable: (source: GalleryImageSource, issue: GalleryImageIssue) => void
}) {
  const image = useRef<HTMLImageElement>(null)
  const reportExpiry = useEffectEvent(() => onUnavailable(source, 'expired'))

  useLayoutEffect(() => {
    const element = image.current
    if (!element || permission.aborted) return
    const remaining = source.expiresAt - serverNow()
    if (remaining <= 0) {
      reportExpiry()
      return
    }

    const clearSource = () => element.removeAttribute('src')

    const timeout = window.setTimeout(() => {
      clearSource()
      reportExpiry()
    }, Math.min(remaining, 120_000))

    permission.addEventListener('abort', clearSource)
    element.src = source.url
    return () => {
      window.clearTimeout(timeout)
      permission.removeEventListener('abort', clearSource)
      clearSource()
    }
  }, [permission, serverNow, source])

  return (
    <img ref={image} alt={alt} className={thumbnail ? 'gallery-thumbnail' : 'gallery-photo'}
      decoding="async" loading={thumbnail ? 'lazy' : 'eager'} referrerPolicy="no-referrer" draggable={false}
      onError={() => {
        if (!permission.aborted) onUnavailable(source, 'failed')
      }} />
  )
}
