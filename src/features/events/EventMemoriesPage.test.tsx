import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getJson } from '../../lib/httpClient'
import { AppRoutes } from '../../routes/AppRoutes'

vi.mock('../../lib/httpClient', () => ({ getJson: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.useRealTimers()
})

type JsonResult = Awaited<ReturnType<typeof getJson>>

const api = vi.mocked(getJson)
const endpoint = '/api/v1/events/1/opening-status'
const serverTime = '2033-02-28T02:59:00Z'
const closed: JsonResult = {
  kind: 'ok',
  payload: { contentState: 'closed', opensOn: '2033-02-28', serverTime, opensAt: '2033-02-28T03:00:00Z' },
}
const open: JsonResult = { kind: 'ok', payload: { contentState: 'open', serverTime } }
const emptyPage: JsonResult = { kind: 'ok', payload: { items: [], nextCursor: null, hasMore: false } }

it('ignora resposta pendente ao trocar de evento e só consulta a abertura', async () => {
  let release!: (result: JsonResult) => void
  api.mockImplementation(path => path === endpoint
    ? new Promise(resolve => { release = resolve })
    : Promise.resolve(closed))

  const app = render(<AppRoutes pathname="/meus-eventos/1/lembrancas" diagnosticsEnabled={false} />)
  expect(screen.getByRole('status').textContent).toContain('Verificando')
  expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint])
  app.rerender(<AppRoutes pathname="/meus-eventos/2/lembrancas" diagnosticsEnabled={false} />)

  expect((await screen.findByRole('timer', { name: 'Tempo até a abertura' })).textContent).toContain('1 minuto')
  expect(api.mock.calls[0]?.[1].aborted).toBe(true)
  await act(async () => release(open))
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, '/api/v1/events/2/opening-status'])
})

it('descarta resposta antiga ao voltar e limpa a tela se a sessão expirou', async () => {
  let release!: (result: JsonResult) => void
  api.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    .mockResolvedValue({ kind: 'http', status: 401, payload: null, retryAfter: null })
  render(<AppRoutes pathname="/meus-eventos/1/lembrancas" diagnosticsEnabled={false} />)

  act(() => window.dispatchEvent(new Event('focus')))
  expect((await screen.findByRole('alert')).textContent).toContain('Sua sessão terminou')
  expect(api.mock.calls[0]?.[1].aborted).toBe(true)
  await act(async () => release(open))
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  expect(screen.queryByRole('timer')).toBeNull()
  expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, endpoint])
})

it('orienta a conta sem vínculo sem consultar a galeria', async () => {
  api.mockResolvedValue({ kind: 'http', status: 404, payload: null, retryAfter: null })
  render(<AppRoutes pathname="/meus-eventos/1/lembrancas" diagnosticsEnabled={false} />)

  expect((await screen.findByRole('alert')).textContent).toContain('Evento indisponível para esta conta')
  expect(screen.getByRole('link', { name: 'Voltar a Meus eventos' }).getAttribute('href')).toBe('/meus-eventos')
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
  expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint])
})

it('usa o tempo do servidor, reconsulta no limite e aguarda a autorização', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  let authorize!: (result: JsonResult) => void
  api.mockResolvedValueOnce({
    kind: 'ok', payload: { contentState: 'closed', opensOn: '2033-02-28', serverTime, opensAt: '2033-02-28T02:59:02Z' },
  }).mockImplementationOnce(() => new Promise(resolve => { authorize = resolve }))
    .mockResolvedValue(emptyPage)

  render(<AppRoutes pathname="/meus-eventos/1/lembrancas" diagnosticsEnabled={false} />)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
  expect(screen.getByRole('timer').textContent).toContain('1 minuto')
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
  expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, endpoint])
  expect(screen.getByRole('status').textContent).toContain('Verificando')
  await act(async () => authorize(open))
  expect(screen.getByRole('region', { name: 'Galeria de lembranças' })).toBeTruthy()
  expect(api.mock.calls[2]?.[0]).toMatch(/^\/api\/v1\/events\/1\/gallery(?:\?|$)/)
})

it('substitui a galeria pelo bloco de data quando a política volta a fechar', async () => {
  api.mockImplementation(path => Promise.resolve(path === endpoint ? closed : emptyPage))
    .mockResolvedValueOnce(open)
  render(<AppRoutes pathname="/meus-eventos/1/lembrancas" diagnosticsEnabled={false} />)

  await screen.findByRole('region', { name: 'Galeria de lembranças' })
  act(() => window.dispatchEvent(new Event('focus')))
  expect((await screen.findByRole('timer')).textContent).toContain('1 minuto')
  expect(screen.queryByRole('region', { name: 'Galeria de lembranças' })).toBeNull()
})
