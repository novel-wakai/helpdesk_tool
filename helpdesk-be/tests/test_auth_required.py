"""すべての API が、ログイン（Cookie の JWT）を確かめていることのテスト。

BE に登録されている API を数え上げて確かめる。新しい API を足したときに、ログイン必須にし忘れると、
ここで落ちる（ログイン必須の付け方は、app/api/deps.py の get_current_user を使う）。
"""

import re
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy.orm import Session

from app.api.deps import access_token_cookie_name
from app.core.config import settings
from app.core.security import JWT_ALGORITHM
from app.domain.user_role import UserRole
from app.main import app
from app.models.user import User
from tests.test_tickets import add_user, login_as

# ログイン不要の API（メソッドとパス）と、その理由。ここに足すときは、理由をコードにも書く
PUBLIC_ROUTES = {
    # 監視の仕組みや開発環境の確認から、ログインせずに呼べるようにするため
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/health/db"),
    # ログインする前に呼ぶため
    ("POST", "/api/v1/auth/login"),
    # ログインが切れたあとでも、失敗させずに Cookie を消せるようにするため
    ("POST", "/api/v1/auth/logout"),
}

# パスの中の値（例：{ticket_id}）に入れる値。形は正しい ID にする（ID の確認〔422〕より、ログインの
# 確認〔401〕が先であることも確かめるため、存在しないチケットでもよい）
PATH_PARAM_VALUE = "1"


# API ではない、FastAPI が作る画面（API の説明。ENABLE_API_DOCS を有効にしたときだけ出す）
NON_API_PATHS = {"/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}


def collect_routes() -> tuple[list[tuple[str, str]], list[str]]:
    """登録されているものを数え上げる。

    返すのは（API の〔メソッド, パス〕の一覧, 数え上げられないものの一覧）。

    FastAPI 0.165 以降は、include_router した API が、1 つのまとまり
    （effective_route_contexts を持つもの）として app.routes に入る。その中も数え上げる。
    FastAPI の内部の作りに頼るため、test_routes_match_openapi で、公開の一覧（OpenAPI）と
    食い違わないことも確かめる。
    パスは、{name:path} のような変換の指定を除いた形（path_format）にする（OpenAPI と同じ形）。
    """
    routes: set[tuple[str, str]] = set()
    unknown: list[str] = []
    for route in app.routes:
        if isinstance(route, APIRoute):
            candidates = [(route, route)]
        elif hasattr(route, "effective_route_contexts"):
            candidates = [(c, c.original_route) for c in route.effective_route_contexts()]
        elif getattr(route, "path", None) in NON_API_PATHS:
            continue
        else:
            # mount したもの・WebSocket・Starlette の Route など。ここでは確かめられない
            unknown.append(f"{type(route).__name__} {getattr(route, 'path', '?')}")
            continue
        for candidate, original in candidates:
            if not isinstance(original, APIRoute):
                unknown.append(f"{type(original).__name__} {candidate.path}")
                continue
            for method in candidate.methods or ():
                routes.add((method, candidate.path_format))
    return sorted(routes), unknown


def api_routes() -> list[tuple[str, str]]:
    """登録されている API の（メソッド, パス）の一覧。"""
    return collect_routes()[0]


def protected_routes() -> list[tuple[str, str]]:
    return [route for route in api_routes() if route not in PUBLIC_ROUTES]


def concrete_path(path: str) -> str:
    """パスの中の {xxx} を、どこにあっても呼べる値に置き換える。"""
    return re.sub(r"\{[^}]+\}", PATH_PARAM_VALUE, path)


def request(client: TestClient, method: str, path: str) -> Response:
    """API を呼ぶ。本文がある API には、空の JSON を送る（入力の確認より先に、
    ログインを確かめることを見るため）。"""
    url = concrete_path(path)
    if method in ("GET", "DELETE"):
        return client.request(method, url)
    return client.request(method, url, json={})


def call(client: TestClient, method: str, path: str) -> int:
    """API を呼び、状態コードを返す。"""
    return request(client, method, path).status_code


def route_id(route: tuple[str, str]) -> str:
    return f"{route[0]} {route[1]}"


@pytest.fixture(params=[True, False], ids=["Secure", "開発環境"])
def cookie_secure(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> bool:
    """Cookie の名前は、Secure かどうかで変わる（__Host-access_token / access_token）。
    どちらの設定でも、トークンの中身まで確かめていることを見るため、両方で動かす。"""
    monkeypatch.setattr(settings, "cookie_secure", request.param)
    return request.param


@pytest.fixture
def user(db_session: Session) -> User:
    return add_user(db_session, "Test.Employee", "aaa@example.com", UserRole.EMPLOYEE)


def test_all_routes_can_be_checked() -> None:
    """数え上げられない種類のもの（mount・WebSocket など）が、登録されていないこと。

    そうしたものを足すときは、ログインの確かめ方を、このテストに足す（黙って見逃さないため）。
    """
    assert collect_routes()[1] == []


def test_public_routes_exist() -> None:
    """ログイン不要の一覧が、実際の API と合っていること（消した API が一覧に残らないように）。"""
    assert PUBLIC_ROUTES <= set(api_routes())


def test_routes_match_openapi() -> None:
    """数え上げた API が、公開の一覧（OpenAPI）とすべて合っていること。

    FastAPI の内部の作りが変わって、数え上げから漏れる API が出たら、ここで落ちる。
    """
    documented = {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
    }

    assert documented == set(api_routes())


def test_protected_routes_are_found() -> None:
    """ログインが必要な API を数え上げられていること。

    数え上げ方が壊れて、何も確かめなくならないように。
    """
    routes = protected_routes()
    assert ("GET", "/api/v1/auth/me") in routes
    assert ("GET", "/api/v1/tickets") in routes
    assert ("PATCH", "/api/v1/tickets/{ticket_id}/status") in routes


@pytest.mark.parametrize("route", protected_routes(), ids=route_id)
def test_without_login_returns_401(
    client: TestClient, cookie_secure: bool, route: tuple[str, str]
) -> None:
    """ログインしていなければ（Cookie なし）、401 になること（受け入れ要件 2）。"""
    method, path = route

    assert call(client, method, path) == 401


@pytest.mark.parametrize("route", protected_routes(), ids=route_id)
def test_forged_token_returns_401(
    client: TestClient, user: User, cookie_secure: bool, route: tuple[str, str]
) -> None:
    """別の鍵で署名された（改ざんされた）トークンでは、401 になること。"""
    forged = jwt.encode(
        {"sub": str(user.id), "ver": 0, "exp": datetime.now(UTC) + timedelta(hours=1)},
        "another-secret-key-that-is-32-chars-long",
        algorithm=JWT_ALGORITHM,
    )
    client.cookies.set(access_token_cookie_name(), forged)
    method, path = route

    assert call(client, method, path) == 401


@pytest.mark.parametrize("route", protected_routes(), ids=route_id)
def test_expired_token_returns_401(
    client: TestClient, user: User, cookie_secure: bool, route: tuple[str, str]
) -> None:
    """有効期限が切れたトークンでは、401 になること。"""
    expired = jwt.encode(
        {"sub": str(user.id), "ver": 0, "exp": datetime.now(UTC) - timedelta(seconds=1)},
        settings.jwt_secret_key.get_secret_value(),
        algorithm=JWT_ALGORITHM,
    )
    client.cookies.set(access_token_cookie_name(), expired)
    method, path = route

    assert call(client, method, path) == 401


@pytest.mark.parametrize("route", protected_routes(), ids=route_id)
def test_logged_in_user_passes_authentication(
    client: TestClient, user: User, cookie_secure: bool, route: tuple[str, str]
) -> None:
    """ログイン済みなら、ログインの確認を通ること（受け入れ要件 1）。

    ここでは、ログインの確認を通り、API まで届いたことだけを見る（存在しないチケット・空の入力
    なので、404・422・403 などになる。何も変えない）。
    それぞれの API の中身は、API ごとのテストで確かめる。
    パスの組み立てが壊れて API に届かない（ルーターの 404「Not Found」・405）ときは落とす。
    """
    login_as(client, user)
    method, path = route

    response = request(client, method, path)

    assert response.status_code not in (401, 405)
    assert response.json() != {"detail": "Not Found"}


def test_logged_in_user_gets_own_account(
    client: TestClient, user: User, cookie_secure: bool
) -> None:
    """ログイン済みなら、セッションで利用者限定の API を呼べること（受け入れ要件 1）。"""
    login_as(client, user)

    response = client.get("/api/v1/auth/me")

    assert response.status_code == 200
    assert response.json()["email"] == "aaa@example.com"
