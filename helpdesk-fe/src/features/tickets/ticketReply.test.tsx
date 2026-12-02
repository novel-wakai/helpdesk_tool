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
import { ticketHistoriesQueryKey } from '../../hooks/useTickets'
import { renderRoutes } from '../../test/render'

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
  created_at: '2026-03-02T15:30:00.000000Z',
  actor_name: 'Test.Support',
  content: `履歴 ${id}`,
  parent_id: null,
  ...overrides,
})

// BE は新しい順に返す（返信も新しい順）
const question = history(10, { actor_name: 'Test.Employee', content: '元の質問' })
const newerReply = history(12, { parent_id: 10, content: 'あとの返信' })
const olderReply = history(11, { parent_id: 10, actor_name: 'Test.Employee', content: '先の返信' })
const updated = history(13, {
  kind: 'ticket_updated',
  actor_name: 'Test.Employee',
  content: '要件を変更しました',
})
const another = history(9, { content: '別の質問' })

const findTitle = () => screen.findByRole('heading', { name: ticket.title })
const historySection = () => screen.getByRole('region', { name: '対応履歴' })
const replyButton = (name: string) =>
  within(historySection()).getAllByRole('button', {
    name: new RegExp(`^返信（${name}・\\d{4}/\\d{2}/\\d{2} \\d{2}:\\d{2} のコメントへ）$`),
  })
const replyForm = () => screen.queryByRole('form', { name: /への返信/ })
const replyInput = () => screen.getByRole('textbox', { name: /^返信の内容/ })
const replySend = () => within(replyForm() as HTMLElement).getByRole('button', { name: '送信' })

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async (histories: TicketHistoryItem[]) => {
  vi.mocked(fetchTicketHistories).mockResolvedValue(histories)
  renderRoutes('/tickets/7')
  await findTitle()
  await within(historySection()).findAllByRole('listitem')
}

/** 元の質問への返信の入力欄を開く */
const openReplyToQuestion = async () => {
  await openTicket([updated, newerReply, olderReply, question, another])
  fireEvent.click(replyButton('Test.Employee')[0])
  await waitFor(() => expect(replyForm()).toBeInTheDocument())
}

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(user)
  vi.mocked(fetchTickets).mockReset()
  vi.mocked(fetchTickets).mockResolvedValue([])
  vi.mocked(fetchTicket).mockReset()
  vi.mocked(fetchTicket).mockResolvedValue(ticket)
  vi.mocked(fetchTicketHistories).mockReset()
  vi.mocked(postTicketComment).mockReset()
})

describe('返信の表示', () => {
  it('返信は、元のコメントの下に、受け取った順（新しい順）でまとめて表示する', async () => {
    await openTicket([updated, newerReply, olderReply, question, another])

    const list = within(historySection()).getAllByRole('list')[0]
    // いちばん外のリストには、返信を除いた 3 件（変更の記録・元の質問・別の質問）
    const roots = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list)
    expect(roots).toHaveLength(3)
    expect(roots[0]).toHaveTextContent('要件を変更しました')
    expect(roots[1]).toHaveTextContent('元の質問')
    expect(roots[2]).toHaveTextContent('別の質問')
    const replies = within(roots[1]).getByRole('list', { name: 'Test.Employee のコメントへの返信' })
    expect(
      within(replies)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([expect.stringContaining('あとの返信'), expect.stringContaining('先の返信')])
  })

  it('質疑応答（元のコメントと返信）には「返信」ボタンを出し、チケットの変更の記録には出さない', async () => {
    await openTicket([updated, newerReply, olderReply, question])

    const list = within(historySection()).getAllByRole('list')[0]
    const [updatedItem, questionItem] = within(list)
      .getAllByRole('listitem')
      .filter((item) => item.parentElement === list)
    expect(within(updatedItem).queryByRole('button', { name: /^返信/ })).not.toBeInTheDocument()
    // 元の質問に 1 つ、返信 2 件に 1 つずつ
    expect(within(questionItem).getAllByRole('button', { name: /^返信/ })).toHaveLength(3)
  })
})

describe('返信の入力欄', () => {
  it('「返信」を押すと、そのコメントのすぐ下に入力欄（3 行）を開き、入力欄に移る', async () => {
    await openReplyToQuestion()

    expect(replyForm()).toHaveAccessibleName('Test.Employee への返信')
    expect(replyInput()).toHaveAttribute('rows', '3')
    expect(replyInput()).toHaveFocus()
  })

  it('同時に開ける入力欄は 1 つだけ（ほかのコメントの「返信」を押すと、そちらに切り替える）', async () => {
    await openReplyToQuestion()
    fireEvent.change(replyInput(), { target: { value: '書きかけ' } })

    fireEvent.click(replyButton('Test.Support').at(-1) as HTMLElement)

    await waitFor(() => expect(replyForm()).toHaveAccessibleName('Test.Support への返信'))
    expect(screen.getAllByRole('form', { name: /への返信/ })).toHaveLength(1)
    expect(replyInput()).toHaveValue('')
  })

  it('キャンセルで、送らずに閉じ、押した「返信」ボタンに戻る', async () => {
    await openReplyToQuestion()

    fireEvent.click(within(replyForm() as HTMLElement).getByRole('button', { name: 'キャンセル' }))

    await waitFor(() => expect(replyForm()).not.toBeInTheDocument())
    expect(postTicketComment).not.toHaveBeenCalled()
    expect(replyButton('Test.Employee')[0]).toHaveFocus()
  })

  it.each([
    ['何も入力していない', '', '返信を入力してください'],
    ['1001 文字', 'あ'.repeat(1001), '返信は 1000 文字以内で入力してください'],
    ['使えない文字を含む', '向き‮逆', '返信に使えない文字が含まれています'],
  ])('%sときは、理由を表示して送らない', async (_, content, message) => {
    await openReplyToQuestion()
    fireEvent.change(replyInput(), { target: { value: content } })

    fireEvent.click(replySend())

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(postTicketComment).not.toHaveBeenCalled()
    expect(replyInput()).toHaveFocus()
  })
})

describe('同じまとまりの、別の「返信」ボタン', () => {
  it('入力欄が開いていても、押したら入力欄に移る（入力中の内容は残す）', async () => {
    await openReplyToQuestion()
    fireEvent.change(replyInput(), { target: { value: '書きかけ' } })
    replyButton('Test.Employee')[0].focus()

    // 同じまとまりの返信（あとの返信）の「返信」ボタン
    fireEvent.click(replyButton('Test.Support')[0])

    await waitFor(() => expect(replyInput()).toHaveFocus())
    expect(replyInput()).toHaveValue('書きかけ')
  })

  it('読み上げのボタンの名前には、対応者と日時を入れる（同じ人のコメントが並んでも見分けられる）', async () => {
    await openTicket([question])

    expect(
      within(historySection()).getByRole('button', {
        name: '返信（Test.Employee・2026/03/03 00:30 のコメントへ）',
      }),
    ).toBeInTheDocument()
  })
})

describe('対応履歴の読み直しで、入力欄が出直したとき', () => {
  it('フォーカスを勝手に入力欄に移さない', async () => {
    const { queryClient } = await (async () => {
      vi.mocked(fetchTicketHistories).mockResolvedValue([question])
      const rendered = renderRoutes('/tickets/7')
      await findTitle()
      await within(historySection()).findAllByRole('listitem')
      return rendered
    })()
    fireEvent.click(replyButton('Test.Employee')[0])
    await waitFor(() => expect(replyInput()).toHaveFocus())
    fireEvent.change(replyInput(), { target: { value: '書きかけ' } })

    // 読み直しに失敗して欄が消え、ほかの場所（質疑応答の入力欄）を操作している
    vi.mocked(fetchTicketHistories).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketHistoriesQueryKey(1, '7') }))
    await screen.findByText('対応履歴を読み込めませんでした')
    const commentInput = screen.getByRole('textbox', { name: /質問・返信の内容/ })
    commentInput.focus()
    // 読み直しに成功して、返信の入力欄が出直す
    vi.mocked(fetchTicketHistories).mockResolvedValue([question])
    fireEvent.click(screen.getByRole('button', { name: '対応履歴を再読み込み' }))
    await waitFor(() => expect(replyForm()).toBeInTheDocument())
    await act(async () => {})

    expect(replyInput()).toHaveValue('書きかけ')
    expect(commentInput).toHaveFocus()
  })
})

describe('返信の送信', () => {
  it('送れたら、トーストで知らせ、入力欄を閉じて対応履歴を読み直す', async () => {
    vi.mocked(postTicketComment).mockResolvedValue(history(20, { parent_id: 10 }))
    await openReplyToQuestion()
    fireEvent.change(replyInput(), { target: { value: '返信します\n2 行目' } })

    fireEvent.click(replySend())

    expect(await findToast('ID:7 返信を送信しました')).toBeInTheDocument()
    // 返信先（元のコメント）の ID を付けて送る
    expect(vi.mocked(postTicketComment).mock.calls[0]).toEqual([
      '7',
      { content: '返信します\n2 行目', parent_id: 10 },
    ])
    await waitFor(() => expect(replyForm()).not.toBeInTheDocument())
    expect(replyButton('Test.Employee')[0]).toHaveFocus()
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
  })

  it('返信への返信は、元のコメントへの返信として送る（返信は 1 段だけ）', async () => {
    vi.mocked(postTicketComment).mockResolvedValue(history(20, { parent_id: 10 }))
    await openTicket([newerReply, question])
    // 返信（あとの返信）の「返信」ボタン
    fireEvent.click(replyButton('Test.Support')[0])
    await waitFor(() => expect(replyForm()).toBeInTheDocument())
    fireEvent.change(replyInput(), { target: { value: '返信への返信' } })

    fireEvent.click(replySend())

    await findToast('ID:7 返信を送信しました')
    expect(vi.mocked(postTicketComment).mock.calls[0][1]).toEqual({
      content: '返信への返信',
      parent_id: 10,
    })
  })

  it('送信中は、もう一度送れず、書き換えも、ほかの入力欄への切り替えもできない', async () => {
    let resolve: (value: TicketHistoryItem) => void = () => {}
    vi.mocked(postTicketComment).mockReturnValue(new Promise((r) => (resolve = r)))
    await openReplyToQuestion()
    fireEvent.change(replyInput(), { target: { value: '二重に送らない' } })

    fireEvent.click(replySend())
    await waitFor(() => expect(replySend()).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(replySend())
    fireEvent.click(replyButton('Test.Support').at(-1) as HTMLElement)
    await act(async () => {})

    expect(postTicketComment).toHaveBeenCalledTimes(1)
    expect(replyInput()).toHaveAttribute('readonly')
    expect(replyForm()).toHaveAccessibleName('Test.Employee への返信')
    await act(async () => resolve(history(20, { parent_id: 10 })))
    await waitFor(() => expect(replyForm()).not.toBeInTheDocument())
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['422（返信先が見つからないなど）', httpError(422), '入力内容に誤りがあります'],
    ['404', httpError(404), 'チケットが見つかりません'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])(
    '%sときは、入力欄を開いたまま入力を残し、原因をトーストで知らせる',
    async (_, error, reason) => {
      vi.mocked(postTicketComment).mockRejectedValue(error)
      await openReplyToQuestion()
      fireEvent.change(replyInput(), { target: { value: '残す返信' } })

      fireEvent.click(replySend())

      expect(await findToast('返信を送信できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      expect(replyForm()).toBeInTheDocument()
      expect(replyInput()).toHaveValue('残す返信')
      expect(postTicketComment).toHaveBeenCalledTimes(1)
    },
  )

  it('返信の入力欄を開いていても、質疑応答の入力欄からは返信ではなく質疑応答として送る', async () => {
    vi.mocked(postTicketComment).mockResolvedValue(history(21))
    await openReplyToQuestion()

    fireEvent.change(screen.getByRole('textbox', { name: /質問・返信の内容/ }), {
      target: { value: '新しい質問' },
    })
    fireEvent.click(screen.getAllByRole('button', { name: '送信' })[0])

    expect(await findToast('ID:7 質疑応答を送信しました')).toBeInTheDocument()
    expect(vi.mocked(postTicketComment).mock.calls[0]).toEqual(['7', { content: '新しい質問' }])
    // 返信の入力欄はそのまま
    expect(replyForm()).toBeInTheDocument()
  })
})
