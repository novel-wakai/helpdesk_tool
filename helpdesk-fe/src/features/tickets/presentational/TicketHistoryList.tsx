import { Box, Button, Heading, HStack, Spinner, Stack, Text } from '@chakra-ui/react'
import { useId, type ReactNode } from 'react'

import type { TicketHistoryItem } from '../../../api/tickets'
import { formatQuestionDateTime, replyButtonId } from '../ticketDisplay'
import { TicketReplyForm, type ReplyFormProps } from './TicketReplyForm'

export const TICKET_HISTORY_EMPTY_MESSAGE = '対応履歴はまだありません'
export const TICKET_HISTORY_LOADING_MESSAGE = '対応履歴を読み込み中'
export const TICKET_HISTORY_ERROR_MESSAGE = '対応履歴を読み込めませんでした'
/** 対応者がいない（システムが残した）履歴の対応者の表示 */
export const SYSTEM_ACTOR_LABEL = 'システム'

type Props = {
  state: 'loading' | 'error' | 'success'
  histories: TicketHistoryItem[]
  onRetry: () => void
  isRetrying: boolean
  /** 読み込みに失敗した回数。失敗のたびにエラーの表示を作り直し、読み上げソフトに読み直させる */
  errorCount: number
  /** 返信（質疑応答にだけ返信できる。返信は 1 段だけ） */
  reply: ReplyState
}

/** 返信の入力欄の状態と操作 */
export type ReplyState = Omit<ReplyFormProps, 'targetName'> & {
  /** 入力欄を開いている、返信先の質疑応答（元のコメント）の ID。開いていなければ null */
  targetId: number | null
  /** 「返信」ボタンを押した。rootId は返信先（元のコメント）、openerId は押したボタンの履歴 */
  onOpen: (rootId: number, openerId: number) => void
}

const actorName = (history: TicketHistoryItem) => history.actor_name ?? SYSTEM_ACTOR_LABEL

/**
 * 元のコメントと、その返信のまとまりに分ける。並びは BE が返した順（新しい順）のまま。
 * 返信先が一覧にない返信（ふつうは起きない）は、元のコメントと同じように並べる
 */
const groupThreads = (histories: TicketHistoryItem[]) => {
  const ids = new Set(histories.map((history) => history.id))
  const replies = new Map<number, TicketHistoryItem[]>()
  const roots: TicketHistoryItem[] = []
  for (const history of histories) {
    if (history.parent_id !== null && ids.has(history.parent_id)) {
      replies.set(history.parent_id, [...(replies.get(history.parent_id) ?? []), history])
    } else {
      roots.push(history)
    }
  }
  return roots.map((root) => ({ root, replies: replies.get(root.id) ?? [] }))
}

/** 履歴の 1 件（対応者・対応日時・内容と、質疑応答なら「返信」ボタン） */
const HistoryEntry = ({
  history,
  onReply,
  children,
}: {
  history: TicketHistoryItem
  /** 質疑応答のときだけ渡す */
  onReply?: () => void
  children?: ReactNode
}) => (
  <>
    <HStack gap="3" mb="2" fontSize="sm" wrap="wrap">
      <Text fontWeight="semibold">{actorName(history)}</Text>
      <Text asChild color="fg.muted">
        <time dateTime={history.created_at}>{formatQuestionDateTime(history.created_at)}</time>
      </Text>
    </HStack>
    {/* 文字のまま表示し、改行もそのまま残す（HTML として扱わない） */}
    <Text whiteSpace="pre-wrap" wordBreak="break-word">
      {history.content}
    </Text>
    {onReply !== undefined && (
      <HStack justify="end" mt="2">
        {/*
          読み上げでは、どのコメントへの返信か分かる名前にする（見えている「返信」から始める。
          同じ人のコメントが並んでも見分けられるよう、日時も入れる）
        */}
        <Button
          id={replyButtonId(history.id)}
          size="xs"
          variant="ghost"
          onClick={onReply}
          aria-label={`返信（${actorName(history)}・${formatQuestionDateTime(history.created_at)} のコメントへ）`}
        >
          返信
        </Button>
      </HStack>
    )}
    {children}
  </>
)

const HistoryBody = ({ state, histories, onRetry, isRetrying, errorCount, reply }: Props) => {
  if (state === 'loading') {
    return (
      <HStack gap="3" role="status">
        <Spinner size="sm" aria-hidden="true" />
        <Text>{TICKET_HISTORY_LOADING_MESSAGE}</Text>
      </HStack>
    )
  }
  if (state === 'error') {
    // 前に読み込めた内容は出さない（古い履歴を、今の内容のように見せないため）
    return (
      <Stack align="start" gap="3">
        <Text key={errorCount} role="alert" color="red.700">
          {TICKET_HISTORY_ERROR_MESSAGE}
        </Text>
        {/* 読み直しの間もボタンを押せなくはしない（disabled にすると、キーボードのフォーカスが外れるため） */}
        <Button
          size="sm"
          variant="outline"
          onClick={isRetrying ? undefined : onRetry}
          aria-disabled={isRetrying}
          aria-busy={isRetrying}
        >
          {isRetrying && <Spinner size="xs" aria-hidden="true" />}
          対応履歴を再読み込み
        </Button>
      </Stack>
    )
  }
  if (histories.length === 0) {
    return <Text color="fg.muted">{TICKET_HISTORY_EMPTY_MESSAGE}</Text>
  }
  return (
    // BE が返した順（新しい順。新しいものを上に表示する）。
    // 番号を消すと、Safari の読み上げでリストと分からなくなるため、role="list" を明示する
    <Stack as="ol" role="list" gap="3" listStyleType="none">
      {groupThreads(histories).map(({ root, replies }) => {
        // 返信できるのは、返信でない質疑応答だけ（システムの記録・チケットの変更には返信できない）
        const canReply = root.kind === 'comment' && root.parent_id === null
        return (
          <Box as="li" key={root.id} borderWidth="1px" rounded="md" p="4">
            <HistoryEntry
              history={root}
              onReply={canReply ? () => reply.onOpen(root.id, root.id) : undefined}
            >
              {canReply && reply.targetId === root.id && (
                <Box mt="3">
                  <TicketReplyForm
                    content={reply.content}
                    onChange={reply.onChange}
                    onSubmit={reply.onSubmit}
                    onCancel={reply.onCancel}
                    isSubmitting={reply.isSubmitting}
                    targetName={actorName(root)}
                    shouldFocus={reply.shouldFocus}
                    onFocused={reply.onFocused}
                  />
                </Box>
              )}
              {replies.length > 0 && (
                // 返信も BE が返した順（新しい順）。返信への返信は、同じまとまりに加える
                <Stack
                  as="ol"
                  role="list"
                  aria-label={`${actorName(root)} のコメントへの返信`}
                  gap="3"
                  listStyleType="none"
                  mt="3"
                  ms="6"
                  ps="4"
                  borderStartWidth="2px"
                >
                  {replies.map((item) => (
                    <Box as="li" key={item.id}>
                      <HistoryEntry history={item} onReply={() => reply.onOpen(root.id, item.id)} />
                    </Box>
                  ))}
                </Stack>
              )}
            </HistoryEntry>
          </Box>
        )
      })}
    </Stack>
  )
}

/** 対応履歴（チケットで起きたこと。対応日時・対応者・対応内容） */
export const TicketHistoryList = (props: Props) => {
  const headingId = useId()
  return (
    <Stack
      as="section"
      aria-labelledby={headingId}
      gap="3"
      bg="white"
      borderWidth="1px"
      rounded="md"
      p="6"
    >
      <Heading as="h3" size="sm" id={headingId}>
        対応履歴
      </Heading>
      <HistoryBody {...props} />
    </Stack>
  )
}
