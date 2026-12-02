import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchCurrentUser, type User, type UserRole } from '../../api/auth'
import { createTicket, fetchTickets, type TicketListItem } from '../../api/tickets'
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

const userWithRole = (role: UserRole): User => ({
  id: 1,
  display_name: 'Test.Employee',
  email: 'aaa@example.com',
  role,
})

const created: TicketListItem = {
  id: 50,
  title: 'プリンターが使えない',
  is_public: false,
  status: 'new',
  created_at: '2026-03-02T00:00:00.000000Z',
  requester_name: 'Test.Employee',
  assignee_name: null,
}

const createButton = () => screen.queryByRole('button', { name: '新規チケット作成' })
const dialog = () => screen.findByRole('dialog', { name: '新規チケット作成' })
/**
 * ダイアログが閉じたか。閉じるときはアニメーションのあとで画面から取り除くが、テストの環境では
 * アニメーションが終わらないため、閉じた状態（data-state="closed"）かどうかで確かめる
 */
const isDialogOpen = () => document.querySelector('[role="dialog"][data-state="open"]') !== null
const expectDialogClosed = () => waitFor(() => expect(isDialogOpen()).toBe(false))
const titleInput = () => screen.getByRole('textbox', { name: /要件/ })
const detailInput = () => screen.getByRole('textbox', { name: /詳細/ })
const radio = (name: '公開' | '非公開') => screen.getByRole('radio', { name })
const submitButton = () => screen.getByRole('button', { name: /送信/ })

/** 表示中のトーストのうち、タイトルが text を含むもの */
const findToast = (text: string | RegExp) =>
  screen.findByText(text, { selector: '[data-scope="toast"][data-part="title"]' })
const toastDescription = () =>
  document.querySelector('[data-scope="toast"][data-part="description"]')?.textContent

const openDialog = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '新規チケット作成' }))
  return dialog()
}

const fillForm = async ({
  visibility = '非公開',
  title = 'プリンターが使えない',
  detail = '1 行目\n2 行目',
}: { visibility?: '公開' | '非公開'; title?: string; detail?: string } = {}) => {
  // 利用者と同じく、見えている「公開」「非公開」の文字を押す。
  // 選んだ値が画面の状態に入るのは押した少しあとのため、入るのを待つ
  await act(async () => {
    fireEvent.click(radio(visibility).closest('label') as HTMLElement)
  })
  fireEvent.change(titleInput(), { target: { value: title } })
  fireEvent.change(detailInput(), { target: { value: detail } })
}

beforeEach(() => {
  vi.mocked(fetchCurrentUser).mockReset()
  vi.mocked(fetchCurrentUser).mockResolvedValue(userWithRole('employee'))
  vi.mocked(fetchTickets).mockReset()
  vi.mocked(fetchTickets).mockResolvedValue([])
  vi.mocked(createTicket).mockReset()
})

describe('新規チケット作成のボタン（受け入れ要件）', () => {
  it('社員でログインしているときは、チケット一覧にボタンを表示する', async () => {
    renderRoutes('/tickets')

    expect(await screen.findByRole('button', { name: '新規チケット作成' })).toBeInTheDocument()
  })

  it.each<UserRole>(['support', 'admin'])(
    '社員以外（%s）には、ボタンを表示しない',
    async (role) => {
      vi.mocked(fetchCurrentUser).mockResolvedValue(userWithRole(role))
      renderRoutes('/tickets')

      await screen.findByText('チケットはありません')

      expect(createButton()).not.toBeInTheDocument()
    },
  )
})

describe('ダイアログ（受け入れ要件）', () => {
  it('ボタンを押すと、公開設定・要件・詳細の入力欄があるダイアログを表示する', async () => {
    renderRoutes('/tickets')

    const shown = await openDialog()

    expect(within(shown).getByRole('radiogroup', { name: /公開設定/ })).toBeInTheDocument()
    // 公開設定は、最初はどちらも選ばれていない（うっかり公開しないように）
    expect(radio('公開')).not.toBeChecked()
    expect(radio('非公開')).not.toBeChecked()
    expect(titleInput()).toHaveValue('')
    // 詳細はテキストエリアで、3 行が見える高さ
    expect(detailInput().tagName).toBe('TEXTAREA')
    expect(detailInput()).toHaveAttribute('rows', '3')
    for (const input of [titleInput(), detailInput()]) {
      expect(input).toBeRequired()
    }
  })

  it('何も入力せずに送ると、それぞれの欄に理由を表示し、登録しない（ダイアログは閉じない）', async () => {
    renderRoutes('/tickets')
    await openDialog()

    fireEvent.click(submitButton())

    expect(await screen.findByText('公開設定を選んでください')).toBeInTheDocument()
    expect(screen.getByText('要件を入力してください')).toBeInTheDocument()
    expect(screen.getByText('詳細を入力してください')).toBeInTheDocument()
    expect(createTicket).not.toHaveBeenCalled()
    expect(isDialogOpen()).toBe(true)
  })

  it('長すぎる入力は、理由を表示して登録しない', async () => {
    renderRoutes('/tickets')
    await openDialog()
    await fillForm({ title: 'あ'.repeat(101), detail: 'あ'.repeat(1001) })

    fireEvent.click(submitButton())

    expect(await screen.findByText('要件は 100 文字以内で入力してください')).toBeInTheDocument()
    expect(screen.getByText('詳細は 1000 文字以内で入力してください')).toBeInTheDocument()
    expect(createTicket).not.toHaveBeenCalled()
  })

  it('Cancel を押すと、登録せずに閉じる', async () => {
    renderRoutes('/tickets')
    await openDialog()
    await fillForm()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    await expectDialogClosed()
    expect(createTicket).not.toHaveBeenCalled()
  })

  it('ダイアログの外をクリックすると、登録せずに閉じる', async () => {
    renderRoutes('/tickets')
    await openDialog()
    await fillForm()

    // ダイアログの外（背景）を押す。外を押したかの見張りは、開いた少しあとから始まる（ライブラリの作り）ため、
    // 閉じるまで押し直す
    const outside = document.querySelector('[data-scope="dialog"][data-part="positioner"]')
    expect(outside).not.toBeNull()
    await waitFor(() => {
      fireEvent.pointerDown(outside as Element)
      fireEvent.pointerUp(outside as Element)
      fireEvent.click(outside as Element)
      expect(isDialogOpen()).toBe(false)
    })
    expect(createTicket).not.toHaveBeenCalled()
  })

  it('Esc キーでも、登録せずに閉じる', async () => {
    renderRoutes('/tickets')
    const shown = await openDialog()

    fireEvent.keyDown(shown, { key: 'Escape' })

    await expectDialogClosed()
    expect(createTicket).not.toHaveBeenCalled()
  })

  it('もう一度開くと、前に入力した内容は消えている', async () => {
    renderRoutes('/tickets')
    await openDialog()
    await fillForm({ visibility: '公開', title: '' })
    // 誤りの表示も出しておく（開き直したら消えていることを確かめる）
    fireEvent.click(submitButton())
    await screen.findByText('要件を入力してください')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await expectDialogClosed()

    await openDialog()

    expect(radio('公開')).not.toBeChecked()
    expect(titleInput()).toHaveValue('')
    expect(detailInput()).toHaveValue('')
    expect(screen.queryByText('要件を入力してください')).not.toBeInTheDocument()
  })
})

describe('登録できたとき（受け入れ要件）', () => {
  it('入力した内容を送り、ダイアログを閉じて一覧に戻ってから、要件が分かるトーストを出す', async () => {
    vi.mocked(createTicket).mockResolvedValue(created)
    renderRoutes('/tickets')
    await openDialog()
    await fillForm({ title: '  プリンターが使えない  ' })

    fireEvent.click(submitButton())

    expect(
      await findToast('チケット：プリンターが使えない が新規登録されました'),
    ).toBeInTheDocument()
    expect(isDialogOpen()).toBe(false)
    expect(vi.mocked(createTicket).mock.calls[0][0]).toEqual({
      title: 'プリンターが使えない',
      detail: '1 行目\n2 行目',
      is_public: false,
    })
  })

  it('一覧を取り直し、登録したチケットを表示する', async () => {
    vi.mocked(createTicket).mockResolvedValue(created)
    renderRoutes('/tickets')
    await openDialog()
    await fillForm()
    vi.mocked(fetchTickets).mockResolvedValue([created])

    fireEvent.click(submitButton())

    expect(await screen.findByRole('link', { name: 'プリンターが使えない' })).toBeInTheDocument()
    expect(screen.getByText('新規質問')).toBeInTheDocument()
  })

  it('送信中は、もう一度送らず、ダイアログも閉じない', async () => {
    let resolveCreate: (value: TicketListItem) => void = () => {}
    vi.mocked(createTicket).mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
    )
    renderRoutes('/tickets')
    const shown = await openDialog()
    await fillForm()

    // 送信を押した直後に、もう一度送る・Esc・Cancel を押す
    // （テストの操作は act で包まれるため、ここでは押すたびに画面が描き直されている）
    const form = shown.querySelector('form') as HTMLFormElement
    fireEvent.click(submitButton())
    fireEvent.submit(form)
    fireEvent.keyDown(shown, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    // 送信中の表示になったあとも同じ
    await waitFor(() => expect(submitButton()).toBeDisabled())
    fireEvent.submit(form)
    fireEvent.keyDown(shown, { key: 'Escape' })

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(isDialogOpen()).toBe(true)

    await act(async () => resolveCreate(created))
    expect(await findToast(/新規登録されました/)).toBeInTheDocument()
    // 登録が終わったあとで数える（遅れて 2 回目が送られていないこと）
    expect(createTicket).toHaveBeenCalledTimes(1)
  })
})

describe('登録できたときの細かい動き', () => {
  it('一覧の取り直しが終わるのを待たずに、ダイアログを閉じて知らせる', async () => {
    vi.mocked(createTicket).mockResolvedValue(created)
    renderRoutes('/tickets')
    await openDialog()
    await fillForm()
    // 登録のあとの一覧の取り直しが、終わらない
    vi.mocked(fetchTickets).mockReturnValue(new Promise(() => {}))

    fireEvent.click(submitButton())

    expect(await findToast(/新規登録されました/)).toBeInTheDocument()
    expect(isDialogOpen()).toBe(false)
  })

  it('続けて登録しても、それぞれ知らせる', async () => {
    vi.mocked(createTicket).mockResolvedValueOnce(created)
    vi.mocked(createTicket).mockResolvedValueOnce({ ...created, id: 51, title: '2 件目' })
    renderRoutes('/tickets')
    for (const title of ['プリンターが使えない', '2 件目']) {
      await openDialog()
      await fillForm({ title })
      fireEvent.click(submitButton())
      await findToast(`チケット：${title} が新規登録されました`)
      await expectDialogClosed()
    }

    expect(
      screen.getByText('チケット：プリンターが使えない が新規登録されました'),
    ).toBeInTheDocument()
    expect(screen.getByText('チケット：2 件目 が新規登録されました')).toBeInTheDocument()
  })
})

describe('読み上げソフト・キーボード', () => {
  it('公開設定のまとまりは、必須であることと、誤りの理由を伝える', async () => {
    renderRoutes('/tickets')
    await openDialog()
    const group = screen.getByRole('radiogroup', { name: /公開設定/ })
    expect(group).toHaveAttribute('aria-required', 'true')
    expect(group).not.toHaveAttribute('aria-invalid')

    fireEvent.click(submitButton())

    await waitFor(() => expect(group).toHaveAttribute('aria-invalid', 'true'))
    expect(group).toHaveAccessibleDescription(/公開設定を選んでください/)
    // 「公開設定」という名前は、まとまり 1 つだけに付ける（2 回読まれないように）
    expect(screen.queryAllByRole('group', { name: /公開設定/ })).toHaveLength(0)
    expect(screen.getAllByRole('radiogroup', { name: /公開設定/ })).toHaveLength(1)
  })

  it.each([
    ['公開設定', {}, () => radio('公開')],
    ['要件', { visibility: '公開' as const, title: '' }, () => titleInput()],
    ['詳細', { visibility: '公開' as const, detail: ' ' }, () => detailInput()],
  ])('送ったときに誤りがあれば、最初に誤りのある欄（%s）に移る', async (_, input, target) => {
    renderRoutes('/tickets')
    await openDialog()
    if (Object.keys(input).length > 0) {
      await fillForm(input)
    }

    fireEvent.click(submitButton())

    await waitFor(() => expect(document.activeElement).toBe(target()))
  })
})

describe('登録できなかったとき（受け入れ要件）', () => {
  it.each([
    ['接続できない', () => networkError(), 'サーバーに接続できませんでした'],
    ['500', () => httpError(500), 'サーバーでエラーが起きました'],
    ['422', () => httpError(422), '入力内容に誤りがあります'],
    ['403', () => httpError(403), 'チケットを登録する権限がありません'],
  ])(
    '%s のときは、ダイアログを閉じて一覧に戻ってから、原因が分かるトーストを出す',
    async (_, error, reason) => {
      vi.mocked(createTicket).mockRejectedValue(error())
      renderRoutes('/tickets')
      await openDialog()
      await fillForm()

      fireEvent.click(submitButton())

      const toast = await findToast('チケットを登録できませんでした')
      expect(toast.closest('[role="alert"]')).not.toBeNull()
      expect(toastDescription()).toContain(reason)
      expect(isDialogOpen()).toBe(false)
      expect(screen.getByRole('heading', { name: 'チケット一覧' })).toBeInTheDocument()
      // 自動ではやり直さない（二重に登録しないため）
      expect(createTicket).toHaveBeenCalledTimes(1)
    },
  )

  it('ログインが切れていた（401）ときは、ログイン画面に移り、エラーのトーストは出さない', async () => {
    vi.mocked(createTicket).mockRejectedValue(httpError(401))
    const { router } = renderRoutes('/tickets')
    await openDialog()
    await fillForm()

    fireEvent.click(submitButton())

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.queryByText('チケットを登録できませんでした')).not.toBeInTheDocument()
  })
})
