import { isAxiosError } from 'axios'

import type { TicketCreateRequest } from '../../api/tickets'

/** 要件・詳細の文字数の上限（BE の確認と同じ） */
export const TICKET_TITLE_MAX_LENGTH = 100
export const TICKET_DETAIL_MAX_LENGTH = 1000

/** 入力中の値（公開設定は、最初はどちらも選ばない） */
export type TicketFormValues = {
  visibility: '' | 'public' | 'private'
  title: string
  detail: string
}

export type TicketFormErrors = Partial<Record<keyof TicketFormValues, string>>

export const EMPTY_TICKET_FORM: TicketFormValues = { visibility: '', title: '', detail: '' }

/**
 * 文字数を数える。BE（Python）と同じく、絵文字なども 1 文字と数える
 * （JavaScript の length は、絵文字などを 2 と数えるため使わない）
 */
export const countChars = (value: string) => [...value].length

/**
 * 使えない文字を含むか（BE と同じ範囲）。allowed に挙げた文字は除く。
 * - 制御文字（C0・DEL・C1。NEL U+0085 を含む）：目に見えず、表示を崩したりできる
 * - 行区切り（U+2028）・段落区切り（U+2029）：改行と同じように表示されることがある
 * - 文字の向きを変える制御文字（U+202A〜U+202E、U+2066〜U+2069）と目印（LRM U+200E・RLM U+200F・
 *   ALM U+061C）：文字の並びを逆に見せて、見た目を偽れる
 * - 対になっていないサロゲート（U+D800〜U+DFFF）：壊れた文字。BE で保存できない
 */
const hasForbiddenChar = (value: string, allowed: string = '') =>
  [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0
    const forbidden =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0x200e ||
      code === 0x200f ||
      code === 0x061c ||
      (code >= 0xd800 && code <= 0xdfff)
    return forbidden && !allowed.includes(char)
  })

/**
 * 目に見える文字を 1 つでも含むか（BE と同じ）。
 * 空白と、幅のない文字（ゼロ幅スペース U+200B などの Cf）だけでは、一覧で空に見えるため
 */
const hasVisibleChar = (value: string) => /[^\s\p{Cf}]/u.test(value)

/** 入力を確かめ、誤りがある欄とその理由を返す（誤りがなければ空） */
export const validateTicketForm = (values: TicketFormValues): TicketFormErrors => {
  const errors: TicketFormErrors = {}
  const title = values.title.trim()
  // 使えない文字は、前後の空白を取り除く前に確かめる（端にあっても取り除かずに知らせる。BE と同じ）
  const titleHasForbiddenChar = hasForbiddenChar(values.title)

  if (values.visibility === '') {
    errors.visibility = '公開設定を選んでください'
  }
  if (titleHasForbiddenChar) {
    // 要件（1 行）には、改行・タブも使えない（BE と同じ）
    errors.title = '要件に改行や使えない文字が含まれています'
  } else if (!hasVisibleChar(title)) {
    errors.title = '要件を入力してください'
  } else if (countChars(title) > TICKET_TITLE_MAX_LENGTH) {
    errors.title = `要件は ${TICKET_TITLE_MAX_LENGTH} 文字以内で入力してください`
  }
  if (hasForbiddenChar(values.detail, '\n\r\t')) {
    // 詳細には、改行とタブだけは使える（BE と同じ）
    errors.detail = '詳細に使えない文字が含まれています'
  } else if (!hasVisibleChar(values.detail)) {
    errors.detail = '詳細を入力してください'
  } else if (countChars(values.detail) > TICKET_DETAIL_MAX_LENGTH) {
    errors.detail = `詳細は ${TICKET_DETAIL_MAX_LENGTH} 文字以内で入力してください`
  }
  return errors
}

/** 送る内容（要件の前後の空白は取り除く。詳細はそのまま） */
export const toCreateRequest = (values: TicketFormValues): TicketCreateRequest => ({
  title: values.title.trim(),
  detail: values.detail,
  is_public: values.visibility === 'public',
})

export const ticketCreatedMessage = (title: string) => `チケット：${title} が新規登録されました`

export const TICKET_CREATE_FAILED_TITLE = 'チケットを登録できませんでした'

/**
 * 登録に失敗した原因を、利用者に分かる言葉にする（内部の情報は出さない）。
 * 401（ログインが切れた）は、アプリ全体の仕組みでログイン画面に移るため、null（知らせない）。
 */
export const ticketCreateErrorReason = (error: unknown): string | null => {
  if (!isAxiosError(error)) {
    // 画面のプログラムの不具合など（通信の失敗ではない）
    return 'エラーが起きました。画面を再読み込みして、もう一度お試しください'
  }
  if (error.response === undefined) {
    return 'サーバーに接続できませんでした。通信環境を確認して、もう一度お試しください'
  }
  switch (error.response.status) {
    case 401:
      return null
    case 403:
      return 'チケットを登録する権限がありません'
    case 422:
      return '入力内容に誤りがあります。内容を確認して、もう一度お試しください'
    default:
      return 'サーバーでエラーが起きました。時間をおいて、もう一度お試しください'
  }
}
