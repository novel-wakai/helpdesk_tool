"""開発用テストチケットの作成（make seed）のテスト。"""

from contextlib import nullcontext

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domain.ticket_status import TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import TICKET_DETAIL_MAX_LENGTH, TICKET_TITLE_MAX_LENGTH, Ticket
from app.models.ticket_history import TICKET_COMMENT_MAX_LENGTH, TicketHistory
from app.models.user import User
from scripts import seed_dev_tickets
from scripts.seed_dev_tickets import DEV_COMMENTS, DEV_TICKETS
from scripts.seed_dev_users import DEV_USERS

ROLES = {user["email"]: user["role"] for user in DEV_USERS}


def test_seed_stops_unless_development(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """APP_ENV が development でなければ、DB に接続せずに止まること。"""
    monkeypatch.setattr(settings, "app_env", "production")

    def fail_if_called() -> None:
        raise AssertionError("DB に接続してはいけない")

    monkeypatch.setattr(seed_dev_tickets, "SessionLocal", fail_if_called)

    with pytest.raises(SystemExit) as exc_info:
        seed_dev_tickets.main()

    print(capsys.readouterr().err)
    assert exc_info.value.code == 1


def test_dev_tickets_cover_all_cases() -> None:
    """一覧を確かめるのに必要な組み合わせを含むこと。

    5 つのステータス、公開・非公開、担当者あり・なし。
    """
    assert {t.status for t in DEV_TICKETS} == set(TicketStatus)
    assert {t.is_public for t in DEV_TICKETS} == {True, False}
    assert {t.assignee is None for t in DEV_TICKETS} == {True, False}
    # 社員それぞれに非公開のチケットがある（もう 1 人の社員から見えないことを確かめられる）
    private_requesters = {t.requester for t in DEV_TICKETS if not t.is_public}
    employees = {email for email, role in ROLES.items() if role == UserRole.EMPLOYEE}
    assert private_requesters == employees


def test_dev_tickets_follow_business_rules() -> None:
    """質問者は社員、担当者はサポート担当で、新規質問のときだけ担当者がいないこと。長さは上限以内。"""
    for ticket in DEV_TICKETS:
        assert ROLES[ticket.requester] == UserRole.EMPLOYEE, ticket.title
        if ticket.status == TicketStatus.NEW:
            assert ticket.assignee is None, ticket.title
        else:
            assert ticket.assignee is not None, ticket.title
            assert ROLES[ticket.assignee] == UserRole.SUPPORT, ticket.title
        assert 0 < len(ticket.title) <= TICKET_TITLE_MAX_LENGTH
        assert 0 < len(ticket.detail) <= TICKET_DETAIL_MAX_LENGTH


def test_dev_tickets_have_unique_titles_per_requester() -> None:
    """同じ質問者・同じタイトルのチケットがないこと（作成済みかどうかを、この組で見分けるため）。"""
    keys = [(t.requester, t.title) for t in DEV_TICKETS]

    assert len(keys) == len(set(keys))


def test_dev_comments_belong_to_dev_tickets() -> None:
    """質疑応答は、テストチケットのどれかに付き、送った人はそのチケットを見られる人であること。"""
    tickets = {(t.requester, t.title): t for t in DEV_TICKETS}
    for comment in DEV_COMMENTS:
        ticket = tickets[(comment.requester, comment.ticket_title)]
        can_view = (
            ROLES[comment.actor] != UserRole.EMPLOYEE
            or ticket.is_public
            or comment.actor == ticket.requester
        )
        assert can_view, comment.content
        assert 0 < len(comment.content) <= TICKET_COMMENT_MAX_LENGTH
        if comment.reply_to is not None:
            # 返信先は、同じチケットの、前に入れる返信でない質疑応答
            earlier = DEV_COMMENTS[: DEV_COMMENTS.index(comment)]
            assert any(
                c.content == comment.reply_to
                and c.reply_to is None
                and (c.requester, c.ticket_title) == (comment.requester, comment.ticket_title)
                for c in earlier
            ), comment.content
    assert any(c.reply_to is not None for c in DEV_COMMENTS)


@pytest.fixture
def seed_db(monkeypatch: pytest.MonkeyPatch, db_session: Session) -> Session:
    """シードを、開発用 DB ではなくテスト用 DB（テストの終わりに元に戻る）に向ける。"""
    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(seed_dev_tickets, "SessionLocal", lambda: nullcontext(db_session))
    for user in DEV_USERS:
        db_session.add(
            User(
                display_name=user["display_name"],
                email=user["email"],
                password_hash="not-used",
                role=user["role"],
            )
        )
    db_session.flush()
    return db_session


def test_seed_creates_tickets_once(seed_db: Session) -> None:
    """テストチケットを作り、2 回目は増やさないこと（何度実行してもよい）。"""
    seed_dev_tickets.main()
    seed_dev_tickets.main()

    count = seed_db.scalar(select(func.count()).select_from(Ticket))
    assert count == len(DEV_TICKETS)
    comments = seed_db.scalar(select(func.count()).select_from(TicketHistory))
    assert comments == len(DEV_COMMENTS)
    # 返信は、返信先の質疑応答に結び付ける
    reply = seed_db.scalars(select(TicketHistory).where(TicketHistory.parent_id.is_not(None))).one()
    parent = seed_db.get(TicketHistory, reply.parent_id)
    assert parent is not None
    assert parent.ticket_id == reply.ticket_id


def test_seed_works_when_same_title_ticket_exists(seed_db: Session) -> None:
    """同じ質問者・同じタイトルのチケットを画面から作っていても、止まらずに質疑応答を入れること。"""
    seed_dev_tickets.main()
    comment = DEV_COMMENTS[0]
    requester = seed_db.scalar(select(User).where(User.email == comment.requester))
    assert requester is not None
    seed_ticket_id = seed_db.scalar(
        select(Ticket.id).where(
            Ticket.requester_id == requester.id, Ticket.title == comment.ticket_title
        )
    )
    seed_db.add(
        Ticket(
            title=comment.ticket_title,
            detail="画面から作った同じタイトルのチケット",
            is_public=True,
            requester_id=requester.id,
        )
    )
    # 返信を先に消す（返信先を先に消すと、外部キーの制約で消せない）
    seed_db.execute(delete(TicketHistory).where(TicketHistory.parent_id.is_not(None)))
    seed_db.execute(delete(TicketHistory))
    seed_db.flush()

    seed_dev_tickets.main()

    count = seed_db.scalar(select(func.count()).select_from(TicketHistory))
    assert count == len(DEV_COMMENTS)
    # 質疑応答は、最初に作ったテストチケット（ID の小さいほう）に付ける
    ticket_ids = set(
        seed_db.scalars(
            select(TicketHistory.ticket_id).where(TicketHistory.content == comment.content)
        )
    )
    assert ticket_ids == {seed_ticket_id}


def test_seed_stops_when_user_role_is_unexpected(
    seed_db: Session, capsys: pytest.CaptureFixture[str]
) -> None:
    """テストユーザーのロールが想定と違えば、チケットを作らずに止まること。"""
    support = seed_db.scalar(select(User).where(User.email == "bbb@example.com"))
    assert support is not None
    support.role = UserRole.EMPLOYEE
    seed_db.flush()

    with pytest.raises(SystemExit) as exc_info:
        seed_dev_tickets.main()

    print(capsys.readouterr().err)
    assert exc_info.value.code == 1
    assert seed_db.scalar(select(func.count()).select_from(Ticket)) == 0
