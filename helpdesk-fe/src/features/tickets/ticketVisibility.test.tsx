import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  changeTicketVisibility,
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
}))

const support: User = {
  id: 2,
  display_name: 'Test.Support',
  email: 'bbb@example.com',
  role: 'support',
}

// サポート担当（担当者ではない）から見た、公開のチケット
const publicTicket: TicketDetail = {
  id: 7,
  title: 'プリンターが使えない',
  detail: '詳細',
  is_public: true,
  status: 'in_progress',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: null,
  can_edit: false,
  allowed_statuses: [],
  can_change_visibility: true,
  can_assign_self: false,
  can_unassign_self: false,
}

const privateTicket: TicketDetail = { ...publicTicket, is_public: false }

const findTitle = () => screen.findByRole('heading', { name: publicTicket.title })
const titleHeading = () => screen.getByRole('heading', { name: publicTicket.title })
/** 項目「公開設定」の値（表示とボタン） */
const visibilitySetting = () => {
  const label = screen.getByText('公開設定', { selector: 'dt' })
  return label.nextElementSibling as HTMLElement
}
const optionButtons = () => within(visibilitySetting()).queryAllByRole('button')
/** 切り替えの、今の設定のボタン（aria-current） */
const currentOption = () =>
  optionButtons().find((button) => button.getAttribute('aria-current') === 'true') as HTMLElement
/** 切り替えの、もう一方（押すと変わる方。読み上げの名前は「公開にする」「非公開にする」） */
const toggleButton = () =>
  optionButtons().find((button) => !button.hasAttribute('aria-current')) as HTMLElement
const queryToggleButton = () => optionButtons()[0] ?? null
/** キーボードや読み上げソフトの利用者と同じく、ボタンにフォーカスしてから押す */
const press = () => {
  const button = toggleButton()
  button.focus()
  fireEvent.click(button)
}

const confirmDialog = () => screen.findByRole('alertdialog', { name: 'チケットを公開しますか？' })
const isConfirmOpen = () =>
  document.querySelector('[role="alertdialog"][data-state="open"]') !== null
const expectConfirmClosed = () => waitFor(() => expect(isConfirmOpen()).toBe(false))

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async (ticket: TicketDetail = publicTicket) => {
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
  vi.mocked(changeTicketVisibility).mockReset()
})

describe('公開設定の表示（受け入れ要件）', () => {
  it.each([
    ['公開', publicTicket, '非公開にする', 'すべての社員が見られます'],
    ['非公開', privateTicket, '公開にする', '起票者・サポート担当・管理者だけが見られます'],
  ])(
    '変えられる人には、「公開」「非公開」の切り替えを出し、今の設定（%s）を示し、見られる人を説明する',
    async (label, ticket, buttonName, description) => {
      await openTicket(ticket)

      const group = within(visibilitySetting()).getByRole('group', { name: '公開設定' })
      // 「公開」「非公開」の順に並べる
      expect(optionButtons().map((button) => button.textContent)).toEqual(['公開', '非公開'])
      // 今の設定は、読み上げでも「今」と分かり、押せない
      expect(currentOption()).toHaveAccessibleName(label)
      expect(currentOption()).toHaveAttribute('aria-disabled', 'true')
      // もう一方は、押すと何が起きるか分かる名前で、押せる
      expect(toggleButton()).toHaveAccessibleName(buttonName)
      expect(toggleButton()).not.toHaveAttribute('aria-disabled', 'true')
      expect(group).toHaveAccessibleDescription(description)
    },
  )

  it('今の設定のボタンを押しても、何もしない', async () => {
    await openTicket()

    fireEvent.click(currentOption())
    await act(async () => {})

    expect(changeTicketVisibility).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('変えられない人（BE の can_change_visibility が false）には、今の設定と説明だけを表示し、ボタンを出さない', async () => {
    await openTicket({ ...privateTicket, can_change_visibility: false })

    expect(within(visibilitySetting()).getByText('非公開')).toBeInTheDocument()
    expect(
      within(visibilitySetting()).getByText('起票者・サポート担当・管理者だけが見られます'),
    ).toBeInTheDocument()
    expect(queryToggleButton()).not.toBeInTheDocument()
  })
})

describe('非公開にする', () => {
  it('確認を出さずに変え、トーストで知らせ、表示を入れ替え、対応履歴を読み直す', async () => {
    vi.mocked(changeTicketVisibility).mockResolvedValue(privateTicket)
    await openTicket()

    press()

    expect(await findToast('ID:7 を非公開に設定しました')).toBeInTheDocument()
    expect(vi.mocked(changeTicketVisibility).mock.calls[0]).toEqual(['7', false])
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    // 返ってきた詳細をすぐ表示する（今の設定が入れ替わる）
    await waitFor(() => expect(currentOption()).toHaveAccessibleName('非公開'))
    expect(toggleButton()).toHaveAccessibleName('公開にする')
    // 変更の記録を表示するため、対応履歴を取り直す。詳細は取り直さない
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    // 押したボタンは消えずに、そのまま今の設定になるため、フォーカスはそのまま
    expect(currentOption()).toHaveFocus()
  })

  it('変えている間は、押せない（二重に変えない）', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(changeTicketVisibility).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    const target = toggleButton()
    fireEvent.click(target)
    await waitFor(() => expect(target).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(target)
    await act(async () => {})

    expect(changeTicketVisibility).toHaveBeenCalledTimes(1)
    expect(target).toHaveAttribute('aria-busy', 'true')
    await act(async () => resolve(privateTicket))
    // 変え終わると、もう一方（公開）を押せるようになる
    await waitFor(() => expect(toggleButton()).toHaveAccessibleName('公開にする'))
    expect(toggleButton()).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('変える前から動いていた読み直しが、あとから古い内容を返しても、変えた内容のまま', async () => {
    vi.mocked(changeTicketVisibility).mockResolvedValue(privateTicket)
    const { queryClient } = await openTicket()
    let resolveOld: (value: TicketDetail) => void = () => {}
    vi.mocked(fetchTicket).mockReturnValue(new Promise((r) => (resolveOld = r)))
    act(() => {
      void queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(2, '7') })
    })

    fireEvent.click(toggleButton())
    await findToast('ID:7 を非公開に設定しました')
    await act(async () => resolveOld(publicTicket))

    await waitFor(() => expect(toggleButton()).toHaveAccessibleName('公開にする'))
  })
})

describe('公開にする', () => {
  it('確認してから変え、トーストで知らせ、表示を入れ替える。確認を閉じたら、押したボタンに戻る', async () => {
    vi.mocked(changeTicketVisibility).mockResolvedValue(publicTicket)
    await openTicket(privateTicket)

    press()
    const dialog = await confirmDialog()
    expect(dialog).toHaveTextContent('すべての社員がこのチケットを見られるようになります')
    // 確認する前は、変えない
    expect(changeTicketVisibility).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '公開にする' }))

    expect(await findToast('ID:7 を公開に設定しました')).toBeInTheDocument()
    expect(vi.mocked(changeTicketVisibility).mock.calls).toEqual([['7', true]])
    await expectConfirmClosed()
    await waitFor(() => expect(currentOption()).toHaveAccessibleName('公開'))
    expect(toggleButton()).toHaveAccessibleName('非公開にする')
    // 確認を閉じたら、押した「公開」のボタン（今の設定になったもの）に戻る
    await waitFor(() => expect(currentOption()).toHaveFocus())
  })

  it('確認で「キャンセル」を押すと、変えずに閉じる', async () => {
    await openTicket(privateTicket)

    press()
    const dialog = await confirmDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }))

    await expectConfirmClosed()
    expect(changeTicketVisibility).not.toHaveBeenCalled()
    expect(toggleButton()).toHaveAccessibleName('公開にする')
    // 確認を閉じたら、押したボタンに戻る
    await waitFor(() => expect(toggleButton()).toHaveFocus())
  })

  it('確認している間に、読み直した結果、変えられなくなったら、確認をやめる（公開にしない）', async () => {
    const { queryClient } = await openTicket(privateTicket)
    press()
    await confirmDialog()

    act(() => {
      queryClient.setQueryData(ticketDetailQueryKey(2, '7'), {
        ...privateTicket,
        can_change_visibility: false,
      })
    })

    await expectConfirmClosed()
    expect(changeTicketVisibility).not.toHaveBeenCalled()
  })

  it('確認している間に、読み直した結果、ほかの人が先に公開にしていたら、確認をやめる', async () => {
    const { queryClient } = await openTicket(privateTicket)
    press()
    await confirmDialog()

    act(() => {
      queryClient.setQueryData(ticketDetailQueryKey(2, '7'), publicTicket)
    })

    await expectConfirmClosed()
    expect(changeTicketVisibility).not.toHaveBeenCalled()
    expect(toggleButton()).toHaveAccessibleName('非公開にする')
  })

  it('確認している間に別のユーザーに替わったら、確認をやめ、新しいユーザーとして読み込めても開き直さない', async () => {
    const { queryClient } = await openTicket(privateTicket)
    press()
    await confirmDialog()

    // 別のタブで、別のサポート担当にログインし直した（新しいユーザーも公開設定を変えられる）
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
    // 前のユーザーの確認は開き直さない（新しいユーザーで、知らないうちに公開にしないため）
    expect(isConfirmOpen()).toBe(false)
    expect(changeTicketVisibility).not.toHaveBeenCalled()
  })
})

describe('変えられなかったとき（受け入れ要件）', () => {
  it('403 のときは、原因をトーストで知らせ、読み直す。ボタンが消えたら、要件の見出しに移る', async () => {
    vi.mocked(changeTicketVisibility).mockRejectedValue(httpError(403))
    await openTicket()
    // 読み直すと、変えられない人になっていた
    vi.mocked(fetchTicket).mockResolvedValue({ ...publicTicket, can_change_visibility: false })

    press()

    expect(await findToast('公開設定を変更できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('公開設定を変更する権限がありません')
    expect(toastDescription()).not.toMatch(/status code|Network Error/)
    await waitFor(() => expect(queryToggleButton()).not.toBeInTheDocument())
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(titleHeading()).toHaveFocus())
  })

  it('403 のあと、利用者がほかの場所に移っていたら、要件の見出しにフォーカスを奪わない', async () => {
    let reject: (error: unknown) => void = () => {}
    vi.mocked(changeTicketVisibility).mockReturnValue(new Promise((_, r) => (reject = r)))
    await openTicket()
    vi.mocked(fetchTicket).mockResolvedValue({ ...publicTicket, can_change_visibility: false })
    press()
    const breadcrumb = screen.getByRole('link', { name: 'チケット一覧' })
    breadcrumb.focus()

    await act(async () => reject(httpError(403)))
    await waitFor(() => expect(queryToggleButton()).not.toBeInTheDocument())
    await act(async () => {})

    expect(breadcrumb).toHaveFocus()
  })

  it('公開にする確認のあと 403 で、読み直した結果ボタンが消えたら、要件の見出しに移る', async () => {
    vi.mocked(changeTicketVisibility).mockRejectedValue(httpError(403))
    await openTicket(privateTicket)
    vi.mocked(fetchTicket).mockResolvedValue({ ...privateTicket, can_change_visibility: false })

    press()
    const dialog = await confirmDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: '公開にする' }))

    expect(await findToast('公開設定を変更できませんでした')).toBeInTheDocument()
    await waitFor(() => expect(queryToggleButton()).not.toBeInTheDocument())
    await waitFor(() => expect(titleHeading()).toHaveFocus())
  })

  it('断られて読み直してもボタンが残るときは、フォーカスが外れていても、要件の見出しに移さない', async () => {
    vi.mocked(changeTicketVisibility).mockRejectedValue(httpError(403))
    await openTicket()
    // 読み直すと、今度は変えられる（ボタンは残る）
    vi.mocked(fetchTicket).mockResolvedValue(privateTicket)

    // マウスで押してもボタンにフォーカスが入らないブラウザ（macOS の Safari など）と同じく、
    // フォーカスしないまま押す
    fireEvent.click(toggleButton())

    await findToast('公開設定を変更できませんでした')
    await waitFor(() => expect(currentOption()).toHaveAccessibleName('非公開'))
    await act(async () => {})
    expect(titleHeading()).not.toHaveFocus()
  })

  it('404（見つからない）ときは、原因を知らせ、読み直して「見つかりません」を表示し、その知らせに移る', async () => {
    vi.mocked(changeTicketVisibility).mockRejectedValue(httpError(404))
    await openTicket()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))

    press()

    expect(await findToast('公開設定を変更できませんでした')).toBeInTheDocument()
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
      vi.mocked(changeTicketVisibility).mockRejectedValue(error)
      await openTicket()

      press()

      expect(await findToast('公開設定を変更できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      await waitFor(() => expect(toggleButton()).not.toHaveAttribute('aria-disabled', 'true'))
      expect(toggleButton()).toHaveAccessibleName('非公開にする')
      expect(toggleButton()).toHaveFocus()
      expect(fetchTicket).toHaveBeenCalledTimes(1)
    },
  )

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(changeTicketVisibility).mockRejectedValue(httpError(401))
    await openTicket()

    press()

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('公開設定を変更できませんでした')).not.toBeInTheDocument()
  })
})
