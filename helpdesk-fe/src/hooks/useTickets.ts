import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { createTicket, fetchTicket, fetchTickets } from '../api/tickets'
import { useCurrentUser } from './useAuth'

/**
 * チケット一覧を保持するキー。ユーザーごとに分ける
 * （別のタブで別のユーザーにログインし直したとき、前のユーザーの一覧を表示しないため）。
 * ログアウト・ログインし直し・401 のときは、queryClient.ts の clearUserData で消える。
 */
export const ticketListQueryKey = (userId: number) => ['tickets', 'list', userId] as const

/** チケット一覧（ログイン中のユーザーが見てよいもの） */
export const useTicketList = () => {
  const { data: user } = useCurrentUser()
  const userId = user?.id

  return useQuery({
    queryKey: ticketListQueryKey(userId ?? 0),
    queryFn: fetchTickets,
    // ログイン中のユーザーが分かるまでは取得しない
    enabled: userId !== undefined,
  })
}

/**
 * チケットを作る。成功したら、一覧を取り直す（作ったチケットを表示する）。
 * 失敗しても、自動ではやり直さない（二重に登録しないため）。
 */
export const useCreateTicket = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: createTicket,
    // 取り直しの完了は待たない（一覧の API が遅い・失敗するときに、登録できたことをすぐ知らせるため）
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] })
    },
  })
}

/**
 * チケット詳細を保持するキー。一覧と同じく、ユーザーごとに分ける
 * （ログアウト・ログインし直し・ユーザーが替わったときは、queryClient.ts の clearUserData で消える）
 */
export const ticketDetailQueryKey = (userId: number, ticketId: string) =>
  ['tickets', 'detail', userId, ticketId] as const

/**
 * チケット詳細（ログイン中のユーザーが見てよいもの）。
 * ticketId が undefined（URL の ID の形が正しくない）のときは、取得しない。
 */
export const useTicketDetail = (ticketId: string | undefined) => {
  const { data: user } = useCurrentUser()
  const userId = user?.id

  return useQuery({
    queryKey: ticketDetailQueryKey(userId ?? 0, ticketId ?? ''),
    queryFn: () => fetchTicket(ticketId ?? ''),
    enabled: userId !== undefined && ticketId !== undefined,
  })
}
