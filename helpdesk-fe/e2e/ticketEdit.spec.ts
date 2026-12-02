import { expect, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する。
// 編集のテストは、実行するたびに開発用 DB へテストチケットを 1 件追加し、それを編集する
// （make seed のチケットを書き換えて、ほかのテストの前提を崩さないため）
const EMAIL = 'aaa@example.com'
const PASSWORD = 'Password123'
const API = 'http://localhost:8000/api/v1'
// make seed のテストチケット（aaa@example.com が質問者で、解決済み）
const OWN_RESOLVED_TICKET_TITLE = 'モニターをもう 1 台借りたい'
// make seed のテストチケット（ddd@example.com が質問者の公開チケット。aaa からも見える）
const OTHERS_PUBLIC_TICKET_TITLE = 'メールの署名を変更したい'
// make seed のテストチケット（aaa@example.com が質問者で、担当者割り当て済み。編集できる）。
// 保存は差し替えた応答で断らせるため、開発用 DB の内容は変えない
const OWN_EDITABLE_TICKET_TITLE = '共有フォルダの容量を増やしたい'
const EDIT_BUTTON = '編集（要件と詳細）'

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(EMAIL)
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page).toHaveURL('/tickets')
}

const openFromList = async (page: Page, title: string) => {
  await page.goto('/tickets')
  await page.getByRole('table').getByRole('link', { name: title }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })

test('起票者は、要件と詳細を変えられ、変えたことが対応履歴に残る', async ({ page }) => {
  await login(page)
  // ログイン中のユーザー（ブラウザと同じ Cookie）で、編集に使うチケットを作る
  const stamp = Date.now()
  const created = await page.request.post(`${API}/tickets`, {
    data: { title: `E2E 編集前 ${stamp}`, detail: '編集前の詳細', is_public: false },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: number }

  await page.goto(`/tickets/${id}`)
  await page.getByRole('button', { name: EDIT_BUTTON }).click()
  const dialog = page.getByRole('dialog', { name: 'チケットの編集' })
  await expect(dialog.getByRole('textbox', { name: /要件/ })).toHaveValue(`E2E 編集前 ${stamp}`)
  await dialog.getByRole('textbox', { name: /要件/ }).fill(`E2E 編集後 ${stamp}`)
  await dialog.getByRole('textbox', { name: /^詳細/ }).fill('編集後の詳細\n2 行目')
  await dialog.getByRole('button', { name: '保存' }).click()

  await expect(toastTitle(page, `ID:${id} チケットを更新しました`)).toBeVisible()
  await expect(dialog).toBeHidden()
  // 閉じたら「編集」ボタンにフォーカスを戻す
  await expect(page.getByRole('button', { name: EDIT_BUTTON })).toBeFocused()
  await expect(page.getByRole('heading', { name: `E2E 編集後 ${stamp}` })).toBeVisible()
  const histories = page.getByRole('region', { name: '対応履歴' })
  await expect(histories.getByRole('listitem').first()).toContainText('要件と詳細を変更しました')
  await expect(histories.getByRole('listitem').first()).toContainText('Test.Employee')
  await screenshot(page, '01-ticket-edited')

  // 再読み込みしても、変えた内容のまま（BE に保存された）
  await page.reload()
  await expect(page.getByRole('heading', { name: `E2E 編集後 ${stamp}` })).toBeVisible()
  await expect(page.getByText('編集後の詳細')).toBeVisible()
})

test('解決済みの自分のチケットと、他人の公開チケットには、「編集」ボタンが出ない', async ({
  page,
}) => {
  await login(page)

  await openFromList(page, OWN_RESOLVED_TICKET_TITLE)
  await expect(page.getByRole('button', { name: EDIT_BUTTON })).toHaveCount(0)

  await openFromList(page, OTHERS_PUBLIC_TICKET_TITLE)
  await expect(page.getByRole('button', { name: EDIT_BUTTON })).toHaveCount(0)
})

/** 開いているチケットの、保存（PATCH）と読み直し（GET）の応答を差し替える */
const mockEditRejected = async (page: Page, status: 403 | 404 | 409) => {
  const id = new URL(page.url()).pathname.split('/').pop()
  await page.route(`${API}/tickets/${id}`, async (route) => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({ status, contentType: 'application/json', body: '{"detail":"x"}' })
    }
    if (status === 404) {
      // 読み直しの結果を少し遅らせる（ダイアログを閉じて、いったん見出しにフォーカスが戻ってから、
      // 「見つかりません」の表示に変わる流れを確かめるため）
      await new Promise((resolve) => setTimeout(resolve, 500))
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ detail: 'チケットが見つかりません' }),
      })
    }
    // 読み直すと、変えられないチケットになっている
    const response = await route.fetch()
    const body = { ...(await response.json()), can_edit: false }
    return route.fulfill({ response, json: body })
  })
}

const saveFromDialog = async (page: Page) => {
  await page.getByRole('button', { name: EDIT_BUTTON }).click()
  const dialog = page.getByRole('dialog', { name: 'チケットの編集' })
  await dialog.getByRole('textbox', { name: /^詳細/ }).fill('保存できない変更')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(toastTitle(page, 'チケットを更新できませんでした')).toBeVisible()
  await expect(dialog).toBeHidden()
}

for (const status of [403, 409] as const) {
  test(`${status} で保存できず「編集」ボタンが消えたときは、要件の見出しにフォーカスを戻す`, async ({
    page,
  }) => {
    await login(page)
    await openFromList(page, OWN_EDITABLE_TICKET_TITLE)
    await mockEditRejected(page, status)

    await saveFromDialog(page)

    await expect(page.getByRole('button', { name: EDIT_BUTTON })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: OWN_EDITABLE_TICKET_TITLE })).toBeFocused()
  })
}

test('404 で保存できず「見つかりません」の表示になったときは、その知らせにフォーカスを移す', async ({
  page,
}) => {
  await login(page)
  await openFromList(page, OWN_EDITABLE_TICKET_TITLE)
  await mockEditRejected(page, 404)

  await saveFromDialog(page)

  // 閉じたときは、いったん要件の見出しに戻り、読み直した結果「見つかりません」になったら、その知らせに移す
  await expect(page.getByRole('heading', { name: OWN_EDITABLE_TICKET_TITLE })).toBeFocused()
  await expect(page.getByText('チケットが見つかりません', { exact: true })).toBeFocused()
})
