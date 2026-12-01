"""質疑応答と対応履歴の API のテスト。

- POST /api/v1/tickets/{ticket_id}/comments（質疑応答を送る）
- GET /api/v1/tickets/{ticket_id}/histories（対応履歴を見る）
"""

import json
from collections.abc import Mapping
from datetime import datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User
from tests.test_tickets import add_ticket, add_user, login_as

NOT_FOUND_BODY = {"detail": "チケットが見つかりません"}
VALID_BODY = {"content": "1 行目\n2 行目"}


def comments_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/comments"


def histories_url(ticket_id: int | str) -> str:
    return f"/api/v1/tickets/{ticket_id}/histories"


def history_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(TicketHistory)) or 0


def add_history(
    db: Session,
    ticket: Ticket,
    actor: User | None,
    content: str,
    created_at: datetime,
    *,
    kind: TicketHistoryKind = TicketHistoryKind.COMMENT,
    parent: TicketHistory | None = None,
) -> TicketHistory:
    history = TicketHistory(
        ticket_id=ticket.id,
        kind=kind,
        actor_id=actor.id if actor else None,
        content=content,
        created_at=created_at,
        parent_id=parent.id if parent else None,
    )
    db.add(history)
    db.flush()
    return history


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
def own_ticket(db_session: Session, employee: User) -> Ticket:
    """社員（employee）の非公開チケット。"""
    return add_ticket(db_session, "自分の非公開", employee, is_public=False)


@pytest.fixture
def others_public(db_session: Session, other_employee: User) -> Ticket:
    return add_ticket(db_session, "他人の公開", other_employee, is_public=True)


@pytest.fixture
def others_private(db_session: Session, other_employee: User) -> Ticket:
    return add_ticket(db_session, "他人の非公開", other_employee, is_public=False)


# --- 質疑応答を送る（POST /tickets/{ticket_id}/comments） ---


def test_comment_requires_login(
    client: TestClient, db_session: Session, own_ticket: Ticket
) -> None:
    """ログインしていなければ 401 を返し、何も残さないこと。"""
    response = client.post(comments_url(own_ticket.id), json=VALID_BODY)

    assert response.status_code == 401
    assert history_count(db_session) == 0


def test_comment_requires_login_before_checking_input(
    client: TestClient, db_session: Session, own_ticket: Ticket
) -> None:
    """ログインしていなければ、入力に誤りがあっても 401 を返すこと（ログインの確認が先）。"""
    response = client.post(comments_url(own_ticket.id), json={"content": ""})

    assert response.status_code == 401
    assert history_count(db_session) == 0


def test_invalid_input_to_hidden_ticket_is_same_as_missing_ticket(
    client: TestClient, employee: User, others_private: Ticket
) -> None:
    """見られないチケットに誤った入力を送ると、存在しないチケットと同じ 422 を返すこと。

    入力の確認はチケットを調べる前に行うため、応答からチケットがあるかどうかは分からない。
    """
    login_as(client, employee)

    hidden = client.post(comments_url(others_private.id), json={"content": ""})
    missing = client.post(comments_url(others_private.id + 1000), json={"content": ""})

    assert hidden.status_code == 422
    assert hidden.json() == missing.json()
    assert headers_without_varying(hidden.headers) == headers_without_varying(missing.headers)


def test_employee_posts_comment_to_own_ticket(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """自分のチケットに送ると、対応者をログイン中のユーザーにして対応履歴に残し、201 で返すこと。

    改行や前後の空白は、送られたまま残す。
    """
    login_as(client, employee)
    content = "  1 行目\n\t2 行目 <b>タグ</b>\n"

    response = client.post(comments_url(own_ticket.id), json={"content": content})

    assert response.status_code == 201
    body = response.json()
    assert body["kind"] == "comment"
    assert body["actor_name"] == "Test.Employee"
    assert body["content"] == content
    assert body["created_at"].endswith("Z")
    assert set(body) == {"id", "kind", "created_at", "actor_name", "content", "parent_id"}
    assert body["parent_id"] is None
    assert "@example.com" not in response.text
    history = db_session.scalars(select(TicketHistory)).one()
    assert history.id == body["id"]
    assert history.ticket_id == own_ticket.id
    assert history.actor_id == employee.id
    assert history.kind == TicketHistoryKind.COMMENT
    assert history.content == content


def test_employee_can_comment_on_others_public_ticket(
    client: TestClient, db_session: Session, employee: User, others_public: Ticket
) -> None:
    """社員は、他人の公開チケットにも送れること（見られるチケットには、誰でも送れる）。"""
    login_as(client, employee)

    response = client.post(comments_url(others_public.id), json=VALID_BODY)

    assert response.status_code == 201
    assert response.json()["actor_name"] == "Test.Employee"
    assert history_count(db_session) == 1


def test_employee_cannot_comment_on_others_private_ticket(
    client: TestClient, db_session: Session, employee: User, others_private: Ticket
) -> None:
    """社員が他人の非公開チケットに送ると、存在しないチケットと同じ 404 を返すこと。

    何も残さない。
    """
    login_as(client, employee)

    hidden = client.post(comments_url(others_private.id), json=VALID_BODY)
    missing = client.post(comments_url(others_private.id + 1000), json=VALID_BODY)

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.status_code == 404
    assert missing.json() == NOT_FOUND_BODY
    assert headers_without_varying(hidden.headers) == headers_without_varying(missing.headers)
    assert history_count(db_session) == 0


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_can_comment_on_private_ticket(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    others_private: Ticket,
) -> None:
    """サポート担当と管理者は、担当でない非公開チケットにも送れること。"""
    user = request.getfixturevalue(role_fixture)
    login_as(client, user)

    response = client.post(comments_url(others_private.id), json=VALID_BODY)

    assert response.status_code == 201
    assert response.json()["actor_name"] == user.display_name
    assert history_count(db_session) == 1


def test_posted_comment_appears_in_histories(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    """送った質疑応答が、対応履歴に表示されること（受け入れ要件）。"""
    login_as(client, employee)

    posted = client.post(comments_url(own_ticket.id), json=VALID_BODY).json()
    items = client.get(histories_url(own_ticket.id)).json()["items"]

    assert items == [posted]


def test_comment_response_is_not_cached(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    """チケットの情報を含む応答を、ブラウザなどに保存させないこと。"""
    login_as(client, employee)

    response = client.post(comments_url(own_ticket.id), json=VALID_BODY)

    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize(
    "content",
    [
        pytest.param("あ" * 1000, id="1000文字"),
        pytest.param("😀" * 1000, id="絵文字1000文字"),
        pytest.param("1 行目\r\n2 行目\tタブ", id="改行とタブ"),
        pytest.param("👨‍👩‍👧", id="幅のない文字を含む組み合わせた絵文字"),
    ],
)
def test_valid_comments(
    client: TestClient, employee: User, own_ticket: Ticket, content: str
) -> None:
    login_as(client, employee)

    response = client.post(comments_url(own_ticket.id), json={"content": content})

    assert response.status_code == 201
    assert response.json()["content"] == content


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({}, id="項目なし"),
        pytest.param({"content": ""}, id="空"),
        pytest.param({"content": " \n\t　"}, id="空白と改行だけ"),
        pytest.param({"content": "​\n﻿"}, id="幅のない文字とBOMだけ"),
        pytest.param({"content": "あ" * 1001}, id="1001文字"),
        pytest.param({"content": "あ" * 10_001}, id="とても長い"),
        pytest.param({"content": "制御\u0000文字"}, id="制御文字"),
        pytest.param({"content": "削除\u007f文字"}, id="DEL"),
        pytest.param({"content": "C1\u0085文字"}, id="NEL"),
        pytest.param({"content": "行 区切り"}, id="行区切り"),
        pytest.param({"content": "段落 区切り"}, id="段落区切り"),
        pytest.param({"content": "請求書‮fdp.exe"}, id="右から左への上書き"),
        pytest.param({"content": "向き⁦分離"}, id="U+2066"),
        pytest.param({"content": "向き‏目印"}, id="RLM"),
        pytest.param({"content": 123}, id="文字でない"),
        pytest.param({"content": None}, id="null"),
        pytest.param({"content": ["配列"]}, id="配列"),
        pytest.param({**VALID_BODY, "actor_id": 1}, id="対応者を指定"),
        pytest.param({**VALID_BODY, "kind": "comment"}, id="種類を指定"),
        pytest.param({**VALID_BODY, "created_at": "2026-01-01T00:00:00Z"}, id="日時を指定"),
    ],
)
def test_invalid_comment_is_rejected(
    client: TestClient,
    db_session: Session,
    employee: User,
    own_ticket: Ticket,
    body: dict[str, Any],
) -> None:
    """入力に誤りがあれば 422 を返し、何も残さないこと。

    対応者・種類・日時は BE が決める（送られてきたら、知らない項目として断る）。
    """
    login_as(client, employee)

    response = client.post(comments_url(own_ticket.id), json=body)

    assert response.status_code == 422
    assert history_count(db_session) == 0


def test_lone_surrogate_is_rejected(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """対になっていないサロゲート（DB に保存できない文字）は 422 にし、500 にしないこと。"""
    login_as(client, employee)

    response = client.post(
        comments_url(own_ticket.id),
        content='{"content": "a\\ud800b"}',
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422
    assert history_count(db_session) == 0


def test_validation_error_does_not_echo_input(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    """422 の応答に、送られてきた値を含めないこと。"""
    login_as(client, employee)

    response = client.post(
        comments_url(own_ticket.id), json={"content": "秘密のメモ" + "あ" * 1000}
    )

    assert response.status_code == 422
    assert "秘密のメモ" not in response.text


def test_form_body_is_rejected(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """JSON 以外の本文（フォーム）は受け付けないこと（CSRF の対策）。"""
    login_as(client, employee)

    response = client.post(comments_url(own_ticket.id), data={"content": "フォーム"})

    assert response.status_code == 422
    assert history_count(db_session) == 0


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
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。

    text/plain などは、ほかのサイトから事前の確認（preflight）なしで送れるため。
    """
    login_as(client, employee)

    response = client.post(
        comments_url(own_ticket.id), content=json.dumps(VALID_BODY), headers=headers
    )

    assert response.status_code == 422
    assert history_count(db_session) == 0


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "+1", "1.0", "2147483648"])
def test_comment_with_invalid_ticket_id_is_rejected(
    client: TestClient, db_session: Session, employee: User, ticket_id: str
) -> None:
    """ID が 1〜2147483647 の数字でなければ 422 を返し、何も残さないこと。

    詳細の API と同じ決まり。
    """
    add_ticket(db_session, "ID が 1 とは限らない", employee)
    login_as(client, employee)

    response = client.post(comments_url(ticket_id), json=VALID_BODY)

    assert response.status_code == 422
    assert history_count(db_session) == 0


# --- 対応履歴を見る（GET /tickets/{ticket_id}/histories） ---


def test_histories_require_login(client: TestClient, db_session: Session, employee: User) -> None:
    """ログインしていなければ 401 を返し、対応履歴を返さないこと。"""
    ticket = add_ticket(db_session, "履歴", employee)
    add_history(db_session, ticket, employee, "見せない内容", datetime(2026, 3, 2, 9, 0))

    response = client.get(histories_url(ticket.id))

    assert response.status_code == 401
    assert "見せない内容" not in response.text


def test_histories_are_returned_newest_first(
    client: TestClient, db_session: Session, employee: User, support: User, own_ticket: Ticket
) -> None:
    """対応履歴を、対応日時の新しい順に返すこと。同じ日時のものは、あとに残したものを先にする。"""
    later = add_history(db_session, own_ticket, support, "あと", datetime(2026, 3, 2, 10, 0))
    first = add_history(db_session, own_ticket, employee, "最初", datetime(2026, 3, 2, 9, 0))
    same_time = add_history(
        db_session, own_ticket, employee, "あとと同じ日時", datetime(2026, 3, 2, 10, 0)
    )
    login_as(client, employee)

    items = client.get(histories_url(own_ticket.id)).json()["items"]

    assert [item["id"] for item in items] == [same_time.id, later.id, first.id]


def test_history_fields_without_email(
    client: TestClient, db_session: Session, employee: User, support: User, own_ticket: Ticket
) -> None:
    """対応履歴の項目（ID・種類・対応日時・対応者名・対応内容）を返し、メールアドレスは返さないこと。

    内容は改行やタグの文字もそのまま返す。対応日時は UTC であることを明示する。
    """
    history = add_history(
        db_session,
        own_ticket,
        support,
        "1 行目\n2 行目 <b>タグ</b>",
        datetime(2026, 3, 2, 15, 30, 0, 123456),
    )
    login_as(client, employee)

    response = client.get(histories_url(own_ticket.id))

    assert response.json() == {
        "items": [
            {
                "id": history.id,
                "kind": "comment",
                "created_at": "2026-03-02T15:30:00.123456Z",
                "actor_name": "Test.Support",
                "content": "1 行目\n2 行目 <b>タグ</b>",
                "parent_id": None,
            }
        ]
    }
    assert "@example.com" not in response.text


def test_system_history_has_null_actor(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """システムが残した履歴（対応者なし）は、対応者名を null で返すこと。"""
    add_history(db_session, own_ticket, None, "システムの記録", datetime(2026, 3, 2, 9, 0))
    login_as(client, employee)

    items = client.get(histories_url(own_ticket.id)).json()["items"]

    assert items[0]["actor_name"] is None


def test_history_of_inactive_user_is_returned(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """対応者が利用停止になっても、履歴と表示名はそのまま返すこと。"""
    retired = add_user(
        db_session, "Test.RetiredSupport", "fff@example.com", UserRole.SUPPORT, active=False
    )
    add_history(db_session, own_ticket, retired, "前の担当者の返信", datetime(2026, 3, 2, 9, 0))
    login_as(client, employee)

    items = client.get(histories_url(own_ticket.id)).json()["items"]

    assert items[0]["actor_name"] == "Test.RetiredSupport"


def test_histories_of_other_tickets_are_not_included(
    client: TestClient, db_session: Session, employee: User, own_ticket: Ticket
) -> None:
    """ほかのチケットの対応履歴は含めないこと。履歴がなければ空の一覧を返すこと。"""
    another = add_ticket(db_session, "別のチケット", employee)
    add_history(db_session, another, employee, "別のチケットの履歴", datetime(2026, 3, 2, 9, 0))
    login_as(client, employee)

    response = client.get(histories_url(own_ticket.id))

    assert response.status_code == 200
    assert response.json() == {"items": []}


def test_employee_can_view_histories_of_others_public_ticket(
    client: TestClient, db_session: Session, employee: User, others_public: Ticket
) -> None:
    """社員は、他人の公開チケットの対応履歴も見られること（チケット詳細と同じ範囲）。"""
    add_history(db_session, others_public, None, "公開の履歴", datetime(2026, 3, 2, 9, 0))
    login_as(client, employee)

    response = client.get(histories_url(others_public.id))

    assert response.status_code == 200
    assert response.json()["items"][0]["content"] == "公開の履歴"


def test_employee_cannot_view_histories_of_others_private_ticket(
    client: TestClient, db_session: Session, employee: User, others_private: Ticket
) -> None:
    """他人の非公開チケットの対応履歴は、存在しないチケットと同じ 404 にし、内容を返さないこと。"""
    add_history(db_session, others_private, None, "非公開の履歴", datetime(2026, 3, 2, 9, 0))
    login_as(client, employee)

    hidden = client.get(histories_url(others_private.id))
    missing = client.get(histories_url(others_private.id + 1000))

    assert hidden.status_code == 404
    assert hidden.json() == NOT_FOUND_BODY
    assert missing.status_code == 404
    assert headers_without_varying(hidden.headers) == headers_without_varying(missing.headers)
    assert "非公開の履歴" not in hidden.text


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_can_view_histories_of_private_ticket(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
    others_private: Ticket,
) -> None:
    add_history(db_session, others_private, None, "非公開の履歴", datetime(2026, 3, 2, 9, 0))
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.get(histories_url(others_private.id))

    assert response.status_code == 200
    assert response.json()["items"][0]["content"] == "非公開の履歴"


def test_histories_response_is_not_cached(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    login_as(client, employee)

    response = client.get(histories_url(own_ticket.id))

    assert response.headers["Cache-Control"] == "no-store"


def test_histories_are_loaded_without_n_plus_one(
    client: TestClient, db_session: Session, employee: User, support: User, own_ticket: Ticket
) -> None:
    """履歴が何件あっても、対応者を履歴ごとに読み込まないこと（SQL の数が増えない）。"""
    for minute in range(5):
        actor = employee if minute % 2 else support
        add_history(db_session, own_ticket, actor, f"履歴{minute}", datetime(2026, 3, 2, 9, minute))
    login_as(client, employee)
    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany) -> None:  # noqa: ANN001
        statements.append(statement)

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        response = client.get(histories_url(own_ticket.id))
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert len(response.json()["items"]) == 5
    assert len([s for s in statements if "ticket_histories" in s]) == 1
    assert len([s for s in statements if "FROM users" in s and "ticket_histories" not in s]) <= 1


@pytest.mark.parametrize("ticket_id", ["abc", "0", "01", "2147483648"])
def test_histories_with_invalid_ticket_id_is_rejected(
    client: TestClient, employee: User, ticket_id: str
) -> None:
    login_as(client, employee)

    assert client.get(histories_url(ticket_id)).status_code == 422


# --- 返信（parent_id を付けて送る） ---

REPLY_TARGET_INVALID_BODY = {"detail": "返信先の質疑応答が見つかりません"}


def test_reply_to_comment(
    client: TestClient, db_session: Session, employee: User, support: User, own_ticket: Ticket
) -> None:
    """質疑応答に返信できること。返信先（parent_id）を残し、応答と対応履歴に含めること。"""
    question = add_history(db_session, own_ticket, employee, "質問", datetime(2026, 3, 2, 9, 0))
    login_as(client, support)

    response = client.post(
        comments_url(own_ticket.id), json={"content": "返信です", "parent_id": question.id}
    )

    assert response.status_code == 201
    body = response.json()
    assert body["parent_id"] == question.id
    assert body["kind"] == "comment"
    assert body["actor_name"] == "Test.Support"
    saved = db_session.scalars(select(TicketHistory).where(TicketHistory.id == body["id"])).one()
    assert saved.parent_id == question.id
    items = client.get(histories_url(own_ticket.id)).json()["items"]
    assert {item["id"]: item["parent_id"] for item in items} == {
        question.id: None,
        body["id"]: question.id,
    }


def test_employee_can_reply_on_others_public_ticket(
    client: TestClient,
    db_session: Session,
    employee: User,
    other_employee: User,
    others_public: Ticket,
) -> None:
    """返信できる人は、質疑応答と同じ（チケットを見られる人は誰でも）。"""
    question = add_history(
        db_session, others_public, other_employee, "質問", datetime(2026, 3, 2, 9, 0)
    )
    login_as(client, employee)

    response = client.post(
        comments_url(others_public.id), json={"content": "返信", "parent_id": question.id}
    )

    assert response.status_code == 201


def test_reply_to_hidden_ticket_is_404(
    client: TestClient,
    db_session: Session,
    employee: User,
    other_employee: User,
    others_private: Ticket,
) -> None:
    """見られないチケットへの返信は、返信先があっても 404（チケットの確認が先）。"""
    question = add_history(
        db_session, others_private, other_employee, "質問", datetime(2026, 3, 2, 9, 0)
    )
    login_as(client, employee)

    response = client.post(
        comments_url(others_private.id), json={"content": "返信", "parent_id": question.id}
    )

    assert response.status_code == 404
    assert history_count(db_session) == 1


@pytest.mark.parametrize(
    "target",
    ["missing", "other_ticket", "reply", "ticket_updated"],
)
def test_invalid_reply_target_is_rejected(
    client: TestClient,
    db_session: Session,
    employee: User,
    other_employee: User,
    own_ticket: Ticket,
    target: str,
) -> None:
    """返信先が、このチケットの、返信でない質疑応答でなければ 422 にし、何も残さないこと。

    - missing：存在しない
    - other_ticket：ほかのチケット（見られないチケットを含む）の質疑応答
    - reply：返信（返信は 1 段だけ）
    - ticket_updated：チケットの変更の記録（質疑応答ではない）
    どれも同じ応答にする（ほかのチケットの履歴があるかどうかを知らせない）。
    """
    question = add_history(db_session, own_ticket, employee, "質問", datetime(2026, 3, 2, 9, 0))
    others = add_ticket(db_session, "他人の非公開", other_employee, is_public=False)
    others_question = add_history(
        db_session, others, other_employee, "他人の質問", datetime(2026, 3, 2, 9, 0)
    )
    reply = add_history(
        db_session, own_ticket, employee, "返信", datetime(2026, 3, 2, 10, 0), parent=question
    )
    updated = add_history(
        db_session,
        own_ticket,
        employee,
        "要件を変更しました",
        datetime(2026, 3, 2, 11, 0),
        kind=TicketHistoryKind.TICKET_UPDATED,
    )
    parent_id = {
        "missing": updated.id + 1000,
        "other_ticket": others_question.id,
        "reply": reply.id,
        "ticket_updated": updated.id,
    }[target]
    before = history_count(db_session)
    login_as(client, employee)

    response = client.post(
        comments_url(own_ticket.id), json={"content": "返信", "parent_id": parent_id}
    )

    assert response.status_code == 422
    assert response.json() == REPLY_TARGET_INVALID_BODY
    assert history_count(db_session) == before


@pytest.mark.parametrize(
    "parent_id",
    [
        pytest.param("1", id="文字の数字"),
        pytest.param(1.0, id="小数"),
        pytest.param(True, id="真偽値"),
        pytest.param(0, id="0"),
        pytest.param(-1, id="負"),
        pytest.param(2**31, id="上限超え"),
    ],
)
def test_parent_id_must_be_positive_integer(
    client: TestClient,
    db_session: Session,
    employee: User,
    own_ticket: Ticket,
    parent_id: object,
) -> None:
    """parent_id は 1〜2147483647 の整数だけを受け付けること（文字・小数・真偽値は 422）。

    返信先を探す前の、入力の確認で断る（応答は、入力の誤りの形。返信先が見つからないときの形ではない）。
    """
    login_as(client, employee)

    response = client.post(
        comments_url(own_ticket.id), json={"content": "返信", "parent_id": parent_id}
    )

    assert response.status_code == 422
    assert isinstance(response.json()["detail"], list)
    assert history_count(db_session) == 0


def test_null_parent_id_is_top_level_comment(
    client: TestClient, employee: User, own_ticket: Ticket
) -> None:
    """parent_id が null なら、返信ではない質疑応答として残すこと。"""
    login_as(client, employee)

    response = client.post(comments_url(own_ticket.id), json={"content": "質問", "parent_id": None})

    assert response.status_code == 201
    assert response.json()["parent_id"] is None
