from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.schemas.ticket import TicketCreateRequest, TicketListItem, TicketListResponse
from app.services.ticket import can_create_ticket, create_ticket, list_visible_tickets

CREATE_FORBIDDEN_MESSAGE = "チケットを登録する権限がありません"


def no_store(response: Response) -> None:
    """チケットの情報を含む応答を、ブラウザや途中の経路に保存させない。"""
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(prefix="/tickets", tags=["tickets"], dependencies=[Depends(no_store)])


@router.get("", response_model=TicketListResponse)
def list_tickets(
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> TicketListResponse:
    """チケットの一覧を、質問日の新しい順に返す。ログインが必要。

    社員には、自分が起票したチケットと公開のチケットだけを返す（サポート担当・管理者にはすべて）。
    """
    tickets = list_visible_tickets(db, current_user)
    return TicketListResponse(items=[TicketListItem.from_ticket(ticket) for ticket in tickets])


def require_ticket_creator(current_user: User = Depends(get_current_user)) -> User:
    """チケットを作れるユーザー（社員）だけを通す。

    ほかのロールは 403 にする（一覧は見られるため、404 ではない）。

    入力の確認（422）より先に行う（作れない人に、入力の決まりを返さない）。
    """
    if not can_create_ticket(current_user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=CREATE_FORBIDDEN_MESSAGE)
    return current_user


@router.post("", response_model=TicketListItem, status_code=status.HTTP_201_CREATED)
def create_new_ticket(
    body: TicketCreateRequest,
    current_user: User = Depends(require_ticket_creator),
    db: Session = Depends(get_db),
) -> TicketListItem:
    """チケットを作る。ログインが必要で、作れるのは社員だけ。

    ステータスは「新規質問」、質問者はログイン中のユーザー、担当者はなしで作り、
    一覧の 1 行と同じ形で返す。
    """
    ticket = create_ticket(
        db, current_user, title=body.title, detail=body.detail, is_public=body.is_public
    )
    return TicketListItem.from_ticket(ticket)
