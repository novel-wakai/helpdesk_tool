"""担当者を決める API（PATCH /api/v1/tickets/{ticket_id}/assignee）のテスト。

今は、サポート担当が自分を担当者にする（「担当者になる」）ときだけ使う。
"""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.ticket_status import TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User
from app.services.ticket import AssigneeConflictError, assign_self
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
FORBIDDEN_BODY = {"detail": "担当者になる権限がありません"}
OTHERS_FORBIDDEN_BODY = {"detail": "自分以外を担当者にする権限がありません"}
CONFLICT_BODY = {"detail": "すでに担当者が決まっています"}


def assignee_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/assignee"


def histories(db: Session) -> list[TicketHistory]:
    return list(db.scalars(select(TicketHistory).order_by(TicketHistory.id)))


def reload(db: Session, ticket: Ticket) -> Ticket:
    db.expire_all()
    return db.scalars(select(Ticket).where(Ticket.id == ticket.id)).one()


def assert_unchanged(db: Session, ticket: Ticket) -> None:
    current = reload(db, ticket)
    assert current.assignee_id is None
    assert current.status == TicketStatus.NEW
    assert histories(db) == []


@pytest.fixture
def employee(db_session: Session) -> User:
    return add_user(db_session, "Test.Employee", "aaa@example.com", UserRole.EMPLOYEE)


@pytest.fixture
def support(db_session: Session) -> User:
    return add_user(db_session, "Test.Support", "bbb@example.com", UserRole.SUPPORT)


@pytest.fixture
def other_support(db_session: Session) -> User:
    return add_user(db_session, "Test.Support2", "eee@example.com", UserRole.SUPPORT)


@pytest.fixture
def admin(db_session: Session) -> User:
    return add_user(db_session, "Test.Admin", "ccc@example.com", UserRole.ADMIN)


@pytest.fixture
def new_ticket(db_session: Session, employee: User) -> Ticket:
    """社員の非公開チケット。新規質問で、担当者なし。"""
    return add_ticket(db_session, "担当なし", employee, is_public=False)


# --- 担当者になれる人 ---


def test_assign_requires_login(client: TestClient, db_session: Session, new_ticket: Ticket) -> None:
    response = client.patch(assignee_url(new_ticket.id), json={"assignee_id": 1})

    assert response.status_code == 401
    assert_unchanged(db_session, new_ticket)


def test_support_assigns_self_and_history_is_recorded_as_system(
    client: TestClient, db_session: Session, support: User, new_ticket: Ticket
) -> None:
    """自分を担当者・担当者割り当て済みにし、対応者がシステムの履歴を 1 件だけ残すこと。"""
    login_as(client, support)

    response = client.patch(assignee_url(new_ticket.id), json={"assignee_id": support.id})

    assert response.status_code == 200
    body = response.json()
    # 担当者の名前が分かる（受け入れ要件 4）。ステータスは担当者割り当て済み（受け入れ要件 5）
    assert body["assignee_name"] == "Test.Support"
    assert body["status"] == "assigned"
    # 担当者になったので、もう担当者になるボタンは出さず、ステータスを変えられる
    assert body["can_assign_self"] is False
    assert body["allowed_statuses"] == ["in_progress", "resolved", "closed"]
    assert response.headers["Cache-Control"] == "no-store"
    current = reload(db_session, new_ticket)
    assert current.assignee_id == support.id
    assert current.status == TicketStatus.ASSIGNED
    # 対応履歴（受け入れ要件 6）。ステータス変更の履歴は、別には残さない
    [history] = histories(db_session)
    assert history.kind == TicketHistoryKind.ASSIGNED
    assert history.actor_id is None
    assert history.content == "担当者 Test.Support を担当に割り当てました"
    items = client.get(f"/api/v1/tickets/{new_ticket.id}/histories").json()["items"]
    assert items[0]["kind"] == "assigned"
    assert items[0]["actor_name"] is None


@pytest.mark.parametrize("role_fixture", ["employee", "admin"])
def test_non_support_cannot_assign(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    new_ticket: Ticket,
) -> None:
    """サポート担当でない人（起票者の社員・管理者）は、見られても 403 になること。"""
    user = request.getfixturevalue(role_fixture)
    login_as(client, user)

    response = client.patch(assignee_url(new_ticket.id), json={"assignee_id": user.id})

    assert response.status_code == 403
    assert response.json() == FORBIDDEN_BODY
    assert_unchanged(db_session, new_ticket)


def test_support_cannot_assign_others(
    client: TestClient,
    db_session: Session,
    support: User,
    other_support: User,
    new_ticket: Ticket,
) -> None:
    """サポート担当でも、自分以外を担当者にはできず 403 になること。"""
    login_as(client, support)

    response = client.patch(assignee_url(new_ticket.id), json={"assignee_id": other_support.id})

    assert response.status_code == 403
    assert response.json() == OTHERS_FORBIDDEN_BODY
    assert_unchanged(db_session, new_ticket)


def test_other_employee_gets_404_for_private_ticket(
    client: TestClient, db_session: Session, new_ticket: Ticket
) -> None:
    """見られないチケット（他人の非公開）は、存在しないチケットと同じ 404 になること。"""
    stranger = add_user(db_session, "Test.Employee2", "ddd@example.com", UserRole.EMPLOYEE)
    login_as(client, stranger)

    hidden = client.patch(assignee_url(new_ticket.id), json={"assignee_id": stranger.id})
    missing = client.patch(assignee_url(new_ticket.id + 1000), json={"assignee_id": stranger.id})

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.json() == NOT_FOUND_BODY
    assert_unchanged(db_session, new_ticket)


def test_missing_ticket_is_404_for_support(client: TestClient, support: User) -> None:
    login_as(client, support)

    response = client.patch(assignee_url(99999), json={"assignee_id": support.id})

    assert response.status_code == 404
    assert response.json() == NOT_FOUND_BODY


# --- 担当者のいない「新規質問」でないとき ---


def test_already_assigned_ticket_is_409(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    other_support: User,
) -> None:
    """すでに担当者がいるチケットは 409 で、担当者を替えないこと。"""
    ticket = add_ticket(
        db_session, "担当あり", employee, status=TicketStatus.ASSIGNED, assignee=other_support
    )
    login_as(client, support)

    response = client.patch(assignee_url(ticket.id), json={"assignee_id": support.id})

    assert response.status_code == 409
    assert response.json() == CONFLICT_BODY
    assert reload(db_session, ticket).assignee_id == other_support.id
    assert histories(db_session) == []


def test_new_ticket_with_assignee_is_409(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    other_support: User,
) -> None:
    """新規質問でも、担当者がいれば 409 で、担当者を上書きしないこと（受け入れ要件 1）。"""
    ticket = add_ticket(db_session, "担当あり", employee, assignee=other_support)
    login_as(client, support)

    response = client.patch(assignee_url(ticket.id), json={"assignee_id": support.id})

    assert response.status_code == 409
    current = reload(db_session, ticket)
    assert current.assignee_id == other_support.id
    assert current.status == TicketStatus.NEW
    assert histories(db_session) == []


@pytest.mark.parametrize("ticket_status", [s for s in TicketStatus if s != TicketStatus.NEW])
def test_only_new_ticket_can_be_assigned(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    ticket_status: TicketStatus,
) -> None:
    """新規質問でなければ、担当者がいなくても 409 になること（受け入れ要件 2）。"""
    ticket = add_ticket(db_session, "担当なし", employee, status=ticket_status)
    login_as(client, support)

    response = client.patch(assignee_url(ticket.id), json={"assignee_id": support.id})

    assert response.status_code == 409
    current = reload(db_session, ticket)
    assert current.assignee_id is None
    assert current.status == ticket_status


def test_second_support_gets_409_after_first_assigns(
    client: TestClient,
    db_session: Session,
    support: User,
    other_support: User,
    new_ticket: Ticket,
) -> None:
    """2 人が続けて押したら、先の人だけが担当者になり、後の人は 409 になること。"""
    login_as(client, support)
    assert client.patch(assignee_url(new_ticket.id), json={"assignee_id": support.id}).is_success
    login_as(client, other_support)

    response = client.patch(assignee_url(new_ticket.id), json={"assignee_id": other_support.id})

    assert response.status_code == 409
    assert reload(db_session, new_ticket).assignee_id == support.id
    assert len(histories(db_session)) == 1


def test_state_is_checked_after_locking_the_row(
    db_session: Session, support: User, other_support: User, new_ticket: Ticket
) -> None:
    """担当者のいない新規質問かは、行をロックしてから、DB の最新の値で確かめること。

    手元（セッション）のチケットは担当者なしのまま、DB の行だけをほかのサポート担当に割り当ててから
    呼ぶ（画面を開いてから押すまでの間に、ほかの人が先に担当者になった場合）。
    """
    db_session.execute(
        update(Ticket)
        .where(Ticket.id == new_ticket.id)
        .values(assignee_id=other_support.id, status=TicketStatus.ASSIGNED)
        .execution_options(synchronize_session=False)
    )
    assert new_ticket.assignee_id is None

    with pytest.raises(AssigneeConflictError):
        assign_self(db_session, support, new_ticket.id)

    assert reload(db_session, new_ticket).assignee_id == other_support.id
    assert histories(db_session) == []


# --- 詳細の can_assign_self ---


@pytest.mark.parametrize(
    ("role_fixture", "expected"),
    [
        pytest.param("employee", False, id="起票者の社員"),
        pytest.param("support", True, id="サポート担当"),
        pytest.param("admin", False, id="管理者"),
    ],
)
def test_detail_can_assign_self_by_role(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    new_ticket: Ticket,
    role_fixture: str,
    expected: bool,
) -> None:
    login_as(client, request.getfixturevalue(role_fixture))

    body = client.get(f"/api/v1/tickets/{new_ticket.id}").json()

    assert body["can_assign_self"] is expected


@pytest.mark.parametrize("ticket_status", [s for s in TicketStatus if s != TicketStatus.NEW])
def test_detail_can_assign_self_is_false_unless_new(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    ticket_status: TicketStatus,
) -> None:
    """新規質問でなければ、担当者がいなくても false（受け入れ要件 2）。"""
    ticket = add_ticket(db_session, "担当なし", employee, status=ticket_status)
    login_as(client, support)

    assert client.get(f"/api/v1/tickets/{ticket.id}").json()["can_assign_self"] is False


def test_detail_can_assign_self_is_false_when_assigned(
    client: TestClient, db_session: Session, employee: User, support: User, other_support: User
) -> None:
    """担当者がいれば、新規質問でも false（受け入れ要件 1）。"""
    ticket = add_ticket(db_session, "担当あり", employee, assignee=other_support)
    login_as(client, support)

    assert client.get(f"/api/v1/tickets/{ticket.id}").json()["can_assign_self"] is False


# --- 入力の確認 ---


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({}, id="項目なし"),
        pytest.param({"assignee_id": None}, id="null"),
        pytest.param({"assignee_id": "2"}, id="文字列"),
        pytest.param({"assignee_id": 2.0}, id="小数"),
        pytest.param({"assignee_id": True}, id="真偽値"),
        pytest.param({"assignee_id": 0}, id="0"),
        pytest.param({"assignee_id": 2**31}, id="範囲外"),
        pytest.param({"assignee_id": 1, "status": "assigned"}, id="知らない項目"),
    ],
)
def test_invalid_input_is_rejected(
    client: TestClient,
    db_session: Session,
    support: User,
    new_ticket: Ticket,
    body: dict[str, Any],
) -> None:
    login_as(client, support)

    response = client.patch(assignee_url(new_ticket.id), json=body)

    assert response.status_code == 422
    assert_unchanged(db_session, new_ticket)


@pytest.mark.parametrize(
    "headers",
    [
        pytest.param({"Content-Type": "text/plain"}, id="text/plain"),
        pytest.param({}, id="Content-Typeなし"),
    ],
)
def test_non_json_content_type_is_rejected(
    client: TestClient,
    db_session: Session,
    support: User,
    new_ticket: Ticket,
    headers: dict[str, str],
) -> None:
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。"""
    login_as(client, support)

    response = client.patch(
        assignee_url(new_ticket.id),
        content=json.dumps({"assignee_id": support.id}),
        headers=headers,
    )

    assert response.status_code == 422
    assert_unchanged(db_session, new_ticket)


def test_form_body_is_rejected(
    client: TestClient, db_session: Session, support: User, new_ticket: Ticket
) -> None:
    login_as(client, support)

    response = client.patch(assignee_url(new_ticket.id), data={"assignee_id": str(support.id)})

    assert response.status_code == 422
    assert_unchanged(db_session, new_ticket)


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "2147483648"])
def test_invalid_ticket_id_is_rejected(client: TestClient, support: User, ticket_id: str) -> None:
    login_as(client, support)

    assert (
        client.patch(assignee_url(ticket_id), json={"assignee_id": support.id}).status_code == 422
    )
