"""チケットの要件・詳細を変える API（PATCH /api/v1/tickets/{ticket_id}）のテスト。"""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.ticket_status import TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
FORBIDDEN_BODY = {"detail": "チケットを変更する権限がありません"}
LOCKED_BODY = {"detail": "解決済み・クローズのチケットは変更できません"}
VALID_BODY = {"title": "新しい要件", "detail": "新しい詳細\n2 行目"}


def ticket_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}"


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
def own_ticket(db_session: Session, employee: User) -> Ticket:
    """社員（employee）の非公開チケット（新規質問）。要件は「元の要件」、詳細は「元の要件の詳細」。"""
    return add_ticket(db_session, "元の要件", employee, is_public=False)


# --- 変えられる人 ---


def test_edit_requires_login(client: TestClient, db_session: Session, own_ticket: Ticket) -> None:
    """ログインしていなければ 401 を返し、何も変えないこと。"""
    response = client.patch(ticket_url(own_ticket.id), json=VALID_BODY)

    assert response.status_code == 401
    assert reload(db_session, own_ticket).title == "元の要件"


def test_requester_can_edit_title_and_detail(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """起票した本人は、要件と詳細を変えられること。詳細と同じ形で返すこと。"""
    login_as(client, employee)

    response = client.patch(ticket_url(own_ticket.id), json=VALID_BODY)

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == own_ticket.id
    assert body["title"] == "新しい要件"
    assert body["detail"] == "新しい詳細\n2 行目"
    assert body["can_edit"] is True
    assert "@example.com" not in response.text
    assert response.headers["Cache-Control"] == "no-store"
    saved = reload(db_session, own_ticket)
    assert (saved.title, saved.detail) == ("新しい要件", "新しい詳細\n2 行目")
    # 要件・詳細のほかは変えない
    assert saved.status == TicketStatus.NEW
    assert saved.is_public is False
    assert saved.requester_id == employee.id


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_cannot_edit(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    own_ticket: Ticket,
) -> None:
    """サポート担当・管理者は、見られるチケットでも変えられず 403 になること。

    変えられるのは起票者だけ。
    """
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.patch(ticket_url(own_ticket.id), json=VALID_BODY)

    assert response.status_code == 403
    assert response.json() == FORBIDDEN_BODY
    assert reload(db_session, own_ticket).title == "元の要件"
    assert histories(db_session) == []


def test_assignee_cannot_edit(
    client: TestClient, db_session: Session, employee: User, support: User
) -> None:
    """担当者（サポート担当）も変えられないこと。"""
    ticket = add_ticket(
        db_session, "担当あり", employee, status=TicketStatus.IN_PROGRESS, assignee=support
    )
    login_as(client, support)

    assert client.patch(ticket_url(ticket.id), json=VALID_BODY).status_code == 403


def test_other_employee_cannot_edit_public_ticket(
    client: TestClient, db_session: Session, employee: User, other_employee: User
) -> None:
    """他人の公開チケットは見られるが、変えられず 403 になること。"""
    ticket = add_ticket(db_session, "他人の公開", other_employee, is_public=True)
    login_as(client, employee)

    response = client.patch(ticket_url(ticket.id), json=VALID_BODY)

    assert response.status_code == 403
    assert reload(db_session, ticket).title == "他人の公開"


def test_other_employee_gets_404_for_private_ticket(
    client: TestClient, db_session: Session, employee: User, other_employee: User
) -> None:
    """他人の非公開チケットは、存在しないチケットと同じ 404 になること（403 にしない）。"""
    ticket = add_ticket(db_session, "他人の非公開", other_employee, is_public=False)
    login_as(client, employee)

    hidden = client.patch(ticket_url(ticket.id), json=VALID_BODY)
    missing = client.patch(ticket_url(ticket.id + 1000), json=VALID_BODY)

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.json() == NOT_FOUND_BODY
    assert reload(db_session, ticket).title == "他人の非公開"


# --- 変えられる時期 ---


@pytest.mark.parametrize("status", [TicketStatus.RESOLVED, TicketStatus.CLOSED])
def test_resolved_or_closed_ticket_cannot_be_edited(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    status: TicketStatus,
) -> None:
    """解決済み・クローズのチケットは、起票者でも変えられず 409 になること。"""
    ticket = add_ticket(db_session, "終わった", employee, status=status, assignee=support)
    login_as(client, employee)

    response = client.patch(ticket_url(ticket.id), json=VALID_BODY)

    assert response.status_code == 409
    assert response.json() == LOCKED_BODY
    assert reload(db_session, ticket).title == "終わった"
    assert histories(db_session) == []


@pytest.mark.parametrize(
    "status", [TicketStatus.NEW, TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS]
)
def test_open_ticket_can_be_edited(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    status: TicketStatus,
) -> None:
    """新規質問・担当者割り当て済み・対応中なら、起票者は変えられること。

    ステータスと担当者は変えない。
    """
    assignee = None if status == TicketStatus.NEW else support
    ticket = add_ticket(db_session, "対応前後", employee, status=status, assignee=assignee)
    login_as(client, employee)

    response = client.patch(ticket_url(ticket.id), json=VALID_BODY)

    assert response.status_code == 200
    assert response.json()["status"] == status.value
    saved = reload(db_session, ticket)
    assert saved.title == "新しい要件"
    assert saved.status == status
    assert saved.assignee_id == (assignee.id if assignee else None)


def test_other_employee_gets_403_even_if_resolved(
    client: TestClient, db_session: Session, employee: User, other_employee: User
) -> None:
    """起票者でない人には、ステータスによらず 403 を返すこと（権限の確認が先）。"""
    ticket = add_ticket(db_session, "他人の解決済み", other_employee, status=TicketStatus.RESOLVED)
    login_as(client, employee)

    assert client.patch(ticket_url(ticket.id), json=VALID_BODY).status_code == 403


# --- 詳細の can_edit ---


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (TicketStatus.NEW, True),
        (TicketStatus.ASSIGNED, True),
        (TicketStatus.IN_PROGRESS, True),
        (TicketStatus.RESOLVED, False),
        (TicketStatus.CLOSED, False),
    ],
)
def test_detail_can_edit_for_requester_depends_on_status(
    client: TestClient,
    db_session: Session,
    employee: User,
    status: TicketStatus,
    expected: bool,
) -> None:
    """詳細の can_edit は、起票者には、解決済み・クローズでないときだけ true になること。"""
    ticket = add_ticket(db_session, "状態", employee, status=status)
    login_as(client, employee)

    assert client.get(ticket_url(ticket.id)).json()["can_edit"] is expected


@pytest.mark.parametrize("role_fixture", ["other_employee", "support", "admin"])
def test_detail_can_edit_is_false_for_others(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    employee: User,
) -> None:
    """起票者でない人には、詳細の can_edit が false になること。"""
    ticket = add_ticket(db_session, "公開", employee, is_public=True)
    login_as(client, request.getfixturevalue(role_fixture))

    assert client.get(ticket_url(ticket.id)).json()["can_edit"] is False


# --- 対応履歴 ---


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"title": "新しい要件", "detail": "元の要件の詳細"}, "要件を変更しました"),
        ({"title": "元の要件", "detail": "新しい詳細"}, "詳細を変更しました"),
        ({"title": "新しい要件", "detail": "新しい詳細"}, "要件と詳細を変更しました"),
    ],
)
def test_edit_is_recorded_in_histories(
    client: TestClient,
    db_session: Session,
    employee: User,
    own_ticket: Ticket,
    body: dict[str, str],
    message: str,
) -> None:
    """変えた項目が分かる文を、対応者を起票者にして対応履歴に残すこと（変更前の文章は残さない）。"""
    login_as(client, employee)

    client.patch(ticket_url(own_ticket.id), json=body)

    [history] = histories(db_session)
    assert history.ticket_id == own_ticket.id
    assert history.kind == TicketHistoryKind.TICKET_UPDATED
    assert history.actor_id == employee.id
    assert history.content == message
    items = client.get(f"{ticket_url(own_ticket.id)}/histories").json()["items"]
    assert items[0]["kind"] == "ticket_updated"
    assert items[0]["actor_name"] == "Test.Employee"
    assert items[0]["content"] == message


def test_no_change_is_not_recorded(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """何も変えずに保存したときは、対応履歴に残さず、そのまま返すこと。"""
    login_as(client, employee)

    response = client.patch(
        ticket_url(own_ticket.id), json={"title": "元の要件", "detail": "元の要件の詳細"}
    )

    assert response.status_code == 200
    assert response.json()["title"] == "元の要件"
    assert histories(db_session) == []


def test_title_edges_are_trimmed_before_comparing(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """要件は前後の空白を取り除いてから比べる（空白を足しただけでは、変えたことにしない）。"""
    login_as(client, employee)

    client.patch(
        ticket_url(own_ticket.id), json={"title": "  元の要件 ", "detail": "元の要件の詳細"}
    )

    assert reload(db_session, own_ticket).title == "元の要件"
    assert histories(db_session) == []


# --- 入力の確認 ---


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({"title": "要件だけ"}, id="詳細なし"),
        pytest.param({"detail": "詳細だけ"}, id="要件なし"),
        pytest.param({"title": " ", "detail": "詳細"}, id="要件が空白だけ"),
        pytest.param({"title": "あ" * 101, "detail": "詳細"}, id="要件101文字"),
        pytest.param({"title": "改行\nあり", "detail": "詳細"}, id="要件に改行"),
        pytest.param({"title": "向き‮", "detail": "詳細"}, id="要件に向きの制御文字"),
        pytest.param({"title": "要件", "detail": "​\n"}, id="詳細が見えない文字だけ"),
        pytest.param({"title": "要件", "detail": "あ" * 1001}, id="詳細1001文字"),
        pytest.param({"title": "要件", "detail": "制御\u0000"}, id="詳細に制御文字"),
        pytest.param({**VALID_BODY, "is_public": True}, id="公開設定を指定"),
        pytest.param({**VALID_BODY, "status": "closed"}, id="ステータスを指定"),
        pytest.param({**VALID_BODY, "requester_id": 1}, id="質問者を指定"),
        pytest.param({"title": 1, "detail": "詳細"}, id="要件が文字でない"),
    ],
)
def test_invalid_input_is_rejected(
    client: TestClient,
    db_session: Session,
    employee: User,
    own_ticket: Ticket,
    body: dict[str, Any],
) -> None:
    """入力に誤りがあれば 422 を返し、何も変えないこと（ルールは登録と同じ）。"""
    login_as(client, employee)

    response = client.patch(ticket_url(own_ticket.id), json=body)

    assert response.status_code == 422
    assert reload(db_session, own_ticket).title == "元の要件"
    assert histories(db_session) == []


def test_validation_error_does_not_echo_input(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    """422 の応答に、送られてきた値を含めないこと。"""
    login_as(client, employee)

    response = client.patch(
        ticket_url(own_ticket.id), json={"title": "要件", "detail": "秘密のメモ" + "あ" * 1000}
    )

    assert response.status_code == 422
    assert "秘密のメモ" not in response.text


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
    employee: User,
    own_ticket: Ticket,
    headers: dict[str, str],
) -> None:
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。"""
    login_as(client, employee)

    response = client.patch(
        ticket_url(own_ticket.id), content=json.dumps(VALID_BODY), headers=headers
    )

    assert response.status_code == 422
    assert reload(db_session, own_ticket).title == "元の要件"


def test_form_body_is_rejected(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """JSON 以外の本文（フォーム）は受け付けないこと（CSRF の対策）。"""
    login_as(client, employee)

    response = client.patch(ticket_url(own_ticket.id), data=VALID_BODY)

    assert response.status_code == 422
    assert reload(db_session, own_ticket).title == "元の要件"


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "2147483648"])
def test_invalid_ticket_id_is_rejected(client: TestClient, employee: User, ticket_id: str) -> None:
    login_as(client, employee)

    assert client.patch(ticket_url(ticket_id), json=VALID_BODY).status_code == 422


def test_count_is_unchanged_on_success(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """変えても、チケットは増えないこと（新しく作らず、同じチケットを変える）。"""
    login_as(client, employee)
    before = db_session.scalar(select(func.count()).select_from(Ticket))

    client.patch(ticket_url(own_ticket.id), json=VALID_BODY)

    assert db_session.scalar(select(func.count()).select_from(Ticket)) == before
