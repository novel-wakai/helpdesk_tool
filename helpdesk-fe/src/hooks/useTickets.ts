import { useQuery } from '@tanstack/react-query'

import { fetchTickets } from '../api/tickets'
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
