import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Response, status
from pydantic import BeforeValidator
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.database import get_db
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.user import User
from app.schemas.ticket import (
    TicketAssigneeChangeRequest,
    TicketCommentRequest,
    TicketCreateRequest,
    TicketDetail,
    TicketHistoryItem,
    TicketHistoryListResponse,
    TicketListItem,
    TicketListResponse,
    TicketStatusChangeRequest,
    TicketUpdateRequest,
    TicketVisibilityChangeRequest,
)
from app.services.ticket import (
    AssigneeConflictError,
    ReplyTargetError,
    StatusChangeForbiddenError,
    StatusTransitionError,
    TicketLockedError,
    UnassignConflictError,
    add_comment,
    allowed_statuses,
    assign_self,
    can_assign_self,
    can_change_visibility,
    can_create_ticket,
    can_edit_ticket,
    can_unassign_self,
    change_status,
    change_visibility,
    create_ticket,
    get_visible_ticket,
    is_ticket_requester,
    list_ticket_histories,
    list_visible_tickets,
    unassign_self,
    update_ticket,
)

CREATE_FORBIDDEN_MESSAGE = "チケットを登録する権限がありません"
TICKET_NOT_FOUND_MESSAGE = "チケットが見つかりません"
EDIT_FORBIDDEN_MESSAGE = "チケットを変更する権限がありません"
EDIT_LOCKED_MESSAGE = "解決済み・クローズのチケットは変更できません"
REPLY_TARGET_INVALID_MESSAGE = "返信先の質疑応答が見つかりません"
STATUS_FORBIDDEN_MESSAGE = "ステータスを変更する権限がありません"
STATUS_TRANSITION_MESSAGE = "今のステータスからは、そのステータスに変更できません"
VISIBILITY_FORBIDDEN_MESSAGE = "公開設定を変更する権限がありません"
ASSIGN_FORBIDDEN_MESSAGE = "担当者になる権限がありません"
ASSIGN_OTHERS_FORBIDDEN_MESSAGE = "自分以外を担当者にする権限がありません"
ASSIGN_CONFLICT_MESSAGE = "すでに担当者が決まっています"
UNASSIGN_FORBIDDEN_MESSAGE = "担当を解除する権限がありません"
UNASSIGN_CONFLICT_MESSAGE = "担当を解除できません。担当者かステータスが変わっています"
# チケットの ID（DB の INT）として取りうる範囲。範囲外は 422 にする
TICKET_ID_MAX = 2**31 - 1
# ID は数字だけ（先頭の 0・符号・空白・小数点などは受け付けない）。
# 1 件のチケットを開く URL を 1 つにするため
TICKET_ID_PATTERN = re.compile(r"[1-9][0-9]{0,9}")


def require_digits(value: object) -> object:
    if not isinstance(value, str) or TICKET_ID_PATTERN.fullmatch(value) is None:
        raise ValueError("チケットの ID は数字で指定してください")
    return value


TicketId = Annotated[int, BeforeValidator(require_digits), Path(ge=1, le=TICKET_ID_MAX)]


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


def detail_for(user: User, ticket: Ticket) -> TicketDetail:
    """ユーザーから見たチケット詳細（変えられるか・変えられるステータスを含む）。"""
    return TicketDetail.from_ticket(
        ticket,
        can_edit=can_edit_ticket(user, ticket),
        allowed_statuses=allowed_statuses(user, ticket),
        can_change_visibility=can_change_visibility(user, ticket),
        can_assign_self=can_assign_self(user, ticket),
        can_unassign_self=can_unassign_self(user, ticket),
    )


def get_visible_ticket_or_404(db: Session, user: User, ticket_id: int) -> Ticket:
    """ユーザーが見てよいチケットを返す。

    存在しないときも、見る権限がないときも、同じ 404 にする（チケットがあることを知らせない）。
    """
    ticket = get_visible_ticket(db, user, ticket_id)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=TICKET_NOT_FOUND_MESSAGE)
    return ticket


@router.get("/{ticket_id}", response_model=TicketDetail)
def get_ticket(
    ticket_id: TicketId,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketDetail:
    """チケットを 1 件返す。ログインが必要。

    見てよい範囲は一覧と同じ。存在しないチケットと、見る権限がないチケットは、
    どちらも同じ 404 にする（他人の非公開チケットがあることを知らせない）。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    return detail_for(current_user, ticket)


@router.patch("/{ticket_id}", response_model=TicketDetail)
def update_ticket_text(
    ticket_id: TicketId,
    body: TicketUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketDetail:
    """チケットの要件・詳細を変える。ログインが必要で、変えられるのは起票した本人だけ。

    - 見られないチケットは 404（チケットがあることを知らせない）
    - 見られるが起票者でないときは 403（サポート担当・管理者も変えられない）
    - 解決済み・クローズのチケットは 409（状態によって断る）
    変えた項目を対応履歴に残し、詳細と同じ形で返す。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    if not is_ticket_requester(current_user, ticket):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=EDIT_FORBIDDEN_MESSAGE)
    try:
        updated = update_ticket(db, current_user, ticket.id, title=body.title, detail=body.detail)
    except TicketLockedError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=EDIT_LOCKED_MESSAGE
        ) from None
    return detail_for(current_user, updated)


@router.get("/{ticket_id}/histories", response_model=TicketHistoryListResponse)
def get_ticket_histories(
    ticket_id: TicketId,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketHistoryListResponse:
    """チケットの対応履歴を、対応日時の新しい順に返す。ログインが必要。

    見てよい範囲はチケット詳細と同じ（見られないチケットは 404）。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    histories = list_ticket_histories(db, ticket)
    return TicketHistoryListResponse(
        items=[TicketHistoryItem.from_history(history) for history in histories]
    )


@router.post(
    "/{ticket_id}/comments",
    response_model=TicketHistoryItem,
    status_code=status.HTTP_201_CREATED,
)
def post_ticket_comment(
    ticket_id: TicketId,
    body: TicketCommentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketHistoryItem:
    """質疑応答（質問・返信）を送り、対応履歴に残す。ログインが必要。

    チケットを見られる人は、誰でも送れる（社員は、他人の公開チケットにも送れる。業務の決まり）。
    見られないチケットは 404 にする（チケットがあることを知らせない）。
    parent_id を付けると、その質疑応答への返信にする。返信先が、このチケットの、返信でない質疑応答で
    なければ 422（ほかのチケットの履歴があるかどうかは、応答から分からないよう、どれも同じ応答）。
    残した対応履歴の 1 件を返す。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    try:
        history = add_comment(
            db, current_user, ticket, content=body.content, parent_id=body.parent_id
        )
    except ReplyTargetError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=REPLY_TARGET_INVALID_MESSAGE,
        ) from None
    return TicketHistoryItem.from_history(history)


@router.patch("/{ticket_id}/status", response_model=TicketDetail)
def change_ticket_status(
    ticket_id: TicketId,
    body: TicketStatusChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketDetail:
    """チケットのステータスを変える。ログインが必要で、変えられるのは担当者と管理者だけ。

    - 見られないチケットは 404（チケットがあることを知らせない）
    - 見られるが、担当者でも管理者でもないときは 403
    - 今のステータスから移れない先（同じステータスを含む）は 409
    変えたことを対応履歴に残し（対応者は変えた人）、詳細と同じ形で返す。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    # 変えてよい人か（403）と遷移（409）は、change_status が行をロックしてから、この順で確かめる
    # （担当者が、確かめてから変えるまでの間に替わっても、決まりに合わない変更をしないため）
    try:
        changed = change_status(db, current_user, ticket.id, status=body.status)
    except StatusChangeForbiddenError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=STATUS_FORBIDDEN_MESSAGE
        ) from None
    except StatusTransitionError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=STATUS_TRANSITION_MESSAGE
        ) from None
    return detail_for(current_user, changed)


@router.patch("/{ticket_id}/visibility", response_model=TicketDetail)
def change_ticket_visibility(
    ticket_id: TicketId,
    body: TicketVisibilityChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketDetail:
    """チケットの公開設定を変える。ログインが必要で、変えられるのは起票者・サポート担当・管理者。

    - 見られないチケットは 404（チケットがあることを知らせない）
    - 見られるが変えられない人（他人の公開チケットを見ている社員）は 403
    - どのステータスでも変えられる
    - すでに同じ値なら、何も変えずに 200（履歴も残さない）
    変えたことを対応履歴に残し（対応者は変えた人）、詳細と同じ形で返す。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    if not can_change_visibility(current_user, ticket):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=VISIBILITY_FORBIDDEN_MESSAGE
        )
    changed = change_visibility(db, current_user, ticket.id, is_public=body.is_public)
    return detail_for(current_user, changed)


@router.patch("/{ticket_id}/assignee", response_model=TicketDetail)
def change_ticket_assignee(
    ticket_id: TicketId,
    body: TicketAssigneeChangeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TicketDetail:
    """担当者を決める・外す。ログインが必要で、今はサポート担当だけが使える。

    assignee_id が自分の ID のとき（担当者になる）：
    - 見られないチケットは 404（チケットがあることを知らせない）
    - サポート担当でないときは 403。自分以外の ID を送ったときも 403
    - 担当者のいない「新規質問」でないとき（ほかの人が先に担当者になったなど）は 409
    担当者を自分にし、ステータスを「担当者割り当て済み」にして、対応履歴に「担当者 XX を担当に
    割り当てました」（対応者はシステム）と残す。

    assignee_id が null のとき（担当解除）：
    - 見られないチケットは 404。サポート担当でないときは 403（管理者も解除できない）
    - 自分が担当者でない、または担当者割り当て済み・対応中でないときは 409
    担当者を外し、ステータスを「新規質問」に戻して、対応履歴に「担当者 XX の担当を解除しました」
    （対応者はシステム）と残す。

    どちらも、詳細と同じ形で返す。
    """
    ticket = get_visible_ticket_or_404(db, current_user, ticket_id)
    if body.assignee_id is None:
        return _unassign(db, current_user, ticket)
    if current_user.role != UserRole.SUPPORT:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=ASSIGN_FORBIDDEN_MESSAGE)
    if body.assignee_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=ASSIGN_OTHERS_FORBIDDEN_MESSAGE
        )
    # 担当者のいない「新規質問」かは、assign_self が行をロックしてから確かめる
    try:
        assigned = assign_self(db, current_user, ticket.id)
    except AssigneeConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=ASSIGN_CONFLICT_MESSAGE
        ) from None
    return detail_for(current_user, assigned)


def _unassign(db: Session, current_user: User, ticket: Ticket) -> TicketDetail:
    """担当解除（change_ticket_assignee で、assignee_id が null のとき）。"""
    if current_user.role != UserRole.SUPPORT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=UNASSIGN_FORBIDDEN_MESSAGE
        )
    # 自分が担当者か・解除できるステータスかは、unassign_self が行をロックしてから確かめる
    try:
        unassigned = unassign_self(db, current_user, ticket.id)
    except UnassignConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=UNASSIGN_CONFLICT_MESSAGE
        ) from None
    return detail_for(current_user, unassigned)
