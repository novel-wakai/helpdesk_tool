import { isAxiosError } from 'axios'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'

import { isUnrecoverableUpdateError } from '../../../api/ticketErrors'

import type { TicketStatus } from '../../../api/tickets'
import { toaster } from '../../../components/toaster'
import { useCurrentUser } from '../../../hooks/useAuth'
import {
  useChangeTicketStatus,
  useAssignTicketToSelf,
  useUnassignTicketFromSelf,
  useChangeTicketVisibility,
  usePostTicketComment,
  useTicketDetail,
  useTicketHistories,
  useUpdateTicket,
} from '../../../hooks/useTickets'
import { TicketCommentForm } from '../presentational/TicketCommentForm'
import {
  TICKET_ASSIGN_BUTTON_ID,
  TICKET_ASSIGNEE_ID,
  TICKET_DETAIL_MESSAGE_ID,
  TICKET_EDIT_BUTTON_ID,
  TICKET_PAGE_HEADING_ID,
  TICKET_TITLE_HEADING_ID,
  TICKET_UNASSIGN_BUTTON_ID,
  TICKET_VISIBILITY_PRIVATE_BUTTON_ID,
  TICKET_VISIBILITY_PUBLIC_BUTTON_ID,
  TicketDetailPage,
} from '../presentational/TicketDetailPage'
import { TicketEditDialog } from '../presentational/TicketEditDialog'
import { TicketConfirmDialog } from '../presentational/TicketConfirmDialog'
import { TicketHistoryList, type ReplyState } from '../presentational/TicketHistoryList'
import { isValidTicketId, replyButtonId, ticketStatusLabel } from '../ticketDisplay'
import {
  TICKET_ASSIGN_FAILED_TITLE,
  TICKET_COMMENT_FAILED_TITLE,
  TICKET_REPLY_FAILED_TITLE,
  TICKET_STATUS_CHANGE_FAILED_TITLE,
  TICKET_UNASSIGN_FAILED_TITLE,
  TICKET_UPDATE_FAILED_TITLE,
  TICKET_VISIBILITY_CHANGE_FAILED_TITLE,
  ticketAssignedMessage,
  ticketAssignErrorReason,
  ticketCommentErrorReason,
  ticketCommentSentMessage,
  ticketReplySentMessage,
  ticketStatusChangedMessage,
  ticketStatusChangeErrorReason,
  ticketUnassignedMessage,
  ticketUnassignErrorReason,
  ticketUpdatedMessage,
  ticketUpdateErrorReason,
  ticketVisibilityChangedMessage,
  ticketVisibilityChangeErrorReason,
  toUpdateRequest,
  type TicketTextValues,
} from '../ticketForm'

/** 対応履歴（チケットを読み込めたときに、質疑応答の入力欄の下に表示する） */
const TicketHistorySection = ({ ticketId, reply }: { ticketId: string; reply: ReplyState }) => {
  const histories = useTicketHistories(ticketId)
  // 「再読み込み」を押して、読み直している間か（詳細と同じく、エラーの表示のまま待つ）
  const [isRetryRequested, setIsRetryRequested] = useState(false)
  const isRetryingAfterError = isRetryRequested && histories.isPending && histories.isFetching
  const historyState =
    histories.isError || isRetryingAfterError
      ? 'error'
      : histories.isPending
        ? 'loading'
        : 'success'

  return (
    <TicketHistoryList
      state={historyState}
      histories={histories.data ?? []}
      onRetry={() => {
        setIsRetryRequested(true)
        void histories.refetch().finally(() => setIsRetryRequested(false))
      }}
      isRetrying={histories.isFetching && historyState === 'error'}
      errorCount={histories.errorUpdateCount}
      reply={reply}
    />
  )
}

/**
 * 質疑応答への返信（入力欄の開け閉め・入力中の内容・送信）。質疑応答と同じく、この画面で持つ
 * （チケットや対応履歴の読み直しに失敗して欄が一時的に消えても、入力した内容をなくさないため）。
 * 同時に開ける入力欄は 1 つだけ
 */
const useReplyDraft = (ticketId: string): ReplyState => {
  const [targetId, setTargetId] = useState<number | null>(null)
  const [content, setContent] = useState('')
  const [isSending, setIsSending] = useState(false)
  // 入力欄にフォーカスを移すか（「返信」ボタンを押したときだけ）
  const [shouldFocus, setShouldFocus] = useState(false)
  const onFocused = useCallback(() => setShouldFocus(false), [])
  // 入力欄を閉じたあとに、フォーカスを戻す「返信」ボタン（押したボタン）
  const openerIdRef = useRef<number | null>(null)
  const post = usePostTicketComment(ticketId, {
    // 送れたかどうかは、送っている間に画面を移っても知らせる（usePostTicketComment）
    onSuccess: (history) => {
      toaster.create({
        id: `ticket-reply-sent-${history.id}`,
        type: 'success',
        title: ticketReplySentMessage(ticketId),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketCommentErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_REPLY_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  const close = () => {
    setTargetId(null)
    setContent('')
    const openerId = openerIdRef.current
    if (openerId !== null) {
      document.getElementById(replyButtonId(openerId))?.focus()
    }
  }

  return {
    targetId,
    content,
    onChange: setContent,
    isSubmitting: isSending,
    shouldFocus,
    onFocused,
    onOpen: (rootId, openerId) => {
      // 送信中は、ほかの入力欄に切り替えない（送っている内容が分からなくならないように）
      if (isSending) {
        return
      }
      openerIdRef.current = openerId
      // 同じコメントへの入力欄が開いているときも、入力欄に移る
      setShouldFocus(true)
      if (rootId !== targetId) {
        // ほかのコメントへの入力欄に切り替える（同時に開けるのは 1 つだけ。入力中の内容は捨てる）
        setTargetId(rootId)
        setContent('')
      }
    },
    onCancel: close,
    onSubmit: (value) => {
      if (targetId === null) {
        return
      }
      setIsSending(true)
      post.mutate(
        { content: value, parentId: targetId },
        {
          // 送れたら閉じる。送れなかったら、開いたまま入力を残す（書き直さなくて済むように）
          onSuccess: close,
          onSettled: () => setIsSending(false),
        },
      )
    },
  }
}

/**
 * 質疑応答の入力と送信。入力中の内容と送信中の状態は、入力欄の外（この画面）で持つ。
 * チケットの読み直しに失敗すると、入力欄はいったん消える（前に読み込めた内容を出さないため）が、
 * 読み込めて入力欄が戻ったときに、入力した内容と送信中の状態を残しておくため
 */
const useCommentDraft = (ticketId: string) => {
  const [content, setContent] = useState('')
  // 送信中か。ライブラリ（TanStack Query）が知らせる時機に頼らず、送信を受け付けた時点で自分で持つ
  const [isSending, setIsSending] = useState(false)
  const postComment = usePostTicketComment(ticketId, {
    // 送れたかどうかは、送っている間に画面を移っても知らせる（usePostTicketComment）
    onSuccess: (history) => {
      toaster.create({
        // 続けて送っても、それぞれ知らせる（送った 1 件ごとに別のトーストにする）
        id: `ticket-comment-sent-${history.id}`,
        type: 'success',
        title: ticketCommentSentMessage(ticketId),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketCommentErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_COMMENT_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  const submit = (value: string, onSent: () => void) => {
    setIsSending(true)
    postComment.mutate(
      { content: value },
      {
        onSuccess: () => {
          setContent('')
          onSent()
        },
        onSettled: () => setIsSending(false),
      },
    )
  }

  return { content, setContent, isSending, submit }
}

/**
 * チケットの編集（ダイアログの開け閉めと保存）。
 * ダイアログは、チケットの読み直しに失敗しても消さない（入力した内容をなくさないため）
 */
const useTicketEdit = (
  ticketId: string,
  page: {
    state: 'loading' | 'notFound' | 'error' | 'success'
    dataUpdatedAt: number
    errorUpdateCount: number
  },
) => {
  const [isOpen, setIsOpen] = useState(false)
  const [openCount, setOpenCount] = useState(0)
  // 保存中か。ライブラリが知らせる時機に頼らず、保存を受け付けた時点で自分で持つ
  const [isSaving, setIsSaving] = useState(false)
  const update = useUpdateTicket(ticketId, {
    // 変えられたかどうかは、保存している間に画面を移っても知らせる（useUpdateTicket）
    onSuccess: (ticket) => {
      toaster.create({
        id: `ticket-updated-${ticket.id}-${Date.now()}`,
        type: 'success',
        title: ticketUpdatedMessage(ticketId),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketUpdateErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_UPDATE_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  // 編集できなくなって閉じたか。そのときは「編集」ボタンが消えるため、フォーカスを要件の見出しに戻す
  // （消えたボタンに戻すと、フォーカスの位置が分からなくなるため）。次に開くまで持つ
  // （ダイアログは、閉じてから少しあとでフォーカスを戻すため）
  const lostEditRef = useRef(false)
  // 編集できなくなって閉じたあと、読み直しを待っている間は、閉じたときの詳細のデータの更新時刻
  // （待っていなければ null）
  const awaitingRefetchSinceRef = useRef<number | null>(null)

  const open = () => {
    lostEditRef.current = false
    awaitingRefetchSinceRef.current = null
    setOpenCount((count) => count + 1)
    setIsOpen(true)
  }

  // 編集できなくなって閉じたあと、読み直した結果「見つかりません」やエラーの表示になると、フォーカスを
  // 戻した要件の見出しも消える。そのときは、表示した知らせにフォーカスを移す（位置が分からなくならないように）
  const { state, dataUpdatedAt, errorUpdateCount } = page
  useEffect(() => {
    const since = awaitingRefetchSinceRef.current
    if (since === null) {
      return
    }
    if (state === 'notFound' || state === 'error') {
      awaitingRefetchSinceRef.current = null
      document.getElementById(TICKET_DETAIL_MESSAGE_ID)?.focus()
    } else if (state === 'success' && dataUpdatedAt > since) {
      // 読み直しが終わり、チケットを表示できた（見出しにフォーカスがあるまま）
      awaitingRefetchSinceRef.current = null
    }
    // errorUpdateCount：エラーの表示のまま、読み直しにまた失敗したときも、待つのをやめる
  }, [state, dataUpdatedAt, errorUpdateCount])

  // 戻す先が画面にないとき（読み直した結果「見つかりません」やエラーの表示になったときなど）は、
  // 見出し、その知らせの順に、画面にあるものに戻す。どれもないとき（ユーザーが替わって読み込み中の
  // 表示になったときなど）は、いつも画面にある見出し「チケット詳細」に戻す
  const finalFocusEl = () =>
    (lostEditRef.current ? null : document.getElementById(TICKET_EDIT_BUTTON_ID)) ??
    document.getElementById(TICKET_TITLE_HEADING_ID) ??
    document.getElementById(TICKET_DETAIL_MESSAGE_ID) ??
    document.getElementById(TICKET_PAGE_HEADING_ID)

  const submit = (values: TicketTextValues) => {
    setIsSaving(true)
    update.mutate(toUpdateRequest(values), {
      onSuccess: () => setIsOpen(false),
      onError: (error) => {
        // 権限がない・見つからない・解決済みなど、もう一度保存しても直らないときは閉じる。
        // 接続できない・サーバーのエラーなどは、開いたまま入力を残す（書き直さなくて済むように）
        if (isUnrecoverableUpdateError(error)) {
          lostEditRef.current = true
          awaitingRefetchSinceRef.current = page.dataUpdatedAt
          setIsOpen(false)
        }
      },
      onSettled: () => setIsSaving(false),
    })
  }

  return {
    isOpen,
    openCount,
    isSaving,
    open,
    close: () => setIsOpen(false),
    submit,
    finalFocusEl,
  }
}

/** フォーカスの行き先がなくなったか（何にもフォーカスがない、または消えた要素にある） */
const isFocusLost = () => {
  const active = document.activeElement
  return active === null || active === document.body || !active.isConnected
}

type PageState = {
  state: 'loading' | 'notFound' | 'error' | 'success'
  dataUpdatedAt: number
  errorUpdateCount: number
}

/**
 * 変更を断られて読み直したあとの、フォーカスの行き先（ステータス・公開設定の変更で使う）。
 * 読み直した結果、フォーカスの行き先がなくなったときだけ移す（利用者がほかの場所に移っていたら、そのまま）。
 * - 「見つかりません」やエラーの表示になったとき：その知らせ
 * - チケットを表示できたが、押したボタンが画面から消えたとき（変えられなくなったなど）：要件の見出し。
 *   ボタンが残っているときは動かさない（マウスで押してもボタンにフォーカスが入らないブラウザ
 *   〔macOS の Safari など〕で、ボタンが残っているのに見出しへ飛ばないように）
 * 返す関数は、断られたときに呼ぶ（そのときの詳細のデータの更新時刻を覚え、それより新しい結果を待つ）。
 * 引数は、押したボタンがあるかを確かめるための id（どれも画面になくなったら、消えたとみなす）。
 * 省くと、チケットを表示できたときは、フォーカスを動かさない
 */
const useRefocusAfterRefetch = (page: PageState) => {
  // 読み直しを待っている間は、断られたときの詳細のデータの更新時刻（待っていなければ null）
  const awaitingRefetchSinceRef = useRef<number | null>(null)
  // 押したボタンの id（消えたかどうかを確かめる）
  const pressedIdsRef = useRef<readonly string[]>([])
  const { state, dataUpdatedAt, errorUpdateCount } = page
  useEffect(() => {
    const since = awaitingRefetchSinceRef.current
    if (since === null) {
      return
    }
    if (state === 'notFound' || state === 'error') {
      awaitingRefetchSinceRef.current = null
      if (isFocusLost()) {
        document.getElementById(TICKET_DETAIL_MESSAGE_ID)?.focus()
      }
    } else if (state === 'success' && dataUpdatedAt > since) {
      awaitingRefetchSinceRef.current = null
      const ids = pressedIdsRef.current
      const isPressedGone =
        ids.length > 0 && ids.every((id) => document.getElementById(id) === null)
      if (isPressedGone && isFocusLost()) {
        document.getElementById(TICKET_TITLE_HEADING_ID)?.focus()
      }
    }
    // errorUpdateCount：エラーの表示のまま、読み直しにまた失敗したときも、待つのをやめる
  }, [state, dataUpdatedAt, errorUpdateCount])

  return (pressedIds: readonly string[] = []) => {
    pressedIdsRef.current = pressedIds
    awaitingRefetchSinceRef.current = dataUpdatedAt
  }
}

/**
 * ステータスの変更（押した時点で変える。確認は出さない）。変えている最中の先は、この画面で持つ
 * （チケットの読み直しで表示が一時的に消えても、二重に変えないため）
 */
const useStatusChange = (ticketId: string, page: PageState) => {
  const [changingTo, setChangingTo] = useState<TicketStatus | null>(null)
  const awaitRefetch = useRefocusAfterRefetch(page)
  const change = useChangeTicketStatus(ticketId, {
    // 変えられたかどうかは、変えている間に画面を移っても知らせる（useChangeTicketStatus）
    onSuccess: (ticket) => {
      toaster.create({
        id: `ticket-status-${ticket.id}-${ticket.status}-${Date.now()}`,
        type: 'success',
        title: ticketStatusChangedMessage(ticketId, ticketStatusLabel(ticket.status)),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketStatusChangeErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_STATUS_CHANGE_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  return {
    changingTo,
    onChange: (status: TicketStatus) => {
      if (changingTo !== null) {
        return
      }
      setChangingTo(status)
      change.mutate(status, {
        // 押したボタンは消えずに、そのまま今のステータスになるため、フォーカスはそのまま
        onError: (error) => {
          // 権限がない・見つからない・移れない先だったときは、読み直す（useTicketDetailMutation）。
          // 読み直した結果「見つかりません」などの表示になったら、その知らせにフォーカスを移す
          // （ステータスのボタンは、変えられなくなっても消えないため、ボタンの id は渡さない）
          if (isUnrecoverableUpdateError(error)) {
            awaitRefetch()
          }
        },
        onSettled: () => setChangingTo(null),
      })
    },
  }
}

/** 公開設定の切り替えのボタン（どちらも画面からなくなったら、変えられなくなったなど） */
const VISIBILITY_BUTTON_IDS = [
  TICKET_VISIBILITY_PUBLIC_BUTTON_ID,
  TICKET_VISIBILITY_PRIVATE_BUTTON_ID,
] as const

/**
 * 公開設定の変更。非公開にするときは押した時点で変え、公開にするときは確認してから変える。
 * 変えている最中かどうかは、この画面で持つ（チケットの読み直しで表示が一時的に消えても、二重に変えないため）
 */
const useVisibilityChange = (ticketId: string, page: PageState) => {
  const [isChanging, setIsChanging] = useState(false)
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const awaitRefetch = useRefocusAfterRefetch(page)
  const change = useChangeTicketVisibility(ticketId, {
    // 変えられたかどうかは、変えている間に画面を移っても知らせる（useChangeTicketVisibility）
    onSuccess: (ticket) => {
      toaster.create({
        id: `ticket-visibility-${ticket.id}-${String(ticket.is_public)}-${Date.now()}`,
        type: 'success',
        title: ticketVisibilityChangedMessage(ticketId, ticket.is_public),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketVisibilityChangeErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_VISIBILITY_CHANGE_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  const send = (isPublic: boolean) => {
    if (isChanging) {
      return
    }
    setIsChanging(true)
    change.mutate(isPublic, {
      // 押したボタンは消えずに、そのまま今の設定になるため、フォーカスはそのまま
      onError: (error) => {
        // 権限がない・見つからないときは、読み直す（useTicketDetailMutation）。読み直した結果、ボタンが
        // 消えたり「見つかりません」などの表示になったりしたら、フォーカスを移す
        if (isUnrecoverableUpdateError(error)) {
          awaitRefetch(VISIBILITY_BUTTON_IDS)
        }
      },
      onSettled: () => setIsChanging(false),
    })
  }

  return {
    isChanging,
    isConfirmOpen,
    onToggle: (nextIsPublic: boolean) => {
      if (isChanging) {
        return
      }
      if (nextIsPublic) {
        // 公開にすると、すべての社員が見られるようになるため、確かめてから変える
        setIsConfirmOpen(true)
      } else {
        send(false)
      }
    },
    confirm: () => {
      setIsConfirmOpen(false)
      send(true)
    },
    closeConfirm: () => setIsConfirmOpen(false),
    // 確認を閉じたら、押した「公開」のボタンに戻す。ボタンがないとき（読み直した結果、変えられなくなった・
    // 「見つかりません」などの表示になった・ユーザーが替わったとき）は、画面にあるものに戻す
    finalFocusEl: () =>
      document.getElementById(TICKET_VISIBILITY_PUBLIC_BUTTON_ID) ??
      document.getElementById(TICKET_TITLE_HEADING_ID) ??
      document.getElementById(TICKET_DETAIL_MESSAGE_ID) ??
      document.getElementById(TICKET_PAGE_HEADING_ID),
  }
}

/**
 * 押したボタンが、操作の結果で消える（担当者になる・担当解除）ときの、フォーカスの行き先。
 * 押してから、ボタンが消えるか、チケットを表示できなくなるまで待ち、フォーカスの行き先がなくなって
 * いたら移す（利用者がほかの場所に移っていたら、そのまま）。
 * - ボタンが消えたとき：focusIds のうち、画面にある最初のもの
 * - 「見つかりません」やエラーの表示になったとき：その知らせ
 * 結果が出るまでは、裏の読み直しでは待つのをやめない。断られたら、読み直しの結果が 1 回届いた時点で
 * （ボタンが残っていても）待つのをやめる（あとで関係なくフォーカスを動かさないため）
 */
const useRefocusWhenButtonGone = (
  page: PageState,
  isButtonGone: boolean,
  focusIds: readonly string[],
) => {
  // 待っている間は、待ち始めの詳細のデータの更新時刻（結果が出るまでは Infinity。待っていなければ null）
  const awaitingSinceRef = useRef<number | null>(null)
  // 詳細のデータの、最新の更新時刻（断られた時点の値を、待ち始めにするため）
  const latestDataUpdatedAtRef = useRef(page.dataUpdatedAt)
  // 移す先（毎回の描画で配列が作り直されても、効果を動かし直さないよう、ref で持つ）
  const focusIdsRef = useRef(focusIds)
  const { state, dataUpdatedAt, errorUpdateCount } = page
  useEffect(() => {
    latestDataUpdatedAtRef.current = dataUpdatedAt
    focusIdsRef.current = focusIds
  })
  useEffect(() => {
    const since = awaitingSinceRef.current
    if (since === null) {
      return
    }
    if (state === 'notFound' || state === 'error') {
      awaitingSinceRef.current = null
      if (isFocusLost()) {
        document.getElementById(TICKET_DETAIL_MESSAGE_ID)?.focus()
      }
    } else if (state === 'success' && isButtonGone) {
      awaitingSinceRef.current = null
      if (isFocusLost()) {
        focusIdsRef.current
          .map((id) => document.getElementById(id))
          .find((element) => element !== null)
          ?.focus()
      }
    } else if (state === 'success' && dataUpdatedAt > since) {
      // 読み直してもボタンが残った（フォーカスはそのまま）
      awaitingSinceRef.current = null
    }
    // errorUpdateCount：エラーの表示のまま、読み直しにまた失敗したときも、待つのをやめる
  }, [state, isButtonGone, dataUpdatedAt, errorUpdateCount])

  return {
    /** 送り始めたとき */
    start: () => {
      awaitingSinceRef.current = Number.POSITIVE_INFINITY
    },
    /** 成功したとき。返ってきた内容を表示したら待つのをやめる（すでにやめていたら、そのまま） */
    succeeded: () => {
      if (awaitingSinceRef.current !== null) {
        awaitingSinceRef.current = latestDataUpdatedAtRef.current
      }
    },
    /**
     * 断られたとき。権限がない・見つからない・状態が変わっていたときは、読み直しの結果を待つ。
     * 接続できない・サーバーのエラーなどは、ボタンが残るため、待つのをやめる
     */
    failed: (error: unknown) => {
      awaitingSinceRef.current = isUnrecoverableUpdateError(error)
        ? latestDataUpdatedAtRef.current
        : null
    },
  }
}

/**
 * 担当者になる（押した時点で決める。確認は出さない）。なろうとしている最中かどうかは、この画面で持つ
 * （チケットの読み直しで表示が一時的に消えても、二重に送らないため）。
 * 担当者が決まると「担当者になる」ボタンは消えるため、フォーカスの行き先がなくなったときは、
 * 担当者の名前に移す（決まった担当者が分かるように。ほかの人が先に担当者になって断られたときも同じ）
 */
const useAssignSelf = (ticketId: string, page: PageState, canAssignSelf: boolean | undefined) => {
  const [isAssigning, setIsAssigning] = useState(false)
  const refocus = useRefocusWhenButtonGone(page, canAssignSelf === false, [TICKET_ASSIGNEE_ID])
  const { data: user } = useCurrentUser()
  const assign = useAssignTicketToSelf(ticketId, {
    // 担当者になれたかどうかは、なろうとしている間に画面を移っても知らせる（useAssignTicketToSelf）
    onSuccess: (ticket) => {
      toaster.create({
        id: `ticket-assigned-${ticket.id}-${Date.now()}`,
        type: 'success',
        title: ticketAssignedMessage(ticketId),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketAssignErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_ASSIGN_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  return {
    isAssigning,
    onAssign: () => {
      // 自分の ID は、画面が知っているログイン中のユーザーのもの（BE は自分の ID だけを受け付ける）
      if (isAssigning || user == null) {
        return
      }
      setIsAssigning(true)
      refocus.start()
      assign.mutate(user.id, {
        onSuccess: refocus.succeeded,
        onError: refocus.failed,
        onSettled: () => setIsAssigning(false),
      })
    },
  }
}

/**
 * 担当解除（確認してから解除する）。解除している最中かどうかは、この画面で持つ。
 * 解除すると「担当解除」ボタンは消え、「担当者になる」ボタンが復活するため、フォーカスの行き先が
 * なくなったときは、そのボタン（なければ担当者の表示）に移す
 */
const useUnassignSelf = (
  ticketId: string,
  page: PageState,
  canUnassignSelf: boolean | undefined,
) => {
  const [isUnassigning, setIsUnassigning] = useState(false)
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const refocus = useRefocusWhenButtonGone(page, canUnassignSelf === false, [
    TICKET_ASSIGN_BUTTON_ID,
    TICKET_ASSIGNEE_ID,
  ])
  const unassign = useUnassignTicketFromSelf(ticketId, {
    // 解除できたかどうかは、解除している間に画面を移っても知らせる（useUnassignTicketFromSelf）
    onSuccess: (ticket) => {
      toaster.create({
        id: `ticket-unassigned-${ticket.id}-${Date.now()}`,
        type: 'success',
        title: ticketUnassignedMessage(ticketId),
        duration: 5000,
      })
    },
    onError: (error) => {
      const reason = ticketUnassignErrorReason(error)
      // 401（ログインが切れた）のときは、アプリ全体の仕組みでログイン画面に移る（queryClient.ts）
      if (reason === null) {
        return
      }
      toaster.create({
        type: 'error',
        title: TICKET_UNASSIGN_FAILED_TITLE,
        description: reason,
        duration: 8000,
      })
    },
  })

  return {
    isUnassigning,
    isConfirmOpen,
    /** 「担当解除」を押したとき。確認を出す */
    onUnassign: () => {
      if (!isUnassigning) {
        setIsConfirmOpen(true)
      }
    },
    confirm: () => {
      setIsConfirmOpen(false)
      if (isUnassigning) {
        return
      }
      setIsUnassigning(true)
      refocus.start()
      unassign.mutate(undefined, {
        onSuccess: refocus.succeeded,
        onError: refocus.failed,
        onSettled: () => setIsUnassigning(false),
      })
    },
    closeConfirm: () => setIsConfirmOpen(false),
    // 確認を閉じたら、押した「担当解除」ボタンに戻す。ボタンがないとき（解除できた・読み直した結果、
    // 解除できなくなった・「見つかりません」などの表示になったときなど）は、画面にあるものに戻す
    finalFocusEl: () =>
      document.getElementById(TICKET_UNASSIGN_BUTTON_ID) ??
      document.getElementById(TICKET_ASSIGN_BUTTON_ID) ??
      document.getElementById(TICKET_ASSIGNEE_ID) ??
      document.getElementById(TICKET_DETAIL_MESSAGE_ID) ??
      document.getElementById(TICKET_PAGE_HEADING_ID),
  }
}

const TicketDetailView = ({ ticketId }: { ticketId: string | undefined }) => {
  const isValidId = isValidTicketId(ticketId)
  const draft = useCommentDraft(ticketId ?? '')
  const reply = useReplyDraft(ticketId ?? '')
  // ID の形が正しくないときは、API を呼ばずに「見つかりません」にする
  const { data, isPending, isError, isFetching, error, refetch, errorUpdateCount, dataUpdatedAt } =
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

  const edit = useTicketEdit(ticketId ?? '', { state, dataUpdatedAt, errorUpdateCount })
  const statusChange = useStatusChange(ticketId ?? '', { state, dataUpdatedAt, errorUpdateCount })
  const page: PageState = { state, dataUpdatedAt, errorUpdateCount }
  const assignSelf = useAssignSelf(ticketId ?? '', page, data?.can_assign_self)
  const unassignSelf = useUnassignSelf(ticketId ?? '', page, data?.can_unassign_self)
  const visibilityChange = useVisibilityChange(ticketId ?? '', {
    state,
    dataUpdatedAt,
    errorUpdateCount,
  })
  // チケットを一度でも読み込めたか（編集のダイアログを置くかどうか）
  const [hasLoaded, setHasLoaded] = useState(false)
  if (data !== undefined && !hasLoaded) {
    setHasLoaded(true)
  }
  // チケットのデータがなくなった（ユーザーが替わって消えたなど）ら、編集をやめる
  // （あとで新しいユーザーとして読み込めても、前のユーザーの編集のダイアログを開き直さないため）
  if (data === undefined && edit.isOpen) {
    edit.close()
  }
  // 同じく、公開にする確認もやめる（前のユーザーのチケットを、新しいユーザーで公開しないため）。
  // 確認している間に、読み直した結果、変えられなくなったとき・ほかの人が先に公開にしていたときもやめる
  // （確認の「公開しますか？」と、今の状態が食い違わないように）
  if (visibilityChange.isConfirmOpen && (data?.can_change_visibility !== true || data.is_public)) {
    visibilityChange.closeConfirm()
  }
  // 担当解除の確認も、データがなくなった・解除できなくなったときはやめる（前のユーザーや、古い状態で
  // 解除しないため）
  if (unassignSelf.isConfirmOpen && data?.can_unassign_self !== true) {
    unassignSelf.closeConfirm()
  }

  return (
    <>
      <TicketDetailPage
        state={state}
        ticket={data}
        onRetry={() => {
          setIsRetryRequested(true)
          void refetch().finally(() => setIsRetryRequested(false))
        }}
        isRetrying={isFetching && (isError || isRetryingAfterError)}
        errorCount={errorUpdateCount}
        afterContent={
          isValidId && (
            <>
              <TicketCommentForm
                content={draft.content}
                onChange={draft.setContent}
                onSubmit={draft.submit}
                isSubmitting={draft.isSending}
              />
              <TicketHistorySection ticketId={ticketId} reply={reply} />
            </>
          )
        }
        onEdit={edit.open}
        status={statusChange}
        visibility={{
          onToggle: visibilityChange.onToggle,
          isChanging: visibilityChange.isChanging,
        }}
        assign={{ onAssign: assignSelf.onAssign, isAssigning: assignSelf.isAssigning }}
        unassign={{
          onUnassign: unassignSelf.onUnassign,
          isUnassigning: unassignSelf.isUnassigning,
        }}
      />
      {/*
        ダイアログは、チケットを一度読み込めてから置き、そのあとは取り除かない。
        チケットのデータがなくなった（ユーザーが替わって消えたなど）ときは、取り除かずに閉じる（上の edit.close）
        （開いたまま取り除くと、ダイアログの中にフォーカスを閉じ込める仕組みが外れずに残るおそれがあるため）。
        入れておく内容は、開いたときに使うだけ
      */}
      {hasLoaded && (
        <TicketEditDialog
          open={edit.isOpen}
          openCount={edit.openCount}
          initialValues={{ title: data?.title ?? '', detail: data?.detail ?? '' }}
          onClose={edit.close}
          onSubmit={edit.submit}
          isSubmitting={edit.isSaving}
          finalFocusEl={edit.finalFocusEl}
        />
      )}
      {/* 編集のダイアログと同じく、チケットを一度読み込めてから置き、そのあとは取り除かない */}
      {hasLoaded && (
        <TicketConfirmDialog
          open={visibilityChange.isConfirmOpen}
          title="チケットを公開しますか？"
          description="公開にすると、すべての社員がこのチケットを見られるようになります。"
          confirmLabel="公開にする"
          onClose={visibilityChange.closeConfirm}
          onConfirm={visibilityChange.confirm}
          finalFocusEl={visibilityChange.finalFocusEl}
        />
      )}
      {hasLoaded && (
        <TicketConfirmDialog
          open={unassignSelf.isConfirmOpen}
          title="担当を解除しますか？"
          description="解除すると、ステータスは「新規質問」に戻り、ほかのサポート担当が担当者になれるようになります。"
          confirmLabel="解除する"
          confirmColorPalette="red"
          onClose={unassignSelf.closeConfirm}
          onConfirm={unassignSelf.confirm}
          finalFocusEl={unassignSelf.finalFocusEl}
        />
      )}
    </>
  )
}

export const TicketDetailContainer = () => {
  const { ticketId } = useParams()
  // チケットごとに作り直す（別のチケットに移ったとき、入力中の質疑応答や送信中の状態を持ち越さないため）
  return <TicketDetailView key={ticketId} ticketId={ticketId} />
}
