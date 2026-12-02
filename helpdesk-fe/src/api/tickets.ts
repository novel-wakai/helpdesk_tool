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

/** チケット詳細（一覧の項目に、詳細の本文を加えたもの） */
export type TicketDetail = TicketListItem & {
  detail: string
}

/**
 * チケットを 1 件取得する。存在しないチケットと、見る権限のないチケットは、どちらも 404 になる。
 * ticketId は、画面で形（1〜2147483647 の数字）を確かめてから渡す。
 */
export const fetchTicket = async (ticketId: string): Promise<TicketDetail> => {
  const { data } = await apiClient.get<TicketDetail>(`/tickets/${encodeURIComponent(ticketId)}`)
  return data
}
