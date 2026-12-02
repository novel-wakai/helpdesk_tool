import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  Link,
  Spinner,
  Stack,
  Table,
  Text,
} from '@chakra-ui/react'
import { useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router'

import type { TicketListItem } from '../../../api/tickets'
import {
  formatQuestionDate,
  publicLabel,
  ticketDetailPath,
  ticketStatusColor,
  ticketStatusLabel,
  UNASSIGNED_LABEL,
} from '../ticketDisplay'

export const TICKET_LIST_LOADING_MESSAGE = '読み込み中'
export const TICKET_LIST_EMPTY_MESSAGE = 'チケットはありません'
export const TICKET_LIST_ERROR_MESSAGE = 'チケットを読み込めませんでした'

const HEADING_ID = 'ticket-list-heading'

type Props = {
  /** loading：読み込み中、error：読み込めなかった、success：読み込めた */
  state: 'loading' | 'error' | 'success'
  tickets: TicketListItem[]
  onRetry: () => void
  isRetrying: boolean
  /** 読み込みに失敗した回数。失敗のたびにエラーの表示を作り直し、読み上げソフトに読み直させる */
  errorCount: number
  /** 「新規チケット作成」ボタンを表示するか（社員だけ。BE でも社員以外は断る） */
  canCreate?: boolean
  onCreate?: () => void
}

const TicketTable = ({ tickets }: { tickets: TicketListItem[] }) => (
  // 狭い画面では、表だけを横にスクロールする（ページ全体をはみ出させない）
  <Table.ScrollArea bg="white" rounded="md" borderWidth="1px">
    <Table.Root size="sm" aria-labelledby={HEADING_ID}>
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeader>質問日</Table.ColumnHeader>
          <Table.ColumnHeader>タイトル</Table.ColumnHeader>
          <Table.ColumnHeader>公開状況</Table.ColumnHeader>
          <Table.ColumnHeader>ステータス</Table.ColumnHeader>
          <Table.ColumnHeader>質問者</Table.ColumnHeader>
          <Table.ColumnHeader>サポート担当者</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {tickets.map((ticket) => (
          <Table.Row key={ticket.id}>
            <Table.Cell whiteSpace="nowrap">{formatQuestionDate(ticket.created_at)}</Table.Cell>
            <Table.Cell wordBreak="break-word">
              {/* タイトルの文字だけを、詳細画面へのリンクにする（新しいタブで開くこともできる） */}
              <Link asChild fontWeight="medium" color="teal.700">
                <RouterLink to={ticketDetailPath(ticket.id)}>{ticket.title}</RouterLink>
              </Link>
            </Table.Cell>
            <Table.Cell whiteSpace="nowrap">
              <Badge colorPalette={ticket.is_public ? 'gray' : 'red'} variant="subtle">
                {publicLabel(ticket.is_public)}
              </Badge>
            </Table.Cell>
            <Table.Cell whiteSpace="nowrap">
              <Badge colorPalette={ticketStatusColor(ticket.status)} variant="subtle">
                {ticketStatusLabel(ticket.status)}
              </Badge>
            </Table.Cell>
            <Table.Cell>{ticket.requester_name}</Table.Cell>
            <Table.Cell color={ticket.assignee_name ? undefined : 'fg.muted'}>
              {ticket.assignee_name ?? UNASSIGNED_LABEL}
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  </Table.ScrollArea>
)

const TicketListBody = ({ state, tickets, onRetry, isRetrying, errorCount }: Props) => {
  if (state === 'loading') {
    return (
      // 見た目だけの表示。読み上げは下の role="status" で行う（2 回読まれないように隠す）
      <Stack direction="row" align="center" gap="3" aria-hidden="true">
        <Spinner size="sm" />
        <Text>{TICKET_LIST_LOADING_MESSAGE}</Text>
      </Stack>
    )
  }
  if (state === 'error') {
    // 前に読み込めた一覧は出さない（古いデータを、今の一覧のように見せないため）
    return (
      <Stack align="start" gap="3">
        <Text key={errorCount} role="alert" color="red.700">
          {TICKET_LIST_ERROR_MESSAGE}
        </Text>
        {/* 読み直しの間もボタンを押せなくはしない（disabled にすると、キーボードのフォーカスが外れるため）。
            その間に押しても、もう一度は送らない */}
        <Button
          size="sm"
          variant="outline"
          onClick={isRetrying ? undefined : onRetry}
          aria-disabled={isRetrying}
          aria-busy={isRetrying}
        >
          {isRetrying && <Spinner size="xs" aria-hidden="true" />}
          再読み込み
        </Button>
      </Stack>
    )
  }
  if (tickets.length === 0) {
    return <Text color="fg.muted">{TICKET_LIST_EMPTY_MESSAGE}</Text>
  }
  return <TicketTable tickets={tickets} />
}

/**
 * 読み込み中であることを、読み上げソフトに知らせる場所。
 * 読み上げソフトの多くは、あとから変わった中身だけを読み上げるため、最初は空で置き、
 * 画面に出たあとで中身を入れる（画面を開いた直後の「読み込み中」も読み上げられるように）。
 */
const LoadingAnnouncer = ({ isLoading }: { isLoading: boolean }) => {
  const [isMounted, setIsMounted] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsMounted(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <Box role="status" srOnly>
      {isMounted && isLoading ? TICKET_LIST_LOADING_MESSAGE : ''}
    </Box>
  )
}

/** チケット一覧の画面 */
export const TicketListPage = (props: Props) => (
  <>
    <Flex
      bg="white"
      borderBottomWidth="1px"
      px="8"
      py="6"
      align="center"
      justify="space-between"
      gap="4"
    >
      <Heading as="h1" size="2xl" id={HEADING_ID}>
        チケット一覧
      </Heading>
      {props.canCreate && (
        <Button colorPalette="teal" onClick={props.onCreate}>
          新規チケット作成
        </Button>
      )}
    </Flex>
    <Box px="8" py="6">
      <LoadingAnnouncer isLoading={props.state === 'loading'} />
      <TicketListBody {...props} />
    </Box>
  </>
)
