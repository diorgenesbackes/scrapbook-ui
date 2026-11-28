import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getJson, postJson } from '../../lib/httpClient'
import { AppRoutes } from '../../routes/AppRoutes'
import { announceOpeningChange } from '../events/eventOpeningUpdates'

vi.mock('../../lib/httpClient', () => ({ getJson: vi.fn(), postJson: vi.fn() }))
vi.mock('../../config/environment', () => ({ environment: { galleryMediaOrigin: 'https://media.example.test' } }))

type JsonResult = Awaited<ReturnType<typeof getJson>>

const get = vi.mocked(getJson)
const post = vi.mocked(postJson)
const galleryPath = '/api/v1/events/42/gallery'
const openingPath = '/api/v1/events/42/opening-status'
const audioPath = galleryPath + '/file-101'
const videoPath = galleryPath + '/file-102'
const audio = {
  id: 'file-101', recordId: '51', category: 'testimonial', mediaType: 'audio',
  receivedAt: '2032-02-28T15:00:00', senderName: 'Ana', caption: 'Lembrança em áudio', state: 'available',
}
const video = {
  id: 'file-102', recordId: '52', category: 'testimonial', mediaType: 'video',
  receivedAt: '2032-02-28T15:01:00', senderName: 'Beto', caption: 'Lembrança em vídeo', state: 'available',
}
const otherEventVideo = { ...video, senderName: 'Carla', caption: 'Lembrança do outro evento' }
const audioUrl = 'https://media.example.test/transcode-output/audio.mp4?versionId=audio-v2&Signature=fixture'
const videoUrl = 'https://media.example.test/transcode-output/video.mp4?versionId=video-v2&Signature=fixture'
const viewerName = 'Visualizar lembrança'
const retryMessage = 'Não foi possível reproduzir. Tente novamente.'

function ok(payload: unknown): JsonResult {
  return { kind: 'ok', payload }
}

function opened() {
  return ok({ contentState: 'open', serverTime: new Date().toISOString() })
}

function closed() {
  return ok({ contentState: 'closed', serverTime: '2033-02-28T02:59:00Z',
    opensOn: '2033-02-28', opensAt: '2033-02-28T03:00:00Z' })
}

function page(items: Array<typeof audio>, nextCursor: string | null = null) {
  return ok({ items: items.map(item => ({ ...item, thumbnail: null })), nextCursor, hasMore: nextCursor !== null })
}

function detail(item: typeof audio) {
  return ok({ ...item, text: null, durationSeconds: item.state === 'available' ? 45.5 : null })
}

function grant(url: string, contentType = 'audio/mp4', lifetime = 120_000) {
  return ok({ url, expiresAt: new Date(Date.now() + lifetime).toISOString(), contentType })
}

function delayedResponse() {
  let resolve!: (result: JsonResult) => void
  const pending = new Promise<JsonResult>(complete => { resolve = complete })
  return { pending, resolve }
}

function gallery(eventId = '42') {
  return <AppRoutes pathname={'/meus-eventos/' + eventId + '/lembrancas'} diagnosticsEnabled={false} />
}

function mockGallery(items = [audio, video]) {
  get.mockImplementation(async path => {
    if (path === openingPath) return opened()
    if (path === galleryPath + '?filter=all') return page(items)
    if (path === audioPath) return detail(audio)
    if (path === videoPath) return detail(video)
    return { kind: 'network' }
  })
}

function player(tag: 'audio' | 'video') {
  return screen.getByRole('region', { name: viewerName }).querySelector<HTMLMediaElement>(tag)
}

function clickButton(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

async function openItem(name = 'Abrir áudio de Ana') {
  fireEvent.click(await screen.findByRole('button', { name }))
  await screen.findByRole('button', { name: 'Reproduzir' })
}

beforeEach(() => {
  const playing = new WeakSet<HTMLMediaElement>()
  vi.stubGlobal('scrollTo', vi.fn())
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(45.5)
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (this: HTMLMediaElement) {
    playing.add(this)
    this.dispatchEvent(new Event('play'))
    this.dispatchEvent(new Event('playing'))
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    if (playing.delete(this)) this.dispatchEvent(new Event('pause'))
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  { tag: 'audio' as const, label: 'Abrir áudio de Ana', path: audioPath, url: audioUrl },
  { tag: 'video' as const, label: 'Abrir vídeo de Beto', path: videoPath, url: videoUrl },
])('solicita playback de $tag somente após Reproduzir', async ({ tag, label, path, url }) => {
  mockGallery()
  post.mockResolvedValueOnce(grant(url, tag + '/mp4'))
  render(gallery())

  await openItem(label)

  const viewer = screen.getByRole('region', { name: viewerName })
  expect(get).toHaveBeenCalledWith(path, expect.any(AbortSignal))
  expect(viewer.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()

  clickButton('Reproduzir')

  await screen.findByRole('button', { name: 'Pausar' })
  expect(post).toHaveBeenCalledExactlyOnceWith(path + '/media-access', { variant: 'playback' }, undefined, expect.any(AbortSignal))
  expect(player(tag)?.getAttribute('src')).toBe(url)
  expect(player(tag)?.hasAttribute('autoplay')).toBe(false)
  expect(player(tag)?.hasAttribute('controls')).toBe(false)
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
})

it('permite pausar e buscar posição manualmente e mantém o mesmo item ao terminar', async () => {
  mockGallery()
  post.mockResolvedValueOnce(grant(audioUrl))
  render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })

  const media = player('audio')!
  fireEvent.loadedMetadata(media)
  clickButton('Pausar')
  expect(media.paused).toBe(true)
  const position = screen.getByRole('slider', { name: 'Posição de reprodução' })
  fireEvent.change(position, { target: { value: '17' } })
  expect(media.currentTime).toBe(17)
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  expect(media.currentTime).toBe(17)
  expect(post).toHaveBeenCalledTimes(1)

  media.currentTime = 45.5
  fireEvent.timeUpdate(media)
  fireEvent.ended(media)

  expect(await screen.findByRole('button', { name: 'Reproduzir' })).toBeTruthy()
  expect(screen.getByText(audio.caption)).toBeTruthy()
  expect(screen.queryByText(video.caption)).toBeNull()
  expect(get.mock.calls.map(([path]) => path)).toEqual([openingPath, galleryPath + '?filter=all', audioPath])
  expect(post).toHaveBeenCalledTimes(1)
})

it('renova somente após Tentar novamente e retoma a posição conhecida', async () => {
  const renewedUrl = audioUrl.replace('Signature=fixture', 'Signature=renewed')
  mockGallery()
  post.mockResolvedValueOnce(grant(audioUrl)).mockResolvedValueOnce(grant(renewedUrl))
  render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })

  const originalMedia = player('audio')!
  fireEvent.loadedMetadata(originalMedia)
  originalMedia.currentTime = 13
  fireEvent.timeUpdate(originalMedia)
  fireEvent.error(originalMedia)

  expect((await screen.findByRole('alert')).textContent).toBe(retryMessage)
  expect(originalMedia.hasAttribute('src')).toBe(false)
  expect(post).toHaveBeenCalledTimes(1)

  clickButton('Tentar novamente')

  await waitFor(() => expect(player('audio')?.getAttribute('src')).toBe(renewedUrl))
  const renewedMedia = player('audio')!
  fireEvent.loadedMetadata(renewedMedia)
  await waitFor(() => expect(renewedMedia.currentTime).toBe(13))
  expect(post.mock.calls.map(([path, body]) => [path, body])).toEqual([
    [audioPath + '/media-access', { variant: 'playback' }],
    [audioPath + '/media-access', { variant: 'playback' }],
  ])
})

it('exige nova autorização para buscar uma posição fora do buffer após expirar', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
  mockGallery()
  post.mockImplementationOnce(async () => grant(audioUrl, 'audio/mp4', 1_000))
  const renewedUrl = audioUrl.replace('Signature=fixture', 'Signature=renewed')
  post.mockImplementationOnce(async () => grant(renewedUrl))

  await act(async () => render(gallery()))
  await act(async () => clickButton('Abrir áudio de Ana'))
  await act(async () => clickButton('Reproduzir'))
  const media = player('audio')!
  fireEvent.loadedMetadata(media)
  clickButton('Pausar')
  await act(async () => vi.advanceTimersByTimeAsync(1_001))
  fireEvent.change(screen.getByRole('slider', { name: 'Posição de reprodução' }), { target: { value: '19' } })

  expect(screen.getByRole('alert').textContent).toBe(retryMessage)
  expect(media.hasAttribute('src')).toBe(false)
  expect(post).toHaveBeenCalledTimes(1)

  await act(async () => clickButton('Tentar novamente'))
  const renewed = player('audio')!
  fireEvent.loadedMetadata(renewed)
  expect(renewed.getAttribute('src')).toBe(renewedUrl)
  expect(renewed.currentTime).toBe(19)
  expect(renewed.paused).toBe(true)
  expect(post).toHaveBeenCalledTimes(2)
})

it('percorre uma borda no filtro ativo e volta ao foco e à rolagem de origem', async () => {
  const filteredPath = galleryPath + '?filter=testimonial'
  const nextPath = filteredPath + '&cursor=pagina-seguinte'
  const lateAudio = { ...audio, id: 'file-105', recordId: '55', receivedAt: '2032-02-28T15:00:30',
    senderName: 'Denise', caption: 'Lembrança confirmada depois' }
  const firstPage = vi.fn().mockReturnValueOnce(page([audio], 'pagina-seguinte'))
    .mockReturnValue(page([audio, lateAudio], 'pagina-seguinte'))
  get.mockImplementation(async path => {
    if (path === openingPath) return opened()
    if (path === galleryPath + '?filter=all') return page([audio, video])
    if (path === filteredPath) return firstPage()
    if (path === nextPath) return page([video])
    if (path === galleryPath + '/' + lateAudio.id) return detail(lateAudio)
    if (path === audioPath) return detail(audio)
    if (path === videoPath) return detail(video)
    return { kind: 'network' }
  })
  render(gallery())
  await screen.findByRole('button', { name: 'Abrir áudio de Ana' })
  clickButton('Depoimentos')
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Abrir vídeo de Beto' })).toBeNull())
  vi.stubGlobal('scrollY', 648)
  await openItem()
  expect(screen.getByText(audio.caption)).toBeTruthy()

  clickButton('Próximo')
  expect(await screen.findByText(video.caption)).toBeTruthy()
  expect(get.mock.calls.map(([path]) => path)).toContain(nextPath)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Próximo' }).disabled).toBe(true)
  clickButton('Anterior')
  expect(await screen.findByText(audio.caption)).toBeTruthy()
  expect(firstPage).toHaveBeenCalledTimes(1)
  expect(get).not.toHaveBeenCalledWith(galleryPath + '/' + lateAudio.id, expect.any(AbortSignal))
  clickButton('Próximo')
  expect(await screen.findByText(video.caption)).toBeTruthy()
  expect(post).not.toHaveBeenCalled()

  vi.stubGlobal('scrollY', 0)
  clickButton('Voltar à galeria')

  const list = await screen.findByRole('region', { name: 'Galeria de lembranças' })
  const origin = await within(list).findByRole('button', { name: 'Abrir áudio de Ana' })
  expect(within(list).getByRole('button', { name: 'Depoimentos' }).getAttribute('aria-pressed')).toBe('true')
  expect(within(list).queryByRole('button', { name: 'Abrir vídeo de Beto' })).toBeNull()
  expect(document.activeElement).toBe(origin)
  expect(window.scrollTo).toHaveBeenLastCalledWith(0, 648)
})

it.each([
  { state: 'processing', message: 'Processando' },
  { state: 'unavailable', message: 'Mídia temporariamente indisponível.' },
])('consulta somente o detalhe para sair de $state após uma concessão 409', async ({ state, message }) => {
  const updatedDetail = delayedResponse()
  const readDetail = vi.fn().mockResolvedValueOnce(detail(audio))
    .mockResolvedValueOnce(detail({ ...audio, state })).mockReturnValueOnce(updatedDetail.pending)
  get.mockImplementation(async path => {
    if (path === openingPath) return opened()
    if (path === galleryPath + '?filter=all') return page([audio])
    if (path === audioPath) return readDetail()
    return { kind: 'network' }
  })
  post.mockResolvedValueOnce({ kind: 'http', status: 409, payload: { code: 'GALLERY_MEDIA_NOT_READY' }, retryAfter: null })
    .mockResolvedValueOnce(grant(audioUrl))
  render(gallery())
  await openItem()
  clickButton('Reproduzir')

  expect(await screen.findByText(message)).toBeTruthy()
  expect(readDetail).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: 'Reproduzir' })).toBeNull()
  clickButton('Consultar novamente')
  expect(readDetail).toHaveBeenCalledTimes(3)
  expect(post).toHaveBeenCalledTimes(1)

  await act(async () => updatedDetail.resolve(detail(audio)))
  expect(await screen.findByRole('button', { name: 'Reproduzir' })).toBeTruthy()
  expect(player('audio')?.getAttribute('src')).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()

  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  expect(post).toHaveBeenCalledTimes(2)
  expect(player('audio')?.getAttribute('src')).toBe(audioUrl)
})

it.each([
  { outcome: 'antes', scenario: 'quando a concessão chega antes da próxima página' },
  { outcome: 'depois', scenario: 'quando a concessão chega depois da próxima página' },
  { outcome: 'falha', scenario: 'quando a página falha e a pessoa volta a clicar em Reproduzir' },
])('cancela a concessão antiga $scenario', async ({ outcome }) => {
  const lateGrant = delayedResponse()
  const nextPage = delayedResponse()
  const firstPath = galleryPath + '?filter=all'
  const nextPath = firstPath + '&cursor=pagina-seguinte'
  const renewedUrl = audioUrl.replace('Signature=fixture', 'Signature=renewed')
  get.mockImplementation(async path => {
    if (path === openingPath) return opened()
    if (path === firstPath) return page([audio], 'pagina-seguinte')
    if (path === nextPath) return nextPage.pending
    if (path === audioPath) return detail(audio)
    if (path === videoPath) return detail(video)
    return { kind: 'network' }
  })
  post.mockReturnValueOnce(lateGrant.pending).mockResolvedValueOnce(grant(renewedUrl))
  const view = render(gallery())
  await openItem()
  const oldPlayer = player('audio')!
  clickButton('Reproduzir')
  const oldSignal = post.mock.calls[0]![3]
  expect(oldSignal.aborted).toBe(false)

  clickButton('Próximo')
  expect(get).toHaveBeenCalledWith(nextPath, expect.any(AbortSignal))
  expect(oldSignal.aborted).toBe(true)
  expect(screen.getByText(audio.caption)).toBeTruthy()
  expect(get).not.toHaveBeenCalledWith(videoPath, expect.any(AbortSignal))

  if (outcome !== 'depois') await act(async () => lateGrant.resolve(grant(audioUrl)))
  expect(oldPlayer.hasAttribute('src')).toBe(false)
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()

  if (outcome === 'falha') {
    await act(async () => nextPage.resolve({ kind: 'network' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Não foi possível consultar a sequência.')
    expect(screen.getByText(audio.caption)).toBeTruthy()
    expect(post).toHaveBeenCalledTimes(1)
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()

    clickButton('Reproduzir')
    await screen.findByRole('button', { name: 'Pausar' })
    expect(post).toHaveBeenCalledTimes(2)
    const freshSignal = post.mock.calls[1]![3]
    expect(freshSignal).not.toBe(oldSignal)
    expect(freshSignal.aborted).toBe(false)
    expect(player('audio')?.getAttribute('src')).toBe(renewedUrl)
  } else {
    await act(async () => nextPage.resolve(page([video])))
    expect(await screen.findByText(video.caption)).toBeTruthy()
    if (outcome === 'depois') await act(async () => lateGrant.resolve(grant(audioUrl)))
    expect(oldPlayer.hasAttribute('src')).toBe(false)
    expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledTimes(1)
  }
})

it('retira a fonte e pausa ao detectar que o evento fechou', async () => {
  const recheck = delayedResponse()
  get.mockResolvedValueOnce(opened()).mockResolvedValueOnce(page([audio])).mockResolvedValueOnce(detail(audio))
    .mockReturnValueOnce(recheck.pending)
  post.mockResolvedValueOnce(grant(audioUrl))
  render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  const media = player('audio')!

  act(() => window.dispatchEvent(new Event('focus')))
  expect(media.paused).toBe(true)
  expect(media.hasAttribute('src')).toBe(false)
  expect(screen.queryByText(audio.caption)).toBeNull()
  await act(async () => recheck.resolve(closed()))
  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: viewerName })).toBeNull()
})

it.each(['item', 'evento'] as const)('pausa e retira o src do player ao mudar %s', async change => {
  mockGallery()
  post.mockResolvedValueOnce(grant(audioUrl))
  const view = render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  const oldPlayer = player('audio')!

  if (change === 'item') {
    clickButton('Próximo')
    expect(await screen.findByText(video.caption)).toBeTruthy()
  } else {
    get.mockResolvedValueOnce(opened()).mockResolvedValueOnce(page([otherEventVideo]))
    view.rerender(gallery('43'))
    expect(await screen.findByText(otherEventVideo.caption)).toBeTruthy()
  }

  expect(oldPlayer.paused).toBe(true)
  expect(oldPlayer.hasAttribute('src')).toBe(false)
  expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})

it.each(['item', 'evento', 'vínculo'] as const)('ignora uma autorização atrasada após mudar %s', async change => {
  const lateGrant = delayedResponse()
  post.mockReturnValueOnce(lateGrant.pending)
  get.mockImplementation(async path => {
    if (path === openingPath && get.mock.calls.filter(([url]) => url === openingPath).length > 1) {
      return { kind: 'http', status: 404, payload: { code: 'RESOURCE_NOT_FOUND' }, retryAfter: null }
    }
    if (path === openingPath || path === '/api/v1/events/43/opening-status') return opened()
    if (path === galleryPath + '?filter=all') return page([audio, video])
    if (path === '/api/v1/events/43/gallery?filter=all') return page([otherEventVideo])
    if (path === audioPath) return detail(audio)
    if (path === videoPath) return detail(video)
    return { kind: 'network' }
  })
  const view = render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))

  if (change === 'item') {
    clickButton('Próximo')
    expect(await screen.findByText(video.caption)).toBeTruthy()
  } else if (change === 'evento') {
    view.rerender(gallery('43'))
    expect(await screen.findByText(otherEventVideo.caption)).toBeTruthy()
  } else {
    act(() => window.dispatchEvent(new Event('focus')))
    expect((await screen.findByRole('alert')).textContent).toContain('Evento indisponível para esta conta')
  }

  expect(post.mock.calls[0]?.[3].aborted).toBe(true)
  await act(async () => lateGrant.resolve(grant(audioUrl)))
  expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(screen.queryByText(audio.caption)).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})

it('interrompe o player ao receber a mudança de política de outra aba do mesmo evento', async () => {
  const recheck = delayedResponse()
  const initialPagePath = galleryPath + '?filter=all'
  const eventChecks = vi.fn().mockResolvedValueOnce(opened()).mockReturnValueOnce(recheck.pending)
  get.mockImplementation(async path => {
    if (path === openingPath) return eventChecks()
    if (path === initialPagePath) return page([audio])
    if (path === audioPath) return detail(audio)
    if (path === '/api/v1/events/43/opening-status') return opened()
    if (path === '/api/v1/events/43/gallery?filter=all') return page([otherEventVideo])
    return { kind: 'network' }
  })
  post.mockResolvedValueOnce(grant(audioUrl))
  const active = render(gallery())
  const otherEvent = render(gallery('43'))
  await within(otherEvent.container).findByText(otherEventVideo.caption)
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  const oldMedia = player('audio')!

  announceOpeningChange('42')
  await within(active.container).findByText('Verificando a abertura…')

  expect(oldMedia.paused).toBe(true)
  expect(oldMedia.hasAttribute('src')).toBe(false)
  expect(within(active.container).queryByText(audio.caption)).toBeNull()
  expect(within(otherEvent.container).getByText(otherEventVideo.caption)).toBeTruthy()
  expect(get.mock.calls.map(([path]) => path).filter(path => path === '/api/v1/events/43/opening-status')).toHaveLength(1)
  expect(get.mock.calls.filter(([path]) => path === initialPagePath)).toHaveLength(1)

  await act(async () => recheck.resolve(closed()))
  expect(await within(active.container).findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
  expect(within(active.container).queryByRole('region', { name: viewerName })).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})

it('descarta a abertura anterior e a concessão tardia quando a política muda durante a verificação no foco', async () => {
  const staleCheck = delayedResponse()
  const currentCheck = delayedResponse()
  const lateGrant = delayedResponse()
  mockGallery([audio])
  get.mockResolvedValueOnce(opened()).mockResolvedValueOnce(page([audio])).mockResolvedValueOnce(detail(audio))
    .mockReturnValueOnce(staleCheck.pending).mockReturnValueOnce(currentCheck.pending)
  post.mockReturnValueOnce(lateGrant.pending)
  const view = render(gallery())
  await openItem()
  clickButton('Reproduzir')

  act(() => window.dispatchEvent(new Event('focus')))
  const staleSignal = get.mock.calls.at(-1)![1]
  expect(staleSignal.aborted).toBe(false)
  expect(post.mock.calls[0]?.[3].aborted).toBe(true)

  announceOpeningChange('42')
  await waitFor(() => expect(staleSignal.aborted).toBe(true))
  expect(get.mock.calls.map(([path]) => path)).toEqual([openingPath, galleryPath + '?filter=all', audioPath, openingPath, openingPath])
  await act(async () => {
    staleCheck.resolve(opened())
    lateGrant.resolve(grant(audioUrl))
  })

  expect(screen.getByText('Verificando a abertura…')).toBeTruthy()
  expect(screen.queryByText(audio.caption)).toBeNull()
  expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(get.mock.calls).toHaveLength(5)
  await act(async () => currentCheck.resolve(closed()))
  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
  expect(post).toHaveBeenCalledTimes(1)
})

it('valida uma única vez ao restaurar do cache e volta à galeria sem restaurar a reprodução', async () => {
  const recheck = delayedResponse()
  mockGallery([audio])
  get.mockResolvedValueOnce(opened()).mockResolvedValueOnce(page([audio])).mockResolvedValueOnce(detail(audio))
    .mockReturnValueOnce(recheck.pending)
  post.mockResolvedValueOnce(grant(audioUrl))
  const view = render(gallery())
  await openItem()
  clickButton('Reproduzir')
  await screen.findByRole('button', { name: 'Pausar' })
  const oldMedia = player('audio')!

  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    expect(oldMedia.paused).toBe(true)
    expect(oldMedia.hasAttribute('src')).toBe(false)
    expect(screen.queryByText(audio.caption)).toBeNull()
  })
  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  act(() => window.dispatchEvent(new Event('focus')))

  expect(get.mock.calls.map(([path]) => path)).toEqual([openingPath, galleryPath + '?filter=all', audioPath, openingPath])
  expect(screen.getByText('Verificando a abertura…')).toBeTruthy()
  expect(screen.queryByRole('region', { name: viewerName })).toBeNull()

  await act(async () => recheck.resolve(opened()))

  expect(await screen.findByRole('button', { name: 'Abrir áudio de Ana' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: viewerName })).toBeNull()
  expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledTimes(1)
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    openingPath, galleryPath + '?filter=all', audioPath, openingPath, galleryPath + '?filter=all',
  ])
})

it('limpa a seleção quando a concessão retorna 401 e confirma o acesso da nova sessão antes de exibir conteúdo', async () => {
  const recheck = delayedResponse()
  const lateGrant = delayedResponse()
  const newSessionItem = { ...audio, senderName: 'Carla', caption: 'Lembrança da sessão atual' }
  get.mockResolvedValueOnce(opened()).mockResolvedValueOnce(page([audio])).mockResolvedValueOnce(detail(audio))
    .mockReturnValueOnce(recheck.pending).mockResolvedValueOnce(page([newSessionItem]))
  post.mockReturnValueOnce(lateGrant.pending)
  const view = render(gallery())
  await openItem()
  clickButton('Reproduzir')

  await act(async () => lateGrant.resolve({ kind: 'http', status: 401,
    payload: { code: 'IDENTITY_AUTHENTICATION_REQUIRED' }, retryAfter: null }))

  expect((await screen.findByRole('alert')).textContent).toContain('Sua sessão terminou')
  expect(screen.getByRole('link', { name: 'Voltar a Meus eventos' })).toBeTruthy()
  expect(screen.queryByText(audio.caption)).toBeNull()
  expect(screen.queryByRole('region', { name: viewerName })).toBeNull()
  expect(post.mock.calls[0]?.[3].aborted).toBe(true)
  expect(get.mock.calls).toHaveLength(3)

  act(() => window.dispatchEvent(new Event('focus')))
  expect(screen.getByText('Verificando a abertura…')).toBeTruthy()
  expect(screen.queryByText(newSessionItem.caption)).toBeNull()
  expect(get.mock.calls.map(([path]) => path)).toEqual([openingPath, galleryPath + '?filter=all', audioPath, openingPath])

  await act(async () => recheck.resolve(opened()))

  expect(await screen.findByRole('button', { name: 'Abrir áudio de Carla' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: viewerName })).toBeNull()
  expect(view.container.querySelector('audio[src], video[src], source[src]')).toBeNull()
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledTimes(1)
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    openingPath, galleryPath + '?filter=all', audioPath, openingPath, galleryPath + '?filter=all',
  ])
})
