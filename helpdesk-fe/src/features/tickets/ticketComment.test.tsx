import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  postTicketComment,
  type TicketDetail,
  type TicketHistoryItem,
} from '../../api/tickets'
import { httpError, networkError } from '../../test/axiosError'
import { ticketDetailQueryKey } from '../../hooks/useTickets'
import { renderRoutes } from '../../test/render'
import {
  TICKET_HISTORY_EMPTY_MESSAGE,
  TICKET_HISTORY_ERROR_MESSAGE,
} from './presentational/TicketHistoryList'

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
  detail: '詳細',
  is_public: true,
  status: 'in_progress',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: 'Test.Support',
  can_edit: false,
  allowed_statuses: [],
  can_change_visibility: false,
  can_assign_self: false,
  can_unassign_self: false,
}

const history = (id: number, overrides: Partial<TicketHistoryItem> = {}): TicketHistoryItem => ({
  id,
  kind: 'comment',
  // 日本時間では 3 月 3 日の 0 時 30 分
  created_at: '2026-03-02T15:30:00.000000Z',
  actor_name: 'Test.Support',
  content: `履歴 ${id}`,
  parent_id: null,
  ...overrides,
})

const findTitle = () => screen.findByRole('heading', { name: ticket.title })
const commentInput = () => screen.getByRole('textbox', { name: /質問・返信の内容/ })
const sendButton = () => screen.getByRole('button', { name: '送信' })
const historySection = () => screen.getByRole('region', { name: '対応履歴' })
const historyItems = () => within(historySection()).queryAllByRole('listitem')

/** 表示中のトーストのうち、タイトルが text と同じもの */
const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async () => {
  const rendered = renderRoutes('/tickets/7')
  await findTitle()
  return rendered
}

const send = (content: string) => {
  fireEvent.change(commentInput(), { target: { value: content } })
  fireEvent.click(sendButton())
}

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(user)
  vi.mocked(fetchTickets).mockReset()
  vi.mocked(fetchTickets).mockResolvedValue([])
  vi.mocked(fetchTicket).mockReset()
  vi.mocked(fetchTicket).mockResolvedValue(ticket)
  vi.mocked(fetchTicketHistories).mockReset()
  vi.mocked(fetchTicketHistories).mockResolvedValue([])
  vi.mocked(postTicketComment).mockReset()
})

describe('質疑応答の入力欄（受け入れ要件）', () => {
  it('チケット詳細に、質問・返信を入力するテキストエリアと送信ボタンがある', async () => {
    await openTicket()

    expect(screen.getByRole('region', { name: '質疑応答' })).toBeInTheDocument()
    expect(commentInput().tagName).toBe('TEXTAREA')
    expect(commentInput()).toBeRequired()
    expect(sendButton()).toHaveAttribute('type', 'submit')
  })

  it('3 行がスクロールなしで見える高さにする', async () => {
    await openTicket()

    expect(commentInput()).toHaveAttribute('rows', '3')
  })

  it('入力した文字数を表示する（絵文字なども 1 文字と数える）', async () => {
    await openTicket()

    fireEvent.change(commentInput(), { target: { value: '😀あa' } })

    expect(screen.getByText('3 / 1000 文字')).toBeInTheDocument()
  })

  it('チケットを読み込めないときは、入力欄も対応履歴も出さない', async () => {
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    renderRoutes('/tickets/7')

    await screen.findByText('チケットが見つかりません')

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '対応履歴' })).not.toBeInTheDocument()
  })
})

describe('送信（受け入れ要件）', () => {
  it('送信ボタンで送り、成功したらトーストで知らせ、入力欄を空にして対応履歴に表示する', async () => {
    const sent = history(31, { actor_name: 'Test.Employee', content: '1 行目\n2 行目' })
    vi.mocked(postTicketComment).mockResolvedValue(sent)
    await openTicket()
    await screen.findByText(TICKET_HISTORY_EMPTY_MESSAGE)
    // 送ったあとは、送った内容を含む対応履歴を返す
    vi.mocked(fetchTicketHistories).mockResolvedValue([sent])

    send('1 行目\n2 行目')

    expect(await findToast('ID:7 質疑応答を送信しました')).toBeInTheDocument()
    expect(postTicketComment).toHaveBeenCalledTimes(1)
    expect(vi.mocked(postTicketComment).mock.calls[0]).toEqual(['7', { content: '1 行目\n2 行目' }])
    await waitFor(() => expect(historyItems()).toHaveLength(1))
    // 改行も含めて、送った内容のとおり
    expect(historyItems()[0].textContent).toContain('1 行目\n2 行目')
    expect(commentInput()).toHaveValue('')
    // 空にした入力欄に、「入力してください」を出さない
    expect(screen.queryByText('質疑応答を入力してください')).not.toBeInTheDocument()
  })

  it('改行や前後の空白は、入力したまま送る', async () => {
    vi.mocked(postTicketComment).mockResolvedValue(history(1))
    await openTicket()

    send('  前後に空白\n')

    await findToast('ID:7 質疑応答を送信しました')
    expect(vi.mocked(postTicketComment).mock.calls[0][1]).toEqual({ content: '  前後に空白\n' })
  })

  it('続けて送っても、それぞれトーストで知らせる', async () => {
    vi.mocked(postTicketComment).mockResolvedValueOnce(history(1)).mockResolvedValueOnce(history(2))
    await openTicket()

    send('1 回目')
    await findToast('ID:7 質疑応答を送信しました')
    send('2 回目')

    await waitFor(() => expect(screen.getAllByText('ID:7 質疑応答を送信しました')).toHaveLength(2))
  })

  it('送信中は、もう一度送れない（ボタンを押しても 1 回だけ送る）', async () => {
    let resolve: (value: TicketHistoryItem) => void = () => {}
    vi.mocked(postTicketComment).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    send('二重に送らない')
    await waitFor(() => expect(sendButton()).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(sendButton())
    fireEvent.submit(commentInput().closest('form') as HTMLFormElement)
    // 送信の処理（API の呼び出し）は、少しあとで動くため、動き終わるのを待ってから数える
    await act(async () => {})

    expect(postTicketComment).toHaveBeenCalledTimes(1)
    // 送信中は書き換えられない
    expect(commentInput()).toHaveAttribute('readonly')
    await act(async () => resolve(history(1)))
    await findToast('ID:7 質疑応答を送信しました')
    expect(sendButton()).not.toHaveAttribute('aria-disabled', 'true')
    expect(commentInput()).not.toHaveAttribute('readonly')
  })

  it('送っている間に別の画面に移っても、送れたことをトーストで知らせる', async () => {
    let resolve: (value: TicketHistoryItem) => void = () => {}
    vi.mocked(postTicketComment).mockReturnValue(new Promise((r) => (resolve = r)))
    const { router } = await openTicket()

    send('送ってから移る')
    await act(() => router.navigate('/tickets'))
    await screen.findByText('チケットはありません')
    await act(async () => resolve(history(1)))

    expect(await findToast('ID:7 質疑応答を送信しました')).toBeInTheDocument()
  })
})

describe('送る前の入力の確認', () => {
  it.each([
    ['何も入力していない', '', '質疑応答を入力してください'],
    ['空白と改行だけ', ' \n　', '質疑応答を入力してください'],
    ['1001 文字', 'あ'.repeat(1001), '質疑応答は 1000 文字以内で入力してください'],
    ['使えない文字を含む', '向き‮逆', '質疑応答に使えない文字が含まれています'],
  ])('%sときは、理由を表示して送らない', async (_, content, message) => {
    await openTicket()

    send(content)

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(postTicketComment).not.toHaveBeenCalled()
    // 誤りのある欄に移る
    expect(commentInput()).toHaveFocus()
    expect(commentInput()).toHaveAttribute('aria-invalid', 'true')
  })

  it('1000 文字までは送れる', async () => {
    vi.mocked(postTicketComment).mockResolvedValue(history(1))
    await openTicket()

    send('あ'.repeat(1000))

    await findToast('ID:7 質疑応答を送信しました')
  })
})

describe('送れなかったとき（受け入れ要件）', () => {
  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['422', httpError(422), '入力内容に誤りがあります'],
    ['403', httpError(403), '質疑応答を送信する権限がありません'],
    ['404', httpError(404), 'チケットが見つかりません'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])(
    '%sときは、詳細画面のまま、原因の分かるトーストで知らせ、入力した内容を残す',
    async (_, error, reason) => {
      vi.mocked(postTicketComment).mockRejectedValue(error)
      const { router } = await openTicket()

      send('残しておく内容')

      expect(await findToast('質疑応答を送信できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      // 内部の情報（エラーの中身）は出さない
      expect(toastDescription()).not.toMatch(/status code|Network Error/)
      expect(router.state.location.pathname).toBe('/tickets/7')
      expect(commentInput()).toHaveValue('残しておく内容')
      // 自動では送り直さない（二重に送らないため）
      expect(postTicketComment).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('ID:7 質疑応答を送信しました')).not.toBeInTheDocument()
    },
  )

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(postTicketComment).mockRejectedValue(httpError(401))
    await openTicket()

    send('ログインが切れた')

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('質疑応答を送信できませんでした')).not.toBeInTheDocument()
  })
})

describe('対応履歴の表示', () => {
  it('対応日時（日本時間）・対応者・内容を、受け取った順（新しい順）に表示する', async () => {
    // BE は新しい順に返す
    vi.mocked(fetchTicketHistories).mockResolvedValue([
      // 日本時間では 3 月 3 日の 1 時 15 分
      history(2, {
        content: '返信',
        actor_name: 'Test.Support',
        created_at: '2026-03-02T16:15:00.000000Z',
      }),
      // 日本時間では 3 月 3 日の 0 時 30 分
      history(1, { content: '最初の質問', actor_name: 'Test.Employee' }),
    ])
    await openTicket()

    await waitFor(() => expect(historyItems()).toHaveLength(2))
    const [top, bottom] = historyItems()
    // 新しいものが上
    expect(top).toHaveTextContent('Test.Support')
    expect(top).toHaveTextContent('2026/03/03 01:15')
    expect(top).toHaveTextContent('返信')
    expect(bottom).toHaveTextContent('Test.Employee')
    expect(bottom).toHaveTextContent('2026/03/03 00:30')
    expect(bottom).toHaveTextContent('最初の質問')
    expect(vi.mocked(fetchTicketHistories).mock.calls[0][0]).toBe('7')
  })

  it('内容は改行を残し、HTML のような文字も文字のまま表示する', async () => {
    const content = '1 行目\n2 行目 <b>タグ</b>'
    vi.mocked(fetchTicketHistories).mockResolvedValue([history(1, { content })])
    await openTicket()

    await waitFor(() => expect(historyItems()).toHaveLength(1))
    const text = within(historyItems()[0]).getByText(
      (_, element) => element?.textContent === content,
      { selector: 'p' },
    )
    expect(text).toHaveStyle({ whiteSpace: 'pre-wrap' })
    expect(text.querySelector('b')).toBeNull()
  })

  it('対応者がいない（システムが残した）履歴は、対応者を「システム」と表示する', async () => {
    vi.mocked(fetchTicketHistories).mockResolvedValue([history(1, { actor_name: null })])
    await openTicket()

    await waitFor(() => expect(historyItems()).toHaveLength(1))
    expect(historyItems()[0]).toHaveTextContent('システム')
  })

  it('対応履歴がないときは、そのことを表示する', async () => {
    await openTicket()

    expect(await screen.findByText(TICKET_HISTORY_EMPTY_MESSAGE)).toBeInTheDocument()
  })

  it('項目をリストとして読み上げられるようにする（番号を消しても、リストと分かるように）', async () => {
    vi.mocked(fetchTicketHistories).mockResolvedValue([history(1)])
    await openTicket()

    // テストの環境（jsdom）は、番号を消してもリストと扱うため、役割（role）を直接確かめる
    expect(await within(historySection()).findByRole('list')).toHaveAttribute('role', 'list')
  })

  it('読み込み中は、そのことを読み上げソフトに知らせる', async () => {
    vi.mocked(fetchTicketHistories).mockReturnValue(new Promise(() => {}))
    await openTicket()

    expect(within(historySection()).getByRole('status')).toHaveTextContent('対応履歴を読み込み中')
  })

  it('再読み込みでも読み込めないときは、エラーの表示を作り直して、もう一度読み上げさせる', async () => {
    vi.mocked(fetchTicketHistories).mockRejectedValue(httpError(500))
    await openTicket()
    const first = await screen.findByText(TICKET_HISTORY_ERROR_MESSAGE)

    fireEvent.click(screen.getByRole('button', { name: '対応履歴を再読み込み' }))

    await waitFor(() => expect(screen.getByText(TICKET_HISTORY_ERROR_MESSAGE)).not.toBe(first))
    expect(screen.getByRole('alert')).toHaveTextContent(TICKET_HISTORY_ERROR_MESSAGE)
  })

  it('読み込めないときは、エラーと再読み込みのボタンを表示し、押すと読み直す', async () => {
    vi.mocked(fetchTicketHistories).mockRejectedValue(httpError(500))
    await openTicket()

    expect(await screen.findByText(TICKET_HISTORY_ERROR_MESSAGE)).toBeInTheDocument()
    // チケットの内容と入力欄は表示したまま
    expect(screen.getByRole('heading', { name: ticket.title })).toBeInTheDocument()
    expect(commentInput()).toBeInTheDocument()

    vi.mocked(fetchTicketHistories).mockResolvedValue([history(1, { content: '読み直せた' })])
    fireEvent.click(screen.getByRole('button', { name: '対応履歴を再読み込み' }))

    expect(await screen.findByText('読み直せた')).toBeInTheDocument()
    expect(screen.queryByText(TICKET_HISTORY_ERROR_MESSAGE)).not.toBeInTheDocument()
  })
})

describe('チケットの読み直しに失敗したとき', () => {
  it('入力欄がいったん消えても、読み込めて戻ったときに入力した内容を残す', async () => {
    const { queryClient } = await openTicket()
    fireEvent.change(commentInput(), { target: { value: '長い返信を書いている途中' } })

    // 画面に戻ったときなどの読み直しで、チケットを読み込めなかった
    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(1, '7') }))
    expect(await screen.findByText('チケットを読み込めませんでした')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))

    await findTitle()
    expect(commentInput()).toHaveValue('長い返信を書いている途中')
  })

  it('送信中に入力欄がいったん消えて戻っても、送信中のまま（もう一度送れない）', async () => {
    let resolve: (value: TicketHistoryItem) => void = () => {}
    vi.mocked(postTicketComment).mockReturnValue(new Promise((r) => (resolve = r)))
    const { queryClient } = await openTicket()
    send('送信中の内容')
    await waitFor(() => expect(sendButton()).toHaveAttribute('aria-disabled', 'true'))

    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(1, '7') }))
    await screen.findByText('チケットを読み込めませんでした')
    vi.mocked(fetchTicket).mockResolvedValue(ticket)
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }))
    await findTitle()

    // 戻った入力欄も送信中のまま
    expect(commentInput()).toHaveAttribute('readonly')
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(sendButton())
    await act(async () => {})
    expect(postTicketComment).toHaveBeenCalledTimes(1)

    await act(async () => resolve(history(1)))
    await findToast('ID:7 質疑応答を送信しました')
    expect(commentInput()).toHaveValue('')
    expect(commentInput()).not.toHaveAttribute('readonly')
  })
})

describe('別のチケットに移ったとき', () => {
  it('入力中の内容を持ち越さない（移った先のチケットを、前に読み込んでいたときも）', async () => {
    const other = { ...ticket, id: 8, title: '別のチケット' }
    vi.mocked(fetchTicket).mockImplementation(async (id) => (id === '8' ? other : ticket))
    // 先にチケット 8 を開いて読み込んでおく（移ったときに、読み込み中を挟まずに表示される）
    const { router } = renderRoutes('/tickets/8')
    await screen.findByRole('heading', { name: other.title })
    await act(() => router.navigate('/tickets/7'))
    await findTitle()
    fireEvent.change(commentInput(), { target: { value: '前のチケットへの入力' } })

    await act(() => router.navigate('/tickets/8'))

    await screen.findByRole('heading', { name: other.title })
    expect(commentInput()).toHaveValue('')
  })
})
