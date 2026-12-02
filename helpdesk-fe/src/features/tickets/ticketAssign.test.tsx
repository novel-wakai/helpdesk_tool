import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  assignTicket,
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  type TicketDetail,
} from '../../api/tickets'
import { ticketDetailQueryKey } from '../../hooks/useTickets'
import { httpError, networkError } from '../../test/axiosError'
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
  changeTicketVisibility: vi.fn(),
  assignTicket: vi.fn(),
}))

const support: User = {
  id: 2,
  display_name: 'Test.Support',
  email: 'bbb@example.com',
  role: 'support',
}

// サポート担当から見た、担当者のいない新規質問のチケット
const newTicket: TicketDetail = {
  id: 7,
  title: 'プリンターが使えない',
  detail: '詳細',
  is_public: true,
  status: 'new',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: null,
  can_edit: false,
  allowed_statuses: [],
  can_change_visibility: true,
  can_assign_self: true,
  can_unassign_self: false,
}

// 自分が担当者になったあと
const assignedToMe: TicketDetail = {
  ...newTicket,
  status: 'assigned',
  assignee_name: 'Test.Support',
  allowed_statuses: ['in_progress', 'resolved', 'closed'],
  can_assign_self: false,
}

// ほかのサポート担当が先に担当者になっていた
const assignedToOther: TicketDetail = {
  ...newTicket,
  status: 'assigned',
  assignee_name: 'Test.Support2',
  can_assign_self: false,
}

const findTitle = () => screen.findByRole('heading', { name: newTicket.title })
/** 項目「担当者」の値（担当者の名前とボタン） */
const assigneeSetting = () => {
  const label = screen.getByText('担当者', { selector: 'dt' })
  return label.nextElementSibling as HTMLElement
}
const assigneeName = () => assigneeSetting().querySelector('span') as HTMLElement
const assignButton = () => within(assigneeSetting()).getByRole('button', { name: '担当者になる' })
const queryAssignButton = () =>
  within(assigneeSetting()).queryByRole('button', { name: '担当者になる' })
const statusPanel = () => screen.getByRole('region', { name: 'ステータス' })
const currentStep = () =>
  within(statusPanel())
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'step') as HTMLElement
/** キーボードや読み上げソフトの利用者と同じく、ボタンにフォーカスしてから押す */
const press = () => {
  const button = assignButton()
  button.focus()
  fireEvent.click(button)
}

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async (ticket: TicketDetail = newTicket) => {
  vi.mocked(fetchTicket).mockResolvedValue(ticket)
  const rendered = renderRoutes('/tickets/7')
  await findTitle()
  return rendered
}

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(support)
  vi.mocked(fetchTickets).mockReset()
  vi.mocked(fetchTickets).mockResolvedValue([])
  vi.mocked(fetchTicket).mockReset()
  vi.mocked(fetchTicketHistories).mockReset()
  vi.mocked(fetchTicketHistories).mockResolvedValue([])
  vi.mocked(assignTicket).mockReset()
})

describe('「担当者になる」ボタン（受け入れ要件 1・2）', () => {
  it('なれる人（BE の can_assign_self が true）には、「未割当」と並べて「担当者になる」ボタンを出す', async () => {
    await openTicket()

    expect(assigneeName()).toHaveTextContent('未割当')
    expect(assignButton()).toBeInTheDocument()
  })

  it.each([
    ['なれない人（サポート担当でないなど）', { can_assign_self: false }],
    ['担当者がいるとき', assignedToOther],
  ])('%sには、ボタンを出さない', async (_, override) => {
    await openTicket({ ...newTicket, ...override })

    expect(queryAssignButton()).not.toBeInTheDocument()
  })
})

describe('担当者になる（受け入れ要件 3〜6）', () => {
  it('押した時点で自分を担当者にし、名前・ステータス・対応履歴を表示し直し、担当者の名前に移る', async () => {
    vi.mocked(assignTicket).mockResolvedValue(assignedToMe)
    await openTicket()

    press()

    expect(await findToast('ID:7 の担当者になりました')).toBeInTheDocument()
    // 自分の ID を送る（BE は自分の ID だけを受け付ける）
    expect(vi.mocked(assignTicket).mock.calls).toEqual([['7', 2]])
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    // 担当者の名前が分かる（受け入れ要件 4）。ボタンは消える
    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support'))
    expect(queryAssignButton()).not.toBeInTheDocument()
    // ステータスは担当者割り当て済み（受け入れ要件 5）。担当者として、移れる先を押せる
    expect(currentStep()).toHaveTextContent('担当者割り当て済み')
    expect(within(statusPanel()).getByRole('button', { name: 'STEP 3 対応中に変更' })).toBeVisible()
    // 割り当ての記録（受け入れ要件 6）を表示するため、対応履歴を取り直す。詳細は取り直さない
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    // 押したボタンが消えるため、決まった担当者の名前にフォーカスを移す
    await waitFor(() => expect(assigneeName()).toHaveFocus())
  })

  it('結果が出る前に裏の読み直しが届いても、担当者になったら担当者の名前に移る', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(assignTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    const { queryClient } = await openTicket()
    press()
    await waitFor(() => expect(assignButton()).toHaveAttribute('aria-disabled', 'true'))

    // 結果が出る前に、裏の読み直しの結果が届いた（まだ担当者はいない。ボタンは残る）
    act(() => {
      queryClient.setQueryData(ticketDetailQueryKey(2, '7'), {
        ...newTicket,
        detail: '詳細（追記あり）',
      })
    })
    await screen.findByText('詳細（追記あり）')
    expect(assignButton()).toBeInTheDocument()
    await act(async () => resolve(assignedToMe))

    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support'))
    await waitFor(() => expect(assigneeName()).toHaveFocus())
  })

  it('なろうとしている間は、押せない（二重に送らない）', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(assignTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    fireEvent.click(assignButton())
    await waitFor(() => expect(assignButton()).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(assignButton())
    await act(async () => {})

    expect(assignTicket).toHaveBeenCalledTimes(1)
    expect(assignButton()).toHaveAttribute('aria-busy', 'true')
    await act(async () => resolve(assignedToMe))
    await waitFor(() => expect(queryAssignButton()).not.toBeInTheDocument())
  })

  it('押す前から動いていた読み直しが、あとから古い内容を返しても、担当者になった内容のまま', async () => {
    vi.mocked(assignTicket).mockResolvedValue(assignedToMe)
    const { queryClient } = await openTicket()
    let resolveOld: (value: TicketDetail) => void = () => {}
    vi.mocked(fetchTicket).mockReturnValue(new Promise((r) => (resolveOld = r)))
    act(() => {
      void queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(2, '7') })
    })

    fireEvent.click(assignButton())
    await findToast('ID:7 の担当者になりました')
    await act(async () => resolveOld(newTicket))

    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support'))
  })
})

describe('担当者になれなかったとき', () => {
  it('409（ほかの人が先に担当者になった）ときは、原因を知らせ、読み直して決まった担当者を表示し、その名前に移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(409))
    await openTicket()
    vi.mocked(fetchTicket).mockResolvedValue(assignedToOther)

    press()

    expect(await findToast('担当者になれませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('すでに担当者が決まっています')
    expect(toastDescription()).not.toMatch(/status code|Network Error/)
    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support2'))
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(queryAssignButton()).not.toBeInTheDocument()
    await waitFor(() => expect(assigneeName()).toHaveFocus())
  })

  it('403 のときは、原因を知らせ、読み直す', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(403))
    await openTicket()
    vi.mocked(fetchTicket).mockResolvedValue({ ...newTicket, can_assign_self: false })

    press()

    expect(await findToast('担当者になれませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('担当者になる権限がありません')
    await waitFor(() => expect(queryAssignButton()).not.toBeInTheDocument())
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(assigneeName()).toHaveFocus())
  })

  it('409 のあと、利用者がほかの場所に移っていたら、担当者の名前にフォーカスを奪わない', async () => {
    let reject: (error: unknown) => void = () => {}
    vi.mocked(assignTicket).mockReturnValue(new Promise((_, r) => (reject = r)))
    await openTicket()
    vi.mocked(fetchTicket).mockResolvedValue(assignedToOther)
    press()
    const breadcrumb = screen.getByRole('link', { name: 'チケット一覧' })
    breadcrumb.focus()

    await act(async () => reject(httpError(409)))
    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support2'))
    await act(async () => {})

    expect(breadcrumb).toHaveFocus()
  })

  it('404（見つからない）ときは、原因を知らせ、読み直して「見つかりません」を表示し、その知らせに移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(404))
    await openTicket()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))

    press()

    expect(await findToast('担当者になれませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('チケットが見つかりません')
    const message = await screen.findByText('チケットが見つかりません', { selector: 'p' })
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(message).toHaveFocus())
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])(
    '%sときは、原因をトーストで知らせ、もう一度押せるようにする（読み直さない）',
    async (_, error, reason) => {
      vi.mocked(assignTicket).mockRejectedValue(error)
      await openTicket()

      press()

      expect(await findToast('担当者になれませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      await waitFor(() => expect(assignButton()).not.toHaveAttribute('aria-disabled', 'true'))
      expect(assignButton()).toHaveFocus()
      expect(assigneeName()).toHaveTextContent('未割当')
      expect(fetchTicket).toHaveBeenCalledTimes(1)
    },
  )

  it('接続できなかったあとに、読み直しでボタンが消えても、フォーカスを動かさない（待つのをやめている）', async () => {
    vi.mocked(assignTicket).mockRejectedValue(networkError())
    const { queryClient } = await openTicket()
    fireEvent.click(assignButton())
    await findToast('担当者になれませんでした')
    await waitFor(() => expect(assignButton()).not.toHaveAttribute('aria-disabled', 'true'))

    // あとで、ほかの人が担当者になった内容を読み込んだ
    act(() => {
      queryClient.setQueryData(ticketDetailQueryKey(2, '7'), assignedToOther)
    })
    await waitFor(() => expect(assigneeName()).toHaveTextContent('Test.Support2'))
    await act(async () => {})

    expect(assigneeName()).not.toHaveFocus()
  })

  it('403 で読み直してもボタンが残ったら、待つのをやめ、あとの読み直しの失敗でフォーカスを動かさない', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(403))
    const { queryClient } = await openTicket()
    // 読み直しても、まだ担当者になれる（ボタンが残る）
    press()
    await findToast('担当者になれませんでした')
    await waitFor(() => expect(fetchTicket).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(assignButton()).not.toHaveAttribute('aria-disabled', 'true'))
    await act(async () => {})
    assignButton().blur()

    // あとで、裏の読み直しに失敗した
    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(2, '7') })
    })
    const message = await screen.findByText('チケットを読み込めませんでした')
    await act(async () => {})

    expect(message).not.toHaveFocus()
  })

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(401))
    await openTicket()

    press()

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('担当者になれませんでした')).not.toBeInTheDocument()
  })
})
