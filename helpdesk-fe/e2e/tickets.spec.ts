import { expect, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する
const EMAIL = 'aaa@example.com'
// 別の社員（make seed のテストユーザー）
const OTHER_EMAIL = 'ddd@example.com'
const PASSWORD = 'Password123'
// make seed のテストチケット（aaa@example.com が質問者の公開チケット。新規質問・未割当）。
// 詳細画面のテストは、この状態に頼っている。ステータスや担当者を変える E2E を足すときは、別のチケットを使うこと
const OWN_TICKET_TITLE = '社内ポータルにログインできない'
const OWN_TICKET_DETAIL = '今朝から社内ポータルを開くと、ログインの画面に戻されてしまいます。'
// make seed のテストチケット（ddd@example.com が質問者の非公開チケット。aaa には見えない）
const OTHERS_PRIVATE_TICKET_TITLE = '経費精算システムの操作方法を知りたい'

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page, email: string = EMAIL) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(email)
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
  // チケットの内容（受け入れ要件：質問日・公開設定・要件・詳細・ステータス）
  await expect(page.getByRole('heading', { name: OWN_TICKET_TITLE })).toBeVisible()
  await expect(page.getByText(OWN_TICKET_DETAIL)).toBeVisible()
  const main = page.getByRole('main')
  await expect(main.locator('dt', { hasText: '質問日' }).locator('+ dd')).toHaveText(
    /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/,
  )
  // 公開設定の値（起票者なので「公開」「非公開」の切り替えが出て、今の設定を示す。ticketVisibility.spec.ts）
  await expect(
    main.locator('dt', { hasText: '公開設定' }).locator('+ dd').locator('[aria-current="true"]'),
  ).toHaveText('公開')
  // ステータスは、ステータスの枠で今のものを示す（要件の枠には出さない）
  await expect(
    page.getByRole('region', { name: 'ステータス' }).locator('[aria-current="step"]'),
  ).toHaveText(/新規質問/)
  await expect(main.locator('dt', { hasText: 'ステータス' })).toHaveCount(0)
  // 「担当者：」は読み上げ用（見た目には出さない）
  await expect(main.locator('dt', { hasText: '担当者' }).locator('+ dd')).toHaveText(
    '担当者：未割当',
  )
  await screenshot(page, '02-ticket-detail')

  // 再読み込みしても、詳細画面のまま（ログインが保たれる）
  await page.reload()
  await expect(page.getByRole('heading', { name: OWN_TICKET_TITLE })).toBeVisible()

  await page.getByRole('link', { name: 'チケット一覧' }).click()
  await expect(page).toHaveURL('/tickets')
  await expect(page.getByRole('table')).toBeVisible()
})

test('他人の非公開チケットの URL を開いても、内容は表示されず「チケットが見つかりません」になる', async ({
  browser,
}) => {
  // 別の社員として、その社員の非公開チケットの URL を調べる
  const otherContext = await browser.newContext()
  const otherPage = await otherContext.newPage()
  await login(otherPage, OTHER_EMAIL)
  const href = await otherPage
    .getByRole('table')
    .getByRole('link', { name: OTHERS_PRIVATE_TICKET_TITLE })
    .getAttribute('href')
  await otherContext.close()
  expect(href).toMatch(/^\/tickets\/[1-9][0-9]*$/)

  const context = await browser.newContext()
  const page = await context.newPage()
  await login(page)
  await page.goto(href ?? '')

  await expect(page.getByRole('alert')).toHaveText('チケットが見つかりません')
  await expect(page.getByText(OTHERS_PRIVATE_TICKET_TITLE)).toHaveCount(0)
  await screenshot(page, '03-ticket-not-found')
  await context.close()
})

test('ログインしていないときに詳細画面を開くと、ログイン画面に移る', async ({ page }) => {
  await page.goto('/tickets/1')

  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
})
