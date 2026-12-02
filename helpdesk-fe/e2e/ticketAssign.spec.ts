import { expect, request as playwrightRequest, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーを作った状態で実行する。
// 担当者を外す手段（担当解除）がまだないため、実行するたびに、社員（aaa@example.com）として
// テスト用のチケットを 1 件作り、そのチケットで試す（開発用 DB に、実行した回数だけチケットが増える）
const PASSWORD = 'Password123'
const API = 'http://localhost:8000/api/v1'
const EMPLOYEE = 'aaa@example.com'
const SUPPORT = 'bbb@example.com'
const ADMIN = 'ccc@example.com'

// 同じチケットを、担当者がいない状態で確かめてから担当者にするため、順番に動かす
test.describe.configure({ mode: 'serial' })

let ticketId = ''
let ticketTitle = ''

/** テスト用のチケット（新規質問・担当者なし・公開）を、社員として BE の API でじかに作る */
test.beforeAll(async () => {
  const api = await playwrightRequest.newContext({ baseURL: `${API}/` })
  try {
    const login = await api.post('auth/login', { data: { email: EMPLOYEE, password: PASSWORD } })
    expect(login.ok()).toBe(true)
    ticketTitle = `E2E 担当者になるの確認 ${Date.now()}`
    const created = await api.post('tickets', {
      data: { title: ticketTitle, detail: 'E2E テストで作ったチケットです。', is_public: true },
    })
    expect(created.ok()).toBe(true)
    ticketId = String(((await created.json()) as { id: number }).id)
  } finally {
    await api.dispose()
  }
})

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
  await page.goto(`/tickets/${ticketId}`)
  await expect(page.getByRole('heading', { name: ticketTitle })).toBeVisible()
}

/** 項目「担当者」の値（担当者の名前とボタン） */
const assigneeSetting = (page: Page) =>
  page.locator('dt', { hasText: '担当者' }).locator('xpath=following-sibling::dd[1]')
const assignButton = (page: Page) =>
  assigneeSetting(page).getByRole('button', { name: '担当者になる' })
const currentStep = (page: Page) =>
  page.getByRole('region', { name: 'ステータス' }).locator('[aria-current="step"]')
const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })
const latestHistory = (page: Page) =>
  page.getByRole('region', { name: '対応履歴' }).getByRole('listitem').first()

test('サポート担当でない人（起票者の社員・管理者）には、「担当者になる」ボタンが出ない', async ({
  page,
}) => {
  for (const email of [EMPLOYEE, ADMIN]) {
    await login(page, email)
    await openTicket(page)
    await expect(assigneeSetting(page)).toHaveText('担当者：未割当')
    await expect(assignButton(page)).toHaveCount(0)
    await page.context().clearCookies()
  }
})

test('サポート担当は、担当者のいない新規質問のチケットで担当者になれ、対応履歴に残る（受け入れ要件）', async ({
  page,
}) => {
  await login(page, SUPPORT)
  await openTicket(page)
  await expect(currentStep(page)).toHaveText(/新規質問/)
  await expect(assigneeSetting(page)).toContainText('未割当')
  await screenshot(page, '00-unassigned')

  await assignButton(page).click()

  await expect(toastTitle(page, `ID:${ticketId} の担当者になりました`)).toBeVisible()
  // 担当者の名前が分かる。ボタンは消え、フォーカスは担当者の名前に移る
  const name = assigneeSetting(page).getByText('担当者：Test.Support', { exact: true })
  await expect(name).toBeVisible()
  await expect(assignButton(page)).toHaveCount(0)
  await expect(name).toBeFocused()
  // ステータスは担当者割り当て済み
  await expect(currentStep(page)).toHaveText(/担当者割り当て済み/)
  // 対応履歴：対応者はシステム
  await expect(latestHistory(page)).toContainText('担当者 Test.Support を担当に割り当てました')
  await expect(latestHistory(page)).toContainText('システム')
  await screenshot(page, '01-assigned')

  // 読み込み直しても、担当者のまま（BE に残っている）
  await page.reload()
  await expect(assigneeSetting(page)).toHaveText('担当者：Test.Support')
})
