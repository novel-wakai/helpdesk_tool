import {
  Badge,
  Box,
  Breadcrumb,
  Button,
  Grid,
  Group,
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
/** 公開設定の切り替えの「公開」（公開にする確認を閉じたあとに、フォーカスを戻す先）と「非公開」 */
export const TICKET_VISIBILITY_PUBLIC_BUTTON_ID = 'ticket-detail-visibility-public'
export const TICKET_VISIBILITY_PRIVATE_BUTTON_ID = 'ticket-detail-visibility-private'

/** 「担当者になる」ボタンと、担当者の名前（担当者になったあとに、フォーカスを移す先） */
export const TICKET_ASSIGN_BUTTON_ID = 'ticket-detail-assign'
export const TICKET_ASSIGNEE_ID = 'ticket-detail-assignee'
/** 「担当解除」ボタン（解除の確認を閉じたあとに、フォーカスを戻す先） */
export const TICKET_UNASSIGN_BUTTON_ID = 'ticket-detail-unassign'

export type UnassignProps = {
  /** 「担当解除」を押したとき（確認を出す） */
  onUnassign: () => void
  /** 解除している最中か。その間は、ボタンを押せない */
  isUnassigning: boolean
}

export type AssignProps = {
  /** 「担当者になる」を押したとき */
  onAssign: () => void
  /** 担当者になろうとしている最中か。その間は、ボタンを押せない */
  isAssigning: boolean
}

export type VisibilityChangeProps = {
  /** ボタンを押したとき。変えたあとの値（公開にするなら true）を渡す */
  onToggle: (nextIsPublic: boolean) => void
  /** 変えている最中か。その間は、ボタンを押せない */
  isChanging: boolean
}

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
  /** 公開設定の変更。変えられる（can_change_visibility）ときだけボタンを出す */
  visibility?: VisibilityChangeProps
  /** 担当者になる。なれる（can_assign_self）ときだけボタンを出す */
  assign?: AssignProps
  /** 担当解除。できる（can_unassign_self）ときだけボタンを出す */
  unassign?: UnassignProps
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

const VISIBILITY_DESCRIPTION_ID = 'ticket-detail-visibility-description'

/** 公開設定ごとの、見られる人の説明 */
const visibilityDescription = (isPublic: boolean) =>
  isPublic ? 'すべての社員が見られます' : '起票者・サポート担当・管理者だけが見られます'

/**
 * 公開設定の表示と切り替え。
 * 変えられる人（起票した本人・サポート担当・管理者）には、「公開」「非公開」の 2 つを並べた切り替えを出し、
 * 今の設定を塗りつぶしの色にする。もう一方を押すと、その設定に変える。
 * 変えられない人には、今の設定だけを表示する。どちらも、下に見られる人の説明を出す
 */
const VisibilitySetting = ({
  ticket,
  visibility,
}: {
  ticket: TicketDetail
  visibility?: VisibilityChangeProps
}) => (
  <Stack gap="1" align="start">
    {/* 変えられるか（起票した本人・サポート担当・管理者）は BE が決める。BE でも必ず確かめる */}
    {ticket.can_change_visibility && visibility !== undefined ? (
      <Group
        attached
        role="group"
        aria-label="公開設定"
        aria-describedby={VISIBILITY_DESCRIPTION_ID}
      >
        {([true, false] as const).map((isPublic) => {
          const label = publicLabel(isPublic)
          const isCurrent = isPublic === ticket.is_public
          // 押せない（今の設定・変えている最中）ときも、disabled にはしない。
          // disabled にすると、押したボタンがそのまま今の設定になったときに、フォーカスが外れるため。
          // 押せないことは aria-disabled で知らせ、押しても何もしない
          const isClickable = !isCurrent && !visibility.isChanging
          return (
            <Button
              key={label}
              id={
                isPublic ? TICKET_VISIBILITY_PUBLIC_BUTTON_ID : TICKET_VISIBILITY_PRIVATE_BUTTON_ID
              }
              size="sm"
              minW="20"
              variant={isCurrent ? 'solid' : 'outline'}
              // 今の設定の色は、公開は teal、非公開は red（ほかの画面の「非公開」の色に合わせる）
              colorPalette={isCurrent ? (isPublic ? 'teal' : 'red') : 'gray'}
              fontWeight={isCurrent ? 'bold' : 'normal'}
              // 押せない（data-disabled）ときも薄くしない（今の設定が見づらくならないように。
              // Chakra は data-disabled のボタンを薄く表示するため、ここで打ち消す）
              opacity={1}
              cursor={isClickable ? 'pointer' : 'default'}
              onClick={isClickable ? () => visibility.onToggle(isPublic) : undefined}
              aria-disabled={!isClickable}
              // 押せないときは、マウスを乗せても色を変えない（data-disabled は見た目だけに効く）
              data-disabled={isClickable ? undefined : ''}
              aria-busy={!isCurrent && visibility.isChanging}
              // 今の設定であることを、読み上げでも分かるようにする
              aria-current={isCurrent ? 'true' : undefined}
              // 読み上げの名前は、見えている文字から始める。押せる方は、押すと何が起きるか分かる名前にする
              aria-label={isCurrent ? label : `${label}にする`}
              // 読み上げソフトによっては、まとまり（group）の説明を読まないため、ボタンにも説明を結び付ける
              aria-describedby={VISIBILITY_DESCRIPTION_ID}
            >
              {!isCurrent && visibility.isChanging && <Spinner size="xs" aria-hidden="true" />}
              {label}
            </Button>
          )
        })}
      </Group>
    ) : (
      <Badge colorPalette={ticket.is_public ? 'gray' : 'red'} variant="subtle">
        {publicLabel(ticket.is_public)}
      </Badge>
    )}
    <Text id={VISIBILITY_DESCRIPTION_ID} color="fg.muted" fontSize="xs">
      {visibilityDescription(ticket.is_public)}
    </Text>
  </Stack>
)

/** 担当者の表示（全員）と、「担当者になる」「担当解除」ボタン（できる人だけ） */
const AssigneeSetting = ({
  ticket,
  assign,
  unassign,
}: {
  ticket: TicketDetail
  assign?: AssignProps
  unassign?: UnassignProps
}) => (
  <HStack gap="3" wrap="wrap">
    {/* tabIndex={-1}：担当者になったあと（ボタンが消えたあと）、ここにフォーカスを移せるように */}
    <Text
      as="span"
      id={TICKET_ASSIGNEE_ID}
      tabIndex={-1}
      color={ticket.assignee_name ? undefined : 'fg.muted'}
    >
      {/* 担当者になったあと、ここにフォーカスを移したときに、何の名前か分かるように（見た目には出さない） */}
      <Box as="span" srOnly>
        担当者：
      </Box>
      {ticket.assignee_name ?? UNASSIGNED_LABEL}
    </Text>
    {/* なれるか（サポート担当で、担当者のいない「新規質問」）は BE が決める。BE でも必ず確かめる */}
    {ticket.can_assign_self && assign !== undefined && (
      // なろうとしている間も押せなくはしない（disabled にすると、キーボードのフォーカスが外れるため）
      <Button
        id={TICKET_ASSIGN_BUTTON_ID}
        size="xs"
        colorPalette="teal"
        onClick={assign.isAssigning ? undefined : assign.onAssign}
        aria-disabled={assign.isAssigning}
        aria-busy={assign.isAssigning}
      >
        {assign.isAssigning && <Spinner size="xs" aria-hidden="true" />}
        担当者になる
      </Button>
    )}
    {/* できるか（自分が担当者で、担当者割り当て済み・対応中）は BE が決める。BE でも必ず確かめる */}
    {ticket.can_unassign_self && unassign !== undefined && (
      // 解除している間も押せなくはしない（disabled にすると、キーボードのフォーカスが外れるため）
      <Button
        id={TICKET_UNASSIGN_BUTTON_ID}
        size="xs"
        variant="outline"
        onClick={unassign.isUnassigning ? undefined : unassign.onUnassign}
        aria-disabled={unassign.isUnassigning}
        aria-busy={unassign.isUnassigning}
      >
        {unassign.isUnassigning && <Spinner size="xs" aria-hidden="true" />}
        担当解除
      </Button>
    )}
  </HStack>
)

const TicketContent = ({
  ticket,
  onEdit,
  visibility,
  assign,
  unassign,
}: {
  ticket: TicketDetail
  onEdit?: () => void
  visibility?: VisibilityChangeProps
  assign?: AssignProps
  unassign?: UnassignProps
}) => (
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
        <VisibilitySetting ticket={ticket} visibility={visibility} />
      </Item>
      {/* ステータスは、下の「ステータス」の枠に表示する */}
      <Item label="質問者">{ticket.requester_name}</Item>
      <Item label="担当者">
        <AssigneeSetting ticket={ticket} assign={assign} unassign={unassign} />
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
  visibility,
  assign,
  unassign,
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
      <TicketContent
        ticket={ticket}
        onEdit={onEdit}
        visibility={visibility}
        assign={assign}
        unassign={unassign}
      />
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
