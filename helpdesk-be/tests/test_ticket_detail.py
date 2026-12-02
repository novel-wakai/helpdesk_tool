"""チケット詳細の API（GET /api/v1/tickets/{ticket_id}）のテスト。"""

from collections.abc import Mapping
from datetime import datetime
from urllib.parse import unquote

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.domain.ticket_status import TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.user import User
from tests.test_tickets import add_ticket, add_user, login_as

TICKETS_URL = "/api/v1/tickets"
NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}


def detail_url(ticket_id: int | str) -> str:
    return f"{TICKETS_URL}/{ticket_id}"


def headers_without_varying(headers: Mapping[str, str]) -> dict[str, str]:
    """応答ごとに変わるヘッダー（日時・長さ）を除いたヘッダー。"""
    return {k: v for k, v in headers.items() if k not in ("date", "content-length")}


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
def others_private(db_session: Session, other_employee: User) -> Ticket:
    """別の社員（other_employee）の非公開チケット。"""
    return add_ticket(db_session, "他人の非公開", other_employee, is_public=False)


def test_detail_requires_login(client: TestClient, others_private: Ticket) -> None:
    """ログインしていなければ 401 を返し、チケットの内容を返さないこと。"""
    response = client.get(detail_url(others_private.id))

    assert response.status_code == 401
    assert "他人の非公開" not in response.text


def test_detail_requires_login_before_checking_id(client: TestClient) -> None:
    """ログインしていなければ、ID の形が正しくなくても 401 を返すこと。

    ログインの確認を、ID の確認より先にする。
    """
    assert client.get(detail_url("abc")).status_code == 401


@pytest.mark.parametrize(
    ("title", "is_public", "mine"),
    [
        ("自分の公開", True, True),
        ("自分の非公開", False, True),
        ("他人の公開", True, False),
    ],
)
def test_employee_can_view_own_and_public_tickets(
    client: TestClient,
    db_session: Session,
    employee: User,
    other_employee: User,
    title: str,
    is_public: bool,
    mine: bool,
) -> None:
    """社員は、自分のチケット（公開・非公開）と、他人の公開チケットを見られること。"""
    requester = employee if mine else other_employee
    ticket = add_ticket(db_session, title, requester, is_public=is_public)
    login_as(client, employee)

    response = client.get(detail_url(ticket.id))

    assert response.status_code == 200
    assert response.json()["title"] == title


def test_employee_cannot_view_others_private_ticket(
    client: TestClient, employee: User, others_private: Ticket
) -> None:
    """社員が他人の非公開チケットを開くと、存在しないチケットと同じ 404 を返すこと。

    応答（状態・本文・ヘッダー）から、チケットがあることやその内容が分からないようにする。
    """
    login_as(client, employee)

    hidden = client.get(detail_url(others_private.id))
    missing = client.get(detail_url(others_private.id + 1000))

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.status_code == 404
    assert missing.json() == NOT_FOUND_BODY
    assert headers_without_varying(hidden.headers) == headers_without_varying(missing.headers)
    assert "他人の非公開" not in hidden.text


def test_requester_can_view_after_switching_sides(
    client: TestClient, other_employee: User, others_private: Ticket
) -> None:
    """非公開チケットでも、起票した本人は見られること（立場を入れ替えて確かめる）。"""
    login_as(client, other_employee)

    assert client.get(detail_url(others_private.id)).status_code == 200


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_can_view_private_tickets(
    client: TestClient,
    request: pytest.FixtureRequest,
    role_fixture: str,
    others_private: Ticket,
) -> None:
    """サポート担当と管理者は、他人の非公開チケットも見られること。"""
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.get(detail_url(others_private.id))

    assert response.status_code == 200
    assert response.json()["title"] == "他人の非公開"


def test_detail_contains_detail_fields_without_email(
    client: TestClient, db_session: Session, employee: User, support: User
) -> None:
    """詳細の項目（ID・要件・詳細・公開設定・ステータス・質問日・質問者名・担当者名・変えられるか）を返すこと。

    詳細の本文は改行も含めてそのまま返す。メールアドレスは返さない。
    質問日は UTC であることを明示する。
    """
    ticket = add_ticket(
        db_session,
        "詳細の項目",
        employee,
        is_public=False,
        status=TicketStatus.IN_PROGRESS,
        assignee=support,
        created_at=datetime(2026, 3, 2, 15, 30, 0, 123456),
    )
    ticket.detail = "1 行目\n2 行目 <b>タグ</b>"
    db_session.flush()
    login_as(client, employee)

    response = client.get(detail_url(ticket.id))

    assert response.json() == {
        "id": ticket.id,
        "title": "詳細の項目",
        "detail": "1 行目\n2 行目 <b>タグ</b>",
        "is_public": False,
        "status": "in_progress",
        "created_at": "2026-03-02T15:30:00.123456Z",
        "requester_name": "Test.Employee",
        "assignee_name": "Test.Support",
        # 起票した本人で、対応中なので変えられる（決まりは test_ticket_edit.py で確かめる）
        "can_edit": True,
        # 起票者は担当者でも管理者でもないため、ステータスは変えられない（test_ticket_status.py）
        "allowed_statuses": [],
        # 起票者は、公開設定を変えられる（決まりは test_ticket_visibility.py で確かめる）
        "can_change_visibility": True,
        # 社員は担当者になれない（決まりは test_ticket_assign.py で確かめる）
        "can_assign_self": False,
        # 社員は担当解除できない（決まりは test_ticket_unassign.py で確かめる）
        "can_unassign_self": False,
    }
    assert "@example.com" not in response.text


def test_unassigned_ticket_has_null_assignee(
    client: TestClient, db_session: Session, employee: User
) -> None:
    """担当者がいないチケットは、担当者名を null で返すこと。"""
    ticket = add_ticket(db_session, "未割当", employee, status=TicketStatus.NEW)
    login_as(client, employee)

    body = client.get(detail_url(ticket.id)).json()

    assert body["assignee_name"] is None
    assert body["status"] == "new"


def test_ticket_of_inactive_users_is_returned(
    client: TestClient, db_session: Session, admin: User
) -> None:
    """質問者や担当者が利用停止になっても、チケットと表示名はそのまま返すこと。"""
    inactive_employee = add_user(
        db_session, "Test.Retired", "eee@example.com", UserRole.EMPLOYEE, active=False
    )
    inactive_support = add_user(
        db_session, "Test.RetiredSupport", "fff@example.com", UserRole.SUPPORT, active=False
    )
    ticket = add_ticket(
        db_session,
        "利用停止のユーザー",
        inactive_employee,
        status=TicketStatus.ASSIGNED,
        assignee=inactive_support,
    )
    login_as(client, admin)

    body = client.get(detail_url(ticket.id)).json()

    assert body["requester_name"] == "Test.Retired"
    assert body["assignee_name"] == "Test.RetiredSupport"


def test_detail_response_is_not_cached(
    client: TestClient, db_session: Session, employee: User
) -> None:
    """チケットの情報を含む応答を、ブラウザなどに保存させないこと。"""
    ticket = add_ticket(db_session, "保存させない", employee)
    login_as(client, employee)

    response = client.get(detail_url(ticket.id))

    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize(
    "ticket_id",
    ["abc", "1.5", "1.0", "0", "-1", "01", "+1", "%201", "1_000", "2147483648", "9" * 30],
)
def test_invalid_ticket_id_is_rejected(
    client: TestClient, db_session: Session, employee: User, ticket_id: str
) -> None:
    """ID が 1〜2147483647 の数字（先頭の 0・符号・空白・小数点なし）でなければ、422 を返すこと。

    チケットの表は調べない。1 件のチケットを開く URL が 1 つになるよう、
    「01」や「1.0」のような書き方も受け付けない。
    """
    add_ticket(db_session, "ID が 1 とは限らない", employee)
    login_as(client, employee)
    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany) -> None:  # noqa: ANN001
        statements.append(statement)

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        response = client.get(detail_url(ticket_id))
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert response.status_code == 422
    # 送られた値（URL のデコード後）を応答に含めない
    assert unquote(ticket_id) not in response.text
    assert all("input" not in error for error in response.json()["detail"])
    assert not [s for s in statements if "tickets" in s]


def test_ticket_id_in_digits_is_accepted(
    client: TestClient, db_session: Session, employee: User
) -> None:
    """数字だけの ID は受け付けること（上の 422 の確認が、正しい ID まで断っていないこと）。"""
    ticket = add_ticket(db_session, "数字の ID", employee)
    login_as(client, employee)

    assert client.get(detail_url(str(ticket.id))).status_code == 200


def test_largest_ticket_id_is_accepted(client: TestClient, employee: User) -> None:
    """ID の上限（2147483647）は受け付け、チケットがなければ 404 を返すこと。"""
    login_as(client, employee)

    response = client.get(detail_url(2**31 - 1))

    assert response.status_code == 404
    assert response.json() == NOT_FOUND_BODY
