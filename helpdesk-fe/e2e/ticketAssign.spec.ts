import { expect, request as playwrightRequest, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する。
// make seed のチケットで「担当者になる」から「担当解除」まで続けて試し、元（担当者なしの新規質問）に戻す
// （対応履歴は、実行するたびに 2 件増える）
const PASSWORD = 'Password123'
const API = 'http://localhost:8000/api/v1'
const SUPPORT = 'bbb@example.com'
const ADMIN = 'ccc@example.com'
// 質問者（make seed のチケットの起票者）
const REQUESTER = 'ddd@example.com'
// make seed のテストチケット（ddd@example.com が質問者の非公開チケット。新規質問で、担当者なし）。
// ほかの E2E が使わないチケットにする（並んで動くテストの前提を崩さないため）
const TICKET_TITLE = '経費精算システムの操作方法を知りたい'

// 同じチケットを担当者にして外すため、このファイルのテストは順番に動かす
test.describe.configure({ mode: 'serial' })

/**
 * テストのチケットを、担当者のいない新規質問に戻す（BE の API を、サポート担当としてじかに呼ぶ）。
 * 途中で失敗して担当者のまま残っても、次の実行に響かないよう、テストの前後で呼ぶ
 */
const restoreUnassigned = async () => {
  const api = await playwrightRequest.newContext({ baseURL: `${API}/` })
  try {
    const login = await api.post('auth/login', { data: { email: SUPPORT, password: PASSWORD } })
    expect(login.ok()).toBe(true)
    const list = await api.get('tickets')
    const { items } = (await list.json()) as { items: { id: number; title: string }[] }
    const target = items.find((item) => item.title === TICKET_TITLE)
    if (target === undefined) {
      return
    }
    const detail = (await (await api.get(`tickets/${target.id}`)).json()) as {
      can_unassign_self: boolean
    }
    if (detail.can_unassign_self) {
      const restored = await api.patch(`tickets/${target.id}/assignee`, {
        data: { assignee_id: null },
      })
      expect(restored.ok()).toBe(true)
    }
  } finally {
    await api.dispose()
  }
}

test.beforeAll(restoreUnassigned)
test.afterAll(restoreUnassigned)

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

/** 項目「担当者」の値（担当者の名前とボタン） */
const assigneeSetting = (page: Page) =>
  page.locator('dt', { hasText: '担当者' }).locator('xpath=following-sibling::dd[1]')
const assignButton = (page: Page) =>
  assigneeSetting(page).getByRole('button', { name: '担当者になる' })
const unassignButton = (page: Page) =>
  assigneeSetting(page).getByRole('button', { name: '担当解除' })
const currentStep = (page: Page) =>
  page.getByRole('region', { name: 'ステータス' }).locator('[aria-current="step"]')
const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })
const histories = (page: Page) =>
  page.getByRole('region', { name: '対応履歴' }).getByRole('listitem')
const latestHistory = (page: Page) => histories(page).first()

test('サポート担当でない人（起票者の社員・管理者）には、「担当者になる」ボタンが出ない', async ({
  page,
}) => {
  for (const email of [REQUESTER, ADMIN]) {
    await login(page, email)
    await openTicket(page)
    await expect(assigneeSetting(page)).toHaveText('担当者：未割当')
    await expect(assignButton(page)).toHaveCount(0)
    await page.context().clearCookies()
  }
})

test('サポート担当は担当者になれ、担当解除で新規質問に戻せる。どちらも対応履歴に残る（受け入れ要件）', async ({
  page,
}) => {
  await login(page, SUPPORT)
  const id = await openTicket(page)
  await expect(currentStep(page)).toHaveText(/新規質問/)
  await expect(assigneeSetting(page)).toContainText('未割当')
  await screenshot(page, '00-unassigned')

  // 担当者になる
  await assignButton(page).click()
  await expect(toastTitle(page, `ID:${id} の担当者になりました`)).toBeVisible()
  // 担当者の名前が分かる。ボタンは消え、フォーカスは担当者の名前に移る
  const name = assigneeSetting(page).getByText('担当者：Test.Support', { exact: true })
  await expect(name).toBeVisible()
  await expect(assignButton(page)).toHaveCount(0)
  await expect(name).toBeFocused()
  await expect(currentStep(page)).toHaveText(/担当者割り当て済み/)
  await expect(latestHistory(page)).toContainText('担当者 Test.Support を担当に割り当てました')
  await expect(latestHistory(page)).toContainText('システム')
  await screenshot(page, '01-assigned')

  // 担当解除：キャンセルすると、解除せずに「担当解除」ボタンに戻る
  const historyCount = await histories(page).count()
  await unassignButton(page).click()
  const dialog = page.getByRole('alertdialog', { name: '担当を解除しますか？' })
  await expect(dialog).toBeVisible()
  await screenshot(page, '02-confirm')
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  await expect(dialog).toBeHidden()
  await expect(unassignButton(page)).toBeFocused()
  await expect(currentStep(page)).toHaveText(/担当者割り当て済み/)
  await expect(histories(page)).toHaveCount(historyCount)

  // 担当解除：確かめて解除すると、新規質問に戻り、「担当者になる」ボタンが復活してフォーカスが移る
  await unassignButton(page).click()
  await dialog.getByRole('button', { name: '解除する' }).click()
  await expect(toastTitle(page, `ID:${id} の担当を解除しました`)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(assigneeSetting(page)).toContainText('未割当')
  await expect(unassignButton(page)).toHaveCount(0)
  await expect(assignButton(page)).toBeFocused()
  await expect(currentStep(page)).toHaveText(/新規質問/)
  await expect(latestHistory(page)).toContainText('担当者 Test.Support の担当を解除しました')
  await expect(latestHistory(page)).toContainText('システム')
  await screenshot(page, '03-unassigned-again')

  // 読み込み直しても、担当者なしのまま（BE に残っている）
  await page.reload()
  await expect(assigneeSetting(page)).toContainText('未割当')
  await expect(assignButton(page)).toBeVisible()
})
