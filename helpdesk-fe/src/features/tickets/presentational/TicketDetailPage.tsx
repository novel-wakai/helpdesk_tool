import { Box, Breadcrumb, Heading, Text } from '@chakra-ui/react'
import { Link as RouterLink } from 'react-router'

export const TICKET_NOT_FOUND_MESSAGE = 'チケットが見つかりません'

type Props = {
  /** URL の ID が、チケットの ID として正しい形か */
  isValidId: boolean
}

/**
 * チケット詳細の画面（今は枠だけ。チケットの内容は、詳細の表示の作業で表示する）。
 * まだ API を呼ばないため、存在しないチケットや見る権限のないチケットの ID でも、同じ枠を表示する。
 */
export const TicketDetailPage = ({ isValidId }: Props) => (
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
      <Heading as="h1" size="2xl">
        チケット詳細
      </Heading>
    </Box>
    <Box px="8" py="6">
      {!isValidId && (
        <Text role="alert" color="red.700">
          {TICKET_NOT_FOUND_MESSAGE}
        </Text>
      )}
    </Box>
  </>
)
