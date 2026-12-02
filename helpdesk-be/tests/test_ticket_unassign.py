"""担当解除（PATCH /api/v1/tickets/{ticket_id}/assignee に assignee_id: null）のテスト。"""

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
from app.services.ticket import UnassignConflictError, unassign_self
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
FORBIDDEN_BODY = {"detail": "担当を解除する権限がありません"}
CONFLICT_BODY = {"detail": "担当を解除できません。担当者かステータスが変わっています"}
UNASSIGN = {"assignee_id": None}


def assignee_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/assignee"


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


def assert_unchanged(db: Session, ticket: Ticket, assignee: User) -> None:
    current = reload(db, ticket)
    assert current.assignee_id == assignee.id
    assert current.status == TicketStatus.ASSIGNED
    assert histories(db) == []


# --- 解除できる人 ---


def test_unassign_requires_login(
    client: TestClient, db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    response = client.patch(assignee_url(assigned_ticket.id), json=UNASSIGN)

    assert response.status_code == 401
    assert_unchanged(db_session, assigned_ticket, support)


@pytest.mark.parametrize("ticket_status", [TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS])
def test_assignee_unassigns_and_history_is_recorded_as_system(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    ticket_status: TicketStatus,
) -> None:
    """担当者を外して新規質問に戻し、対応者がシステムの履歴を 1 件残すこと（受け入れ要件 3）。"""
    ticket = add_ticket(db_session, "担当あり", employee, status=ticket_status, assignee=support)
    login_as(client, support)

    response = client.patch(assignee_url(ticket.id), json=UNASSIGN)

    assert response.status_code == 200
    body = response.json()
    assert body["assignee_name"] is None
    assert body["status"] == "new"
    # 担当から外れたので、担当者になるボタンが復活する（受け入れ要件 4）。ステータスは変えられない
    assert body["can_assign_self"] is True
    assert body["can_unassign_self"] is False
    assert body["allowed_statuses"] == []
    assert response.headers["Cache-Control"] == "no-store"
    current = reload(db_session, ticket)
    assert current.assignee_id is None
    assert current.status == TicketStatus.NEW
    [history] = histories(db_session)
    assert history.kind == TicketHistoryKind.UNASSIGNED
    assert history.actor_id is None
    assert history.content == "担当者 Test.Support の担当を解除しました"
    items = client.get(f"/api/v1/tickets/{ticket.id}/histories").json()["items"]
    assert items[0]["kind"] == "unassigned"
    assert items[0]["actor_name"] is None


@pytest.mark.parametrize("role_fixture", ["employee", "admin"])
def test_non_support_cannot_unassign(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    support: User,
    assigned_ticket: Ticket,
) -> None:
    """サポート担当でない人（起票者の社員・管理者）は、見られても 403 になること。"""
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.patch(assignee_url(assigned_ticket.id), json=UNASSIGN)

    assert response.status_code == 403
    assert response.json() == FORBIDDEN_BODY
    assert_unchanged(db_session, assigned_ticket, support)


def test_admin_cannot_unassign_even_if_assignee(
    client: TestClient, db_session: Session, employee: User, admin: User
) -> None:
    """管理者は、担当者になっていても（データ上）解除できず 403 になること（業務の決まり）。"""
    ticket = add_ticket(
        db_session, "管理者が担当", employee, status=TicketStatus.ASSIGNED, assignee=admin
    )
    login_as(client, admin)

    response = client.patch(assignee_url(ticket.id), json=UNASSIGN)

    assert response.status_code == 403
    assert reload(db_session, ticket).assignee_id == admin.id
    assert client.get(f"/api/v1/tickets/{ticket.id}").json()["can_unassign_self"] is False


def test_other_support_gets_409(
    client: TestClient,
    db_session: Session,
    support: User,
    other_support: User,
    assigned_ticket: Ticket,
) -> None:
    """担当者でないサポート担当は、ほかの人の担当を解除できず 409 になること。"""
    login_as(client, other_support)

    response = client.patch(assignee_url(assigned_ticket.id), json=UNASSIGN)

    assert response.status_code == 409
    assert response.json() == CONFLICT_BODY
    assert_unchanged(db_session, assigned_ticket, support)


def test_other_employee_gets_404_for_private_ticket(
    client: TestClient, db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    """見られないチケット（他人の非公開）は、存在しないチケットと同じ 404 になること。"""
    stranger = add_user(db_session, "Test.Employee2", "ddd@example.com", UserRole.EMPLOYEE)
    login_as(client, stranger)

    hidden = client.patch(assignee_url(assigned_ticket.id), json=UNASSIGN)
    missing = client.patch(assignee_url(assigned_ticket.id + 1000), json=UNASSIGN)

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.json() == NOT_FOUND_BODY
    assert_unchanged(db_session, assigned_ticket, support)


# --- 解除できるステータス ---


@pytest.mark.parametrize(
    "ticket_status", [TicketStatus.NEW, TicketStatus.RESOLVED, TicketStatus.CLOSED]
)
def test_only_assigned_or_in_progress_can_be_unassigned(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    ticket_status: TicketStatus,
) -> None:
    """担当者割り当て済み・対応中でなければ、担当者でも 409 で変えないこと（受け入れ要件 2）。"""
    ticket = add_ticket(db_session, "担当あり", employee, status=ticket_status, assignee=support)
    login_as(client, support)

    response = client.patch(assignee_url(ticket.id), json=UNASSIGN)

    assert response.status_code == 409
    current = reload(db_session, ticket)
    assert current.assignee_id == support.id
    assert current.status == ticket_status
    assert histories(db_session) == []


def test_unassigned_ticket_is_409(
    client: TestClient, db_session: Session, employee: User, support: User
) -> None:
    """担当者のいないチケットは 409 になること。"""
    ticket = add_ticket(db_session, "担当なし", employee)
    login_as(client, support)

    assert client.patch(assignee_url(ticket.id), json=UNASSIGN).status_code == 409
    assert histories(db_session) == []


def test_state_is_checked_after_locking_the_row(
    db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    """担当者か・解除できるステータスかは、行をロックしてから、DB の最新の値で確かめること。

    手元（セッション）のチケットは担当者割り当て済みのまま、DB の行だけを解決済みに変えてから呼ぶ
    （画面を開いてから押すまでの間に、ステータスが変わった場合）。
    """
    db_session.execute(
        update(Ticket)
        .where(Ticket.id == assigned_ticket.id)
        .values(status=TicketStatus.RESOLVED)
        .execution_options(synchronize_session=False)
    )
    assert assigned_ticket.status == TicketStatus.ASSIGNED

    with pytest.raises(UnassignConflictError):
        unassign_self(db_session, support, assigned_ticket.id)

    current = reload(db_session, assigned_ticket)
    assert current.status == TicketStatus.RESOLVED
    assert current.assignee_id == support.id
    assert histories(db_session) == []


def test_another_support_can_assign_after_unassign(
    client: TestClient,
    db_session: Session,
    support: User,
    other_support: User,
    assigned_ticket: Ticket,
) -> None:
    """担当を解除すると、ほかのサポート担当が担当者になれること（受け入れ要件 4）。"""
    login_as(client, support)
    assert client.patch(assignee_url(assigned_ticket.id), json=UNASSIGN).is_success
    login_as(client, other_support)

    response = client.patch(
        assignee_url(assigned_ticket.id), json={"assignee_id": other_support.id}
    )

    assert response.status_code == 200
    assert response.json()["assignee_name"] == "Test.Support2"
    assert [h.kind for h in histories(db_session)] == [
        TicketHistoryKind.UNASSIGNED,
        TicketHistoryKind.ASSIGNED,
    ]


# --- 詳細の can_unassign_self ---


@pytest.mark.parametrize("ticket_status", list(TicketStatus))
def test_detail_can_unassign_self_for_assignee(
    client: TestClient,
    db_session: Session,
    employee: User,
    support: User,
    ticket_status: TicketStatus,
) -> None:
    """担当者には、担当者割り当て済み・対応中のときだけ true を返すこと（受け入れ要件 1・2）。"""
    ticket = add_ticket(db_session, "担当あり", employee, status=ticket_status, assignee=support)
    login_as(client, support)

    body = client.get(f"/api/v1/tickets/{ticket.id}").json()

    expected = ticket_status in (TicketStatus.ASSIGNED, TicketStatus.IN_PROGRESS)
    assert body["can_unassign_self"] is expected


@pytest.mark.parametrize("role_fixture", ["employee", "other_support", "admin"])
def test_detail_can_unassign_self_is_false_for_others(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    assigned_ticket: Ticket,
) -> None:
    login_as(client, request.getfixturevalue(role_fixture))

    assert client.get(f"/api/v1/tickets/{assigned_ticket.id}").json()["can_unassign_self"] is False


# --- 入力の確認 ---


def test_missing_assignee_id_is_rejected(
    client: TestClient, db_session: Session, support: User, assigned_ticket: Ticket
) -> None:
    """項目を省いたときは、解除しないこと（null を送ったときだけ解除する）。"""
    login_as(client, support)

    response = client.patch(assignee_url(assigned_ticket.id), json={})

    assert response.status_code == 422
    assert_unchanged(db_session, assigned_ticket, support)
