import type { TicketStatus } from '../../api/tickets'

/** ステータスの表記（Jira の受け入れ要件の表記に合わせる） */
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  new: '新規質問',
  assigned: '担当者割り当て済み',
  in_progress: '対応中',
  resolved: '解決済み',
  closed: 'クローズ',
}

/** BE に新しいステータスが増え、画面の表記がまだないとき */
export const UNKNOWN_STATUS_LABEL = '不明'

/** ステータスごとのバッジの色 */
const TICKET_STATUS_COLORS: Record<TicketStatus, string> = {
  new: 'blue',
  assigned: 'purple',
  in_progress: 'orange',
  resolved: 'green',
  closed: 'gray',
}

const isKnownStatus = (status: string): status is TicketStatus =>
  Object.hasOwn(TICKET_STATUS_LABELS, status)

/** ステータスの表記。知らないコードは、英字のまま出さずに「不明」にする */
export const ticketStatusLabel = (status: string) =>
  isKnownStatus(status) ? TICKET_STATUS_LABELS[status] : UNKNOWN_STATUS_LABEL

export const ticketStatusColor = (status: string) =>
  isKnownStatus(status) ? TICKET_STATUS_COLORS[status] : 'gray'

export const PUBLIC_LABEL = '公開'
export const PRIVATE_LABEL = '非公開'
export const UNASSIGNED_LABEL = '未割当'

export const publicLabel = (isPublic: boolean) => (isPublic ? PUBLIC_LABEL : PRIVATE_LABEL)

// 質問日は日本時間で表示する（見る人のパソコンのタイムゾーンの設定に左右されないよう固定する）
const questionDateFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

// 詳細画面では、時刻（時:分）も表示する
const questionDateTimeFormat = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/**
 * BE が返す UTC の日時を読む。読めない値のときは null。
 * BE は秒未満を 6 桁で返すが、JavaScript の日時の書式は 3 桁までのため、4 桁目以降を切り捨ててから読む。
 */
const parseUtc = (value: string) => {
  const date = new Date(value.replace(/(\.\d{3})\d+/, '$1'))
  return Number.isNaN(date.getTime()) ? null : date
}

/** 質問日を、日本時間の日付（例：2026/03/02）にする。読めない値のときは「-」 */
export const formatQuestionDate = (value: string) => {
  const date = parseUtc(value)
  return date === null ? '-' : questionDateFormat.format(date)
}

/** 質問日を、日本時間の日付と時刻（例：2026/03/02 15:30）にする。読めない値のときは「-」 */
export const formatQuestionDateTime = (value: string) => {
  const date = parseUtc(value)
  return date === null ? '-' : questionDateTimeFormat.format(date)
}

/** チケット詳細の画面の URL */
export const ticketDetailPath = (ticketId: number) => `/tickets/${ticketId}`

/**
 * URL の ID が、チケットの ID として正しい形か（1〜2147483647 の数字だけ。先頭の 0・符号・小数点などは不可）。
 * BE のチケットの ID（DB の INT）の範囲に合わせる。
 */
export const isValidTicketId = (value: string | undefined): value is string =>
  value !== undefined && /^[1-9][0-9]{0,9}$/.test(value) && Number(value) <= 2 ** 31 - 1

/** 対応履歴の「返信」ボタンの id（返信の入力欄を閉じたあとに、フォーカスを戻す先） */
export const replyButtonId = (historyId: number) => `ticket-history-reply-${historyId}`

/** ステータスの並び（進む順） */
export const TICKET_STATUS_ORDER: TicketStatus[] = [
  'new',
  'assigned',
  'in_progress',
  'resolved',
  'closed',
]
