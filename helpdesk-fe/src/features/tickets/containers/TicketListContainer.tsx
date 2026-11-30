import { useTicketList } from '../../../hooks/useTickets'
import { TicketListPage } from '../presentational/TicketListPage'

export const TicketListContainer = () => {
  const { data, isPending, isError, isFetching, refetch, errorUpdateCount } = useTicketList()

  // 一度も読み込めていない状態で「再読み込み」を押すと、TanStack Query は「読み込み中」に戻す。
  // そのまま読み込み中の表示にするとボタンが消え、キーボードのフォーカスが外れるため、エラーの表示のまま待つ
  const isRetryingAfterError = isPending && isFetching && errorUpdateCount > 0
  // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
  const state = isError || isRetryingAfterError ? 'error' : isPending ? 'loading' : 'success'

  return (
    <TicketListPage
      state={state}
      tickets={data ?? []}
      onRetry={() => void refetch()}
      isRetrying={isFetching && (isError || isRetryingAfterError)}
      errorCount={errorUpdateCount}
    />
  )
}
