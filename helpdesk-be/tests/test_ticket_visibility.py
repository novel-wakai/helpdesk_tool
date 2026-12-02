"""チケットの公開設定を変える API（PATCH /api/v1/tickets/{ticket_id}/visibility）のテスト。"""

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
from app.services.ticket import change_visibility
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
FORBIDDEN_BODY = {"detail": "公開設定を変更する権限がありません"}


def visibility_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/visibility"


def histories(db: Session) -> list[TicketHistory]:
    return list(db.scalars(select(TicketHistory).order_by(TicketHistory.id)))


def reload(db: Session, ticket: Ticket) -> Ticket:
    db.expire_all()
    return db.scalars(select(Ticket).where(Ticket.id == ticket.id)).one()


@pytest.fixture
def employee(db_session: Session) -> User:
    return add_user(db_session, "Test.Employee", "aaa@example.com", UserRole.EMPLOYEE)


@pytest.fixture
def other_employee(db_session: Session) -> User:
    return add_user(db_session, "Test.Employee2", "ddd@example.com", UserRole.EMPLOYEE)


@pytest.fixture
def support(db_session: Session) -> User:
    return add_user(db_session, "Test.Support", "bbb@example.com", UserRole.SUPPORT)


@pytest.fixture
def admin(db_session: Session) -> User:
    return add_user(db_session, "Test.Admin", "ccc@example.com", UserRole.ADMIN)


@pytest.fixture
def public_ticket(db_session: Session, employee: User) -> Ticket:
    """社員の公開チケット。担当者なし。"""
    return add_ticket(db_session, "公開のチケット", employee, is_public=True)


@pytest.fixture
def private_ticket(db_session: Session, employee: User) -> Ticket:
    """社員の非公開チケット。担当者なし。"""
    return add_ticket(db_session, "非公開のチケット", employee, is_public=False)


# --- 変えられる人 ---


def test_visibility_change_requires_login(
    client: TestClient, db_session: Session, public_ticket: Ticket
) -> None:
    response = client.patch(visibility_url(public_ticket.id), json={"is_public": False})

    assert response.status_code == 401
    assert reload(db_session, public_ticket).is_public is True
    assert histories(db_session) == []


def test_requester_makes_ticket_private_and_history_is_recorded(
    client: TestClient, db_session: Session, employee: User, public_ticket: Ticket
) -> None:
    """起票者は変えられ、対応者を起票者にして「公開設定を「非公開」に変更しました」と残すこと。"""
    login_as(client, employee)

    response = client.patch(visibility_url(public_ticket.id), json={"is_public": False})

    assert response.status_code == 200
    body = response.json()
    assert body["is_public"] is False
    assert body["can_change_visibility"] is True
    assert response.headers["Cache-Control"] == "no-store"
    assert reload(db_session, public_ticket).is_public is False
    [history] = histories(db_session)
    assert history.kind == TicketHistoryKind.VISIBILITY_CHANGED
    assert history.actor_id == employee.id
    assert history.content == "公開設定を「非公開」に変更しました"
    items = client.get(f"/api/v1/tickets/{public_ticket.id}/histories").json()["items"]
    assert items[0]["kind"] == "visibility_changed"
    assert items[0]["actor_name"] == "Test.Employee"


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_make_ticket_public(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    private_ticket: Ticket,
) -> None:
    """サポート担当（担当者でなくても）と管理者は変えられ、対応者は変えた人になること。"""
    user = request.getfixturevalue(role_fixture)
    assert private_ticket.assignee_id is None
    login_as(client, user)

    response = client.patch(visibility_url(private_ticket.id), json={"is_public": True})

    assert response.status_code == 200
    assert response.json()["is_public"] is True
    assert reload(db_session, private_ticket).is_public is True
    [history] = histories(db_session)
    assert history.actor_id == user.id
    assert history.content == "公開設定を「公開」に変更しました"


def test_other_employee_cannot_change_public_ticket(
    client: TestClient, db_session: Session, other_employee: User, public_ticket: Ticket
) -> None:
    """起票者でない社員は、公開チケットを見られても変えられず 403 になること（受け入れ要件 3）。"""
    login_as(client, other_employee)

    response = client.patch(visibility_url(public_ticket.id), json={"is_public": False})

    assert response.status_code == 403
    assert response.json() == FORBIDDEN_BODY
    assert reload(db_session, public_ticket).is_public is True
    assert histories(db_session) == []


def test_other_employee_gets_404_for_private_ticket(
    client: TestClient, db_session: Session, other_employee: User, private_ticket: Ticket
) -> None:
    """見られないチケット（他人の非公開）は、存在しないチケットと同じ 404 になること。"""
    login_as(client, other_employee)

    hidden = client.patch(visibility_url(private_ticket.id), json={"is_public": True})
    missing = client.patch(visibility_url(private_ticket.id + 1000), json={"is_public": True})

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.json() == NOT_FOUND_BODY
    assert reload(db_session, private_ticket).is_public is False
    assert histories(db_session) == []


@pytest.mark.parametrize("ticket_status", list(TicketStatus))
@pytest.mark.parametrize("role_fixture", ["employee", "support", "admin"])
def test_visibility_can_be_changed_in_any_status(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    employee: User,
    role_fixture: str,
    ticket_status: TicketStatus,
) -> None:
    """解決済み・クローズを含め、どのステータスでも変えられること（要件・詳細の編集とは別）。"""
    ticket = add_ticket(db_session, "公開", employee, is_public=True, status=ticket_status)
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.patch(visibility_url(ticket.id), json={"is_public": False})

    assert response.status_code == 200
    assert reload(db_session, ticket).is_public is False


def test_private_ticket_is_hidden_from_other_employees(
    client: TestClient,
    db_session: Session,
    employee: User,
    other_employee: User,
    public_ticket: Ticket,
) -> None:
    """非公開にすると、ほかの社員の一覧・詳細から見えなくなること。"""
    login_as(client, employee)
    client.patch(visibility_url(public_ticket.id), json={"is_public": False})
    login_as(client, other_employee)

    assert client.get(f"/api/v1/tickets/{public_ticket.id}").status_code == 404
    ids = [item["id"] for item in client.get("/api/v1/tickets").json()["items"]]
    assert public_ticket.id not in ids


# --- 同じ値のとき ---


@pytest.mark.parametrize("is_public", [True, False])
def test_same_value_changes_nothing(
    client: TestClient, db_session: Session, support: User, employee: User, is_public: bool
) -> None:
    """すでに同じ値なら、何も変えずに 200 を返し、履歴も残さないこと。"""
    ticket = add_ticket(db_session, "同じ値", employee, is_public=is_public)
    login_as(client, support)

    response = client.patch(visibility_url(ticket.id), json={"is_public": is_public})

    assert response.status_code == 200
    assert response.json()["is_public"] is is_public
    assert reload(db_session, ticket).is_public is is_public
    assert histories(db_session) == []


def test_value_is_compared_after_locking_the_row(
    db_session: Session, support: User, public_ticket: Ticket
) -> None:
    """今の値とは、行をロックしてから、DB の最新の値で比べること。

    手元（セッション）のチケットは公開のまま、DB の行だけを非公開に替えてから、非公開にする
    （ほかの人が先に非公開にした場合）。手元の古い値で比べると、履歴を二重に残してしまう。
    """
    db_session.execute(
        update(Ticket)
        .where(Ticket.id == public_ticket.id)
        .values(is_public=False)
        .execution_options(synchronize_session=False)
    )
    assert public_ticket.is_public is True

    change_visibility(db_session, support, public_ticket.id, is_public=False)

    assert reload(db_session, public_ticket).is_public is False
    assert histories(db_session) == []


# --- 詳細の can_change_visibility ---


@pytest.mark.parametrize(
    ("role_fixture", "expected"),
    [
        pytest.param("employee", True, id="起票者"),
        pytest.param("other_employee", False, id="起票者でない社員"),
        pytest.param("support", True, id="サポート担当（担当者でない）"),
        pytest.param("admin", True, id="管理者"),
    ],
)
def test_detail_can_change_visibility_by_role(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    public_ticket: Ticket,
    role_fixture: str,
    expected: bool,
) -> None:
    login_as(client, request.getfixturevalue(role_fixture))

    body = client.get(f"/api/v1/tickets/{public_ticket.id}").json()

    assert body["can_change_visibility"] is expected


def test_detail_can_change_visibility_for_closed_ticket(
    client: TestClient, db_session: Session, employee: User
) -> None:
    """クローズでも、起票者は公開設定を変えられる（要件・詳細は変えられない）こと。"""
    ticket = add_ticket(db_session, "クローズ", employee, status=TicketStatus.CLOSED)
    login_as(client, employee)

    body = client.get(f"/api/v1/tickets/{ticket.id}").json()

    assert body["can_change_visibility"] is True
    assert body["can_edit"] is False


# --- 入力の確認 ---


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({}, id="項目なし"),
        pytest.param({"is_public": "false"}, id="文字列"),
        pytest.param({"is_public": 0}, id="数"),
        pytest.param({"is_public": None}, id="null"),
        pytest.param({"is_public": False, "status": "closed"}, id="知らない項目"),
        pytest.param({"public": False}, id="項目名が違う"),
    ],
)
def test_invalid_input_is_rejected(
    client: TestClient,
    db_session: Session,
    support: User,
    public_ticket: Ticket,
    body: dict[str, Any],
) -> None:
    login_as(client, support)

    response = client.patch(visibility_url(public_ticket.id), json=body)

    assert response.status_code == 422
    assert reload(db_session, public_ticket).is_public is True
    assert histories(db_session) == []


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
    public_ticket: Ticket,
    headers: dict[str, str],
) -> None:
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。"""
    login_as(client, support)

    response = client.patch(
        visibility_url(public_ticket.id),
        content=json.dumps({"is_public": False}),
        headers=headers,
    )

    assert response.status_code == 422
    assert reload(db_session, public_ticket).is_public is True


def test_form_body_is_rejected(
    client: TestClient, db_session: Session, support: User, public_ticket: Ticket
) -> None:
    login_as(client, support)

    response = client.patch(visibility_url(public_ticket.id), data={"is_public": "false"})

    assert response.status_code == 422
    assert reload(db_session, public_ticket).is_public is True


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "2147483648"])
def test_invalid_ticket_id_is_rejected(client: TestClient, support: User, ticket_id: str) -> None:
    login_as(client, support)

    assert client.patch(visibility_url(ticket_id), json={"is_public": False}).status_code == 422
