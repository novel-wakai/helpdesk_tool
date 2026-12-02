import { expect, request as playwrightRequest, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する。
// make seed のチケットの公開設定を変え、最後に元に戻す（対応履歴は、実行するたびに 2 件増える）
const PASSWORD = 'Password123'
const API = 'http://localhost:8000/api/v1'
const SUPPORT = 'bbb@example.com'
const EMPLOYEE = 'aaa@example.com'
const OTHER_EMPLOYEE = 'ddd@example.com'
const ADMIN = 'ccc@example.com'
// make seed のテストチケット（aaa@example.com が質問者の公開チケット。クローズ）。
// ほかの E2E が使わないチケットにする（並んで動くテストの前提を崩さないため）
const TICKET_TITLE = 'ノートPCのバッテリーの減りが早い'

// 同じチケットの公開設定を変えて戻すため、このファイルのテストは順番に動かす
test.describe.configure({ mode: 'serial' })

/**
 * テストのチケットを「公開」に戻す（BE の API を、サポート担当としてじかに呼ぶ）。
 * 途中で失敗して「非公開」のまま残っても、次の実行に響かないよう、テストの前後で呼ぶ
 */
const restoreVisibility = async () => {
  const api = await playwrightRequest.newContext({ baseURL: `${API}/` })
  try {
    const login = await api.post('auth/login', { data: { email: SUPPORT, password: PASSWORD } })
    expect(login.ok()).toBe(true)
    const list = await api.get('tickets')
    const { items } = (await list.json()) as {
      items: { id: number; title: string; is_public: boolean }[]
    }
    const target = items.find((item) => item.title === TICKET_TITLE)
    if (target !== undefined && !target.is_public) {
      const restored = await api.patch(`tickets/${target.id}/visibility`, {
        data: { is_public: true },
      })
      expect(restored.ok()).toBe(true)
    }
  } finally {
    await api.dispose()
  }
}

test.beforeAll(restoreVisibility)
test.afterAll(restoreVisibility)

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page, email: string) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page).toHaveURL('/tickets')
}

const openTicket = async (page: Page) => {
  await page.getByRole('table').getByRole('link', { name: TICKET_TITLE }).click()
  await expect(page.getByRole('heading', { name: TICKET_TITLE })).toBeVisible()
  return new URL(page.url()).pathname.split('/').pop() ?? ''
}

/** 項目「公開設定」の値（表示とボタン） */
const visibilitySetting = (page: Page) =>
  page.locator('dt', { hasText: '公開設定' }).locator('xpath=following-sibling::dd[1]')
/** 切り替えの、今の設定のボタン（aria-current） */
const currentOption = (page: Page) => visibilitySetting(page).locator('[aria-current="true"]')
/** 押すと変わる方のボタン（名前は完全一致。「公開にする」が「非公開にする」に当たらないように） */
const toggleButton = (page: Page, name: '公開にする' | '非公開にする') =>
  visibilitySetting(page).getByRole('button', { name, exact: true })
/** 今の設定のボタン（名前は「公開」「非公開」と完全一致） */
const optionButton = (page: Page, name: '公開' | '非公開') =>
  visibilitySetting(page).getByRole('button', { name, exact: true })
const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })
const histories = (page: Page) =>
  page.getByRole('region', { name: '対応履歴' }).getByRole('listitem')
const latestHistory = (page: Page) => histories(page).first()

test('サポート担当は、非公開にでき（確認なし）、公開にするときは確認してから変えられる（受け入れ要件）', async ({
  page,
}) => {
  await login(page, SUPPORT)
  const id = await openTicket(page)
  await expect(currentOption(page)).toHaveText('公開')
  // 今の設定は押せないが、薄くしない（見づらくならないように）
  await expect(currentOption(page)).toHaveCSS('opacity', '1')
  await expect(visibilitySetting(page)).toContainText('すべての社員が見られます')
  await screenshot(page, '00-public')

  // 非公開にする（確認は出さない）
  const toPrivate = toggleButton(page, '非公開にする')
  await toPrivate.click()
  await expect(toastTitle(page, `ID:${id} を非公開に設定しました`)).toBeVisible()
  await expect(currentOption(page)).toHaveText('非公開')
  await expect(visibilitySetting(page)).toContainText(
    '起票者・サポート担当・管理者だけが見られます',
  )
  await expect(currentOption(page)).toHaveCSS('opacity', '1')
  // 押したボタンは、そのまま今の設定になり、フォーカスも残る
  await expect(optionButton(page, '非公開')).toBeFocused()
  const toPublic = toggleButton(page, '公開にする')
  await expect(latestHistory(page)).toContainText('公開設定を「非公開」に変更しました')
  await expect(latestHistory(page)).toContainText('Test.Support')
  await screenshot(page, '01-private')

  // 公開にする（確認してから変える）
  const historyCount = await histories(page).count()
  await toPublic.click()
  const dialog = page.getByRole('alertdialog', { name: 'チケットを公開しますか？' })
  await expect(dialog).toBeVisible()
  await screenshot(page, '02-confirm')
  // キャンセルすると変えずに閉じ、押したボタンに戻る
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  await expect(dialog).toBeHidden()
  await expect(toPublic).toBeFocused()
  await expect(currentOption(page)).toHaveText('非公開')
  await expect(histories(page)).toHaveCount(historyCount)

  await toPublic.click()
  await dialog.getByRole('button', { name: '公開にする', exact: true }).click()
  await expect(toastTitle(page, `ID:${id} を公開に設定しました`)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(currentOption(page)).toHaveText('公開')
  // 確認を閉じたら、押した「公開」のボタン（今の設定になったもの）に戻る
  await expect(optionButton(page, '公開')).toBeFocused()
  await screenshot(page, '03-public-again')
  await expect(latestHistory(page)).toContainText('公開設定を「公開」に変更しました')
})

test('起票者の社員は、公開設定を変えるボタンが出る', async ({ page }) => {
  await login(page, EMPLOYEE)
  await openTicket(page)

  await expect(toggleButton(page, '非公開にする')).toBeVisible()
})

test('管理者は、担当でない他人のチケットでも、公開設定を変えるボタンが出る（受け入れ要件）', async ({
  page,
}) => {
  await login(page, ADMIN)
  await openTicket(page)

  await expect(currentOption(page)).toHaveText('公開')
  await expect(toggleButton(page, '非公開にする')).toBeVisible()
})

test('起票者でない社員は、公開のチケットを見られるが、公開設定は変えられない（受け入れ要件）', async ({
  page,
}) => {
  await login(page, OTHER_EMPLOYEE)
  await openTicket(page)

  await expect(visibilitySetting(page).getByText('公開', { exact: true })).toBeVisible()
  await expect(visibilitySetting(page)).toContainText('すべての社員が見られます')
  await expect(visibilitySetting(page).getByRole('button')).toHaveCount(0)
})
