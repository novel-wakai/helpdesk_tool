import { useState } from 'react'

import type { TicketListItem } from '../../../api/tickets'
import { toaster } from '../../../components/toaster'
import { useCurrentUser } from '../../../hooks/useAuth'
import { useCreateTicket, useTicketList } from '../../../hooks/useTickets'
import { TicketCreateDialog } from '../presentational/TicketCreateDialog'
import { TicketListPage } from '../presentational/TicketListPage'
import {
  TICKET_CREATE_FAILED_TITLE,
  ticketCreatedMessage,
  ticketCreateErrorReason,
  toCreateRequest,
  type TicketFormValues,
} from '../ticketForm'

export const TicketListContainer = () => {
  const { data, isPending, isError, isFetching, refetch, errorUpdateCount } = useTicketList()
  const { data: user } = useCurrentUser()
  const createMutation = useCreateTicket()
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [createOpenCount, setCreateOpenCount] = useState(0)

  const openCreateDialog = () => {
    setCreateOpenCount((count) => count + 1)
    setIsCreateOpen(true)
  }

  // 一度も読み込めていない状態で「再読み込み」を押すと、TanStack Query は「読み込み中」に戻す。
  // そのまま読み込み中の表示にするとボタンが消え、キーボードのフォーカスが外れるため、エラーの表示のまま待つ
  const isRetryingAfterError = isPending && isFetching && errorUpdateCount > 0
  // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
  const state = isError || isRetryingAfterError ? 'error' : isPending ? 'loading' : 'success'

  // 送信中か。ライブラリ（TanStack Query）が知らせる時機に頼らず、送信を受け付けた時点で自分で持つ。
  // 送信中は、もう一度送れず、ダイアログも閉じられない（TicketCreateDialog）
  const [isSending, setIsSending] = useState(false)

  const handleSubmit = (values: TicketFormValues) => {
    // 送信中の 2 回目は、フォームの側で止める（TicketCreateDialog の isSubmitting）
    setIsSending(true)
    createMutation.mutate(toCreateRequest(values), {
      // 成功しても失敗しても、ダイアログを閉じて一覧に戻ってから、トーストで知らせる（受け入れ要件）
      onSuccess: (ticket: TicketListItem) => {
        setIsCreateOpen(false)
        toaster.create({
          // 続けて登録しても、それぞれ知らせる（チケットごとに別のトーストにする）
          id: `ticket-created-${ticket.id}`,
          type: 'success',
          title: ticketCreatedMessage(ticket.title),
          duration: 5000,
        })
      },
      onError: (error) => {
        setIsCreateOpen(false)
        const reason = ticketCreateErrorReason(error)
        if (reason === null) {
          return
        }
        toaster.create({
          type: 'error',
          title: TICKET_CREATE_FAILED_TITLE,
          description: reason,
          duration: 8000,
        })
      },
      onSettled: () => setIsSending(false),
    })
  }

  return (
    <>
      <TicketListPage
        state={state}
        tickets={data ?? []}
        onRetry={() => void refetch()}
        isRetrying={isFetching && (isError || isRetryingAfterError)}
        errorCount={errorUpdateCount}
        canCreate={user?.role === 'employee'}
        onCreate={openCreateDialog}
      />
      <TicketCreateDialog
        open={isCreateOpen}
        openCount={createOpenCount}
        onClose={() => setIsCreateOpen(false)}
        onSubmit={handleSubmit}
        isSubmitting={isSending}
      />
    </>
  )
}
