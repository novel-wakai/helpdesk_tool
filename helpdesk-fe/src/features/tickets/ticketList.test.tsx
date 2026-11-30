import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import { currentUserQueryKey } from '../../api/queryClient'
import { fetchTickets, type TicketListItem } from '../../api/tickets'
import { ticketListQueryKey } from '../../hooks/useTickets'
import { httpError, networkError } from '../../test/axiosError'
import { renderRoutes } from '../../test/render'
import {
  TICKET_LIST_EMPTY_MESSAGE,
  TICKET_LIST_ERROR_MESSAGE,
  TICKET_LIST_LOADING_MESSAGE,
} from './presentational/TicketListPage'
import { TICKET_NOT_FOUND_MESSAGE } from './presentational/TicketDetailPage'

// BE の API は呼ばず、応答を差し替える
vi.mock('../../api/auth', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  fetchCurrentUser: vi.fn(),
}))
vi.mock('../../api/tickets', () => ({
  fetchTickets: vi.fn(),
  createTicket: vi.fn(),
}))

const user: User = {
  id: 1,
  display_name: 'Test.Employee',
  email: 'aaa@example.com',
  role: 'employee',
}

const ticket = (overrides: Partial<TicketListItem>): TicketListItem => ({
  id: 1,
  title: 'タイトル',
  is_public: true,
  status: 'new',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: null,
  ...overrides,
})

/** BE が返す順（質問日の新しい順）の、テスト用のチケット */
const tickets: TicketListItem[] = [
  ticket({
    id: 12,
    title: '担当者がいる非公開のチケット',
    is_public: false,
    status: 'in_progress',
    // 日本時間では 3 月 3 日の 0 時 30 分
    created_at: '2026-03-02T15:30:00.123456Z',
    requester_name: 'Test.Employee',
    assignee_name: 'Test.Support',
  }),
  ticket({
    id: 7,
    title: '未割当の公開のチケット',
    is_public: true,
    status: 'new',
    created_at: '2026-03-01T09:00:00.000000Z',
    requester_name: 'Test.Employee2',
    assignee_name: null,
  }),
]

const ticketHeading = () => screen.findByRole('heading', { name: 'チケット一覧' })
const detailHeading = () => screen.findByRole('heading', { name: 'チケット詳細' })
const loginHeading = () => screen.findByRole('heading', { name: 'ログイン' })

/** 表の行（見出しの行を除く）の、セルの文字 */
const bodyRows = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    )

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(user)
  vi.mocked(fetchTickets).mockReset()
})

describe('チケット一覧の表', () => {
  it('Jira の項目（質問日・タイトル・公開状況・ステータス・質問者・サポート担当者）の列を、この順に表示する', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    renderRoutes('/tickets')

    // 表には、見出しと同じ名前を付ける（読み上げソフトで、何の表かが分かるように）
    await screen.findByRole('table', { name: 'チケット一覧' })

    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent)
    expect(headers).toEqual([
      '質問日',
      'タイトル',
      '公開状況',
      'ステータス',
      '質問者',
      'サポート担当者',
    ])
  })

  it('BE が返した順に、日本語の表記で表示する（日本時間の日付・公開/非公開・ステータス・未割当）', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    renderRoutes('/tickets')

    await screen.findByRole('table')

    expect(bodyRows()).toEqual([
      [
        '2026/03/03',
        '担当者がいる非公開のチケット',
        '非公開',
        '対応中',
        'Test.Employee',
        'Test.Support',
      ],
      ['2026/03/01', '未割当の公開のチケット', '公開', '新規質問', 'Test.Employee2', '未割当'],
    ])
    // ID は出さない（ほかの文字と一緒に出すことも含めて）
    expect(screen.getByRole('table').textContent).not.toMatch(/\b(12|7)\b/)
  })

  it('タイトルに HTML のような文字があっても、文字のまま表示する', async () => {
    vi.mocked(fetchTickets).mockResolvedValue([
      ticket({ id: 3, title: '<img src=x onerror=alert(1)>' }),
    ])
    renderRoutes('/tickets')

    const link = await screen.findByRole('link', { name: '<img src=x onerror=alert(1)>' })

    expect(link.querySelector('img')).toBeNull()
  })
})

describe('タイトルのリンク（受け入れ要件）', () => {
  it('タイトルの文字は、そのチケットの詳細画面へのリンク（新しいタブでも開ける本物のリンク）', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    renderRoutes('/tickets')

    const link = await screen.findByRole('link', { name: '担当者がいる非公開のチケット' })

    expect(link).toHaveAttribute('href', '/tickets/12')
    expect(screen.getByRole('link', { name: '未割当の公開のチケット' })).toHaveAttribute(
      'href',
      '/tickets/7',
    )
  })

  it('タイトル以外（行のほかのセル）はリンクにしない', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    renderRoutes('/tickets')

    await screen.findByRole('table')

    const rowLinks = within(screen.getByRole('table')).getAllByRole('link')
    expect(rowLinks.map((link) => link.textContent)).toEqual([
      '担当者がいる非公開のチケット',
      '未割当の公開のチケット',
    ])
  })

  it('タイトルをクリックすると、そのチケットの詳細画面に移る', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { router } = renderRoutes('/tickets')

    fireEvent.click(await screen.findByRole('link', { name: '未割当の公開のチケット' }))

    expect(await detailHeading()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/tickets/7')
  })
})

describe('別のタブで、別のユーザーにログインし直したとき', () => {
  it('ログイン中のユーザーが替わったら、前のユーザーの一覧を表示せず、新しいユーザーの一覧を取得する', async () => {
    const otherUser: User = { ...user, id: 2, display_name: 'Test.Employee2' }
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { queryClient } = renderRoutes('/tickets')
    await screen.findByRole('link', { name: '担当者がいる非公開のチケット' })

    // 別のタブでログインし直し、このタブに戻ってきてログイン中のユーザーを取り直した
    let resolveOtherList: (value: TicketListItem[]) => void = () => {}
    vi.mocked(fetchTickets).mockReturnValue(
      new Promise((resolve) => {
        resolveOtherList = resolve
      }),
    )
    act(() => queryClient.setQueryData(currentUserQueryKey, otherUser))

    // 新しいユーザーの一覧が届くまでは、前のユーザーの一覧を出さない
    await vi.waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument())
    expect(screen.queryByText('担当者がいる非公開のチケット')).not.toBeInTheDocument()

    await act(async () => resolveOtherList([ticket({ id: 30, title: '別のユーザーのチケット' })]))
    expect(await screen.findByRole('link', { name: '別のユーザーのチケット' })).toBeInTheDocument()
  })

  it('前のユーザーのつもりで取得中だった一覧（中身は新しいユーザーのもの）を、前のユーザーのデータとして残さない', async () => {
    const otherUser: User = { ...user, id: 2, display_name: 'Test.Employee2' }
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { queryClient } = renderRoutes('/tickets')
    await screen.findByRole('link', { name: '担当者がいる非公開のチケット' })

    // このタブに戻ってきて、前のユーザーの一覧の取り直しが始まった。Cookie はすでに別のユーザーのもの
    let resolveStale: (value: TicketListItem[]) => void = () => {}
    vi.mocked(fetchTickets).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStale = resolve
      }),
    )
    await act(async () => {
      void queryClient.refetchQueries({ queryKey: ticketListQueryKey(user.id) })
    })
    // 同時に取り直したログイン中のユーザーが、別のユーザーとして返った
    const othersPrivate = [
      ticket({ id: 40, title: '別のユーザーの非公開チケット', is_public: false }),
    ]
    vi.mocked(fetchTickets).mockResolvedValue(othersPrivate)
    act(() => queryClient.setQueryData(currentUserQueryKey, otherUser))
    await screen.findByRole('link', { name: '別のユーザーの非公開チケット' })
    // 前のユーザーのつもりで取得していた応答が、遅れて届いた
    await act(async () => resolveStale(othersPrivate))

    expect(queryClient.getQueryData(ticketListQueryKey(user.id))).toBeUndefined()

    // あとで前のユーザーがログインし直しても、別のユーザーの一覧は表示しない
    vi.mocked(fetchTickets).mockReturnValue(new Promise(() => {}))
    await act(async () => queryClient.setQueryData(currentUserQueryKey, user))
    // ヘッダーが前のユーザーに替わった（画面が描き直された）ことを確かめてから見る
    await screen.findByText(user.display_name)
    expect(screen.queryByText('別のユーザーの非公開チケット')).not.toBeInTheDocument()
  })
})

describe('読み込み中・0 件・エラー', () => {
  it('読み込み中は「読み込み中」を表示する', async () => {
    vi.mocked(fetchTickets).mockReturnValue(new Promise(() => {}))
    renderRoutes('/tickets')

    await ticketHeading()

    // 読み上げの場所は、最初は空で置き、画面に出たあとで「読み込み中」を入れる
    // （あとから変わった中身だけを読み上げる読み上げソフトでも、読み上げられるように）
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('')
    await vi.waitFor(() => expect(status).toHaveTextContent(TICKET_LIST_LOADING_MESSAGE))
    // 見た目の「読み込み中」は読み上げの対象から外す（2 回読まれないように）
    expect(
      screen.getAllByText(TICKET_LIST_LOADING_MESSAGE, { ignore: '[aria-hidden="true"] *' }),
    ).toEqual([status])
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('チケットがなければ「チケットはありません」を表示する', async () => {
    vi.mocked(fetchTickets).mockResolvedValue([])
    renderRoutes('/tickets')

    expect(await screen.findByText(TICKET_LIST_EMPTY_MESSAGE)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it.each([
    ['500', () => httpError(500)],
    ['接続できない', () => networkError()],
  ])(
    '読み込めないとき（%s）は、エラーと「再読み込み」を表示し、押すと読み込み直す',
    async (_, error) => {
      vi.mocked(fetchTickets).mockRejectedValue(error())
      renderRoutes('/tickets')

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(TICKET_LIST_ERROR_MESSAGE)
      // エラーの中身（内部の情報）は出さない
      expect(screen.queryByText(/status code|Network Error/)).not.toBeInTheDocument()

      vi.mocked(fetchTickets).mockResolvedValue(tickets)
      fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))

      expect(
        await screen.findByRole('link', { name: '担当者がいる非公開のチケット' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    },
  )

  it('読み直しに失敗したときは、前に読み込めた一覧を出さず、エラーだけを表示する', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { queryClient } = renderRoutes('/tickets')
    await screen.findByRole('table')

    vi.mocked(fetchTickets).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketListQueryKey(user.id) }))

    expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_LIST_ERROR_MESSAGE)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('再読み込みでも失敗したときは、エラーの表示を作り直す（読み上げソフトが、もう一度読み上げる）', async () => {
    // 一度読み込めた一覧があると、読み直しの間もエラーの状態が続く（読み込み中に戻らない）。
    // そのときも、失敗のたびにエラーの表示を作り直すことを確かめる
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { queryClient } = renderRoutes('/tickets')
    await screen.findByRole('table')
    vi.mocked(fetchTickets).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketListQueryKey(user.id) }))
    const firstAlert = await screen.findByRole('alert')

    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))

    await vi.waitFor(() => expect(screen.getByRole('alert')).not.toBe(firstAlert))
    expect(screen.getByRole('alert')).toHaveTextContent(TICKET_LIST_ERROR_MESSAGE)
    expect(fetchTickets).toHaveBeenCalledTimes(1 + 4 + 4)
  })

  it('一度も読み込めていないときに「再読み込み」を押しても、キーボードのフォーカスはボタンに残る', async () => {
    vi.mocked(fetchTickets).mockRejectedValue(httpError(500))
    renderRoutes('/tickets')
    await screen.findByRole('alert')
    const button = screen.getByRole('button', { name: '再読み込み' })
    button.focus()
    let rejectRetry: (error: unknown) => void = () => {}
    vi.mocked(fetchTickets).mockReturnValue(
      new Promise((_, reject) => {
        rejectRetry = reject
      }),
    )

    fireEvent.click(button)

    // 読み直しの間も、エラーの表示とボタンのまま（ボタンは押せないことを知らせる）
    await vi.waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeInTheDocument()
    expect(document.activeElement).toBe(button)
    expect(
      screen.queryByText(TICKET_LIST_LOADING_MESSAGE, { ignore: '[role="status"]' }),
    ).not.toBeInTheDocument()
    // 読み直しの間に押しても、もう一度は送らない
    const callsBefore = vi.mocked(fetchTickets).mock.calls.length
    fireEvent.click(button)
    expect(vi.mocked(fetchTickets).mock.calls.length).toBe(callsBefore)

    vi.mocked(fetchTickets).mockRejectedValue(httpError(500))
    await act(async () => rejectRetry(httpError(500)))

    await vi.waitFor(() => expect(button).toHaveAttribute('aria-busy', 'false'))
    expect(document.activeElement).toBe(button)
    expect(screen.getByRole('alert')).toHaveTextContent(TICKET_LIST_ERROR_MESSAGE)
  })

  it('一度読み込めた一覧があるとき、読み直しの間に「再読み込み」をもう一度押しても、もう一度は送らない', async () => {
    // 一覧があるときは、TanStack Query は取得中の読み直しを止めて、もう一度送る（一覧がないときはまとめる）
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { queryClient } = renderRoutes('/tickets')
    await screen.findByRole('table')
    vi.mocked(fetchTickets).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketListQueryKey(user.id) }))
    const button = await screen.findByRole('button', { name: '再読み込み' })
    vi.mocked(fetchTickets).mockReturnValue(new Promise(() => {}))
    fireEvent.click(button)
    await vi.waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    const callsBefore = vi.mocked(fetchTickets).mock.calls.length

    fireEvent.click(button)

    expect(vi.mocked(fetchTickets).mock.calls.length).toBe(callsBefore)
  })

  it('ログインが切れていた（401）ときは、ログイン画面に移る', async () => {
    vi.mocked(fetchTickets).mockRejectedValue(httpError(401))
    const { router } = renderRoutes('/tickets')

    expect(await loginHeading()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })
})

describe('チケット詳細の画面（今は枠だけ）', () => {
  it('見出しと、一覧に戻るリンクを表示する。チケットの API は呼ばない', async () => {
    renderRoutes('/tickets/7')

    expect(await detailHeading()).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'チケット一覧' })).toHaveAttribute('href', '/tickets')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fetchTickets).not.toHaveBeenCalled()
    // URL の ID は画面に出さない（ほかの文字と一緒に出すことも含めて）
    expect(screen.getByRole('main').textContent).not.toMatch(/7/)
  })

  it('「チケット一覧」のリンクで、一覧に戻る', async () => {
    vi.mocked(fetchTickets).mockResolvedValue(tickets)
    const { router } = renderRoutes('/tickets/7')

    fireEvent.click(await screen.findByRole('link', { name: 'チケット一覧' }))

    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/tickets')
  })

  it.each(['abc', '0', '01', '1.0', '2147483648'])(
    'ID が正しい形でない（%s）ときは「チケットが見つかりません」を表示する',
    async (id) => {
      renderRoutes(`/tickets/${id}`)

      expect(await detailHeading()).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(TICKET_NOT_FOUND_MESSAGE)
    },
  )

  it('ログインしていなければ、ログイン画面に移る', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue(null)
    const { router } = renderRoutes('/tickets/7')

    expect(await loginHeading()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })
})
