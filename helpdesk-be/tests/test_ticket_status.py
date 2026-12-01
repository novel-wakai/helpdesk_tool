"""チケットのステータスを変える API（PATCH /api/v1/tickets/{ticket_id}/status）のテスト。"""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.ticket_status import STATUS_TRANSITIONS, TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User
from app.services.ticket import StatusChangeForbiddenError, change_status
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
FORBIDDEN_BODY = {"detail": "ステータスを変更する権限がありません"}
TRANSITION_BODY = {"detail": "今のステータスからは、そのステータスに変更できません"}

# 受け入れ要件の遷移（ここに挙げたもの以外は、変えられない）
ALLOWED = {
    (TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS),
    (TicketStatus.ASSIGNED, TicketStatus.RESOLVED),
    (TicketStatus.ASSIGNED, TicketStatus.CLOSED),
    (TicketStatus.IN_PROGRESS, TicketStatus.ASSIGNED),
    (TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED),
    (TicketStatus.IN_PROGRESS, TicketStatus.CLOSED),
    (TicketStatus.RESOLVED, TicketStatus.IN_PROGRESS),
    (TicketStatus.RESOLVED, TicketStatus.CLOSED),
    (TicketStatus.CLOSED, TicketStatus.IN_PROGRESS),
}
ALL_PAIRS = [(a, b) for a in TicketStatus for b in TicketStatus]


def status_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/status"


def histories(db: Session) -> list[TicketHistory]:
    return list(db.scalars(select(TicketHistory).order_by(TicketHistory.id)))


def reload(db: Session, ticket: Ticket) -> Ticket:
    db.expire_all()
    return db.scalars(select(Ticket).where(Ticket.id == ticket.id)).one()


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
def assigned_ticket(db_session: Session, employee: User, support: User) -> Ticket:
    """社員の非公開チケット。担当者は support、ステータスは担当者割り当て済み。"""
    return add_ticket(
        db_session,
        "担当あり",
        employee,
        is_public=False,
        status=TicketStatus.ASSIGNED,
        assignee=support,
    )


def test_transitions_match_acceptance_criteria() -> None:
    """遷移の決まりが、受け入れ要件の表と一致すること（新規質問からは変えられない）。"""
    defined = {(a, b) for a, targets in STATUS_TRANSITIONS.items() for b in targets}

    assert defined == ALLOWED
    assert STATUS_TRANSITIONS[TicketStatus.NEW] == ()


# --- 変えられる人 ---


def test_status_change_requires_login(
    client: TestClient, db_session: Session, assigned_ticket: Ticket
) -> None:
    response = client.patch(status_url(assigned_ticket.id), json={"status": "in_progress"})

    assert response.status_code == 401
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED


def test_assignee_changes_status_and_history_is_recorded(
    client: TestClient, db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    """担当者は変えられ、対応者を担当者にして「ステータスを「対応中」に変更しました」と残すこと。"""
    login_as(client, support)

    response = client.patch(status_url(assigned_ticket.id), json={"status": "in_progress"})

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "in_progress"
    # 対応中からの移り先を返す（画面のボタンを出し直すため）
    assert body["allowed_statuses"] == ["assigned", "resolved", "closed"]
    assert response.headers["Cache-Control"] == "no-store"
    assert reload(db_session, assigned_ticket).status == TicketStatus.IN_PROGRESS
    [history] = histories(db_session)
    assert history.kind == TicketHistoryKind.STATUS_CHANGED
    assert history.actor_id == support.id
    assert history.content == "ステータスを「対応中」に変更しました"
    items = client.get(f"/api/v1/tickets/{assigned_ticket.id}/histories").json()["items"]
    assert items[0]["kind"] == "status_changed"
    assert items[0]["actor_name"] == "Test.Support"


def test_admin_changes_status_and_is_recorded_as_actor(
    client: TestClient, db_session: Session, admin: User, assigned_ticket: Ticket
) -> None:
    """管理者は担当でなくても変えられ、対応者は実際に変えた管理者になること。"""
    login_as(client, admin)

    response = client.patch(status_url(assigned_ticket.id), json={"status": "resolved"})

    assert response.status_code == 200
    [history] = histories(db_session)
    assert history.actor_id == admin.id
    assert history.content == "ステータスを「解決済み」に変更しました"


@pytest.mark.parametrize("role_fixture", ["employee", "other_support"])
def test_others_cannot_change_status(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    assigned_ticket: Ticket,
) -> None:
    """起票者（社員）と、担当でないサポート担当は、見られても変えられず 403 になること。"""
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.patch(status_url(assigned_ticket.id), json={"status": "in_progress"})

    assert response.status_code == 403
    assert response.json() == FORBIDDEN_BODY
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED
    assert histories(db_session) == []


def test_other_employee_gets_404_for_private_ticket(
    client: TestClient, db_session: Session, assigned_ticket: Ticket
) -> None:
    """見られないチケット（他人の非公開）は、存在しないチケットと同じ 404 になること。"""
    stranger = add_user(db_session, "Test.Employee2", "ddd@example.com", UserRole.EMPLOYEE)
    login_as(client, stranger)

    hidden = client.patch(status_url(assigned_ticket.id), json={"status": "in_progress"})
    missing = client.patch(status_url(assigned_ticket.id + 1000), json={"status": "in_progress"})

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.json() == NOT_FOUND_BODY
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED


def test_public_ticket_is_403_for_other_employee(
    client: TestClient, db_session: Session, employee: User, support: User
) -> None:
    """他人の公開チケットは見られるので、変えられないときは 403 になること。"""
    ticket = add_ticket(
        db_session, "公開", employee, is_public=True, status=TicketStatus.ASSIGNED, assignee=support
    )
    stranger = add_user(db_session, "Test.Employee2", "ddd@example.com", UserRole.EMPLOYEE)
    login_as(client, stranger)

    assert client.patch(status_url(ticket.id), json={"status": "closed"}).status_code == 403


# --- 遷移 ---


@pytest.mark.parametrize(("current", "target"), ALL_PAIRS)
def test_transition_rules(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    current: TicketStatus,
    target: TicketStatus,
) -> None:
    """決まりにある遷移だけを受け付け、ほか（同じステータスを含む）は 409 で、何も変えないこと。

    担当者の確かめ方によらず決まりを確かめるため、担当者で試す（新規質問も担当者付きにする）。
    """
    ticket = add_ticket(db_session, "遷移", employee, status=current, assignee=support)
    login_as(client, support)

    response = client.patch(status_url(ticket.id), json={"status": target.value})

    if (current, target) in ALLOWED:
        assert response.status_code == 200
        assert reload(db_session, ticket).status == target
        assert len(histories(db_session)) == 1
    else:
        assert response.status_code == 409
        assert response.json() == TRANSITION_BODY
        assert reload(db_session, ticket).status == current
        assert histories(db_session) == []


def test_admin_cannot_change_new_ticket(
    client: TestClient, db_session: Session, employee: User, admin: User
) -> None:
    """管理者も、新規質問からは変えられないこと（担当者になる操作で進む）。"""
    ticket = add_ticket(db_session, "新規", employee, status=TicketStatus.NEW)
    login_as(client, admin)

    assert client.patch(status_url(ticket.id), json={"status": "assigned"}).status_code == 409


def test_forbidden_is_checked_before_transition(
    client: TestClient, db_session: Session, employee: User, assigned_ticket: Ticket
) -> None:
    """変えられない人には、遷移の決まりによらず 403 を返すこと（権限の確認が先）。"""
    login_as(client, employee)

    assert client.patch(status_url(assigned_ticket.id), json={"status": "new"}).status_code == 403


# --- 詳細の allowed_statuses ---


@pytest.mark.parametrize("status", list(TicketStatus))
def test_detail_allowed_statuses_for_assignee(
    client: TestClient, db_session: Session, employee: User, support: User, status: TicketStatus
) -> None:
    """担当者には、今のステータスから移れる先を返すこと。"""
    ticket = add_ticket(db_session, "詳細", employee, status=status, assignee=support)
    login_as(client, support)

    body = client.get(f"/api/v1/tickets/{ticket.id}").json()

    assert body["allowed_statuses"] == [s.value for s in STATUS_TRANSITIONS[status]]


@pytest.mark.parametrize(
    ("role_fixture", "expected"),
    [
        ("employee", []),
        ("other_support", []),
        ("admin", ["in_progress", "resolved", "closed"]),
    ],
)
def test_detail_allowed_statuses_by_role(
    client: TestClient,
    request: pytest.FixtureRequest,
    role_fixture: str,
    expected: list[str],
    assigned_ticket: Ticket,
) -> None:
    """起票者・担当でないサポート担当には空、管理者には移れる先を返すこと。"""
    login_as(client, request.getfixturevalue(role_fixture))

    body = client.get(f"/api/v1/tickets/{assigned_ticket.id}").json()

    assert body["allowed_statuses"] == expected


# --- 入力の確認 ---


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({}, id="項目なし"),
        pytest.param({"status": "unknown"}, id="知らないステータス"),
        pytest.param({"status": "IN_PROGRESS"}, id="大文字"),
        pytest.param({"status": "対応中"}, id="日本語"),
        pytest.param({"status": 1}, id="数"),
        pytest.param({"status": None}, id="null"),
        pytest.param({"status": "in_progress", "assignee_id": 1}, id="知らない項目"),
    ],
)
def test_invalid_input_is_rejected(
    client: TestClient,
    db_session: Session,
    support: User,
    assigned_ticket: Ticket,
    body: dict[str, Any],
) -> None:
    login_as(client, support)

    response = client.patch(status_url(assigned_ticket.id), json=body)

    assert response.status_code == 422
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED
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
    assigned_ticket: Ticket,
    headers: dict[str, str],
) -> None:
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。"""
    login_as(client, support)

    response = client.patch(
        status_url(assigned_ticket.id), content=json.dumps({"status": "closed"}), headers=headers
    )

    assert response.status_code == 422
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED


def test_form_body_is_rejected(
    client: TestClient, db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    login_as(client, support)

    response = client.patch(status_url(assigned_ticket.id), data={"status": "closed"})

    assert response.status_code == 422
    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "2147483648"])
def test_invalid_ticket_id_is_rejected(client: TestClient, support: User, ticket_id: str) -> None:
    login_as(client, support)

    assert client.patch(status_url(ticket_id), json={"status": "closed"}).status_code == 422


def test_status_change_affects_edit_lock(
    client: TestClient, db_session: Session, employee: User, support: User, assigned_ticket: Ticket
) -> None:
    """解決済みにすると、起票者は要件・詳細を変えられなくなること（チケットの変更の決まり）。"""
    login_as(client, support)
    client.patch(status_url(assigned_ticket.id), json={"status": "resolved"})
    login_as(client, employee)

    assert client.get(f"/api/v1/tickets/{assigned_ticket.id}").json()["can_edit"] is False


def test_permission_is_checked_after_locking_the_row(
    db_session: Session, support: User, other_support: User, assigned_ticket: Ticket
) -> None:
    """変えてよい人かは、行をロックしてから、DB の最新の担当者で確かめること。

    手元（セッション）に読み込んだチケットは担当者が support のまま、DB の行だけを別の担当者に替えて
    から呼ぶ（画面を開いてから変えるまでの間に、ほかの人が担当を替えた場合）。手元の古い値ではなく、
    ロックして読み直した値で判断することを確かめる。
    """
    assert assigned_ticket.assignee_id == support.id
    db_session.execute(
        update(Ticket)
        .where(Ticket.id == assigned_ticket.id)
        .values(assignee_id=other_support.id)
        .execution_options(synchronize_session=False)
    )
    # 手元のチケットは、まだ古い担当者のまま
    assert assigned_ticket.assignee_id == support.id

    with pytest.raises(StatusChangeForbiddenError):
        change_status(db_session, support, assigned_ticket.id, status=TicketStatus.IN_PROGRESS)

    assert reload(db_session, assigned_ticket).status == TicketStatus.ASSIGNED
    assert histories(db_session) == []
