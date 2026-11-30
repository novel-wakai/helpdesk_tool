"""チケットを作る API（POST /api/v1/tickets）のテスト。"""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.domain.ticket_status import TicketStatus
from app.domain.user_role import UserRole
from app.models.ticket import Ticket
from app.models.user import User
from tests.test_tickets import add_user, login_as

TICKETS_URL = "/api/v1/tickets"
VALID_BODY = {"title": "プリンターが使えない", "detail": "1 行目\n2 行目", "is_public": True}


def ticket_count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Ticket)) or 0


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


def test_create_requires_login(client: TestClient, db_session: Session) -> None:
    """ログインしていなければ 401 を返し、チケットを作らないこと。"""
    response = client.post(TICKETS_URL, json=VALID_BODY)

    assert response.status_code == 401
    assert ticket_count(db_session) == 0


def test_employee_creates_ticket_as_new(
    client: TestClient, db_session: Session, employee: User
) -> None:
    """社員はチケットを作れること。ステータスは「新規質問」、質問者は本人、担当者はなし。

    応答は一覧の 1 行と同じ形で返す。要件の前後の空白は取り除き、詳細の改行はそのまま残す。
    """
    login_as(client, employee)

    response = client.post(
        TICKETS_URL,
        json={
            "title": "  プリンターが使えない  ",
            "detail": "1 行目\n2 行目\n",
            "is_public": False,
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert set(body) == {
        "id",
        "title",
        "is_public",
        "status",
        "created_at",
        "requester_name",
        "assignee_name",
    }
    assert body["title"] == "プリンターが使えない"
    assert body["is_public"] is False
    assert body["status"] == "new"
    assert body["requester_name"] == "Test.Employee"
    assert body["assignee_name"] is None
    assert body["created_at"].endswith("Z")
    assert "aaa@example.com" not in response.text
    assert response.headers["Cache-Control"] == "no-store"

    ticket = db_session.get(Ticket, body["id"])
    assert ticket is not None
    assert ticket.title == "プリンターが使えない"
    assert ticket.detail == "1 行目\n2 行目\n"
    assert ticket.is_public is False
    assert ticket.status == TicketStatus.NEW
    assert ticket.requester_id == employee.id
    assert ticket.assignee_id is None


def test_created_ticket_appears_in_list(
    client: TestClient, employee: User, other_employee: User
) -> None:
    """作ったチケットは一覧に出ること。非公開なら、ほかの社員の一覧には出ないこと。"""
    login_as(client, employee)
    client.post(TICKETS_URL, json={**VALID_BODY, "title": "公開の質問", "is_public": True})
    client.post(TICKETS_URL, json={**VALID_BODY, "title": "非公開の質問", "is_public": False})

    mine = [item["title"] for item in client.get(TICKETS_URL).json()["items"]]
    login_as(client, other_employee)
    others = [item["title"] for item in client.get(TICKETS_URL).json()["items"]]

    assert mine == ["非公開の質問", "公開の質問"]
    assert others == ["公開の質問"]


@pytest.mark.parametrize("role_fixture", ["support", "admin"])
def test_support_and_admin_cannot_create(
    client: TestClient,
    db_session: Session,
    request: pytest.FixtureRequest,
    role_fixture: str,
) -> None:
    """サポート担当と管理者はチケットを作れないこと（403。一覧は見られるので 404 ではない）。"""
    login_as(client, request.getfixturevalue(role_fixture))

    response = client.post(TICKETS_URL, json=VALID_BODY)

    assert response.status_code == 403
    assert response.json() == {"detail": "チケットを登録する権限がありません"}
    assert ticket_count(db_session) == 0


def test_role_is_checked_before_input(client: TestClient, support: User) -> None:
    """作れないロールには、入力が正しくなくても 403 を返すこと（入力の決まりを返さない）。"""
    login_as(client, support)

    response = client.post(TICKETS_URL, json={"title": ""})

    assert response.status_code == 403


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("a", "a"),
        ("あ" * 100, "あ" * 100),
        # 絵文字も 1 文字と数える（画面の数え方と合わせる）
        ("😀" * 100, "😀" * 100),
        ("  前後の空白  ", "前後の空白"),
        ("全角の空白　", "全角の空白"),
        ("\ufeff前後のBOM\ufeff", "前後のBOM"),
        # 幅のない文字を含んでも、目に見える文字があればよい（組み合わせた絵文字など）
        ("👨\u200d👩\u200d👧", "👨\u200d👩\u200d👧"),
    ],
)
def test_valid_titles(
    client: TestClient, db_session: Session, employee: User, title: str, expected: str
) -> None:
    """要件は、前後の空白を取り除いて 1〜100 文字なら作れること。"""
    login_as(client, employee)

    response = client.post(TICKETS_URL, json={**VALID_BODY, "title": title})

    assert response.status_code == 201
    assert response.json()["title"] == expected


@pytest.mark.parametrize(
    "detail",
    ["a", "あ" * 1000, "😀" * 1000, "改行\nと\r\nタブ\tを含む", "  前後の空白は残す  "],
)
def test_valid_details(
    client: TestClient, db_session: Session, employee: User, detail: str
) -> None:
    """詳細は 1〜1000 文字なら作れ、改行・タブ・空白はそのまま保存すること。"""
    login_as(client, employee)

    response = client.post(TICKETS_URL, json={**VALID_BODY, "detail": detail})

    assert response.status_code == 201
    assert db_session.get(Ticket, response.json()["id"]).detail == detail


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({}, id="空"),
        pytest.param({"detail": "詳細", "is_public": True}, id="要件なし"),
        pytest.param({"title": "要件", "is_public": True}, id="詳細なし"),
        pytest.param({"title": "要件", "detail": "詳細"}, id="公開設定なし"),
        pytest.param({**VALID_BODY, "title": ""}, id="要件が空"),
        pytest.param({**VALID_BODY, "title": " 　 "}, id="要件が空白だけ"),
        pytest.param({**VALID_BODY, "title": "\ufeff"}, id="要件がBOMだけ"),
        pytest.param({**VALID_BODY, "title": "あ" * 101}, id="要件が101文字"),
        pytest.param({**VALID_BODY, "title": "1 行目\n2 行目"}, id="要件に改行"),
        pytest.param({**VALID_BODY, "title": "タブ\tあり"}, id="要件にタブ"),
        pytest.param({**VALID_BODY, "title": "制御\x00文字"}, id="要件に制御文字"),
        pytest.param({**VALID_BODY, "title": "C1\x85文字"}, id="要件にNEL"),
        pytest.param({**VALID_BODY, "title": "C1\x9f文字"}, id="要件にC1制御文字"),
        pytest.param({**VALID_BODY, "title": "行\u2028区切り"}, id="要件に行区切り"),
        pytest.param({**VALID_BODY, "title": "段落\u2029区切り"}, id="要件に段落区切り"),
        pytest.param({**VALID_BODY, "title": "\x85端のNEL"}, id="要件の端にNEL"),
        pytest.param({**VALID_BODY, "title": "請求書\u202efdp.exe"}, id="要件に右から左への上書き"),
        pytest.param({**VALID_BODY, "title": "向き\u202a埋め込み"}, id="要件にU+202A"),
        pytest.param({**VALID_BODY, "title": "向き\u2066分離"}, id="要件にU+2066"),
        pytest.param({**VALID_BODY, "title": "向き\u2069分離の終わり"}, id="要件にU+2069"),
        pytest.param({**VALID_BODY, "title": "向き\u200e目印"}, id="要件にLRM"),
        pytest.param({**VALID_BODY, "title": "向き\u200f目印"}, id="要件にRLM"),
        pytest.param({**VALID_BODY, "title": "向き\u061c目印"}, id="要件にALM"),
        pytest.param({**VALID_BODY, "title": "\u200b\u2060\u00ad"}, id="要件が幅のない文字だけ"),
        pytest.param({**VALID_BODY, "title": " \u200b "}, id="要件が空白とゼロ幅スペースだけ"),
        pytest.param({**VALID_BODY, "title": "x" * 20_000}, id="要件が極端に長い"),
        pytest.param({**VALID_BODY, "detail": ""}, id="詳細が空"),
        pytest.param({**VALID_BODY, "detail": " \n\t　"}, id="詳細が空白だけ"),
        pytest.param({**VALID_BODY, "detail": "\ufeff \n"}, id="詳細がBOMと空白だけ"),
        pytest.param({**VALID_BODY, "detail": "\u200b\n\u200b"}, id="詳細が幅のない文字と改行だけ"),
        pytest.param({**VALID_BODY, "detail": "詳細\u200f目印"}, id="詳細にRLM"),
        pytest.param({**VALID_BODY, "detail": "あ" * 1001}, id="詳細が1001文字"),
        pytest.param({**VALID_BODY, "detail": "制御\x00文字"}, id="詳細に制御文字"),
        pytest.param({**VALID_BODY, "detail": "削除\x7f文字"}, id="詳細にDEL"),
        pytest.param({**VALID_BODY, "detail": "C1\x85文字"}, id="詳細にNEL"),
        pytest.param({**VALID_BODY, "detail": "\x85"}, id="詳細がNELだけ"),
        pytest.param({**VALID_BODY, "detail": "行\u2028区切り"}, id="詳細に行区切り"),
        pytest.param({**VALID_BODY, "detail": "詳細\u202e逆向き"}, id="詳細に右から左への上書き"),
        pytest.param({**VALID_BODY, "is_public": "true"}, id="公開設定が文字列"),
        pytest.param({**VALID_BODY, "is_public": 1}, id="公開設定が数値"),
        pytest.param({**VALID_BODY, "is_public": None}, id="公開設定がnull"),
        pytest.param({**VALID_BODY, "title": 123}, id="要件が数値"),
        pytest.param({**VALID_BODY, "status": "closed"}, id="ステータスを指定"),
        pytest.param({**VALID_BODY, "requester_id": 999}, id="質問者を指定"),
    ],
)
def test_invalid_input_is_rejected(
    client: TestClient, db_session: Session, employee: User, body: dict[str, Any]
) -> None:
    """入力が正しくなければ 422 を返し、チケットを作らないこと。

    ステータスや質問者など、BE が決める項目を送ってきたときも 422 にする。
    """
    login_as(client, employee)

    response = client.post(TICKETS_URL, json=body)

    assert response.status_code == 422
    assert ticket_count(db_session) == 0


@pytest.mark.parametrize("field", ["title", "detail"])
def test_lone_surrogate_is_rejected(
    client: TestClient, db_session: Session, employee: User, field: str
) -> None:
    """対になっていないサロゲート（DB に保存できない文字）は 422 にし、500 にしないこと。

    長さの事前の確認などに頼らず、入力の確認で明示的に断る。
    """
    login_as(client, employee)
    body = json.dumps({**VALID_BODY, field: "ok"}).replace('"ok"', '"\\ud800"')

    response = client.post(TICKETS_URL, content=body, headers={"Content-Type": "application/json"})

    assert response.status_code == 422
    assert ticket_count(db_session) == 0


def test_validation_error_does_not_echo_input(client: TestClient, employee: User) -> None:
    """422 の応答に、送られてきた値を含めないこと。"""
    login_as(client, employee)

    response = client.post(TICKETS_URL, json={**VALID_BODY, "detail": "秘密のメモ" + "あ" * 1000})

    assert response.status_code == 422
    assert "秘密のメモ" not in response.text


def test_form_body_is_rejected(client: TestClient, db_session: Session, employee: User) -> None:
    """JSON 以外の本文（フォーム）は受け付けないこと（CSRF の対策）。"""
    login_as(client, employee)

    response = client.post(
        TICKETS_URL, data={"title": "要件", "detail": "詳細", "is_public": "true"}
    )

    assert response.status_code == 422
    assert ticket_count(db_session) == 0


@pytest.mark.parametrize(
    "headers",
    [
        pytest.param({"Content-Type": "text/plain"}, id="text/plain"),
        pytest.param({}, id="Content-Typeなし"),
    ],
)
def test_non_json_content_type_is_rejected(
    client: TestClient, db_session: Session, employee: User, headers: dict[str, str]
) -> None:
    """本文が JSON でも、Content-Type が JSON でなければ受け付けないこと（CSRF の対策）。

    text/plain などは、ほかのサイトから事前の確認（preflight）なしで送れるため。
    """
    login_as(client, employee)

    response = client.post(TICKETS_URL, content=json.dumps(VALID_BODY), headers=headers)

    assert response.status_code == 422
    assert ticket_count(db_session) == 0
