/**
 * チケットの編集：保存の間に、別のタブで別のユーザーにログインし直したとき。
 * 前のユーザーのダイアログやトーストが、同じファイルのほかのテストのフォーカスの確認に影響するため、
 * ファイルを分けている（ファイルごとに、テストの環境を作り直す）
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  updateTicket,
  type TicketDetail,
} from '../../api/tickets'
import { currentUserQueryKey } from '../../api/queryClient'
import { ticketDetailQueryKey } from '../../hooks/useTickets'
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
  title: '元の要件',
  detail: '元の詳細\n2 行目',
  is_public: true,
  status: 'new',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: null,
  can_edit: true,
  allowed_statuses: [],
  can_change_visibility: false,
  can_assign_self: false,
  can_unassign_self: false,
}

const updated: TicketDetail = { ...ticket, title: '新しい要件', detail: '新しい詳細' }

const findTitle = (title = ticket.title) => screen.findByRole('heading', { name: title })
// 見えている文字は「編集」。読み上げでは、何を編集するのか分かる名前にしている
const editButton = () => screen.queryByRole('button', { name: '編集（要件と詳細）' })
const dialog = () => screen.findByRole('dialog', { name: 'チケットの編集' })
const isDialogOpen = () => document.querySelector('[role="dialog"][data-state="open"]') !== null
const expectDialogClosed = () => waitFor(() => expect(isDialogOpen()).toBe(false))
const titleInput = () => screen.getByRole('textbox', { name: /要件/ })
const detailInput = () => screen.getByRole('textbox', { name: /^詳細/ })
const saveButton = () => screen.getByRole('button', { name: /保存/ })

const openEditDialog = async () => {
  const rendered = renderRoutes('/tickets/7')
  await findTitle()
  fireEvent.click(editButton() as HTMLElement)
  await dialog()
  return rendered
}

const fill = (title: string, detail: string) => {
  fireEvent.change(titleInput(), { target: { value: title } })
  fireEvent.change(detailInput(), { target: { value: detail } })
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
  vi.mocked(updateTicket).mockReset()
})

describe('保存の間に別のユーザーに替わったとき', () => {
  it('保存の間に別のユーザーに替わったら、保存の結果を新しいユーザーのデータとして残さない', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(updateTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    const { queryClient } = await openEditDialog()
    fill('新しい要件', '新しい詳細')
    fireEvent.click(saveButton())
    await waitFor(() => expect(updateTicket).toHaveBeenCalledTimes(1))

    // 別のタブで、別のユーザーにログインし直した
    const other: User = { ...user, id: 2, display_name: 'Test.Employee2', email: 'ddd@example.com' }
    vi.mocked(fetchCurrentUser).mockResolvedValue(other)
    vi.mocked(fetchTicket).mockReturnValue(new Promise(() => {}))
    await act(() => queryClient.refetchQueries({ queryKey: currentUserQueryKey }))
    await act(async () => resolve(updated))

    expect(queryClient.getQueryData(ticketDetailQueryKey(2, '7'))).toBeUndefined()
    expect(queryClient.getQueryData(ticketDetailQueryKey(1, '7'))).toBeUndefined()
    // 前のユーザーのチケットの編集のダイアログは閉じる
    await expectDialogClosed()
  })

  it('保存せずに開いたまま替わったら、ダイアログを閉じ、新しいユーザーとして読み込めても開き直さない', async () => {
    const { queryClient } = await openEditDialog()
    fill('前のユーザーの入力', '途中')

    // 別のタブで、別のユーザーにログインし直した（新しいユーザーからも見える公開チケット）
    const other: User = { ...user, id: 2, display_name: 'Test.Employee2', email: 'ddd@example.com' }
    vi.mocked(fetchCurrentUser).mockResolvedValue(other)
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, can_edit: false })
    await act(() => queryClient.refetchQueries({ queryKey: currentUserQueryKey }))

    await expectDialogClosed()
    await waitFor(() => expect(fetchTicket).toHaveBeenCalledTimes(2))
    await findTitle()
    // 新しいユーザーのチケットを表示しても、前のユーザーの編集のダイアログは開かない
    await act(async () => {})
    expect(isDialogOpen()).toBe(false)
    expect(updateTicket).not.toHaveBeenCalled()
  })
})
