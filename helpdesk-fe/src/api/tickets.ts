import { apiClient } from './client'

/** チケットのステータス（BE は英字のコードで返す。日本語の表記は画面で付ける） */
export type TicketStatus = 'new' | 'assigned' | 'in_progress' | 'resolved' | 'closed'

/** チケット一覧の 1 行（BE の GET /tickets が返す項目） */
export type TicketListItem = {
  id: number
  title: string
  is_public: boolean
  status: TicketStatus
  /** 質問日（作成日時）。UTC（例：2026-03-02T06:30:00.123456Z） */
  created_at: string
  requester_name: string
  /** 担当者がいないときは null */
  assignee_name: string | null
}

type TicketListResponse = {
  items: TicketListItem[]
}

/**
 * ログイン中のユーザーが見てよいチケットを、質問日の新しい順に取得する。
 * 見てよい範囲（社員には自分のチケットと公開のチケットだけ）は BE が決める。
 */
export const fetchTickets = async (): Promise<TicketListItem[]> => {
  const { data } = await apiClient.get<TicketListResponse>('/tickets')
  return data.items
}

/** チケットを作るときに送る項目（ステータス・質問者・担当者は BE が決める） */
export type TicketCreateRequest = {
  title: string
  detail: string
  is_public: boolean
}

/** チケットを作る（社員だけ）。作ったチケットを、一覧の 1 行と同じ形で返す */
export const createTicket = async (body: TicketCreateRequest): Promise<TicketListItem> => {
  const { data } = await apiClient.post<TicketListItem>('/tickets', body)
  return data
}

/** チケット詳細（一覧の項目に、詳細の本文と、変えられるかどうかを加えたもの） */
export type TicketDetail = TicketListItem & {
  detail: string
  /**
   * ログイン中のユーザーが、要件・詳細を変えられるか（起票した本人で、解決済み・クローズでないとき）。
   * 決まりは BE が持ち、画面はこれを見て「編集」ボタンを出すだけ
   */
  can_edit: boolean
  /**
   * ログイン中のユーザーが、今のステータスから変えられる先（担当者と管理者だけ。ほかの人は空）。
   * 決まりは BE が持ち、画面はこれを見てボタンを出すだけ
   */
  allowed_statuses: TicketStatus[]
  /**
   * ログイン中のユーザーが、公開設定を変えられるか（起票した本人・サポート担当・管理者。ステータスによらない）。
   * 決まりは BE が持ち、画面はこれを見て「公開にする」などのボタンを出すだけ
   */
  can_change_visibility: boolean
  /**
   * ログイン中のユーザーが、自分を担当者にできるか（サポート担当で、担当者のいない「新規質問」のとき）。
   * 決まりは BE が持ち、画面はこれを見て「担当者になる」ボタンを出すだけ
   */
  can_assign_self: boolean
  /**
   * ログイン中のユーザーが、自分の担当を解除できるか（そのチケットの担当者で、担当者割り当て済み・対応中のとき）。
   * 決まりは BE が持ち、画面はこれを見て「担当解除」ボタンを出すだけ
   */
  can_unassign_self: boolean
}

/**
 * チケットを 1 件取得する。存在しないチケットと、見る権限のないチケットは、どちらも 404 になる。
 * ticketId は、画面で形（1〜2147483647 の数字）を確かめてから渡す。
 */
export const fetchTicket = async (ticketId: string): Promise<TicketDetail> => {
  const { data } = await apiClient.get<TicketDetail>(`/tickets/${encodeURIComponent(ticketId)}`)
  return data
}

/**
 * 対応履歴の種類（comment：質疑応答、ticket_updated：起票者が要件・詳細を変更した、
 * status_changed：担当者・管理者がステータスを変更した、
 * visibility_changed：起票者・サポート担当・管理者が公開設定を変更した、
 * assigned：サポート担当が担当者になった、unassigned：担当者が担当を解除した。どちらも対応者はシステム）
 */
export type TicketHistoryKind =
  'comment' | 'ticket_updated' | 'status_changed' | 'visibility_changed' | 'assigned' | 'unassigned'

/** 対応履歴の 1 件（BE の GET /tickets/{ID}/histories が返す項目） */
export type TicketHistoryItem = {
  id: number
  kind: TicketHistoryKind
  /** 対応日時。UTC（例：2026-03-02T06:30:00.123456Z） */
  created_at: string
  /** 対応者の表示名。システムが残したものは null */
  actor_name: string | null
  content: string
  /** 返信先の質疑応答の ID。返信でなければ null（返信は 1 段だけ） */
  parent_id: number | null
}

type TicketHistoryListResponse = {
  items: TicketHistoryItem[]
}

/**
 * チケットの対応履歴を、対応日時の新しい順に取得する。
 * 見られないチケットは、チケット詳細と同じく 404 になる。
 */
export const fetchTicketHistories = async (ticketId: string): Promise<TicketHistoryItem[]> => {
  const { data } = await apiClient.get<TicketHistoryListResponse>(
    `/tickets/${encodeURIComponent(ticketId)}/histories`,
  )
  return data.items
}

/** 質疑応答を送るときに送る項目（送った人・日時は BE が決める） */
export type TicketCommentRequest = {
  content: string
  /** 返信するときの、返信先の質疑応答（返信でない元のコメント）の ID */
  parent_id?: number
}

/** 質疑応答（質問・返信）を送る。対応履歴に残った 1 件を返す */
export const postTicketComment = async (
  ticketId: string,
  body: TicketCommentRequest,
): Promise<TicketHistoryItem> => {
  const { data } = await apiClient.post<TicketHistoryItem>(
    `/tickets/${encodeURIComponent(ticketId)}/comments`,
    body,
  )
  return data
}

/** チケットを変えるときに送る項目（要件と詳細。どちらも送る） */
export type TicketUpdateRequest = {
  title: string
  detail: string
}

/**
 * チケットの要件・詳細を変える（起票した本人だけ。解決済み・クローズは 409）。
 * 変えたあとのチケット詳細を返す
 */
export const updateTicket = async (
  ticketId: string,
  body: TicketUpdateRequest,
): Promise<TicketDetail> => {
  const { data } = await apiClient.patch<TicketDetail>(
    `/tickets/${encodeURIComponent(ticketId)}`,
    body,
  )
  return data
}

/**
 * チケットのステータスを変える（担当者と管理者だけ。移れない先は 409）。
 * 変えたあとのチケット詳細を返す
 */
export const changeTicketStatus = async (
  ticketId: string,
  status: TicketStatus,
): Promise<TicketDetail> => {
  const { data } = await apiClient.patch<TicketDetail>(
    `/tickets/${encodeURIComponent(ticketId)}/status`,
    { status },
  )
  return data
}

/**
 * チケットの公開設定を変える（起票した本人・サポート担当・管理者だけ）。
 * 「切り替えて」ではなく、変えたあとの値を送る（2 人が同時に押しても、押した人の意図と逆にならないため）。
 * すでに同じ値なら、BE は何も変えずに今の内容を返す。変えたあとのチケット詳細を返す
 */
export const changeTicketVisibility = async (
  ticketId: string,
  isPublic: boolean,
): Promise<TicketDetail> => {
  const { data } = await apiClient.patch<TicketDetail>(
    `/tickets/${encodeURIComponent(ticketId)}/visibility`,
    { is_public: isPublic },
  )
  return data
}

/**
 * 担当者を決める・外す（今は、サポート担当が自分を担当者にする〔自分の ID〕か、自分の担当を解除する
 * 〔null〕ときだけ。自分以外の ID は 403、決まりに合わない状態なら 409）。変えたあとのチケット詳細を返す
 */
export const assignTicket = async (
  ticketId: string,
  assigneeId: number | null,
): Promise<TicketDetail> => {
  const { data } = await apiClient.patch<TicketDetail>(
    `/tickets/${encodeURIComponent(ticketId)}/assignee`,
    { assignee_id: assigneeId },
  )
  return data
}
