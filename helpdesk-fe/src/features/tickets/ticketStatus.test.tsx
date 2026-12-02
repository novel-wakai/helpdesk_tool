import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User } from '../../api/auth'
import {
  changeTicketStatus,
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  type TicketDetail,
  type TicketStatus,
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

const support: User = {
  id: 2,
  display_name: 'Test.Support',
  email: 'bbb@example.com',
  role: 'support',
}

// 担当者（Test.Support）から見た、担当者割り当て済みのチケット
const ticket: TicketDetail = {
  id: 7,
  title: 'プリンターが使えない',
  detail: '詳細',
  is_public: true,
  status: 'assigned',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: 'Test.Support',
  can_edit: false,
  allowed_statuses: ['in_progress', 'resolved', 'closed'],
  can_change_visibility: false,
  can_assign_self: false,
  can_unassign_self: false,
}

const inProgress: TicketDetail = {
  ...ticket,
  status: 'in_progress',
  allowed_statuses: ['assigned', 'resolved', 'closed'],
}

const findTitle = () => screen.findByRole('heading', { name: ticket.title })
const statusPanel = () => screen.getByRole('region', { name: 'ステータス' })
const panelButtons = () => within(statusPanel()).getAllByRole('button')
/** 押せるボタン（移れる先）の、読み上げの名前 */
const clickableNames = () =>
  panelButtons()
    .filter((button) => button.getAttribute('aria-disabled') !== 'true')
    .map((button) => button.getAttribute('aria-label'))
/** 今のステータスのボタン */
const currentStep = () =>
  within(statusPanel())
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'step') as HTMLElement
const STEPS: Record<string, number> = {
  新規質問: 1,
  担当者割り当て済み: 2,
  対応中: 3,
  解決済み: 4,
  クローズ: 5,
}
/** 押せる（移れる先の）ボタン。読み上げの名前は「STEP 3 対応中に変更」のように、STEP の番号から始まる */
const statusButton = (label: string) =>
  within(statusPanel()).getByRole('button', { name: `STEP ${STEPS[label]} ${label}に変更` })
/** 移れる先の読み上げの名前 */
const changeName = (label: string) => `STEP ${STEPS[label]} ${label}に変更`
/** キーボードや読み上げソフトの利用者と同じく、ボタンにフォーカスしてから押す */
const press = (label: string) => {
  const button = statusButton(label)
  button.focus()
  fireEvent.click(button)
}

const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openTicket = async () => {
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
  vi.mocked(fetchTicket).mockResolvedValue(ticket)
  vi.mocked(fetchTicketHistories).mockReset()
  vi.mocked(fetchTicketHistories).mockResolvedValue([])
  vi.mocked(changeTicketStatus).mockReset()
})

describe('ステータスの枠（受け入れ要件）', () => {
  it('チケットの内容と質疑応答の間に、5 つのステータスを順に並べ、今のステータスだけ色を変える', async () => {
    await openTicket()

    // 画面の枠の並び（チケットの内容の次に、ステータス・質疑応答・対応履歴）
    const names = screen
      .getAllByRole('region')
      .map(
        (region) =>
          document.getElementById(region.getAttribute('aria-labelledby') ?? '')?.textContent,
      )
    expect(names.slice(0, 3)).toEqual(['ステータス', '質疑応答', '対応履歴'])
    // 1 段目に STEP の番号、2 段目にステータス
    expect(panelButtons().map((button) => button.textContent)).toEqual([
      'STEP 1新規質問',
      'STEP 2担当者割り当て済み',
      'STEP 3対応中',
      'STEP 4解決済み',
      'STEP 5クローズ',
    ])
    // 今のステータスは、塗りつぶしの別の色（ほかは枠線だけ）。読み上げでも「今」と分かる
    expect(currentStep()).toHaveTextContent('担当者割り当て済み')
    const others = panelButtons().filter((b) => b !== currentStep())
    for (const button of others) {
      expect(button.className).not.toBe(currentStep().className)
    }
    for (const button of panelButtons().filter((b) => b !== currentStep())) {
      expect(button).not.toHaveAttribute('aria-current')
    }
  })

  it('変えられる人（BE の allowed_statuses がある）は、移れる先だけを押せる。今のステータスと移れない先は押せない', async () => {
    await openTicket()

    expect(clickableNames()).toEqual([
      changeName('対応中'),
      changeName('解決済み'),
      changeName('クローズ'),
    ])
    expect(currentStep()).toHaveAttribute('aria-disabled', 'true')
    expect(currentStep()).toHaveAccessibleName('STEP 2 担当者割り当て済み')
    expect(within(statusPanel()).getByRole('button', { name: 'STEP 1 新規質問' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it.each<[TicketStatus, TicketStatus[], string[]]>([
    [
      'in_progress',
      ['assigned', 'resolved', 'closed'],
      ['担当者割り当て済み', '解決済み', 'クローズ'],
    ],
    ['resolved', ['in_progress', 'closed'], ['対応中', 'クローズ']],
    ['closed', ['in_progress'], ['対応中']],
  ])('%s のときは、BE が返した移れる先だけを押せる', async (status, allowed, labels) => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, status, allowed_statuses: allowed })
    await openTicket()

    expect(clickableNames()).toEqual(labels.map(changeName))
  })

  it('変えられない人（担当者・管理者以外。allowed_statuses が空）は、どれも押せない（閲覧のみ）', async () => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, allowed_statuses: [] })
    await openTicket()

    expect(panelButtons()).toHaveLength(5)
    expect(clickableNames()).toEqual([])
    expect(currentStep()).toHaveTextContent('担当者割り当て済み')
  })

  it('移れない先を押しても、何もしない', async () => {
    await openTicket()

    fireEvent.click(within(statusPanel()).getByRole('button', { name: 'STEP 1 新規質問' }))
    fireEvent.click(currentStep())
    await act(async () => {})

    expect(changeTicketStatus).not.toHaveBeenCalled()
  })

  it('新規質問は、担当者でも押せない（BE が空を返す）', async () => {
    vi.mocked(fetchTicket).mockResolvedValue({ ...ticket, status: 'new', allowed_statuses: [] })
    await openTicket()

    expect(clickableNames()).toEqual([])
    expect(currentStep()).toHaveTextContent('新規質問')
  })
})

describe('ステータスの変更', () => {
  it('押した時点で変え（確認は出さない）、トーストで知らせ、表示と対応履歴を読み直す', async () => {
    vi.mocked(changeTicketStatus).mockResolvedValue(inProgress)
    await openTicket()

    press('対応中')

    expect(await findToast('ID:7 ステータスを「対応中」に変更しました')).toBeInTheDocument()
    expect(vi.mocked(changeTicketStatus).mock.calls[0]).toEqual(['7', 'in_progress'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // 返ってきた詳細をすぐ表示する（移れる先も出し直す）
    await waitFor(() => expect(currentStep()).toHaveTextContent('対応中'))
    expect(clickableNames()).toEqual([
      changeName('担当者割り当て済み'),
      changeName('解決済み'),
      changeName('クローズ'),
    ])
    // 変更の記録を表示するため、対応履歴を取り直す。詳細は取り直さない
    await waitFor(() => expect(fetchTicketHistories).toHaveBeenCalledTimes(2))
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    // 押したボタンは消えずに今のステータスになるため、フォーカスはそのまま
    expect(currentStep()).toHaveFocus()
  })

  it('変えている間は、どのボタンも押せない（二重に変えない）', async () => {
    let resolve: (value: TicketDetail) => void = () => {}
    vi.mocked(changeTicketStatus).mockReturnValue(new Promise((r) => (resolve = r)))
    await openTicket()

    fireEvent.click(statusButton('対応中'))
    await waitFor(() => expect(statusButton('解決済み')).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(statusButton('解決済み'))
    fireEvent.click(statusButton('対応中'))
    await act(async () => {})

    expect(changeTicketStatus).toHaveBeenCalledTimes(1)
    expect(statusButton('対応中')).toHaveAttribute('aria-busy', 'true')
    await act(async () => resolve(inProgress))
    await waitFor(() =>
      expect(statusButton('解決済み')).not.toHaveAttribute('aria-disabled', 'true'),
    )
  })

  it('変える前から動いていた読み直しが、あとから古い内容を返しても、変えた内容のまま', async () => {
    vi.mocked(changeTicketStatus).mockResolvedValue(inProgress)
    const { queryClient } = await openTicket()
    let resolveOld: (value: TicketDetail) => void = () => {}
    vi.mocked(fetchTicket).mockReturnValue(new Promise((r) => (resolveOld = r)))
    act(() => {
      void queryClient.refetchQueries({ queryKey: ticketDetailQueryKey(2, '7') })
    })

    fireEvent.click(statusButton('対応中'))
    await findToast('ID:7 ステータスを「対応中」に変更しました')
    await act(async () => resolveOld(ticket))

    await waitFor(() => expect(currentStep()).toHaveTextContent('対応中'))
  })
})

describe('変えられなかったとき（受け入れ要件）', () => {
  it.each([
    ['403', httpError(403), 'ステータスを変更する権限がありません'],
    ['409（ほかの人が先に変えたなど）', httpError(409), 'そのステータスに変更できません'],
  ])(
    '%sときは、原因をトーストで知らせ、チケットを読み直して今の状態を表示する',
    async (_, error, reason) => {
      vi.mocked(changeTicketStatus).mockRejectedValue(error)
      await openTicket()
      // 読み直すと、ほかの人が先に対応中にしていた
      vi.mocked(fetchTicket).mockResolvedValue(inProgress)

      press('対応中')

      expect(await findToast('ステータスを変更できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      expect(toastDescription()).not.toMatch(/status code|Network Error/)
      await waitFor(() => expect(fetchTicket).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(currentStep()).toHaveTextContent('対応中'))
      // 押したボタンは、そのまま今のステータスになるため、フォーカスはそのまま
      expect(currentStep()).toHaveFocus()
    },
  )

  it('断られて読み直してもボタンが残るときは、フォーカスが外れていても、要件の見出しに移さない', async () => {
    vi.mocked(changeTicketStatus).mockRejectedValue(httpError(409))
    await openTicket()
    vi.mocked(fetchTicket).mockResolvedValue(inProgress)

    // マウスで押してもボタンにフォーカスが入らないブラウザ（macOS の Safari など）と同じく、
    // フォーカスしないまま押す
    fireEvent.click(statusButton('対応中'))

    await findToast('ステータスを変更できませんでした')
    await waitFor(() => expect(currentStep()).toHaveTextContent('対応中'))
    await act(async () => {})
    expect(screen.getByRole('heading', { name: ticket.title })).not.toHaveFocus()
  })

  it('404（見つからない）ときは、原因を知らせ、読み直して「見つかりません」を表示し、その知らせに移る', async () => {
    vi.mocked(changeTicketStatus).mockRejectedValue(httpError(404))
    await openTicket()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    statusButton('対応中').focus()

    fireEvent.click(statusButton('対応中'))

    expect(await findToast('ステータスを変更できませんでした')).toBeInTheDocument()
    expect(toastDescription()).toContain('チケットが見つかりません')
    const message = await screen.findByText('チケットが見つかりません', { selector: 'p' })
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(message).toHaveFocus())
  })

  it('404 のあと、利用者がほかの場所に移っていたら、「見つかりません」の知らせにフォーカスを奪わない', async () => {
    let reject: (error: unknown) => void = () => {}
    vi.mocked(changeTicketStatus).mockReturnValue(new Promise((_, r) => (reject = r)))
    await openTicket()
    vi.mocked(fetchTicket).mockRejectedValue(httpError(404))
    press('対応中')
    // 結果を待つ間に、パンくずの「チケット一覧」のリンクに移った（チケットが消えても残る場所）
    const breadcrumb = screen.getByRole('link', { name: 'チケット一覧' })
    breadcrumb.focus()

    await act(async () => reject(httpError(404)))
    const message = await screen.findByText('チケットが見つかりません', { selector: 'p' })
    await act(async () => {})

    expect(message).not.toHaveFocus()
    expect(breadcrumb).toHaveFocus()
  })

  it.each([
    ['接続できない', networkError(), 'サーバーに接続できませんでした'],
    ['500', httpError(500), 'サーバーでエラーが起きました'],
  ])(
    '%sときは、原因をトーストで知らせ、もう一度押せるようにする（読み直さない）',
    async (_, error, reason) => {
      vi.mocked(changeTicketStatus).mockRejectedValue(error)
      await openTicket()

      fireEvent.click(statusButton('対応中'))

      expect(await findToast('ステータスを変更できませんでした')).toBeInTheDocument()
      expect(toastDescription()).toContain(reason)
      await waitFor(() =>
        expect(statusButton('対応中')).not.toHaveAttribute('aria-disabled', 'true'),
      )
      expect(currentStep()).toHaveTextContent('担当者割り当て済み')
      expect(fetchTicket).toHaveBeenCalledTimes(1)
    },
  )

  it('401（ログインが切れた）のときは、トーストを出さずにログイン画面に移る', async () => {
    vi.mocked(changeTicketStatus).mockRejectedValue(httpError(401))
    await openTicket()

    fireEvent.click(statusButton('対応中'))

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(screen.queryByText('ステータスを変更できませんでした')).not.toBeInTheDocument()
  })
})
