import { Box, Button, Heading, HStack, Spinner, Stack, Text } from '@chakra-ui/react'
import { useId } from 'react'

import type { TicketHistoryItem } from '../../../api/tickets'
import { formatQuestionDateTime } from '../ticketDisplay'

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
}

const HistoryBody = ({ state, histories, onRetry, isRetrying, errorCount }: Props) => {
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
      {histories.map((history) => (
        <Box as="li" key={history.id} borderWidth="1px" rounded="md" p="4">
          <HStack gap="3" mb="2" fontSize="sm" wrap="wrap">
            <Text fontWeight="semibold">{history.actor_name ?? SYSTEM_ACTOR_LABEL}</Text>
            <Text asChild color="fg.muted">
              <time dateTime={history.created_at}>
                {formatQuestionDateTime(history.created_at)}
              </time>
            </Text>
          </HStack>
          {/* 文字のまま表示し、改行もそのまま残す（HTML として扱わない） */}
          <Text whiteSpace="pre-wrap" wordBreak="break-word">
            {history.content}
          </Text>
        </Box>
      ))}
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
