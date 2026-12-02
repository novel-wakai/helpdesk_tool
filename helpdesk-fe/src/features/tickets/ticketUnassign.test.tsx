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
import { currentUserQueryKey } from '../../api/queryClient'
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

// 担当者（Test.Support）から見た、対応中のチケット
const myTicket: TicketDetail = {
  id: 7,
  title: 'プリンターが使えない',
  detail: '詳細',
  is_public: true,
  status: 'in_progress',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: 'Test.Support',
  can_edit: false,
  allowed_statuses: ['assigned', 'resolved', 'closed'],
  can_change_visibility: true,
  can_assign_self: false,
  can_unassign_self: true,
}

// 担当を解除したあと（新規質問に戻り、担当者になれる）
const unassigned: TicketDetail = {
  ...myTicket,
  status: 'new',
  assignee_name: null,
  allowed_statuses: [],
  can_assign_self: true,
  can_unassign_self: false,
}

const findTitle = () => screen.findByRole('heading', { name: myTicket.title })
/** 項目「担当者」の値（担当者の名前とボタン） */
const assigneeSetting = () => {
  const label = screen.getByText('担当者', { selector: 'dt' })
  return label.nextElementSibling as HTMLElement
}
const assigneeName = () => assigneeSetting().querySelector('span') as HTMLElement
const unassignButton = () => within(assigneeSetting()).getByRole('button', { name: '担当解除' })
const queryUnassignButton = () =>
  within(assigneeSetting()).queryByRole('button', { name: '担当解除' })
const queryAssignButton = () =>
  within(assigneeSetting()).queryByRole('button', { name: '担当者になる' })
const statusPanel = () => screen.getByRole('region', { name: 'ステータス' })
const currentStep = () =>
  within(statusPanel())
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'step') as HTMLElement
/** キーボードや読み上げソフトの利用者と同じく、ボタンにフォーカスしてから押す */
const press = () => {
  const button = unassignButton()
  button.focus()
  fireEvent.click(button)
}

const confirmDialog = () => screen.findByRole('alertdialog', { name: '担当を解除しますか？' })
const isConfirmOpen = () =>
  document.querySelector('[role="alertdialog"][data-state="open"]') !== null
const expectConfirmClosed = () => waitFor(() => expect(isConfirmOpen()).toBe(false))
/** 「担当解除」を押し、確認で「解除する」を押す */
const pressAndConfirm = async () => {
  press()
  const dialog = await confirmDialog()
  fireEvent.click(within(dialog).getByRole('button', { name: '解除する' }))
}

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async (ticket: TicketDetail = myTicket) => {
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

describe('「担当解除」ボタン（受け入れ要件 1・2）', () => {
  it('解除できる人（BE の can_unassign_self が true）には、担当者の名前と並べて「担当解除」ボタンを出す', async () => {
    await openTicket()

    expect(assigneeName()).toHaveTextContent('Test.Support')
    expect(unassignButton()).toBeInTheDocument()
  })

  it('解除できない人（担当者でない・解決済みなど）には、ボタンを出さない', async () => {
    await openTicket({ ...myTicket, can_unassign_self: false })

    expect(queryUnassignButton()).not.toBeInTheDocument()
  })
})

describe('担当解除（受け入れ要件 3・4）', () => {
  it('確認してから解除し、トーストで知らせ、新規質問に戻して、「担当者になる」ボタンに移る', async () => {
    vi.mocked(assignTicket).mockResolvedValue(unassigned)
    await openTicket()

    press()
    const dialog = await confirmDialog()
    expect(dialog).toHaveTextContent('ステータスは「新規質問」に戻り')
    // 確認する前は、解除しない
    expect(assignTicket).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '解除する' }))

    expect(await findToast('ID:7 の担当を解除しました')).toBeInTheDocument()
    // 担当者を外す（null を送る）
    expect(vi.mocked(assignTicket).mock.calls).toEqual([['7', null]])
    await expectConfirmClosed()
    // 担当者は未割当に、ステータスは新規質問に戻る（受け入れ要件 3）
    await waitFor(() => expect(assigneeName()).toHaveTextContent('未割当'))
    expect(currentStep()).toHaveTextContent('新規質問')
    expect(queryUnassignButton()).not.toBeInTheDocument()
    // 担当者になるボタンが復活する（受け入れ要件 4）。フォーカスは、そのボタンに移る
    expect(queryAssignButton()).toBeInTheDocument()
    await waitFor(() => expect(queryAssignButton()).toHaveFocus())
    // 解除の記録を表示するため、対応履歴を取り直す。詳細は取り直さない
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
    expect(fetchTicket).toHaveBeenCalledTimes(1)
  })

  it('結果が出るのが遅く、確認を閉じて「担当解除」ボタンに戻ったあとでも、解除できたら「担当者になる」ボタンに移る', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(assignTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    await pressAndConfirm()
    await expectConfirmClosed()
    // 確認を閉じると、押した「担当解除」ボタンに戻る（まだ結果は出ていない）
    await waitFor(() => expect(unassignButton()).toHaveFocus())
    await act(async () => resolve(unassigned))

    await waitFor(() => expect(queryUnassignButton()).not.toBeInTheDocument())
    await waitFor(() => expect(queryAssignButton()).toHaveFocus())
  })

  it('確認で「キャンセル」を押すと、解除せずに閉じ、「担当解除」ボタンに戻る', async () => {
    await openTicket()

    press()
    const dialog = await confirmDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }))

    await expectConfirmClosed()
    expect(assignTicket).not.toHaveBeenCalled()
    expect(assigneeName()).toHaveTextContent('Test.Support')
    await waitFor(() => expect(unassignButton()).toHaveFocus())
  })

  it('確認している間に、読み直した結果、解除できなくなったら、確認をやめる（解除しない）', async () => {
    const { queryClient } = await openTicket()
    press()
    await confirmDialog()

    act(() => {
      queryClient.setQueryData(ticketDetailQueryKey(2, '7'), {
        ...myTicket,
        status: 'resolved',
        can_unassign_self: false,
      })
    })

    await expectConfirmClosed()
    expect(assignTicket).not.toHaveBeenCalled()
  })

  it('確認している間に別のユーザーに替わったら、確認をやめ、新しいユーザーとして読み込めても開き直さない', async () => {
    const { queryClient } = await openTicket()
    press()
    await confirmDialog()

    // 別のタブで、別のサポート担当にログインし直した（新しいユーザーも、このチケットの担当を解除できる）
    const other: User = {
      ...support,
      id: 3,
      display_name: 'Test.Support2',
      email: 'eee@example.com',
    }
    vi.mocked(fetchCurrentUser).mockResolvedValue(other)
    await act(() => queryClient.refetchQueries({ queryKey: currentUserQueryKey }))

    await expectConfirmClosed()
    await waitFor(() => expect(fetchTicket).toHaveBeenCalledTimes(2))
    await findTitle()
    await act(async () => {})
    // 前のユーザーの確認は開き直さない（新しいユーザーで、知らないうちに解除しないため）
    expect(isConfirmOpen()).toBe(false)
    expect(assignTicket).not.toHaveBeenCalled()
  })

  it('解除している間は、ボタンを押しても確認を出さない（二重に解除しない）', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(assignTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    await pressAndConfirm()
    await expectConfirmClosed()
    await waitFor(() => expect(unassignButton()).toHaveAttribute('aria-disabled', 'true'))
    expect(unassignButton()).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(unassignButton())
    await act(async () => {})

    expect(isConfirmOpen()).toBe(false)
    expect(assignTicket).toHaveBeenCalledTimes(1)
    await act(async () => resolve(unassigned))
    await waitFor(() => expect(queryUnassignButton()).not.toBeInTheDocument())
  })
})

describe('解除できなかったとき', () => {
  it('409（ステータスが変わっていたなど）ときは、原因を知らせ、読み直して今の状態を表示し、担当者の表示に移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(409))
    await openTicket()
    // 読み直すと、ほかの人が先に解決済みにしていた（解除できない）
    vi.mocked(fetchTicket).mockResolvedValue({
      ...myTicket,
      status: 'resolved',
      can_unassign_self: false,
    })

    await pressAndConfirm()

    expect(await findToast('担当を解除できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('担当者かステータスが変わった')
    expect(toastDescription()).not.toMatch(/status code|Network Error/)
    await waitFor(() => expect(queryUnassignButton()).not.toBeInTheDocument())
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(currentStep()).toHaveTextContent('解決済み')
    await waitFor(() => expect(assigneeName()).toHaveFocus())
  })

  it('403 のときは、原因を知らせ、読み直す', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(403))
    await openTicket()

    await pressAndConfirm()

    expect(await findToast('担当を解除できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('担当を解除する権限がありません')
    await waitFor(() => expect(fetchTicket).toHaveBeenCalledTimes(2))
  })

  it('404（見つからない）ときは、原因を知らせ、読み直して「見つかりません」を表示し、その知らせに移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(404))
    await openTicket()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))

    await pressAndConfirm()

    expect(await findToast('担当を解除できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('チケットが見つかりません')
    const message = await screen.findByText('チケットが見つかりません', { selector: 'p' })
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

      await pressAndConfirm()

      expect(await findToast('担当を解除できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      await waitFor(() => expect(unassignButton()).not.toHaveAttribute('aria-disabled', 'true'))
      expect(assigneeName()).toHaveTextContent('Test.Support')
      expect(fetchTicket).toHaveBeenCalledTimes(1)
    },
  )

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(assignTicket).mockRejectedValue(httpError(401))
    await openTicket()

    await pressAndConfirm()

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('担当を解除できませんでした')).not.toBeInTheDocument()
  })
})
