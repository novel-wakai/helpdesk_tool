import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  assignTicket,
  createTicket,
  fetchTicket,
  fetchTicketHistories,
  fetchTickets,
  postTicketComment,
  changeTicketStatus,
  changeTicketVisibility,
  updateTicket,
  type TicketDetail,
  type TicketStatus,
  type TicketHistoryItem,
  type TicketUpdateRequest,
} from '../api/tickets'
import { currentUserQueryKey } from '../api/queryClient'
import type { User } from '../api/auth'
import { isUnrecoverableUpdateError } from '../api/ticketErrors'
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

/**
 * 対応履歴を保持するキー。一覧・詳細と同じく、ユーザーごとに分ける
 * （ログアウト・ログインし直し・ユーザーが替わったときは、queryClient.ts の clearUserData で消える）
 */
export const ticketHistoriesQueryKey = (userId: number, ticketId: string) =>
  ['tickets', 'histories', userId, ticketId] as const

/**
 * チケットの対応履歴（新しい順）。
 * ticketId が undefined（URL の ID の形が正しくない）のときは、取得しない。
 */
export const useTicketHistories = (ticketId: string | undefined) => {
  const { data: user } = useCurrentUser()
  const userId = user?.id

  return useQuery({
    queryKey: ticketHistoriesQueryKey(userId ?? 0, ticketId ?? ''),
    queryFn: () => fetchTicketHistories(ticketId ?? ''),
    enabled: userId !== undefined && ticketId !== undefined,
  })
}

/**
 * 質疑応答を送る。成功したら、そのチケットの対応履歴を取り直す（送った内容を表示する）。
 * 失敗しても、自動ではやり直さない（二重に送らないため）。
 *
 * 成功・失敗を知らせる処理（callbacks）は、送っている間に画面を移っても必ず呼ばれるよう、
 * ここ（送信そのもの）に付ける（送れたかどうかが分からないままにしないため）。
 */
export const usePostTicketComment = (
  ticketId: string,
  callbacks: {
    onSuccess: (history: TicketHistoryItem) => void
    onError: (error: unknown) => void
  },
) => {
  const queryClient = useQueryClient()

  return useMutation({
    // parentId を付けると、その質疑応答への返信にする
    mutationFn: ({ content, parentId }: { content: string; parentId?: number }) =>
      postTicketComment(
        ticketId,
        parentId === undefined ? { content } : { content, parent_id: parentId },
      ),
    onSuccess: (history) => {
      // 取り直しの完了は待たない（送れたことを、すぐ知らせるため）
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'histories'] })
      callbacks.onSuccess(history)
    },
    onError: (error) => callbacks.onError(error),
  })
}

/**
 * チケット詳細を返す変更（要件・詳細の変更、ステータスの変更）の共通の流れ。
 * 成功したら、BE が返した変更後の内容をすぐ詳細に入れ（取り直しを待つ間に、古い内容で操作し直して
 * 上書きしないため）、一覧と対応履歴を取り直す（変更の記録を表示する）。
 * 権限がない・見つからない・今の状態では変えられない（403・404・409）で断られたときは、詳細を取り直す
 * （ボタンを今の状態に合わせるため）。失敗しても、自動ではやり直さない。
 *
 * 成功・失敗を知らせる処理（callbacks）は、送っている間に画面を移っても必ず呼ばれるよう、ここに付ける
 */
const useTicketDetailMutation = <TVariables>(
  ticketId: string,
  mutationFn: (variables: TVariables) => Promise<TicketDetail>,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) => {
  const queryClient = useQueryClient()
  const { data: user } = useCurrentUser()

  return useMutation({
    mutationFn,
    // 送り始めたときのユーザーを覚えておく（送っている間に、別のタブで別のユーザーにログインし直した
    // とき、前のユーザーのチケットを、新しいユーザーのデータとして残さないため）。
    // ただし、覚えるのは「この画面が知っているユーザー」。別のタブで Cookie が替わり、この画面がまだ
    // 気づく前（/auth/me を取り直す前）に送ると、BE は新しいユーザーとして扱う。Cookie はタブの間で
    // 共有されるため、画面だけでは防げない（BE が新しいユーザーの権限で確かめるので、権限の問題にはならない）
    onMutate: () => ({ userId: user?.id }),
    onSuccess: async (ticket, _variables, context) => {
      const userId = context?.userId
      const currentUser = queryClient.getQueryData<User | null>(currentUserQueryKey)
      if (userId !== undefined && currentUser?.id === userId) {
        const key = ticketDetailQueryKey(userId, ticketId)
        // 送る前から動いていた読み直しを止める（あとから届いた古い内容で、変更後の内容を上書きしないため）
        await queryClient.cancelQueries({ queryKey: key })
        // 止めるのを待つ間に、ユーザーが替わっていないか確かめ直す
        if (queryClient.getQueryData<User | null>(currentUserQueryKey)?.id === userId) {
          queryClient.setQueryData(key, ticket)
        }
      }
      // 取り直しの完了は待たない（変えられたことを、すぐ知らせるため）
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] })
      void queryClient.invalidateQueries({ queryKey: ['tickets', 'histories'] })
      callbacks.onSuccess(ticket)
    },
    onError: (error) => {
      if (isUnrecoverableUpdateError(error)) {
        void queryClient.invalidateQueries({ queryKey: ['tickets', 'detail'] })
      }
      callbacks.onError(error)
    },
  })
}

/** チケットの要件・詳細を変える（起票した本人だけ。流れは useTicketDetailMutation） */
export const useUpdateTicket = (
  ticketId: string,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) =>
  useTicketDetailMutation(
    ticketId,
    (body: TicketUpdateRequest) => updateTicket(ticketId, body),
    callbacks,
  )

/** チケットのステータスを変える（担当者と管理者だけ。流れは useTicketDetailMutation） */
export const useChangeTicketStatus = (
  ticketId: string,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) =>
  useTicketDetailMutation(
    ticketId,
    (status: TicketStatus) => changeTicketStatus(ticketId, status),
    callbacks,
  )

/** チケットの公開設定を変える（起票した本人・サポート担当・管理者だけ。流れは useTicketDetailMutation） */
export const useChangeTicketVisibility = (
  ticketId: string,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) =>
  useTicketDetailMutation(
    ticketId,
    (isPublic: boolean) => changeTicketVisibility(ticketId, isPublic),
    callbacks,
  )

/** 自分を担当者にする（サポート担当だけ。流れは useTicketDetailMutation）。変数は自分のユーザー ID */
export const useAssignTicketToSelf = (
  ticketId: string,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) =>
  useTicketDetailMutation(
    ticketId,
    (assigneeId: number) => assignTicket(ticketId, assigneeId),
    callbacks,
  )

/** 自分の担当を解除する（そのチケットの担当者だけ。流れは useTicketDetailMutation） */
export const useUnassignTicketFromSelf = (
  ticketId: string,
  callbacks: {
    onSuccess: (ticket: TicketDetail) => void
    onError: (error: unknown) => void
  },
) => useTicketDetailMutation(ticketId, () => assignTicket(ticketId, null), callbacks)
