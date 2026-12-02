import {
  Badge,
  Box,
  Breadcrumb,
  Button,
  Grid,
  Heading,
  HStack,
  Link,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router'

import type { TicketDetail } from '../../../api/tickets'
import { formatQuestionDateTime, publicLabel, UNASSIGNED_LABEL } from '../ticketDisplay'
import { TicketStatusPanel, type StatusChangeProps } from './TicketStatusPanel'

export const TICKET_NOT_FOUND_MESSAGE = 'チケットが見つかりません'
export const TICKET_DETAIL_LOADING_MESSAGE = '読み込み中'
export const TICKET_DETAIL_ERROR_MESSAGE = 'チケットを読み込めませんでした'

const TITLE_LABEL_ID = 'ticket-detail-title-label'
/** 要件の見出しと「編集」ボタン（編集のダイアログを閉じたあとに、フォーカスを戻す先） */
export const TICKET_TITLE_HEADING_ID = 'ticket-detail-title'
export const TICKET_EDIT_BUTTON_ID = 'ticket-detail-edit'
/** 「見つかりません」・エラーの知らせ（編集できなくなって閉じたあとに、フォーカスを移す先） */
export const TICKET_DETAIL_MESSAGE_ID = 'ticket-detail-message'
/** 画面の見出し「チケット詳細」（いつも画面にある。フォーカスを戻す先が、ほかにないとき） */
export const TICKET_PAGE_HEADING_ID = 'ticket-detail-page-heading'

type Props = {
  /**
   * loading：読み込み中、notFound：見つからない（ID の形が正しくない・存在しない・見る権限がない）、
   * error：読み込めなかった、success：読み込めた
   */
  state: 'loading' | 'notFound' | 'error' | 'success'
  ticket?: TicketDetail
  onRetry: () => void
  isRetrying: boolean
  /** 読み込みに失敗した回数。失敗のたびにエラーの表示を作り直し、読み上げソフトに読み直させる */
  errorCount: number
  /** チケットの内容の下に表示するもの（質疑応答・対応履歴）。読み込めたときだけ表示する */
  afterContent?: ReactNode
  /** 「編集」ボタンを押したとき。チケットを変えられる（can_edit）ときだけボタンを出す */
  onEdit?: () => void
  /** ステータスの変更（ステータスの枠で、移れる先のボタンを押したとき） */
  status?: StatusChangeProps
}

/** 項目名と値の 1 組 */
const Item = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <Text as="dt" color="fg.muted" fontSize="sm">
      {label}
    </Text>
    <Box as="dd" fontSize="sm">
      {children}
    </Box>
  </>
)

const TicketContent = ({ ticket, onEdit }: { ticket: TicketDetail; onEdit?: () => void }) => (
  <Stack gap="6" bg="white" borderWidth="1px" rounded="md" p="6">
    <HStack align="start" justify="space-between" gap="4">
      <Stack gap="1" minW="0">
        <Text id={TITLE_LABEL_ID} color="fg.muted" fontSize="sm">
          要件
        </Text>
        {/* 見出しで移動したときも、何の項目か分かるように、「要件」を説明として結び付ける */}
        {/* tabIndex={-1}：編集できなくなってダイアログを閉じたとき、ここにフォーカスを戻せるように */}
        <Heading
          as="h2"
          id={TICKET_TITLE_HEADING_ID}
          tabIndex={-1}
          size="xl"
          wordBreak="break-word"
          aria-describedby={TITLE_LABEL_ID}
        >
          {ticket.title}
        </Heading>
      </Stack>
      {/* 変えられるか（起票した本人で、解決済み・クローズでない）は BE が決める。BE でも必ず確かめる */}
      {ticket.can_edit && onEdit !== undefined && (
        // 読み上げでは、何を編集するのか分かる名前にする（音声で操作する人のため、見えている「編集」から始める）
        <Button
          id={TICKET_EDIT_BUTTON_ID}
          size="sm"
          variant="outline"
          flexShrink={0}
          onClick={onEdit}
          aria-label="編集（要件と詳細）"
        >
          編集
        </Button>
      )}
    </HStack>
    <Grid as="dl" templateColumns="max-content 1fr" columnGap="8" rowGap="3" alignItems="center">
      <Item label="質問日">{formatQuestionDateTime(ticket.created_at)}</Item>
      <Item label="公開設定">
        <Badge colorPalette={ticket.is_public ? 'gray' : 'red'} variant="subtle">
          {publicLabel(ticket.is_public)}
        </Badge>
      </Item>
      {/* ステータスは、下の「ステータス」の枠に表示する */}
      <Item label="質問者">{ticket.requester_name}</Item>
      <Item label="担当者">
        <Text as="span" color={ticket.assignee_name ? undefined : 'fg.muted'}>
          {ticket.assignee_name ?? UNASSIGNED_LABEL}
        </Text>
      </Item>
    </Grid>
    <Stack gap="2">
      <Heading as="h3" size="sm">
        詳細
      </Heading>
      {/* 文字のまま表示し、改行もそのまま残す（HTML として扱わない） */}
      <Text whiteSpace="pre-wrap" wordBreak="break-word" bg="gray.50" rounded="md" p="4">
        {ticket.detail}
      </Text>
    </Stack>
  </Stack>
)

const TicketDetailBody = ({
  state,
  ticket,
  onRetry,
  isRetrying,
  errorCount,
  afterContent,
  onEdit,
  status,
}: Props) => {
  if (state === 'loading') {
    return (
      // 見た目だけの表示。読み上げは下の role="status" で行う（2 回読まれないように隠す）
      <Stack direction="row" align="center" gap="3" aria-hidden="true">
        <Spinner size="sm" />
        <Text>{TICKET_DETAIL_LOADING_MESSAGE}</Text>
      </Stack>
    )
  }
  if (state === 'notFound') {
    return (
      <Stack align="start" gap="3">
        <Text id={TICKET_DETAIL_MESSAGE_ID} tabIndex={-1} role="alert" color="red.700">
          {TICKET_NOT_FOUND_MESSAGE}
        </Text>
        <Link asChild color="teal.700" textDecoration="underline">
          <RouterLink to="/tickets">チケット一覧に戻る</RouterLink>
        </Link>
      </Stack>
    )
  }
  if (state === 'error' || ticket === undefined) {
    // 前に読み込めた内容は出さない（古いデータを、今の内容のように見せないため）
    return (
      <Stack align="start" gap="3">
        <Text
          key={errorCount}
          id={TICKET_DETAIL_MESSAGE_ID}
          tabIndex={-1}
          role="alert"
          color="red.700"
        >
          {TICKET_DETAIL_ERROR_MESSAGE}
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
          再読み込み
        </Button>
      </Stack>
    )
  }
  return (
    <Stack gap="6">
      <TicketContent ticket={ticket} onEdit={onEdit} />
      {/* チケットの内容と質疑応答の間に、ステータスの枠を置く */}
      <TicketStatusPanel ticket={ticket} status={status} />
      {afterContent}
    </Stack>
  )
}

/**
 * 読み込み中であることを、読み上げソフトに知らせる場所。
 * 最初は空で置き、画面に出たあとで中身を入れる（画面を開いた直後の「読み込み中」も読み上げられるように）。
 */
const LoadingAnnouncer = ({ isLoading }: { isLoading: boolean }) => {
  const [isMounted, setIsMounted] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsMounted(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <Box role="status" srOnly>
      {isMounted && isLoading ? TICKET_DETAIL_LOADING_MESSAGE : ''}
    </Box>
  )
}

/** チケット詳細の画面 */
export const TicketDetailPage = (props: Props) => (
  <>
    <Box bg="white" borderBottomWidth="1px" px="8" py="6">
      <Breadcrumb.Root mb="2" size="sm">
        <Breadcrumb.List>
          <Breadcrumb.Item>
            <Breadcrumb.Link asChild>
              <RouterLink to="/tickets">チケット一覧</RouterLink>
            </Breadcrumb.Link>
          </Breadcrumb.Item>
        </Breadcrumb.List>
      </Breadcrumb.Root>
      <Heading as="h1" size="2xl" id={TICKET_PAGE_HEADING_ID} tabIndex={-1}>
        チケット詳細
      </Heading>
    </Box>
    <Box px="8" py="6">
      <LoadingAnnouncer isLoading={props.state === 'loading'} />
      <TicketDetailBody {...props} />
    </Box>
  </>
)
