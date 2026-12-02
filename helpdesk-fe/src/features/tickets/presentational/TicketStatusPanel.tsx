import { Button, Heading, SimpleGrid, Spinner, Stack, Text } from '@chakra-ui/react'
import { useId } from 'react'

import type { TicketDetail, TicketStatus } from '../../../api/tickets'
import { TICKET_STATUS_ORDER, ticketStatusLabel } from '../ticketDisplay'

/** ステータスの変更 */
export type StatusChangeProps = {
  onChange: (status: TicketStatus) => void
  /** 変えている最中の先（変えていなければ null）。その間は、どのボタンも押せない */
  changingTo: TicketStatus | null
}

type Props = {
  ticket: TicketDetail
  /** 変える操作（渡さなければ、表示だけ） */
  status?: StatusChangeProps
}

/**
 * ステータスの枠。5 つのステータスを順に並べ、今のステータスをほかと違う色にする。
 * 変えられる人（担当者・管理者）には、移れる先（BE が決める allowed_statuses）だけを押せるようにし、
 * 押した時点で変える（確認は出さない）。変えられない人には、表示だけ（どれも押せない）
 */
export const TicketStatusPanel = ({ ticket, status }: Props) => {
  const headingId = useId()
  const allowed = new Set<string>(status !== undefined ? ticket.allowed_statuses : [])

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
        ステータス
      </Heading>
      {/* 広い画面では横に 5 つ並べ、狭い画面（スマホなど）では縦 1 列に並べる（横に詰めると読めないため） */}
      <SimpleGrid as="ol" listStyleType="none" role="list" columns={{ base: 1, md: 5 }} gap="2">
        {TICKET_STATUS_ORDER.map((value, index) => {
          const label = ticketStatusLabel(value)
          const step = `STEP ${index + 1}`
          const isCurrent = value === ticket.status
          const canChange = status !== undefined && allowed.has(value)
          const isBusy = status?.changingTo === value
          // 押せない（今のステータス・移れない先・変えている最中）ときも、disabled にはしない。
          // disabled にすると、押したボタンがそのまま今のステータスになったときに、フォーカスが外れるため。
          // 押せないことは aria-disabled で知らせ、押しても何もしない
          const isClickable = canChange && status?.changingTo === null
          return (
            <li key={value}>
              {/* 枠の幅いっぱいに 5 つを等分して並べる。1 段目に STEP の番号、2 段目にステータス */}
              <Button
                width="full"
                height="auto"
                py="2"
                flexDirection="column"
                gap="1"
                whiteSpace="normal"
                size="sm"
                variant={isCurrent ? 'solid' : 'outline'}
                colorPalette={isCurrent ? 'teal' : 'gray'}
                // 移れない先は、薄くして押せないことが分かるようにする（今のステータスは、そのままの色）
                opacity={isCurrent || canChange ? 1 : 0.6}
                cursor={isClickable ? 'pointer' : 'default'}
                onClick={isClickable ? () => status.onChange(value) : undefined}
                aria-disabled={!isClickable}
                // 押せないときは、マウスを乗せても色を変えない（押せそうに見えないように）。
                // data-disabled は見た目だけに効き、disabled と違ってフォーカスは外れない
                data-disabled={isClickable ? undefined : ''}
                aria-busy={isBusy}
                // 今のステータスであることを、読み上げでも分かるようにする
                aria-current={isCurrent ? 'step' : undefined}
                // 読み上げの名前は、見えている文字（STEP の番号とステータス）から始める。
                // 押せるボタンは、押すと何が起きるか分かる名前にする
                aria-label={canChange ? `${step} ${label}に変更` : `${step} ${label}`}
              >
                <Text as="span" fontSize="xs" fontWeight="normal" letterSpacing="wider">
                  {step}
                </Text>
                <Text as="span" fontWeight="semibold" textAlign="center" lineHeight="short">
                  {label}
                </Text>
                {isBusy && <Spinner size="xs" aria-hidden="true" />}
              </Button>
            </li>
          )
        })}
      </SimpleGrid>
    </Stack>
  )
}
