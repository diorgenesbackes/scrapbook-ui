import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { getJson } from '../../lib/httpClient'
import { AppRoutes } from '../../routes/AppRoutes'
import { EventGallery } from './EventGallery'

vi.mock('../../lib/httpClient', () => ({ getJson: vi.fn() }))

type JsonResult = Awaited<ReturnType<typeof getJson>>

const api = vi.mocked(getJson)
const opening = '/api/v1/events/42/opening-status'
const gallery = '/api/v1/events/42/gallery'
const open: JsonResult = {
  kind: 'ok', payload: { contentState: 'open', serverTime: '2033-02-28T02:59:00Z' },
}
const closed: JsonResult = {
  kind: 'ok',
  payload: {
    contentState: 'closed', serverTime: '2033-02-28T02:59:00Z',
    opensOn: '2033-02-28', opensAt: '2033-02-28T03:00:00Z',
  },
}
const first = {
  id: 'text-20', recordId: '20', category: 'testimonial', mediaType: 'text',
  receivedAt: '2032-02-28T15:00:00', senderName: 'Primeira autora', caption: null,
  state: 'available', thumbnail: null,
}
const second = { ...first, id: 'text-21', recordId: '21', senderName: 'Segunda autora' }
const photo = {
  ...first, id: 'file-101', recordId: '41', category: 'moment', mediaType: 'photo',
  senderName: 'Autor das fotos', caption: 'Legenda do conjunto', state: 'processing',
}

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function page(items: readonly (typeof first | typeof photo)[], nextCursor: string | null = null): JsonResult {
  return { kind: 'ok', payload: { items, nextCursor, hasMore: nextCursor !== null } }
}

function request() {
  let resolve!: (result: JsonResult) => void
  const pending = new Promise<JsonResult>(complete => { resolve = complete })
  return { pending, resolve }
}

function renderGallery() {
  return render(<AppRoutes pathname="/meus-eventos/42/lembrancas" diagnosticsEnabled={false} />)
}

function item(author: string) {
  return { name: new RegExp('Abrir depoimento em texto de ' + author, 'i') }
}

function calls() {
  return api.mock.calls.map(([path]) => path)
}

it('mantém a troca de filtro feita antes de iniciar a consulta padrão', async () => {
  const filteredPath = gallery + '?filter=testimonial'
  const permission = new AbortController().signal
  const onSuspend = vi.fn()
  const onAccessIssue = vi.fn()
  api.mockImplementation(async path => {
    if (path === filteredPath) return page([first])
    if (path === gallery + '?filter=all') return page([])
    return { kind: 'network' }
  })

  function SelectFilterOnMount() {
    useLayoutEffect(() => {
      screen.getByRole('button', { name: 'Depoimentos' }).click()
    }, [])
    return <EventGallery eventId="42" initialNavigation={null} permission={permission} serverNow={() => 0}
      onSuspend={onSuspend} onAccessIssue={onAccessIssue} />
  }

  render(<SelectFilterOnMount />)

  expect(calls()).toEqual([filteredPath])
  expect(await screen.findByRole('button', item(first.senderName))).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Depoimentos', pressed: true })).toBeTruthy()
})

it('aborta e reinicia a consulta inicial durante a montagem em Strict Mode', async () => {
  api.mockResolvedValueOnce(open).mockResolvedValueOnce(open)
    .mockReturnValueOnce(request().pending).mockResolvedValueOnce(page([first]))
  const { unmount } = render(<AppRoutes pathname="/meus-eventos/42/lembrancas" diagnosticsEnabled={false} />,
    { reactStrictMode: true })

  expect(await screen.findByRole('button', item(first.senderName))).toBeTruthy()
  const pageRequests = api.mock.calls.filter(([path]) => path === gallery + '?filter=all')
  expect(pageRequests.map(([, signal]) => signal.aborted)).toEqual([true, false])
  unmount()
  expect(pageRequests.map(([, signal]) => signal.aborted)).toEqual([true, true])
})

it('aborta a página anterior ao trocar de filtro e ignora seu conteúdo tardio', async () => {
  const all = request()
  api.mockResolvedValueOnce(open)
    .mockReturnValueOnce(all.pending)
    .mockResolvedValueOnce(page([photo]))
  renderGallery()

  await screen.findByRole('button', { name: 'Tudo', pressed: true })
  await waitFor(() => expect(calls()).toEqual([opening, gallery + '?filter=all']))
  fireEvent.click(screen.getByRole('button', { name: 'Momentos' }))

  await screen.findByText('Legenda do conjunto')
  expect(screen.getByRole('button', { name: 'Momentos', pressed: true })).toBeTruthy()
  expect(calls()).toEqual([opening, gallery + '?filter=all', gallery + '?filter=moment'])
  expect(api.mock.calls[1]?.[1].aborted).toBe(true)
  await act(async () => all.resolve(page([first], 'cursor-antigo')))
  expect(screen.queryByRole('button', item(first.senderName))).toBeNull()
  expect(screen.queryByRole('button', { name: 'Próxima página' })).toBeNull()
})

it('abre o texto da página filtrada e restaura página, seleção de filtro e foco na volta', async () => {
  const text = 'Lembrança <em>guardada</em> com carinho.'
  const scrollTo = vi.fn()
  vi.stubGlobal('scrollTo', scrollTo)
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([first], 'cursor-pagina-2'))
    .mockResolvedValueOnce(page([second]))
    .mockResolvedValueOnce({ kind: 'ok', payload: { ...second, text, durationSeconds: null } })
  renderGallery()

  await screen.findByText('Nenhuma lembrança neste filtro.')
  fireEvent.click(screen.getByRole('button', { name: 'Depoimentos', pressed: false }))
  await screen.findByRole('button', item(first.senderName))
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
  vi.stubGlobal('scrollY', 260)
  fireEvent.click(await screen.findByRole('button', item(second.senderName)))

  expect(await screen.findByRole('heading', { name: 'Visualizar lembrança' })).toBeTruthy()
  expect(await screen.findByText(text)).toBeTruthy()
  vi.stubGlobal('scrollY', 0)
  fireEvent.click(screen.getByRole('button', { name: 'Voltar à galeria' }))

  expect(await screen.findByRole('button', { name: 'Depoimentos', pressed: true })).toBeTruthy()
  const source = await screen.findByRole('button', item(second.senderName))
  await waitFor(() => expect(document.activeElement).toBe(source))
  expect(scrollTo).toHaveBeenCalledWith(0, 260)
  expect(screen.queryByRole('button', item(first.senderName))).toBeNull()
  expect(screen.queryByText(text)).toBeNull()
  expect(calls()).toEqual([
    opening, gallery + '?filter=all', gallery + '?filter=testimonial',
    gallery + '?filter=testimonial&cursor=cursor-pagina-2', gallery + '/text-21',
  ])
})

it('reconsulta a página e o detalhe após verificar a abertura e recupera o ponto de retorno', async () => {
  const recheck = request()
  const refreshedPage = request()
  const refreshedDetail = request()
  const filteredPath = gallery + '?filter=testimonial'
  const cursorPath = filteredPath + '&cursor=cursor-pagina-2'
  const detailPath = gallery + '/text-21'
  const updatedItem = { ...second, senderName: 'Autora da página revalidada' }
  const scrollTo = vi.fn()
  vi.stubGlobal('scrollTo', scrollTo)

  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([first], 'cursor-pagina-2'))
    .mockResolvedValueOnce(page([second]))
    .mockResolvedValueOnce({ kind: 'ok', payload: { ...second, text: 'Texto anterior', durationSeconds: null } })
    .mockReturnValueOnce(recheck.pending)
    .mockImplementation(path => {
      if (path === cursorPath) return refreshedPage.pending
      if (path === detailPath) return refreshedDetail.pending
      return Promise.resolve({ kind: 'network' })
    })
  renderGallery()

  await screen.findByText('Nenhuma lembrança neste filtro.')
  fireEvent.click(screen.getByRole('button', { name: 'Depoimentos', pressed: false }))
  await screen.findByRole('button', item(first.senderName))
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
  vi.stubGlobal('scrollY', 260)
  fireEvent.click(await screen.findByRole('button', item(second.senderName)))
  await screen.findByText('Texto anterior')
  expect(calls()).toEqual([opening, gallery + '?filter=all', filteredPath, cursorPath, detailPath])
  const detailSignal = api.mock.calls.find(([path]) => path === detailPath)?.[1]
  const initialRequests = calls().length

  act(() => window.dispatchEvent(new Event('focus')))
  expect(screen.getByText('Verificando a abertura…')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Visualizar lembrança' })).toBeNull()
  expect(screen.queryByText('Texto anterior')).toBeNull()
  expect(detailSignal?.aborted).toBe(true)
  expect(calls().slice(initialRequests)).toEqual([opening])

  await act(async () => recheck.resolve(open))
  await waitFor(() => expect(calls().slice(initialRequests)).toContain(cursorPath))
  expect(screen.queryByText('Texto anterior')).toBeNull()
  expect(screen.queryByText(second.senderName)).toBeNull()
  await act(async () => refreshedPage.resolve(page([updatedItem])))
  await waitFor(() => expect(calls().slice(initialRequests)).toContain(detailPath))
  expect(screen.queryByText('Texto anterior')).toBeNull()
  await act(async () => refreshedDetail.resolve({
    kind: 'ok', payload: { ...updatedItem, text: 'Texto revalidado', durationSeconds: null },
  }))
  expect(await screen.findByText('Texto revalidado')).toBeTruthy()

  vi.stubGlobal('scrollY', 0)
  fireEvent.click(screen.getByRole('button', { name: 'Voltar à galeria' }))
  const source = await screen.findByRole('button', item(updatedItem.senderName))
  expect(screen.getByRole('button', { name: 'Depoimentos', pressed: true })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Página anterior' })).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(source))
  expect(scrollTo).toHaveBeenCalledWith(0, 260)
  expect(calls().slice(initialRequests)).toHaveLength(3)
})

it('descarta o detalhe em trânsito ao fechar e reinicia a galeria ao reabrir', async () => {
  const detail = request()
  const recheck = request()
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([first], 'cursor-pagina-2'))
    .mockResolvedValueOnce(page([second]))
    .mockReturnValueOnce(detail.pending)
    .mockReturnValueOnce(recheck.pending)
    .mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([photo]))
  renderGallery()

  await screen.findByText('Nenhuma lembrança neste filtro.')
  fireEvent.click(screen.getByRole('button', { name: 'Depoimentos', pressed: false }))
  await screen.findByRole('button', item(first.senderName))
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
  fireEvent.click(await screen.findByRole('button', item(second.senderName)))
  const detailPath = gallery + '/text-21'
  await waitFor(() => expect(calls().at(-1)).toBe(detailPath))
  act(() => window.dispatchEvent(new Event('focus')))

  expect(screen.queryByRole('heading', { name: 'Visualizar lembrança' })).toBeNull()
  expect(screen.queryByText(second.senderName)).toBeNull()
  expect(api.mock.calls.find(([path]) => path === detailPath)?.[1].aborted).toBe(true)
  await act(async () => detail.resolve({ kind: 'ok', payload: { ...second, text: 'Texto fora de hora', durationSeconds: null } }))
  expect(screen.queryByText('Texto fora de hora')).toBeNull()
  await act(async () => recheck.resolve(closed))
  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()

  act(() => window.dispatchEvent(new Event('focus')))
  await screen.findByText(photo.senderName)
  expect(screen.getByRole('button', { name: 'Tudo', pressed: true })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Página anterior' })).toBeNull()
  expect(screen.queryByText(second.senderName)).toBeNull()
  expect(calls()).toEqual([
    opening, gallery + '?filter=all', gallery + '?filter=testimonial',
    gallery + '?filter=testimonial&cursor=cursor-pagina-2', detailPath, opening,
    opening, gallery + '?filter=all',
  ])
})

it('remove conteúdo antes de suspender a página e confirma a abertura ao sair do cache', async () => {
  const recheck = request()
  api.mockResolvedValueOnce(open).mockResolvedValueOnce(page([first])).mockReturnValueOnce(recheck.pending)
  renderGallery()

  await screen.findByRole('button', item(first.senderName))
  act(() => {
    window.dispatchEvent(new Event('pagehide'))
    expect(screen.queryByText(first.senderName)).toBeNull()
  })
  expect(calls()).toEqual([opening, gallery + '?filter=all'])

  act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  expect(calls()).toEqual([opening, gallery + '?filter=all', opening])
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  await act(async () => recheck.resolve(closed))
  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
})

it('limpa conteúdo e paginação se o detalhe perde a sessão', async () => {
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([first], 'cursor-pagina-2'))
    .mockResolvedValueOnce({ kind: 'http', status: 401, payload: null, retryAfter: null })
  renderGallery()

  fireEvent.click(await screen.findByRole('button', item(first.senderName)))

  expect((await screen.findByRole('alert')).textContent).toContain('Sua sessão terminou')
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  expect(screen.queryByText(first.senderName)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Próxima página' })).toBeNull()
})

it('consulta o vínculo após um detalhe ausente e descarta o contexto se a conta perdeu acesso', async () => {
  const recheck = request()
  const missing: JsonResult = { kind: 'http', status: 404, payload: null, retryAfter: null }
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([first], 'cursor-pagina-2'))
    .mockResolvedValueOnce(missing)
    .mockReturnValueOnce(recheck.pending)
  renderGallery()

  fireEvent.click(await screen.findByRole('button', item(first.senderName)))

  await screen.findByText('Verificando a abertura…')
  expect(screen.queryByText(first.senderName)).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Visualizar lembrança' })).toBeNull()
  await act(async () => recheck.resolve(missing))
  expect((await screen.findByRole('alert')).textContent).toContain('Evento indisponível para esta conta')
  expect(calls()).toEqual([opening, gallery + '?filter=all', gallery + '/text-20', opening])
})

it('consulta somente a abertura após a galeria informar que o conteúdo foi fechado', async () => {
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce({
      kind: 'http', status: 403, payload: { code: 'EVENT_CONTENT_LOCKED' }, retryAfter: null,
    })
    .mockResolvedValueOnce(closed)
  renderGallery()

  expect(await screen.findByRole('timer', { name: 'Tempo até a abertura' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  expect(calls()).toEqual([opening, gallery + '?filter=all', opening])
})

it('reconfirma a abertura antes de reiniciar o filtro após um cursor recusado', async () => {
  const recheck = request()
  api.mockResolvedValueOnce(open)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([first], 'cursor-expirado'))
    .mockResolvedValueOnce({
      kind: 'http', status: 400, payload: { code: 'REQUEST_VALIDATION_FAILED', errors: { cursor: ['Inválido'] } },
      retryAfter: null,
    })
    .mockReturnValueOnce(recheck.pending)
    .mockResolvedValueOnce(page([second]))
  renderGallery()

  await screen.findByText('Nenhuma lembrança neste filtro.')
  fireEvent.click(screen.getByRole('button', { name: 'Depoimentos', pressed: false }))
  await screen.findByRole('button', item(first.senderName))
  fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
  await waitFor(() => expect(calls()).toEqual([
    opening, gallery + '?filter=all', gallery + '?filter=testimonial',
    gallery + '?filter=testimonial&cursor=cursor-expirado', opening,
  ]))
  expect(screen.queryByText(first.senderName)).toBeNull()

  await act(async () => recheck.resolve(open))
  await screen.findByRole('button', item(second.senderName))
  expect(screen.getByRole('button', { name: 'Depoimentos', pressed: true })).toBeTruthy()
  expect(calls().at(-1)).toBe(gallery + '?filter=testimonial')
})

it('mostra os estados da foto sem solicitar ou renderizar mídia', async () => {
  const unavailable = { ...photo, id: 'file-102', state: 'unavailable' }
  api.mockResolvedValueOnce(open).mockResolvedValueOnce(page([photo, unavailable]))
  const { container } = renderGallery()

  expect(await screen.findByText('Processando')).toBeTruthy()
  expect(screen.getByText(/Mídia temporariamente indisponível/)).toBeTruthy()
  expect(screen.getAllByText('Legenda do conjunto')).toHaveLength(2)
  expect(container.querySelector('img, audio, video')).toBeNull()
  expect(calls()).toEqual([opening, gallery + '?filter=all'])
})

it('distingue carregamento, falha de rede e galeria vazia e permite nova consulta', async () => {
  const pending = request()
  api.mockResolvedValueOnce(open).mockReturnValueOnce(pending.pending).mockResolvedValueOnce(page([]))
  renderGallery()

  expect((await screen.findByText('Carregando lembranças…')).getAttribute('role')).toBe('status')
  await act(async () => pending.resolve({ kind: 'network' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Não foi possível carregar as lembranças.')
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))

  expect((await screen.findByText('Nenhuma lembrança neste filtro.')).getAttribute('role')).toBe('status')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(calls()).toEqual([opening, gallery + '?filter=all', gallery + '?filter=all'])
})
