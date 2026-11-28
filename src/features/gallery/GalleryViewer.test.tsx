import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getJson, postJson } from '../../lib/httpClient'
import { AppRoutes } from '../../routes/AppRoutes'

vi.mock('../../lib/httpClient', () => ({ getJson: vi.fn(), postJson: vi.fn() }))
vi.mock('../../config/environment', () => ({ environment: { galleryMediaOrigin: 'https://images.example.test' } }))

type JsonResult = Awaited<ReturnType<typeof getJson>>

const get = vi.mocked(getJson)
const post = vi.mocked(postJson)
const openingPath = '/api/v1/events/42/opening-status'
const pagePath = '/api/v1/events/42/gallery?filter=all'
const detailPath = '/api/v1/events/42/gallery/file-101'
const grantPath = detailPath + '/media-access'
const photo = {
  id: 'file-101', recordId: '41', category: 'moment', mediaType: 'photo',
  receivedAt: '2032-02-28T15:00:00', senderName: 'Ana', caption: 'Um dia especial', state: 'available',
}
const photoButton = { name: 'Abrir foto de Ana' }
const photoImage = { name: 'Foto de Ana' }
const thumbnailImage = { name: 'Miniatura da foto de Ana' }
const photoUrl = 'https://images.example.test/derived/image.jpg?versionId=photo-v2&Signature=test'
const thumbnailUrl = 'https://images.example.test/derived/thumbnail.jpg?versionId=thumbnail-v2&Signature=test'
function opened() {
  return { contentState: 'open', serverTime: new Date().toISOString() }
}
const closed = {
  contentState: 'closed', serverTime: '2033-02-28T02:59:00Z',
  opensOn: '2033-02-28', opensAt: '2033-02-28T03:00:00Z',
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function ok(payload: unknown): JsonResult {
  return { kind: 'ok', payload }
}

function problem(status: number, code: string): JsonResult {
  return { kind: 'http', status, payload: { code }, retryAfter: null }
}

function source(url: string, lifetime = 120_000) {
  return { url, expiresAt: new Date(Date.now() + lifetime).toISOString() }
}

function list(thumbnail: ReturnType<typeof source> | null = null, nextCursor: string | null = null) {
  return ok({ items: [{ ...photo, thumbnail }], nextCursor, hasMore: nextCursor !== null })
}

function detail(state = 'available') {
  return ok({ ...photo, state, text: null, durationSeconds: null })
}

function imageGrant(url = photoUrl, lifetime?: number) {
  return ok({ ...source(url, lifetime), contentType: 'image/jpeg' })
}

function request() {
  let resolve!: (result: JsonResult) => void
  const pending = new Promise<JsonResult>(complete => { resolve = complete })
  return { pending, resolve }
}

function renderGallery() {
  vi.stubGlobal('scrollTo', vi.fn())
  render(<AppRoutes pathname="/meus-eventos/42/lembrancas" diagnosticsEnabled={false} />)
}

function getPaths() {
  return get.mock.calls.map(([path]) => path)
}

it('exibe a miniatura autorizada e solicita somente a imagem após confirmar o detalhe', async () => {
  const initialDetail = request()
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list(source(thumbnailUrl)))
    .mockReturnValueOnce(initialDetail.pending)
  post.mockResolvedValueOnce(imageGrant())
  renderGallery()

  const thumbnail = await screen.findByRole('img', thumbnailImage)
  expect(thumbnail.getAttribute('src')).toBe(thumbnailUrl)
  expect(thumbnail.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(post).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', photoButton))
  expect(getPaths()).toEqual([openingPath, pagePath, detailPath])
  expect(post).not.toHaveBeenCalled()
  expect(thumbnail.hasAttribute('src')).toBe(false)
  expect(screen.queryByRole('img', photoImage)).toBeNull()

  await act(async () => initialDetail.resolve(detail()))
  const image = await screen.findByRole('img', photoImage)
  expect(post).toHaveBeenCalledExactlyOnceWith(grantPath, { variant: 'image' }, undefined, expect.any(AbortSignal))
  expect(image.getAttribute('src')).toBe(photoUrl)
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(screen.getByText(photo.caption)).toBeTruthy()
})

it('usa a hora do servidor para remover a foto vencida e exige nova ação para renovar', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2043-02-28T03:00:00Z'))
  const serverTime = Date.parse('2033-02-28T03:00:00Z')
  const renewedUrl = photoUrl.replace('Signature=test', 'Signature=renewed')
  const renewalDetail = request()
  const getDetail = vi.fn().mockResolvedValueOnce(detail()).mockReturnValueOnce(renewalDetail.pending)
  get.mockImplementation(async path => {
    if (path === openingPath) {
      return ok({ contentState: 'open', serverTime: new Date(serverTime + performance.now()).toISOString() })
    }
    if (path === pagePath) return list()
    if (path === detailPath) return getDetail()
    return { kind: 'network' }
  })
  post.mockImplementation(async () => ok({
    url: post.mock.calls.length === 1 ? photoUrl : renewedUrl,
    expiresAt: new Date(serverTime + performance.now() + 120_000).toISOString(),
    contentType: 'image/jpeg',
  }))

  await act(async () => renderGallery())
  await act(async () => fireEvent.click(screen.getByRole('button', photoButton)))
  const image = screen.getByRole('img', photoImage)
  await act(async () => vi.advanceTimersByTimeAsync(119_999))
  expect(image.getAttribute('src')).toBe(photoUrl)
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(image.hasAttribute('src')).toBe(false)
  expect(screen.queryByRole('img', photoImage)).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('expirou')
  expect(post).toHaveBeenCalledTimes(1)
  expect(getDetail).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
  expect(getDetail).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenCalledTimes(1)
  await act(async () => renewalDetail.resolve(detail()))
  expect(screen.getByRole('img', photoImage).getAttribute('src')).toBe(renewedUrl)
  expect(post).toHaveBeenCalledTimes(2)
})

it('reconsulta o detalhe uma vez quando a variante deixa de estar pronta', async () => {
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list())
    .mockResolvedValueOnce(detail()).mockResolvedValueOnce(detail('processing'))
  post.mockResolvedValueOnce(problem(409, 'GALLERY_MEDIA_NOT_READY'))
  renderGallery()

  fireEvent.click(await screen.findByRole('button', photoButton))

  expect(await screen.findByText('Processando')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy()
  expect(screen.queryByRole('img', photoImage)).toBeNull()
  expect(getPaths()).toEqual([openingPath, pagePath, detailPath, detailPath])
  expect(post).toHaveBeenCalledTimes(1)
})

it('continua exibindo a galeria e permite atualizar miniaturas quando a transferência falha', async () => {
  const refreshedUrl = thumbnailUrl.replace('Signature=test', 'Signature=refreshed')
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list(source(thumbnailUrl), 'cursor-segunda-pagina'))
    .mockResolvedValueOnce(list(source(refreshedUrl), 'cursor-segunda-pagina'))
  renderGallery()

  const thumbnail = await screen.findByRole('img', thumbnailImage)
  fireEvent.error(thumbnail)
  expect(thumbnail.hasAttribute('src')).toBe(false)
  expect(screen.getByText(photo.caption)).toBeTruthy()
  expect(screen.getByRole('button', photoButton)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Próxima página' })).toBeTruthy()
  expect(screen.getByText('Miniatura indisponível.')).toBeTruthy()
  expect(getPaths()).toEqual([openingPath, pagePath])

  fireEvent.click(screen.getByRole('button', { name: 'Atualizar miniaturas' }))
  expect((await screen.findByRole('img', thumbnailImage)).getAttribute('src')).toBe(refreshedUrl)
  expect(getPaths()).toEqual([openingPath, pagePath, pagePath])
  expect(post).not.toHaveBeenCalled()
})

it('descarta URLs fora da origem configurada e mantém os metadados autorizados', async () => {
  const unrelatedUrl = 'https://images.example.test.other.test/derived/image.jpg?Signature=test'
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list(source(unrelatedUrl)))
    .mockResolvedValueOnce(detail())
  post.mockResolvedValueOnce(imageGrant(unrelatedUrl))
  renderGallery()

  expect(await screen.findByText('Miniatura indisponível.')).toBeTruthy()
  expect(screen.queryByRole('img', thumbnailImage)).toBeNull()
  fireEvent.click(screen.getByRole('button', photoButton))

  expect((await screen.findByRole('alert')).textContent).toContain('Não foi possível carregar a foto.')
  expect(screen.getByText(photo.caption)).toBeTruthy()
  expect(screen.queryByRole('img', photoImage)).toBeNull()
})

it('remove imediatamente o endereço da foto ao revalidar um evento que fechou', async () => {
  const recheck = request()
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list()).mockResolvedValueOnce(detail())
    .mockReturnValueOnce(recheck.pending)
  post.mockResolvedValueOnce(imageGrant())
  renderGallery()
  fireEvent.click(await screen.findByRole('button', photoButton))
  const image = await screen.findByRole('img', photoImage)

  act(() => window.dispatchEvent(new Event('focus')))
  expect(image.hasAttribute('src')).toBe(false)
  expect(screen.queryByText(photo.caption)).toBeNull()
  expect(post.mock.calls[0]?.[3].aborted).toBe(true)
  await act(async () => recheck.resolve(ok(closed)))

  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
  expect(screen.queryByRole('img', photoImage)).toBeNull()
  expect(getPaths()).toEqual([openingPath, pagePath, detailPath, openingPath])
  expect(post).toHaveBeenCalledTimes(1)
})

it('aborta a concessão em trânsito e ignora sua resposta após a perda de acesso', async () => {
  const grant = request()
  get.mockResolvedValueOnce(ok(opened())).mockResolvedValueOnce(list()).mockResolvedValueOnce(detail())
    .mockResolvedValueOnce(problem(404, 'RESOURCE_NOT_FOUND'))
  post.mockReturnValueOnce(grant.pending)
  renderGallery()
  fireEvent.click(await screen.findByRole('button', photoButton))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))

  act(() => window.dispatchEvent(new Event('focus')))
  expect(post.mock.calls[0]?.[3].aborted).toBe(true)
  expect((await screen.findByRole('alert')).textContent).toContain('Evento indisponível para esta conta')
  await act(async () => grant.resolve(imageGrant()))

  expect(screen.queryByRole('img', photoImage)).toBeNull()
  expect(screen.queryByText(photo.caption)).toBeNull()
  expect(getPaths()).toEqual([openingPath, pagePath, detailPath, openingPath])
  expect(post).toHaveBeenCalledTimes(1)
})
