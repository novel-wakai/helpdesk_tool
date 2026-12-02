from sqlalchemy import ColumnElement, or_, select, true
from sqlalchemy.orm import Session, joinedload

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.ticket_status import STATUS_TRANSITIONS, TICKET_STATUS_LABELS, TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User

# 非公開を含めて、すべてのチケットを見られるロール
ROLES_THAT_SEE_ALL_TICKETS = frozenset({UserRole.SUPPORT, UserRole.ADMIN})
# チケットを作れるロール（社員だけ。ロールが増えても、ここに足さない限り作れない）
ROLES_THAT_CAN_CREATE_TICKETS = frozenset({UserRole.EMPLOYEE})
# 要件・詳細を変えられないステータス
# （対応が終わったあとに質問の中身が変わると、やり取りとかみ合わないため）
STATUSES_LOCKED_FOR_EDIT = frozenset({TicketStatus.RESOLVED, TicketStatus.CLOSED})
# 担当を解除できるステータス（解決済み・クローズのあとは、担当者を外さない）
STATUSES_UNASSIGNABLE = frozenset({TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS})


def visible_ticket_condition(user: User) -> ColumnElement[bool]:
    """ユーザーが見てよいチケットの条件（SQL の WHERE）。

    - サポート担当・管理者：すべてのチケット
    - それ以外（社員）：自分が起票したチケットと、公開のチケット
      （他人の非公開チケットは、一覧にも出さない）
    ロールが増えたときに見えすぎないよう、すべてを見せるロールを列挙し、それ以外は社員と同じにする。
    """
    if user.role in ROLES_THAT_SEE_ALL_TICKETS:
        return true()
    return or_(Ticket.requester_id == user.id, Ticket.is_public.is_(True))


def list_visible_tickets(db: Session, user: User) -> list[Ticket]:
    """ユーザーが見てよいチケットを、質問日（作成日時）の新しい順に返す。

    同じ日時のチケットは、あとから作ったもの（ID の大きいもの）を先にする
    （並びを毎回同じにするため）。
    質問者と担当者は、まとめて読み込む（チケットごとに SQL を発行しない）。
    """
    statement = (
        select(Ticket)
        .where(visible_ticket_condition(user))
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .order_by(Ticket.created_at.desc(), Ticket.id.desc())
    )
    return list(db.scalars(statement))


def get_visible_ticket(db: Session, user: User, ticket_id: int) -> Ticket | None:
    """ユーザーが見てよいチケットを 1 件返す。存在しないときも、見る権限がないときも None。

    2 つを区別しない（呼び出し側はどちらも 404 にし、チケットがあることを知らせない）。
    """
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id, visible_ticket_condition(user))
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
    )
    return db.scalars(statement).one_or_none()


def can_create_ticket(user: User) -> bool:
    return user.role in ROLES_THAT_CAN_CREATE_TICKETS


def create_ticket(db: Session, user: User, *, title: str, detail: str, is_public: bool) -> Ticket:
    """チケットを作る。ステータスは必ず「新規質問」、質問者はログイン中のユーザー、担当者はなし。"""
    ticket = Ticket(
        title=title,
        detail=detail,
        is_public=is_public,
        status=TicketStatus.NEW,
        requester_id=user.id,
        assignee_id=None,
    )
    db.add(ticket)
    db.commit()
    # 応答に使う質問者・担当者を、まとめて読み込み直す
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket.id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


def list_ticket_histories(db: Session, ticket: Ticket) -> list[TicketHistory]:
    """チケットの対応履歴を、対応日時の新しい順に返す（同じ日時のものは、あとに残したものを先にする）。

    画面では、新しいものを上に表示する（チケット一覧と同じ並び）。

    見てよいチケットかどうかは、呼び出し側で確かめる（get_visible_ticket）。
    対応者は、まとめて読み込む（履歴ごとに SQL を発行しない）。
    """
    statement = (
        select(TicketHistory)
        .where(TicketHistory.ticket_id == ticket.id)
        .options(joinedload(TicketHistory.actor))
        .order_by(TicketHistory.created_at.desc(), TicketHistory.id.desc())
    )
    return list(db.scalars(statement))


class ReplyTargetError(Exception):
    """返信先が、このチケットの、返信でない質疑応答ではない。"""


def add_comment(
    db: Session, user: User, ticket: Ticket, *, content: str, parent_id: int | None = None
) -> TicketHistory:
    """質疑応答（返信を含む）を、対応履歴に残す。対応者はログイン中のユーザー。

    送ってよいかどうか（チケットを見てよいか）は、呼び出し側で確かめる（get_visible_ticket）。
    返信のときは、返信先が同じチケットの、返信でない質疑応答であることを確かめる（返信は 1 段だけ。
    システムの記録やチケットの変更には返信できない）。そうでなければ ReplyTargetError。
    """
    if parent_id is not None:
        parent = db.scalar(
            select(TicketHistory.id).where(
                TicketHistory.id == parent_id,
                TicketHistory.ticket_id == ticket.id,
                TicketHistory.kind == TicketHistoryKind.COMMENT,
                TicketHistory.parent_id.is_(None),
            )
        )
        if parent is None:
            raise ReplyTargetError
    history = TicketHistory(
        ticket_id=ticket.id,
        kind=TicketHistoryKind.COMMENT,
        actor_id=user.id,
        content=content,
        parent_id=parent_id,
    )
    db.add(history)
    db.commit()
    # 応答に使う対応者と、DB が決めた対応日時を、まとめて読み込み直す
    statement = (
        select(TicketHistory)
        .where(TicketHistory.id == history.id)
        .options(joinedload(TicketHistory.actor))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


def is_ticket_requester(user: User, ticket: Ticket) -> bool:
    """チケットを起票した本人か（要件・詳細を変えられるのは、本人だけ。ロールによらない）。"""
    return ticket.requester_id == user.id


def can_edit_ticket(user: User, ticket: Ticket) -> bool:
    """要件・詳細を変えられるか。起票した本人で、解決済み・クローズでないとき。"""
    return is_ticket_requester(user, ticket) and ticket.status not in STATUSES_LOCKED_FOR_EDIT


class TicketLockedError(Exception):
    """解決済み・クローズのため、チケットを変えられない。"""


def _changed_fields_message(title_changed: bool, detail_changed: bool) -> str:
    if title_changed and detail_changed:
        return "要件と詳細を変更しました"
    return "要件を変更しました" if title_changed else "詳細を変更しました"


def update_ticket(db: Session, user: User, ticket_id: int, *, title: str, detail: str) -> Ticket:
    """起票者がチケットの要件・詳細を変え、変えた項目を対応履歴に残す。

    起票した本人かどうかは、呼び出し側で確かめる（is_ticket_requester）。
    ステータスは、ここで行をロックしてから確かめる（確かめてから変えるまでの間に、解決済みに
    変わっても、変えてしまわないため）。解決済み・クローズなら TicketLockedError。
    何も変わらないときは、保存も履歴もしない。
    """
    ticket = db.scalars(
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if ticket.status in STATUSES_LOCKED_FOR_EDIT:
        # 行のロックを外す（何も変えていないため、commit しても DB は変わらない）
        db.commit()
        raise TicketLockedError
    title_changed = ticket.title != title
    detail_changed = ticket.detail != detail
    if title_changed or detail_changed:
        ticket.title = title
        ticket.detail = detail
        db.add(
            TicketHistory(
                ticket_id=ticket.id,
                kind=TicketHistoryKind.TICKET_UPDATED,
                actor_id=user.id,
                content=_changed_fields_message(title_changed, detail_changed),
            )
        )
        db.commit()
    else:
        # 行のロックを外す（何も変えていないため、commit しても DB は変わらない）
        db.commit()
    # 応答に使う質問者・担当者を、まとめて読み込み直す
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


def can_change_status(user: User, ticket: Ticket) -> bool:
    """ステータスを変えてよい人か。管理者と、そのチケットの担当者（サポート担当）だけ。

    ロールが増えたときに変えられる人が増えないよう、変えられる人を列挙する。
    """
    if user.role == UserRole.ADMIN:
        return True
    return user.role == UserRole.SUPPORT and ticket.assignee_id == user.id


def allowed_statuses(user: User, ticket: Ticket) -> list[TicketStatus]:
    """ユーザーが、今のステータスから変えられる先（変えてよい人でなければ空）。"""
    if not can_change_status(user, ticket):
        return []
    return list(STATUS_TRANSITIONS[ticket.status])


class StatusChangeForbiddenError(Exception):
    """ステータスを変えてよい人ではない（行をロックしてから確かめ直した結果を含む）。"""


class StatusTransitionError(Exception):
    """今のステータスから、その先には変えられない。"""


def change_status(db: Session, user: User, ticket_id: int, *, status: TicketStatus) -> Ticket:
    """ステータスを変え、対応履歴に「ステータスを「xxx」に変更しました」と残す。

    チケットの行をロックしてから、変えてよい人か（担当者が替わっていないか）と、移れる先かを
    確かめる（確かめてから変えるまでの間に、ほかの人が変えても、決まりに合わない変更をしないため）。
    対応者は、実際に変えた人（担当者、または管理者）。
    """
    ticket = db.scalars(
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if not can_change_status(user, ticket):
        # 行のロックを外す（何も変えていないため、commit しても DB は変わらない）
        db.commit()
        raise StatusChangeForbiddenError
    if status not in STATUS_TRANSITIONS[ticket.status]:
        db.commit()
        raise StatusTransitionError
    ticket.status = status
    db.add(
        TicketHistory(
            ticket_id=ticket.id,
            kind=TicketHistoryKind.STATUS_CHANGED,
            actor_id=user.id,
            content=f"ステータスを「{TICKET_STATUS_LABELS[status]}」に変更しました",
        )
    )
    db.commit()
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


# 起票者でなくても公開設定を変えられるロール（サポート担当は、担当者でなくても変えられる）
ROLES_THAT_CAN_CHANGE_ANY_VISIBILITY = frozenset({UserRole.SUPPORT, UserRole.ADMIN})


def visibility_label(is_public: bool) -> str:
    return "公開" if is_public else "非公開"


def can_change_visibility(user: User, ticket: Ticket) -> bool:
    """公開設定を変えてよい人か。起票した本人と、サポート担当・管理者（どのステータスでも）。

    ロールが増えたときに変えられる人が増えないよう、変えられるロールを列挙する。
    """
    return user.role in ROLES_THAT_CAN_CHANGE_ANY_VISIBILITY or is_ticket_requester(user, ticket)


def change_visibility(db: Session, user: User, ticket_id: int, *, is_public: bool) -> Ticket:
    """公開設定を変え、対応履歴に「公開設定を「非公開」に変更しました」と残す。

    変えてよい人かどうかは、呼び出し側で確かめる（can_change_visibility。起票者とロールは
    あとから変わらないため、ロックの前に確かめてよい）。
    行をロックしてから今の値と比べる（2 人が同時に同じ値にしても、履歴を二重に残さないため）。
    すでに同じ値なら、保存も履歴もしない。
    """
    ticket = db.scalars(
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if ticket.is_public != is_public:
        ticket.is_public = is_public
        db.add(
            TicketHistory(
                ticket_id=ticket.id,
                kind=TicketHistoryKind.VISIBILITY_CHANGED,
                actor_id=user.id,
                content=f"公開設定を「{visibility_label(is_public)}」に変更しました",
            )
        )
    # 変えたときは保存し、変えていないときは行のロックを外す（DB は変わらない）
    db.commit()
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


def can_assign_self(user: User, ticket: Ticket) -> bool:
    """自分を担当者にできるか。サポート担当で、チケットが担当者のいない「新規質問」のとき。

    ロールが増えたときに担当者になれる人が増えないよう、サポート担当だけを挙げる。
    """
    return (
        user.role == UserRole.SUPPORT
        and ticket.status == TicketStatus.NEW
        and ticket.assignee_id is None
    )


class AssigneeConflictError(Exception):
    """チケットが、担当者のいない「新規質問」ではない（ほかの人が先に担当者になったなど）。"""


def assign_self(db: Session, user: User, ticket_id: int) -> Ticket:
    """サポート担当が自分を担当者にし、ステータスを「担当者割り当て済み」にする。

    サポート担当かどうかは、呼び出し側で確かめる（ロールはあとから変わらないため）。
    チケットの行をロックしてから、担当者のいない「新規質問」かを確かめる（2 人が同時に押しても、
    先の人だけを担当者にするため）。そうでなければ AssigneeConflictError。
    対応履歴は 1 件だけ残す（対応者はシステム。「担当者 XX を担当に割り当てました」）。
    """
    ticket = db.scalars(
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if ticket.status != TicketStatus.NEW or ticket.assignee_id is not None:
        # 行のロックを外す（何も変えていないため、commit しても DB は変わらない）
        db.commit()
        raise AssigneeConflictError
    ticket.assignee_id = user.id
    ticket.status = TicketStatus.ASSIGNED
    db.add(
        TicketHistory(
            ticket_id=ticket.id,
            kind=TicketHistoryKind.ASSIGNED,
            # 業務の決まりで、担当者の割り当ては「システム」の対応として残す
            actor_id=None,
            content=f"担当者 {user.display_name} を担当に割り当てました",
        )
    )
    db.commit()
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()


def can_unassign_self(user: User, ticket: Ticket) -> bool:
    """自分の担当を解除できるか。そのチケットの担当者（サポート担当）で、担当者割り当て済み・対応中のとき。

    管理者は、担当者でも解除できない（業務の決まり。担当者になれるのも、サポート担当だけ）。
    """
    return (
        user.role == UserRole.SUPPORT
        and ticket.assignee_id == user.id
        and ticket.status in STATUSES_UNASSIGNABLE
    )


class UnassignConflictError(Exception):
    """自分が担当者でない、または担当を解除できるステータスでない（ほかの人が変えたなど）。"""


def unassign_self(db: Session, user: User, ticket_id: int) -> Ticket:
    """担当者が自分の担当を解除し、ステータスを「新規質問」に戻す。

    サポート担当かどうかは、呼び出し側で確かめる（ロールはあとから変わらないため）。
    チケットの行をロックしてから、自分が担当者で、担当者割り当て済み・対応中かを確かめる
    （確かめてから変えるまでの間に、ステータスが変わっても、決まりに合わない解除をしないため）。
    そうでなければ UnassignConflictError。
    対応履歴は 1 件だけ残す（対応者はシステム。「担当者 XX の担当を解除しました」）。
    """
    ticket = db.scalars(
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if ticket.assignee_id != user.id or ticket.status not in STATUSES_UNASSIGNABLE:
        # 行のロックを外す（何も変えていないため、commit しても DB は変わらない）
        db.commit()
        raise UnassignConflictError
    ticket.assignee_id = None
    ticket.status = TicketStatus.NEW
    db.add(
        TicketHistory(
            ticket_id=ticket.id,
            kind=TicketHistoryKind.UNASSIGNED,
            # 業務の決まりで、担当解除は「システム」の対応として残す
            actor_id=None,
            content=f"担当者 {user.display_name} の担当を解除しました",
        )
    )
    db.commit()
    statement = (
        select(Ticket)
        .where(Ticket.id == ticket_id)
        .options(joinedload(Ticket.requester), joinedload(Ticket.assignee))
        .execution_options(populate_existing=True)
    )
    return db.scalars(statement).one()
