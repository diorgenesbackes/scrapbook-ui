const httpsOrigin = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const loopbackOrigin = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/

export function readGalleryMediaOrigin(value: string | undefined, diagnosticsEnabled: boolean): string {
  if (!value || value !== value.trim()) return ''
  if (value.length <= 261 && httpsOrigin.test(value)) return value
  const port = Number(loopbackOrigin.exec(value)?.[1])
  return diagnosticsEnabled && port !== 80 && port <= 65535 ? value : ''
}
