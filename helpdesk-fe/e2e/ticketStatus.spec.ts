import { expect, request as playwrightRequest, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する。
// make seed のチケットのステータスを変え、最後に元に戻す（対応履歴は、実行するたびに 2 件増える）
const PASSWORD = 'Password123'
const API = 'http://localhost:8000/api/v1'
const SUPPORT = 'bbb@example.com'
const EMPLOYEE = 'aaa@example.com'
// make seed のテストチケット（aaa@example.com が質問者。担当者は bbb@example.com で、対応中）。
// ほかの E2E が使わないチケットにする（並んで動くテストの前提を崩さないため）
const TICKET_TITLE = 'キーボードの一部のキーが反応しない'

// 同じチケットのステータスを変えて戻すため、このファイルのテストは順番に動かす
test.describe.configure({ mode: 'serial' })

/**
 * テストのチケットを「対応中」に戻す（BE の API を、担当者としてじかに呼ぶ）。
 * 途中で失敗して「解決済み」などのまま残っても、次の実行に響かないよう、テストの前後で呼ぶ
 */
const restoreStatus = async () => {
  const api = await playwrightRequest.newContext({ baseURL: `${API}/` })
  try {
    const login = await api.post('auth/login', { data: { email: SUPPORT, password: PASSWORD } })
    expect(login.ok()).toBe(true)
    const list = await api.get('tickets')
    const { items } = (await list.json()) as {
      items: { id: number; title: string; status: string }[]
    }
    const target = items.find((item) => item.title === TICKET_TITLE)
    if (target !== undefined && target.status !== 'in_progress') {
      // 担当者割り当て済み・解決済み・クローズからは、どれも対応中に戻せる
      const restored = await api.patch(`tickets/${target.id}/status`, {
        data: { status: 'in_progress' },
      })
      expect(restored.ok()).toBe(true)
    }
  } finally {
    await api.dispose()
  }
}

test.beforeAll(restoreStatus)
test.afterAll(restoreStatus)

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

const statusPanel = (page: Page) => page.getByRole('region', { name: 'ステータス' })
const currentStep = (page: Page) => statusPanel(page).locator('[aria-current="step"]')
/** 押せる（移れる先の）ボタン */
const clickable = (page: Page) => statusPanel(page).locator('button:not([aria-disabled="true"])')
const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })

test('担当者は、移れる先のボタンでステータスを変えられ、対応履歴に残る（受け入れ要件）', async ({
  page,
}) => {
  await login(page, SUPPORT)
  const id = await openTicket(page)
  // 5 つのステータスを並べ、今のステータス（対応中）だけ色を変える
  // 1 段目に STEP の番号、2 段目にステータス
  await expect(statusPanel(page).getByRole('button')).toHaveText([
    /STEP 1\s*新規質問/,
    /STEP 2\s*担当者割り当て済み/,
    /STEP 3\s*対応中/,
    /STEP 4\s*解決済み/,
    /STEP 5\s*クローズ/,
  ])
  await expect(currentStep(page)).toHaveText(/対応中/)
  // 対応中からは、担当者割り当て済み・解決済み・クローズに移れる
  await expect(clickable(page)).toHaveText([/担当者割り当て済み/, /解決済み/, /クローズ/])
  await screenshot(page, '00-status-panel')

  await statusPanel(page).getByRole('button', { name: 'STEP 4 解決済みに変更' }).click()

  await expect(toastTitle(page, `ID:${id} ステータスを「解決済み」に変更しました`)).toBeVisible()
  await expect(currentStep(page)).toHaveText(/解決済み/)
  await expect(clickable(page)).toHaveText([/対応中/, /クローズ/])
  // 押したボタンは、そのまま今のステータスになり、フォーカスも残る
  await expect(currentStep(page)).toBeFocused()
  const latest = page.getByRole('region', { name: '対応履歴' }).getByRole('listitem').first()
  await expect(latest).toContainText('ステータスを「解決済み」に変更しました')
  await expect(latest).toContainText('Test.Support')
  await screenshot(page, '01-status-changed')

  // 元に戻す（解決済みから対応中へ）
  await statusPanel(page).getByRole('button', { name: 'STEP 3 対応中に変更' }).click()
  await expect(toastTitle(page, `ID:${id} ステータスを「対応中」に変更しました`)).toBeVisible()
  await expect(currentStep(page)).toHaveText(/対応中/)
})

test('担当者・管理者以外（起票者の社員）は、ステータスを見られるが変えられない（閲覧のみ）', async ({
  page,
}) => {
  await login(page, EMPLOYEE)
  await openTicket(page)

  await expect(currentStep(page)).toHaveText(/対応中/)
  // 5 つのステータスは表示するが、どれも押せない
  await expect(statusPanel(page).getByRole('button')).toHaveCount(5)
  await expect(currentStep(page)).toHaveText(/対応中/)
  await expect(clickable(page)).toHaveCount(0)
})
