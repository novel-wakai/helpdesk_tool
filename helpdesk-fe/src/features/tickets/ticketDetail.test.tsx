import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import { currentUserQueryKey } from '../../api/queryClient'
import {
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  postTicketComment,
  type TicketDetail,
} from '../../api/tickets'
import { ticketDetailQueryKey } from '../../hooks/useTickets'
import { httpError, networkError } from '../../test/axiosError'
import { renderRoutes } from '../../test/render'
import {
  TICKET_DETAIL_ERROR_MESSAGE,
  TICKET_DETAIL_LOADING_MESSAGE,
  TICKET_NOT_FOUND_MESSAGE,
} from './presentational/TicketDetailPage'

// BE の API は呼ばず、応答を差し替える
vi.mock('../../api/auth', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  fetchCurrentUser: vi.fn(),
}))
vi.mock('../../api/tickets', () => ({
  fetchTickets: vi.fn(),
  createTicket: vi.fn(),
  fetchTicket: vi.fn(),
  fetchTicketHistories: vi.fn(),
  postTicketComment: vi.fn(),
  updateTicket: vi.fn(),
  changeTicketStatus: vi.fn(),
}))

const user: User = {
  id: 1,
  display_name: 'Test.Employee',
  email: 'aaa@example.com',
  role: 'employee',
}

const ticket: TicketDetail = {
  id: 7,
  title: 'プリンターが使えない',
  detail: '1 行目\n2 行目\n\n4 行目 <b>タグ</b>',
  is_public: false,
  status: 'in_progress',
  // 日本時間では 3 月 3 日の 0 時 30 分
  created_at: '2026-03-02T15:30:00.123456Z',
  requester_name: 'Test.Employee',
  assignee_name: 'Test.Support',
  can_edit: false,
  allowed_statuses: [],
  can_change_visibility: false,
  can_assign_self: false,
  can_unassign_self: false,
}

const detailHeading = () => screen.findByRole('heading', { name: 'チケット詳細' })
const loginHeading = () => screen.findByRole('heading', { name: 'ログイン' })
const findTitle = () => screen.findByRole('heading', { name: ticket.title })

/** ステータスの枠の、今のステータス（STEP の番号を除いた文字） */
const currentStatus = () =>
  within(screen.getByRole('region', { name: 'ステータス' }))
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'step')
    ?.textContent?.replace(/^STEP \d/, '')

/** 項目名（dt）に対応する値（dd）の文字 */
const valueOf = (label: string) => {
  const term = screen.getByText(label, { selector: 'dt' })
  return term.nextElementSibling?.textContent
}

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(user)
  vi.mocked(fetchTickets).mockReset()
  vi.mocked(fetchTickets).mockResolvedValue([])
  vi.mocked(fetchTicket).mockReset()
  vi.mocked(fetchTicketHistories).mockReset()
  vi.mocked(fetchTicketHistories).mockResolvedValue([])
  vi.mocked(postTicketComment).mockReset()
})

describe('チケットの内容（受け入れ要件）', () => {
  it('質問日・公開設定・要件・詳細・ステータスと、質問者・担当者を表示する', async () => {
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    renderRoutes('/tickets/7')

    expect(await findTitle()).toBeInTheDocument()
    // 要件の見出しには、「要件」という説明を結び付ける
    expect(screen.getByRole('heading', { name: ticket.title })).toHaveAccessibleDescription('要件')
    // 質問日は日本時間の日付と時刻
    expect(valueOf('質問日')).toBe('2026/03/03 00:30')
    // 今の設定と、見られる人の説明（変えられない人には、切り替えのボタンを出さない）
    expect(valueOf('公開設定')).toBe('非公開起票者・サポート担当・管理者だけが見られます')
    expect(currentStatus()).toBe('対応中')
    // 要件の枠には、ステータスの行を出さない（ステータスの枠に出す）
    expect(screen.queryByText('ステータス', { selector: 'dt' })).not.toBeInTheDocument()
    expect(valueOf('質問者')).toBe('Test.Employee')
    // 「担当者：」は読み上げ用（見た目には出さない）
    expect(valueOf('担当者')).toBe('担当者：Test.Support')
    expect(screen.getByRole('heading', { name: '詳細' })).toBeInTheDocument()
    expect(vi.mocked(fetchTicket).mock.calls[0][0]).toBe('7')
  })

  it('詳細の本文は、改行を残し、HTML のような文字も文字のまま表示する', async () => {
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    renderRoutes('/tickets/7')
    await findTitle()

    const detail = screen.getByText((_, element) => element?.textContent === ticket.detail, {
      selector: 'p',
    })

    expect(detail).toHaveStyle({ whiteSpace: 'pre-wrap' })
    expect(detail.querySelector('b')).toBeNull()
  })

  it.each([
    ['new', '新規質問'],
    ['assigned', '担当者割り当て済み'],
    ['in_progress', '対応中'],
    ['resolved', '解決済み'],
    ['closed', 'クローズ'],
  ] as const)('ステータス %s は「%s」と表示する', async (status, label) => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, status })
    renderRoutes('/tickets/7')
    await findTitle()

    expect(currentStatus()).toBe(label)
  })

  it('公開のチケットは「公開」、担当者がいないときは「未割当」と表示する', async () => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, is_public: true, assignee_name: null })
    renderRoutes('/tickets/7')
    await findTitle()

    expect(valueOf('公開設定')).toBe('公開すべての社員が見られます')
    expect(valueOf('担当者')).toBe('担当者：未割当')
  })

  it('チケットの ID は画面に出さない', async () => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, id: 4242 })
    renderRoutes('/tickets/4242')
    await findTitle()

    expect(screen.getByRole('main').textContent).not.toMatch(/4242/)
  })

  it('一覧のタイトルをクリックすると、そのチケットの内容を表示する', async () => {
    vi.mocked(fetchTickets).mockResolvedValue([ticket])
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    const { router } = renderRoutes('/tickets')

    fireEvent.click(await screen.findByRole('link', { name: ticket.title }))

    expect(await findTitle()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/tickets/7')
  })

  it('「チケット一覧」のリンクで、一覧に戻る', async () => {
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    const { router } = renderRoutes('/tickets/7')
    await findTitle()

    fireEvent.click(screen.getByRole('link', { name: 'チケット一覧' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'))
  })
})

describe('見つからないとき', () => {
  it('存在しない・見る権限がない（404）ときは「チケットが見つかりません」と一覧へのリンクを表示する', async () => {
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    renderRoutes('/tickets/7')

    expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_NOT_FOUND_MESSAGE)
    expect(screen.getByRole('link', { name: 'チケット一覧に戻る' })).toHaveAttribute(
      'href',
      '/tickets',
    )
    expect(screen.queryByRole('button', { name: '再読み込み' })).not.toBeInTheDocument()
    // 404 はやり直さない
    expect(fetchTicket).toHaveBeenCalledTimes(1)
  })

  it.each(['abc', '0', '01', '1.0', '2147483648'])(
    'ID が正しい形でない（%s）ときは、API を呼ばずに「チケットが見つかりません」を表示する',
    async (id) => {
      renderRoutes(`/tickets/${id}`)

      expect(await detailHeading()).toBeInTheDocument()
      expect(screen.getByRole('alert')).toHaveTextContent(TICKET_NOT_FOUND_MESSAGE)
      expect(fetchTicket).not.toHaveBeenCalled()
    },
  )
})

describe('読み込み中・エラー（開き直したとき）', () => {
  it('前に見つからなかったチケットを開き直しても、「読み込めませんでした」を出さず「読み込み中」にする', async () => {
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    const { router } = renderRoutes('/tickets/7')
    await screen.findByText(TICKET_NOT_FOUND_MESSAGE)
    await act(() => router.navigate('/tickets'))
    await screen.findByRole('heading', { name: 'チケット一覧' })
    // 開き直したときの取得は、まだ返ってこない
    vi.mocked(fetchTicket).mockReturnValue(new Promise(() => {}))

    await act(() => router.navigate(-1))

    await detailHeading()
    await vi.waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(TICKET_DETAIL_LOADING_MESSAGE),
    )
    expect(screen.queryByText(TICKET_DETAIL_ERROR_MESSAGE)).not.toBeInTheDocument()
  })

  it('一度も読み込めていないときに「再読み込み」を押しても、エラーの表示とボタンのまま待つ', async () => {
    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    renderRoutes('/tickets/7')
    await screen.findByRole('alert')
    const button = screen.getByRole('button', { name: '再読み込み' })
    vi.mocked(fetchTicket).mockReturnValue(new Promise(() => {}))

    fireEvent.click(button)

    await vi.waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(TICKET_DETAIL_ERROR_MESSAGE)
  })
})

describe('読み込み中・エラー', () => {
  it('読み込み中は「読み込み中」を表示する', async () => {
    vi.mocked(fetchTicket).mockReturnValue(new Promise(() => {}))
    renderRoutes('/tickets/7')
    await detailHeading()

    const status = screen.getByRole('status')
    await vi.waitFor(() => expect(status).toHaveTextContent(TICKET_DETAIL_LOADING_MESSAGE))
    expect(
      screen.getAllByText(TICKET_DETAIL_LOADING_MESSAGE, { ignore: '[aria-hidden="true"] *' }),
    ).toEqual([status])
  })

  it.each([
    ['500', () => httpError(500)],
    ['接続できない', () => networkError()],
  ])(
    '読み込めないとき（%s）は、エラーと「再読み込み」を表示し、押すと読み込み直す',
    async (_, error) => {
      vi.mocked(fetchTicket).mockRejectedValue(error())
      renderRoutes('/tickets/7')

      expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_DETAIL_ERROR_MESSAGE)
      expect(screen.queryByText(/status code|Network Error/)).not.toBeInTheDocument()

      vi.mocked(fetchTicket).mockResolvedValue(ticket)
      fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))

      expect(await findTitle()).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    },
  )

  it('読み直しに失敗したときは、前に読み込めた内容を出さず、エラーだけを表示する', async () => {
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    const { queryClient } = renderRoutes('/tickets/7')
    await findTitle()

    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(user.id, '7') }))

    expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_DETAIL_ERROR_MESSAGE)
    expect(screen.queryByRole('heading', { name: ticket.title })).not.toBeInTheDocument()
  })

  it('ログインが切れていた（401）ときは、ログイン画面に移る', async () => {
    vi.mocked(fetchTicket).mockRejectedValue(httpError(401))
    const { router } = renderRoutes('/tickets/7')

    expect(await loginHeading()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('ログインしていなければ、ログイン画面に移り、API を呼ばない', async () => {
    vi.mocked(fetchCurrentUser).mockResolvedValue(null)
    const { router } = renderRoutes('/tickets/7')

    expect(await loginHeading()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(fetchTicket).not.toHaveBeenCalled()
  })
})

describe('別のタブで、別のユーザーにログインし直したとき', () => {
  it('前のユーザーの内容を表示せず、新しいユーザーとして取り直す', async () => {
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    const { queryClient } = renderRoutes('/tickets/7')
    await findTitle()

    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    await act(async () =>
      queryClient.setQueryData(currentUserQueryKey, { ...user, id: 2, display_name: 'Test.B' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(TICKET_NOT_FOUND_MESSAGE)
    expect(screen.queryByRole('heading', { name: ticket.title })).not.toBeInTheDocument()
    expect(queryClient.getQueryData(ticketDetailQueryKey(user.id, '7'))).toBeUndefined()
  })
})
