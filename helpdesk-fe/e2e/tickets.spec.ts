import { expect, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する
const EMAIL = 'aaa@example.com'
const PASSWORD = 'Password123'
// make seed のテストチケット（aaa@example.com が質問者の公開チケット）
const OWN_TICKET_TITLE = '社内ポータルにログインできない'
// make seed のテストチケット（ddd@example.com が質問者の非公開チケット。aaa には見えない）
const OTHERS_PRIVATE_TICKET_TITLE = '経費精算システムの操作方法を知りたい'

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(EMAIL)
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page).toHaveURL('/tickets')
}

test('チケット一覧に、見てよいチケットが表示される', async ({ page }) => {
  await login(page)

  const table = page.getByRole('table')
  await expect(table.getByRole('link', { name: OWN_TICKET_TITLE })).toBeVisible()
  // 他人の非公開チケットは表示されない（見てよい範囲は BE が決める）
  await expect(table.getByText(OTHERS_PRIVATE_TICKET_TITLE)).toHaveCount(0)
  await expect(table.getByRole('columnheader')).toHaveText([
    '質問日',
    'タイトル',
    '公開状況',
    'ステータス',
    '質問者',
    'サポート担当者',
  ])
  await screenshot(page, '01-ticket-list')
})

test('タイトルをクリックすると、そのチケットの詳細画面に移り、一覧に戻れる（受け入れ要件）', async ({
  page,
}) => {
  await login(page)
  const link = page.getByRole('table').getByRole('link', { name: OWN_TICKET_TITLE })
  const href = await link.getAttribute('href')
  expect(href).toMatch(/^\/tickets\/[1-9][0-9]*$/)

  await link.click()

  await expect(page).toHaveURL(href ?? '')
  await expect(page.getByRole('heading', { name: 'チケット詳細' })).toBeVisible()
  await screenshot(page, '02-ticket-detail')

  // 再読み込みしても、詳細画面のまま（ログインが保たれる）
  await page.reload()
  await expect(page.getByRole('heading', { name: 'チケット詳細' })).toBeVisible()

  await page.getByRole('link', { name: 'チケット一覧' }).click()
  await expect(page).toHaveURL('/tickets')
  await expect(page.getByRole('table')).toBeVisible()
})

test('ログインしていないときに詳細画面を開くと、ログイン画面に移る', async ({ page }) => {
  await page.goto('/tickets/1')

  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
})
