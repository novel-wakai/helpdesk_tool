import { isAxiosError } from 'axios'

import type { TicketCreateRequest, TicketUpdateRequest } from '../../api/tickets'
import { publicLabel } from './ticketDisplay'

/** 要件・詳細・質疑応答の文字数の上限（BE の確認と同じ） */
export const TICKET_TITLE_MAX_LENGTH = 100
export const TICKET_DETAIL_MAX_LENGTH = 1000
export const TICKET_COMMENT_MAX_LENGTH = 1000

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

/**
 * 複数行の欄（詳細・質疑応答）を確かめ、誤りの理由を返す（誤りがなければ undefined）。BE と同じ決まり。
 * 改行とタブは使える。前後の空白は取り除かない
 */
const validateMultilineText = (value: string, label: string, maxLength: number) => {
  if (hasForbiddenChar(value, '\n\r\t')) {
    return `${label}に使えない文字が含まれています`
  }
  if (!hasVisibleChar(value)) {
    return `${label}を入力してください`
  }
  if (countChars(value) > maxLength) {
    return `${label}は ${maxLength} 文字以内で入力してください`
  }
  return undefined
}

/** 要件と詳細だけの入力（チケットを変えるとき） */
export type TicketTextValues = Pick<TicketFormValues, 'title' | 'detail'>

/** 入力を確かめ、誤りがある欄とその理由を返す（誤りがなければ空） */
export const validateTicketForm = (values: TicketFormValues): TicketFormErrors => {
  const errors: TicketFormErrors = validateTicketText(values)
  if (values.visibility === '') {
    errors.visibility = '公開設定を選んでください'
  }
  return errors
}

/** 要件と詳細を確かめ、誤りがある欄とその理由を返す（登録と変更で同じ決まり。BE と同じ） */
export const validateTicketText = (values: TicketTextValues): TicketFormErrors => {
  const errors: TicketFormErrors = {}
  const title = values.title.trim()
  // 使えない文字は、前後の空白を取り除く前に確かめる（端にあっても取り除かずに知らせる。BE と同じ）
  const titleHasForbiddenChar = hasForbiddenChar(values.title)

  if (titleHasForbiddenChar) {
    // 要件（1 行）には、改行・タブも使えない（BE と同じ）
    errors.title = '要件に改行や使えない文字が含まれています'
  } else if (!hasVisibleChar(title)) {
    errors.title = '要件を入力してください'
  } else if (countChars(title) > TICKET_TITLE_MAX_LENGTH) {
    errors.title = `要件は ${TICKET_TITLE_MAX_LENGTH} 文字以内で入力してください`
  }
  const detailError = validateMultilineText(values.detail, '詳細', TICKET_DETAIL_MAX_LENGTH)
  if (detailError !== undefined) {
    errors.detail = detailError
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
 * 送信に失敗した原因を、利用者に分かる言葉にする（内部の情報は出さない）。
 * 403・404 の言葉は、操作ごとに forbidden・notFound で渡す。
 * 401（ログインが切れた）は、アプリ全体の仕組みでログイン画面に移るため、null（知らせない）。
 */
const requestErrorReason = (
  error: unknown,
  messages: { forbidden: string; notFound?: string; conflict?: string },
): string | null => {
  if (!isAxiosError(error)) {
    // 画面のプログラムの不具合など（通信の失敗ではない）
    return 'エラーが起きました。画面を再読み込みして、もう一度お試しください'
  }
  if (error.response === undefined) {
    return 'サーバーに接続できませんでした。通信環境を確認して、もう一度お試しください'
  }
  const { status } = error.response
  if (status === 401) {
    return null
  }
  if (status === 403) {
    return messages.forbidden
  }
  if (status === 404 && messages.notFound !== undefined) {
    return messages.notFound
  }
  if (status === 409 && messages.conflict !== undefined) {
    return messages.conflict
  }
  if (status === 422) {
    return '入力内容に誤りがあります。内容を確認して、もう一度お試しください'
  }
  return 'サーバーでエラーが起きました。時間をおいて、もう一度お試しください'
}

/** 登録に失敗した原因を、利用者に分かる言葉にする（401 は null） */
export const ticketCreateErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, { forbidden: 'チケットを登録する権限がありません' })

/** 質疑応答の入力を確かめ、誤りの理由を返す（誤りがなければ undefined） */
export const validateComment = (content: string) =>
  validateMultilineText(content, '質疑応答', TICKET_COMMENT_MAX_LENGTH)

/** 送れたときの知らせ（例：「ID:1234 質疑応答を送信しました」）。ID はチケットの ID */
export const ticketCommentSentMessage = (ticketId: string) =>
  `ID:${ticketId} 質疑応答を送信しました`

export const TICKET_COMMENT_FAILED_TITLE = '質疑応答を送信できませんでした'

/** 返信の入力を確かめ、誤りの理由を返す（誤りがなければ undefined。決まりは質疑応答と同じ） */
export const validateReply = (content: string) =>
  validateMultilineText(content, '返信', TICKET_COMMENT_MAX_LENGTH)

/** 返信を送れたときの知らせ（例：「ID:1234 返信を送信しました」）。ID はチケットの ID */
export const ticketReplySentMessage = (ticketId: string) => `ID:${ticketId} 返信を送信しました`

export const TICKET_REPLY_FAILED_TITLE = '返信を送信できませんでした'

/** 質疑応答を送れなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketCommentErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: '質疑応答を送信する権限がありません',
    // 送っている間に、チケットが見られなくなったときなど（BE は、存在しないときも同じ 404）
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
  })

/** 送る内容（要件の前後の空白は取り除く。詳細はそのまま） */
export const toUpdateRequest = (values: TicketTextValues): TicketUpdateRequest => ({
  title: values.title.trim(),
  detail: values.detail,
})

/** 変えられたときの知らせ（例：「ID:1234 チケットを更新しました」） */
export const ticketUpdatedMessage = (ticketId: string) => `ID:${ticketId} チケットを更新しました`

export const TICKET_UPDATE_FAILED_TITLE = 'チケットを更新できませんでした'

/** チケットを変えられなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketUpdateErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: 'チケットを変更する権限がありません',
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
    conflict: '解決済み・クローズのチケットは変更できません',
  })

/** ステータスを変えたときの知らせ（例：「ID:1234 ステータスを「対応中」に変更しました」） */
export const ticketStatusChangedMessage = (ticketId: string, statusLabel: string) =>
  `ID:${ticketId} ステータスを「${statusLabel}」に変更しました`

export const TICKET_STATUS_CHANGE_FAILED_TITLE = 'ステータスを変更できませんでした'

/** ステータスを変えられなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketStatusChangeErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: 'ステータスを変更する権限がありません',
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
    conflict:
      '今のステータスからは、そのステータスに変更できません。ほかの人が先に変更した可能性があるため、最新の状態を読み直します',
  })

/**
 * 公開設定を変えたときの知らせ（例：「ID:1234 を非公開に設定しました」）。
 * 表記は、詳細画面の「公開」「非公開」と同じ
 */
export const ticketVisibilityChangedMessage = (ticketId: string, isPublic: boolean) =>
  `ID:${ticketId} を${publicLabel(isPublic)}に設定しました`

export const TICKET_VISIBILITY_CHANGE_FAILED_TITLE = '公開設定を変更できませんでした'

/** 公開設定を変えられなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketVisibilityChangeErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: '公開設定を変更する権限がありません',
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
  })

/** 担当者になったときの知らせ（例：「ID:1234 の担当者になりました」） */
export const ticketAssignedMessage = (ticketId: string) => `ID:${ticketId} の担当者になりました`

export const TICKET_ASSIGN_FAILED_TITLE = '担当者になれませんでした'

/** 担当者になれなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketAssignErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: '担当者になる権限がありません',
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
    conflict:
      'すでに担当者が決まっています。ほかの人が先に担当者になった可能性があるため、最新の状態を読み直します',
  })

/** 担当を解除したときの知らせ（例：「ID:1234 の担当を解除しました」） */
export const ticketUnassignedMessage = (ticketId: string) => `ID:${ticketId} の担当を解除しました`

export const TICKET_UNASSIGN_FAILED_TITLE = '担当を解除できませんでした'

/** 担当を解除できなかった原因を、利用者に分かる言葉にする（401 は null） */
export const ticketUnassignErrorReason = (error: unknown): string | null =>
  requestErrorReason(error, {
    forbidden: '担当を解除する権限がありません',
    notFound: 'チケットが見つかりません。チケット一覧から開き直してください',
    conflict:
      '担当を解除できません。担当者かステータスが変わった可能性があるため、最新の状態を読み直します',
  })
