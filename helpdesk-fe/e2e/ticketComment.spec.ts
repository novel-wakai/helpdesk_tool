import { expect, test, type Page } from '@playwright/test'

// BE（docker compose up）を起動し、make seed でテストユーザーとテストチケットを作った状態で実行する。
// 送信のテストは、実際に送るため、実行するたびに開発用 DB の対応履歴が 1 件増える
const EMAIL = 'aaa@example.com'
const PASSWORD = 'Password123'
// make seed のテストチケット（aaa@example.com が質問者の公開チケット）
const OWN_TICKET_TITLE = '社内ポータルにログインできない'
// make seed のテストチケット（ddd@example.com が質問者の公開チケット。サポート担当の返信がある）
const OTHERS_PUBLIC_TICKET_TITLE = 'メールの署名を変更したい'
const OTHERS_PUBLIC_TICKET_REPLY = '手順書をお送りしますので、ご確認ください。'
// make seed のテストチケット（aaa@example.com が質問者の非公開チケット。サポート担当の質問がある）
const OWN_TICKET_WITH_QUESTION = '共有フォルダの容量を増やしたい'
const SUPPORT_QUESTION = 'どのくらいの容量が必要か、目安を教えてください。'

const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const login = async (page: Page) => {
  await page.goto('/login')
  await page.getByLabel('メールアドレス').fill(EMAIL)
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByRole('button', { name: 'ログイン' }).click()
  await expect(page).toHaveURL('/tickets')
}

/** 一覧からチケットを開き、URL のチケットの ID を返す */
const openTicket = async (page: Page, title: string) => {
  await page.getByRole('table').getByRole('link', { name: title }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  const id = new URL(page.url()).pathname.split('/').pop()
  expect(id).toMatch(/^[1-9][0-9]*$/)
  return id ?? ''
}

const commentInput = (page: Page) => page.getByRole('textbox', { name: /質問・返信の内容/ })
const histories = (page: Page) => page.getByRole('region', { name: '対応履歴' })
const toastTitle = (page: Page, text: string) =>
  page.locator('[data-scope="toast"][data-part="title"]', { hasText: text })

test('質疑応答を送ると、トーストで知らせ、対応履歴に表示される（受け入れ要件）', async ({
  page,
}) => {
  await login(page)
  const ticketId = await openTicket(page, OWN_TICKET_TITLE)
  // 実行ごとに違う内容にする（前の実行で送ったものと見分けるため）
  const firstLine = `E2E テスト ${Date.now()}`
  const content = `${firstLine}\n2 行目`

  // 3 行が見える高さ
  await expect(commentInput(page)).toHaveAttribute('rows', '3')
  await commentInput(page).fill(content)
  await page.getByRole('button', { name: '送信' }).click()

  await expect(toastTitle(page, `ID:${ticketId} 質疑応答を送信しました`)).toBeVisible()
  await expect(commentInput(page)).toHaveValue('')
  const sent = histories(page).getByRole('listitem').filter({ hasText: firstLine })
  await expect(sent).toHaveCount(1)
  await expect(sent).toContainText('Test.Employee')
  await expect(sent).toContainText(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/)
  // 新しい順なので、送ったものはいちばん上
  await expect(histories(page).getByRole('listitem').first()).toContainText(firstLine)
  await screenshot(page, '01-comment-sent')

  // 再読み込みしても、対応履歴に残っている（BE に保存された）
  await page.reload()
  await expect(histories(page).getByRole('listitem').filter({ hasText: firstLine })).toHaveCount(1)
})

test('社員は、他人の公開チケットの対応履歴を見られ、質疑応答の入力欄も表示される', async ({
  page,
}) => {
  await login(page)
  await openTicket(page, OTHERS_PUBLIC_TICKET_TITLE)

  const reply = histories(page)
    .getByRole('listitem')
    .filter({ hasText: OTHERS_PUBLIC_TICKET_REPLY })
  await expect(reply).toContainText('Test.Support')
  await expect(commentInput(page)).toBeVisible()
})

test('送れなかったときは、詳細画面のまま原因をトーストで知らせ、入力した内容を残す（受け入れ要件）', async ({
  page,
}) => {
  await login(page)
  const ticketId = await openTicket(page, OWN_TICKET_TITLE)
  // 送信だけを、サーバーのエラーにする（開発用 DB には残さない）
  await page.route(`**/api/v1/tickets/${ticketId}/comments`, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Internal Server Error' }),
    }),
  )

  await commentInput(page).fill('送れない内容')
  await page.getByRole('button', { name: '送信' }).click()

  await expect(toastTitle(page, '質疑応答を送信できませんでした')).toBeVisible()
  await expect(
    page.locator('[data-scope="toast"][data-part="description"]', {
      hasText: 'サーバーでエラーが起きました',
    }),
  ).toBeVisible()
  await expect(page).toHaveURL(`/tickets/${ticketId}`)
  await expect(commentInput(page)).toHaveValue('送れない内容')
  await screenshot(page, '02-comment-failed')
})

test('何も入力せずに送ると、理由を表示して送らない', async ({ page }) => {
  await login(page)
  await openTicket(page, OWN_TICKET_TITLE)
  let posted = false
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/comments')) {
      posted = true
    }
  })

  await page.getByRole('button', { name: '送信' }).click()

  await expect(page.getByText('質疑応答を入力してください')).toBeVisible()
  await expect(commentInput(page)).toBeFocused()
  expect(posted).toBe(false)
})

test('質疑応答に返信すると、トーストで知らせ、元のコメントの下に表示される', async ({ page }) => {
  await login(page)
  const ticketId = await openTicket(page, OWN_TICKET_WITH_QUESTION)
  const question = histories(page)
    .getByRole('listitem')
    .filter({ hasText: SUPPORT_QUESTION })
    .first()
  const replyText = `E2E 返信 ${Date.now()}`

  await question
    .getByRole('button', { name: /^返信（Test\.Support・.+ のコメントへ）$/ })
    .first()
    .click()
  const form = page.getByRole('form', { name: 'Test.Support への返信' })
  await expect(form.getByRole('textbox', { name: /^返信の内容/ })).toBeFocused()
  await form.getByRole('textbox', { name: /^返信の内容/ }).fill(replyText)
  await form.getByRole('button', { name: '送信' }).click()

  await expect(toastTitle(page, `ID:${ticketId} 返信を送信しました`)).toBeVisible()
  await expect(form).toBeHidden()
  // 元のコメントの下の返信のまとまりの、いちばん上（返信も新しい順）
  const replies = question.getByRole('list', { name: 'Test.Support のコメントへの返信' })
  await expect(replies.getByRole('listitem').first()).toContainText(replyText)
  await expect(replies.getByRole('listitem').first()).toContainText('Test.Employee')
  await screenshot(page, '03-reply-sent')

  // 再読み込みしても、元のコメントの下に残っている
  await page.reload()
  await expect(
    histories(page)
      .getByRole('listitem')
      .filter({ hasText: SUPPORT_QUESTION })
      .first()
      .getByRole('list', { name: 'Test.Support のコメントへの返信' }),
  ).toContainText(replyText)
})
