import { isAxiosError } from 'axios'
import { useState } from 'react'
import { useParams } from 'react-router'

import { useTicketDetail } from '../../../hooks/useTickets'
import { TicketDetailPage } from '../presentational/TicketDetailPage'
import { isValidTicketId } from '../ticketDisplay'

export const TicketDetailContainer = () => {
  const { ticketId } = useParams()
  const isValidId = isValidTicketId(ticketId)
  // ID の形が正しくないときは、API を呼ばずに「見つかりません」にする
  const { data, isPending, isError, isFetching, error, refetch, errorUpdateCount } =
    useTicketDetail(isValidId ? ticketId : undefined)

  // 存在しない・見る権限がない（BE はどちらも 404）
  const isNotFound = isError && isAxiosError(error) && error.response?.status === 404
  // 「再読み込み」を押して、読み直している間か。
  // 一度も読み込めていない状態で読み直すと、TanStack Query は「読み込み中」に戻す。そのまま読み込み中の
  // 表示にするとボタンが消え、キーボードのフォーカスが外れるため、エラーの表示のまま待つ。
  // 押したかどうかは自分で持つ（前に失敗した回数から推し量ると、戻るボタンで開き直したときにも
  // エラーの表示になってしまうため）
  const [isRetryRequested, setIsRetryRequested] = useState(false)
  const isRetryingAfterError = isRetryRequested && isPending && isFetching
  // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
  const state =
    !isValidId || isNotFound
      ? 'notFound'
      : isError || isRetryingAfterError
        ? 'error'
        : isPending
          ? 'loading'
          : 'success'

  return (
    <TicketDetailPage
      state={state}
      ticket={data}
      onRetry={() => {
        setIsRetryRequested(true)
        void refetch().finally(() => setIsRetryRequested(false))
      }}
      isRetrying={isFetching && (isError || isRetryingAfterError)}
      errorCount={errorUpdateCount}
    />
  )
}
