import { expect, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーを作った状態で実行する。
// 登録のテストは、実行するたびに開発用 DB へテストチケットを 1 件追加する（要件に「E2E」と日時が入る）
const PASSWORD = 'Password123'
const EMPLOYEE = 'aaa@example.com'
const SUPPORT = 'bbb@example.com'

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page, email: string) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page).toHaveURL('/tickets')
}

const openDialog = async (page: Page) => {
  await page.getByRole('button', { name: '新規チケット作成' }).click()
  const dialog = page.getByRole('dialog', { name: '新規チケット作成' })
  await expect(dialog).toBeVisible()
  return dialog
}

test('社員はダイアログからチケットを登録でき、一覧に戻って登録完了のトーストが出る（受け入れ要件）', async ({
  page,
}) => {
  const title = `E2E テスト ${new Date().toISOString()}`
  await login(page, EMPLOYEE)

  const dialog = await openDialog(page)
  await screenshot(page, '01-create-dialog')
  await dialog.getByText('非公開', { exact: true }).click()
  await dialog.getByRole('textbox', { name: /要件/ }).fill(title)
  await dialog.getByRole('textbox', { name: /詳細/ }).fill('1 行目\n2 行目\n3 行目')
  await dialog.getByRole('button', { name: '送信' }).click()

  await expect(dialog).toBeHidden()
  await expect(page.getByText(`チケット：${title} が新規登録されました`)).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: title })
  await expect(row).toContainText('新規質問')
  await expect(row).toContainText('非公開')
  await expect(row).toContainText('未割当')
  await screenshot(page, '02-created')
})

test('入力せずに送ると理由が表示され、Cancel・ダイアログの外のクリックで登録せずに閉じる。開き直すと空', async ({
  page,
}) => {
  await login(page, EMPLOYEE)

  let dialog = await openDialog(page)
  await dialog.getByRole('button', { name: '送信' }).click()
  await expect(dialog.getByText('公開設定を選んでください')).toBeVisible()
  await expect(dialog.getByText('要件を入力してください')).toBeVisible()
  await expect(dialog.getByText('詳細を入力してください')).toBeVisible()
  await screenshot(page, '03-create-errors')

  await dialog.getByRole('textbox', { name: /要件/ }).fill('入力途中')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  dialog = await openDialog(page)
  await expect(dialog.getByRole('textbox', { name: /要件/ })).toHaveValue('')
  await dialog.getByRole('textbox', { name: /要件/ }).fill('入力途中')
  // ダイアログの外（左上の隅）を押す
  await page.mouse.click(5, 5)
  await expect(dialog).toBeHidden()

  dialog = await openDialog(page)
  await expect(dialog.getByRole('textbox', { name: /要件/ })).toHaveValue('')
  await expect(page.getByText('入力途中')).toHaveCount(0)
})

test('送信を素早く 2 回押したり、すぐに Esc を押したりしても、1 回だけ送り、送信中は閉じない', async ({
  page,
}) => {
  // 登録の応答を、このテストで返す（開発用 DB にチケットを作らない）。少し遅らせて、送信中の状態を作る
  let postCount = 0
  await page.route('**/api/v1/tickets', async (route) => {
    if (route.request().method() !== 'POST') {
      return route.fallback()
    }
    postCount += 1
    await new Promise((resolve) => setTimeout(resolve, 800))
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 999999,
        title: '二重送信の確認',
        is_public: true,
        status: 'new',
        created_at: '2026-03-02T00:00:00.000000Z',
        requester_name: 'Test.Employee',
        assignee_name: null,
      }),
    })
  })
  await login(page, EMPLOYEE)
  const dialog = await openDialog(page)
  await dialog.getByText('公開', { exact: true }).click()
  await dialog.getByRole('textbox', { name: /要件/ }).fill('二重送信の確認')
  await dialog.getByRole('textbox', { name: /詳細/ }).fill('詳細')

  await dialog.getByRole('button', { name: '送信' }).dblclick()
  await page.keyboard.press('Escape')

  await expect(dialog).toBeVisible()
  await expect(page.getByText('チケット：二重送信の確認 が新規登録されました')).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(postCount).toBe(1)
})

test('サポート担当には、新規チケット作成のボタンが表示されない', async ({ page }) => {
  await login(page, SUPPORT)

  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('button', { name: '新規チケット作成' })).toHaveCount(0)
})
