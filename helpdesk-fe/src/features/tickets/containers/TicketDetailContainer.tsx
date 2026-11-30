import { useParams } from 'react-router'

import { TicketDetailPage } from '../presentational/TicketDetailPage'
import { isValidTicketId } from '../ticketDisplay'

export const TicketDetailContainer = () => {
  const { ticketId } = useParams()
  return <TicketDetailPage isValidId={isValidTicketId(ticketId)} />
}
