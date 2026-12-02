import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  updateTicket,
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

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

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

// ダイアログを閉じたあとのフォーカスの行き先は、テスト用の仮のブラウザ（jsdom）では、ダイアログの部品が
// フォーカスを戻す時機が安定しないため、本物のブラウザで動く E2E（e2e/ticketEdit.spec.ts）で確かめる

describe('編集ボタン', () => {
  it('変えられるチケット（BE の can_edit が true）には、「編集」ボタンを表示する', async () => {
    renderRoutes('/tickets/7')
    await findTitle()

    expect(editButton()).toBeInTheDocument()
  })

  it('変えられないチケット（起票者でない・解決済みなど。can_edit が false）には、表示しない', async () => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, can_edit: false })
    renderRoutes('/tickets/7')
    await findTitle()

    expect(editButton()).not.toBeInTheDocument()
  })
})

describe('編集のダイアログ', () => {
  it('今の要件と詳細を入れた状態で開く（詳細は 3 行が見える高さ）', async () => {
    await openEditDialog()

    expect(titleInput()).toHaveValue('元の要件')
    expect(detailInput()).toHaveValue('元の詳細\n2 行目')
    expect(detailInput()).toHaveAttribute('rows', '3')
  })

  it('キャンセルで、保存せずに閉じる。開き直すと、今の内容から始める', async () => {
    await openEditDialog()
    fill('途中まで書いた', '途中')

    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    await expectDialogClosed()
    fireEvent.click(editButton() as HTMLElement)
    await waitFor(() => expect(isDialogOpen()).toBe(true))

    expect(updateTicket).not.toHaveBeenCalled()
    expect(titleInput()).toHaveValue('元の要件')
  })

  it.each([
    ['要件が空白だけ', ' ', '詳細', '要件を入力してください'],
    ['要件が 101 文字', 'あ'.repeat(101), '詳細', '要件は 100 文字以内で入力してください'],
    ['詳細が空', '要件', '', '詳細を入力してください'],
    ['詳細が 1001 文字', '要件', 'あ'.repeat(1001), '詳細は 1000 文字以内で入力してください'],
  ])('%sときは、理由を表示して保存しない', async (_, title, detail, message) => {
    await openEditDialog()
    fill(title, detail)

    fireEvent.click(saveButton())

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(updateTicket).not.toHaveBeenCalled()
    expect(isDialogOpen()).toBe(true)
  })
})

describe('保存', () => {
  it('保存すると、ダイアログを閉じ、トーストで知らせ、変えた内容を表示する', async () => {
    vi.mocked(updateTicket).mockResolvedValue(updated)
    await openEditDialog()
    fill('  新しい要件  ', '新しい詳細')

    fireEvent.click(saveButton())

    expect(await findToast('ID:7 チケットを更新しました')).toBeInTheDocument()
    // 要件の前後の空白は取り除いて送る。詳細はそのまま
    expect(vi.mocked(updateTicket).mock.calls[0]).toEqual([
      '7',
      { title: '新しい要件', detail: '新しい詳細' },
    ])
    await expectDialogClosed()
    expect(await findTitle('新しい要件')).toBeInTheDocument()
    // 変更の記録を表示するため、対応履歴は取り直す
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
    // 詳細は取り直さず、保存の応答（BE が返した変更後の内容）をそのまま表示する
    expect(fetchTicket).toHaveBeenCalledTimes(1)
  })

  it('保存の前から動いていた読み直しが、あとから古い内容を返しても、保存した内容のまま', async () => {
    vi.mocked(updateTicket).mockResolvedValue(updated)
    const { queryClient } = await openEditDialog()
    // 画面に戻ったときなどの読み直しが動いていて、まだ終わっていない
    let resolveOld: (value: TicketDetail) => void = () => {}
    vi.mocked(fetchTicket).mockReturnValue(new Promise((r) => (resolveOld = r)))
    act(() => {
      void queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(1, '7') })
    })
    fill('新しい要件', '新しい詳細')

    fireEvent.click(saveButton())
    await findToast('ID:7 チケットを更新しました')
    // 読み直しの古い応答が、保存のあとに届いた
    await act(async () => resolveOld(ticket))

    expect(await findTitle('新しい要件')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: ticket.title })).not.toBeInTheDocument()
  })

  it('保存中は、もう一度保存できず、ダイアログも閉じられない', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(updateTicket).mockReturnValue(new Promise((r) => (resolve = r)))
    await openEditDialog()
    fill('新しい要件', '新しい詳細')

    fireEvent.click(saveButton())
    await waitFor(() => expect(saveButton()).toBeDisabled())
    fireEvent.submit(titleInput().closest('form') as HTMLFormElement)
    fireEvent.keyDown(titleInput(), { key: 'Escape' })
    await act(async () => {})

    expect(updateTicket).toHaveBeenCalledTimes(1)
    expect(isDialogOpen()).toBe(true)
    expect(titleInput()).toHaveAttribute('readonly')
    await act(async () => resolve(updated))
    await expectDialogClosed()
  })
})

describe('保存した直後に開き直したとき', () => {
  it('取り直しを待たずに、保存した内容を入れて開く（古い内容で上書きしないため）', async () => {
    vi.mocked(updateTicket).mockResolvedValue(updated)
    await openEditDialog()
    // 詳細の取り直しを待たずに開き直す（取り直しが遅い・始まっていないときも、保存した内容が入る）
    vi.mocked(fetchTicket).mockReturnValue(new Promise(() => {}))
    fill('新しい要件', '新しい詳細')
    fireEvent.click(saveButton())
    await expectDialogClosed()

    fireEvent.click(editButton() as HTMLElement)
    await waitFor(() => expect(isDialogOpen()).toBe(true))

    expect(titleInput()).toHaveValue('新しい要件')
    expect(detailInput()).toHaveValue('新しい詳細')
  })
})

describe('保存できなかったとき', () => {
  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['422', httpError(422), '入力内容に誤りがあります'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])(
    '%sときは、ダイアログを開いたまま入力した内容を残し、原因をトーストで知らせる',
    async (_, error, reason) => {
      vi.mocked(updateTicket).mockRejectedValue(error)
      const { router } = await openEditDialog()
      fill('残す要件', '残す詳細')

      fireEvent.click(saveButton())

      expect(await findToast('チケットを更新できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      expect(toastDescription()).not.toMatch(/status code|Network Error/)
      expect(isDialogOpen()).toBe(true)
      expect(titleInput()).toHaveValue('残す要件')
      expect(detailInput()).toHaveValue('残す詳細')
      expect(router.state.location.pathname).toBe('/tickets/7')
      expect(updateTicket).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    ['403', httpError(403), 'チケットを変更する権限がありません'],
    ['409（解決済み・クローズ）', httpError(409), '解決済み・クローズのチケットは変更できません'],
  ])(
    '%sときは、もう一度保存しても直らないため、ダイアログを閉じて原因を知らせ、チケットを読み直す',
    async (_, error, reason) => {
      vi.mocked(updateTicket).mockRejectedValue(error)
      await openEditDialog()
      // 読み直すと、変えられないチケットになっている
      vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, can_edit: false })
      fill('新しい要件', '新しい詳細')

      fireEvent.click(saveButton())

      expect(await findToast('チケットを更新できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      await expectDialogClosed()
      // チケットを読み直し、「編集」ボタンを消す
      await waitFor(() => expect(editButton()).not.toBeInTheDocument())
      expect(fetchTicket).toHaveBeenCalledTimes(2)
    },
  )

  it('404（見つからない）ときは、ダイアログを閉じて原因を知らせ、読み直して「見つかりません」を表示する', async () => {
    vi.mocked(updateTicket).mockRejectedValue(httpError(404))
    await openEditDialog()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    fill('新しい要件', '新しい詳細')

    fireEvent.click(saveButton())

    expect(await findToast('チケットを更新できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('チケットが見つかりません')
    await expectDialogClosed()
    expect(
      await screen.findByText('チケットが見つかりません', { selector: 'p' }),
    ).toBeInTheDocument()
    expect(fetchTicket).toHaveBeenCalledTimes(2)
  })

  it('接続できないなど、もう一度保存すれば直るかもしれないときは、チケットを読み直さない', async () => {
    vi.mocked(updateTicket).mockRejectedValue(networkError())
    await openEditDialog()
    fill('新しい要件', '新しい詳細')

    fireEvent.click(saveButton())

    await findToast('チケットを更新できませんでした')
    expect(fetchTicket).toHaveBeenCalledTimes(1)
  })

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(updateTicket).mockRejectedValue(httpError(401))
    await openEditDialog()
    fill('新しい要件', '新しい詳細')

    fireEvent.click(saveButton())

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('チケットを更新できませんでした')).not.toBeInTheDocument()
  })

  it('編集中にチケットの読み直しに失敗しても、ダイアログと入力した内容を残す', async () => {
    const { queryClient } = await openEditDialog()
    fill('書きかけの要件', '書きかけの詳細')

    vi.mocked(fetchTicket).mockRejectedValue(httpError(500))
    await act(() => queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(1, '7') }))
    await screen.findByText('チケットを読み込めませんでした')

    expect(isDialogOpen()).toBe(true)
    const shown = await dialog()
    expect(within(shown).getByRole('textbox', { name: /要件/ })).toHaveValue('書きかけの要件')
  })
})
