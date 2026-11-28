export function openEventOpeningChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel !== 'function') return null
  try {
    return new BroadcastChannel('scrapbook-event-opening')
  } catch {
    return null
  }
}

export function announceOpeningChange(eventId: string) {
  const channel = openEventOpeningChannel()
  if (!channel) return
  try {
    channel.postMessage(eventId)
  } catch {
    // Active galleries also check opening status periodically.
  } finally {
    channel.close()
  }
}
