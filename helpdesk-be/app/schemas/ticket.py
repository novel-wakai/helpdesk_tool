import re
import unicodedata
from datetime import UTC, datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    field_serializer,
    field_validator,
)

from app.domain.ticket_history_kind import TicketHistoryKind
from app.domain.ticket_status import TicketStatus
from app.models.ticket import TICKET_DETAIL_MAX_LENGTH, TICKET_TITLE_MAX_LENGTH, Ticket
from app.models.ticket_history import TICKET_COMMENT_MAX_LENGTH, TicketHistory


def to_utc_iso(value: datetime) -> str:
    """DB の日時（UTC で保存し、タイムゾーンを持たない）を、UTC であることを明示した形にする。

    秒未満がちょうど 0 のときも、桁数をそろえる（いつも同じ形で返す）。
    """
    return value.replace(tzinfo=UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


class TicketListItem(BaseModel):
    """チケット一覧の 1 行。

    一覧に表示する項目だけを返す（詳細の本文やメールアドレスは含めない）。
    """

    id: int
    title: str
    is_public: bool
    status: TicketStatus
    # 質問日（作成日時）。UTC で返し、画面で日本時間に変える
    created_at: datetime
    requester_name: str
    # 担当者がいないときは null
    assignee_name: str | None

    @field_serializer("created_at")
    def serialize_created_at(self, value: datetime) -> str:
        return to_utc_iso(value)

    @classmethod
    def from_ticket(cls, ticket: Ticket) -> "TicketListItem":
        return cls(
            id=ticket.id,
            title=ticket.title,
            is_public=ticket.is_public,
            status=ticket.status,
            created_at=ticket.created_at,
            requester_name=ticket.requester.display_name,
            assignee_name=ticket.assignee.display_name if ticket.assignee else None,
        )


class TicketDetail(TicketListItem):
    """チケット詳細の画面に表示する項目。一覧の項目に、詳細の本文と、変えられるかどうかを加える。

    返す項目は、ここと TicketListItem に書いたものだけ（表の列を増やしても、勝手には返さない）。
    質問者・担当者は表示名だけを返す（メールアドレスは含めない）。
    """

    detail: str
    # ログイン中のユーザーが、要件・詳細を変えられるか（画面の「編集」ボタンを出すかどうか）。
    # 決まりは BE（app/services/ticket.py の can_edit_ticket）にまとめ、画面では判断しない
    can_edit: bool
    # ログイン中のユーザーが、今のステータスから変えられる先（変えてよい人でなければ空）。
    # 決まりは BE（app/services/ticket.py の allowed_statuses）にまとめ、画面はボタンを出すだけ
    allowed_statuses: list[TicketStatus]
    # ログイン中のユーザーが、公開設定を変えられるか（画面の「公開にする」などを出すか）。
    # 決まりは BE（app/services/ticket.py の can_change_visibility）にまとめ、画面では判断しない
    can_change_visibility: bool
    # ログイン中のユーザーが、自分を担当者にできるか（画面の「担当者になる」ボタンを出すかどうか）。
    # 決まりは BE（app/services/ticket.py の can_assign_self）にまとめ、画面では判断しない
    can_assign_self: bool
    # ログイン中のユーザーが、自分の担当を解除できるか（画面の「担当解除」ボタンを出すかどうか）。
    # 決まりは BE（app/services/ticket.py の can_unassign_self）にまとめ、画面では判断しない
    can_unassign_self: bool

    @classmethod
    def from_ticket(
        cls,
        ticket: Ticket,
        *,
        can_edit: bool,
        allowed_statuses: list[TicketStatus],
        can_change_visibility: bool,
        can_assign_self: bool,
        can_unassign_self: bool,
    ) -> "TicketDetail":
        item = TicketListItem.from_ticket(ticket)
        return cls(
            **{name: getattr(item, name) for name in TicketListItem.model_fields},
            detail=ticket.detail,
            can_edit=can_edit,
            allowed_statuses=allowed_statuses,
            can_change_visibility=can_change_visibility,
            can_assign_self=can_assign_self,
            can_unassign_self=can_unassign_self,
        )


class TicketListResponse(BaseModel):
    """チケット一覧。あとからページ分けや件数を足せるよう、配列をそのまま返さずに包む。"""

    items: list[TicketListItem]


# 使えない文字の種類（Unicode の一般カテゴリ）
# - Cc：制御文字（C0・DEL・C1。NEL U+0085 を含む）。目に見えず、表示を崩したりログを偽装したりできる
# - Zl・Zp：行区切り（U+2028）・段落区切り（U+2029）。改行と同じように表示されることがある
# - Cs：対になっていないサロゲート。DB に保存できない（保存しようとすると 500 になる）
_FORBIDDEN_CATEGORIES = frozenset({"Cc", "Zl", "Zp", "Cs"})
# 文字の向きを変える制御文字（U+202A〜U+202E、U+2066〜U+2069）と目印（LRM U+200E・RLM U+200F・
# ALM U+061C）。目に見えず、一覧などで文字の並びを逆に見せて、要件の見た目を偽れるため断る
_BIDI_CONTROLS = frozenset(
    chr(code) for code in [*range(0x202A, 0x202F), *range(0x2066, 0x206A), 0x200E, 0x200F, 0x061C]
)
# 複数行の欄（詳細・質疑応答）でだけ使ってよい制御文字（改行とタブ）
_MULTILINE_ALLOWED_CONTROLS = frozenset({"\n", "\r", "\t"})
# 前後から取り除く空白。Python の空白に、BOM（U+FEFF）を加える
# （画面の JavaScript の trim と同じにする）
_EDGE_SPACES = re.compile(r"^[\s\ufeff]+|[\s\ufeff]+$")
# 極端に長い入力を、細かく確かめる前に断る（上限そのものは、下の確認で文字数を数える）
_RAW_MAX_LENGTH = 10_000


def _has_forbidden_char(value: str, allowed: frozenset[str] = frozenset()) -> bool:
    return any(
        (unicodedata.category(char) in _FORBIDDEN_CATEGORIES or char in _BIDI_CONTROLS)
        and char not in allowed
        for char in value
    )


def _has_visible_char(value: str) -> bool:
    """目に見える文字を 1 つでも含むか。

    空白と、幅のない文字（ゼロ幅スペース U+200B などの Cf）だけでは、一覧で空に見えるため。
    """
    return any(
        not (char.isspace() or char == "\ufeff" or unicodedata.category(char) == "Cf")
        for char in value
    )


def _check_multiline_text(value: str, label: str, max_length: int) -> str:
    """複数行の欄（詳細・質疑応答）を確かめる。改行とタブは使え、そのまま残す（前後の空白も取り除かない）。

    空白と幅のない文字だけの入力は断る。
    """
    if _has_forbidden_char(value, _MULTILINE_ALLOWED_CONTROLS):
        raise ValueError(f"{label}に使えない文字が含まれています")
    if not _has_visible_char(value):
        raise ValueError(f"{label}を入力してください")
    if len(value) > max_length:
        raise ValueError(f"{label}は {max_length} 文字以内で入力してください")
    return value


class _TicketTextRequest(BaseModel):
    """要件と詳細を受け取る項目（チケットを作るときと、変えるときで同じ決まり）。

    知らない項目は 422 にする。
    """

    model_config = ConfigDict(extra="forbid")

    # 要件（タイトル）。前後の空白を取り除いて 1〜100 文字。改行・制御文字などは不可
    title: str = Field(max_length=_RAW_MAX_LENGTH)
    # 詳細。改行はそのまま残す。1〜1000 文字（空白だけは不可）
    detail: str = Field(max_length=_RAW_MAX_LENGTH)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        # 使えない文字は、前後の空白を取り除く前に確かめる（端にあっても取り除かずに断る）
        if _has_forbidden_char(value):
            raise ValueError("要件に改行や使えない文字が含まれています")
        value = _EDGE_SPACES.sub("", value)
        if not _has_visible_char(value):
            raise ValueError("要件を入力してください")
        if len(value) > TICKET_TITLE_MAX_LENGTH:
            raise ValueError(f"要件は {TICKET_TITLE_MAX_LENGTH} 文字以内で入力してください")
        return value

    @field_validator("detail")
    @classmethod
    def check_detail(cls, value: str) -> str:
        return _check_multiline_text(value, "詳細", TICKET_DETAIL_MAX_LENGTH)


class TicketCreateRequest(_TicketTextRequest):
    """チケットを作るときに受け取る項目。

    ステータス・質問者・担当者は受け取らない（BE で決める）。知らない項目は 422 にする。
    """

    # 公開設定。true / false だけを受け付ける（"true" や 1 などは 422）
    is_public: StrictBool


class TicketUpdateRequest(_TicketTextRequest):
    """起票者がチケットを変えるときに受け取る項目（要件と詳細。どちらも必須）。

    公開設定・ステータスなどは、ここでは変えない（受け取ったら、知らない項目として 422 にする）。
    """


class TicketStatusChangeRequest(BaseModel):
    """ステータスを変えるときに受け取る項目（変える先だけ）。知らない項目は 422 にする。"""

    model_config = ConfigDict(extra="forbid")

    # 変える先のステータス（new・assigned・in_progress・resolved・closed のどれか。ほかは 422）
    status: TicketStatus


class TicketVisibilityChangeRequest(BaseModel):
    """公開設定を変えるときに受け取る項目（変えたあとの値だけ）。知らない項目は 422 にする。

    「切り替える」ではなく変えたあとの値を受け取る（2 人が同時に押しても、押した人の意図と
    逆にならないため）。
    """

    model_config = ConfigDict(extra="forbid")

    # 変えたあとの公開設定。true / false だけを受け付ける（"true" や 1 などは 422）
    is_public: StrictBool


class TicketAssigneeChangeRequest(BaseModel):
    """担当者を決める・外すときに受け取る項目。知らない項目は 422 にする。

    今は、サポート担当が自分を担当者にする（自分の ID）か、自分の担当を解除する（null）ときだけ使う
    （自分以外の ID は 403）。
    """

    model_config = ConfigDict(extra="forbid")

    # 担当者にするユーザーの ID（DB の INT の範囲の数）、または担当を解除する null。
    # 項目は省けない（省くと 422。null を送ったときだけ解除する）。文字列・小数などは 422
    assignee_id: StrictInt | None = Field(ge=1, le=2**31 - 1)


class TicketCommentRequest(BaseModel):
    """質疑応答（質問・返信）を送るときに受け取る項目。

    送った人・日時は BE で決める。知らない項目は 422 にする。
    """

    model_config = ConfigDict(extra="forbid")

    # 送る内容。改行はそのまま残す。1〜1000 文字（空白だけは不可）
    content: str = Field(max_length=_RAW_MAX_LENGTH)
    # 返信するときの、返信先の質疑応答（元のコメント）の ID。返信でなければ省略か null。
    # 整数だけを受け付ける（"1" や 1.0 は 422）
    parent_id: StrictInt | None = Field(default=None, ge=1, le=2**31 - 1)

    @field_validator("content")
    @classmethod
    def check_content(cls, value: str) -> str:
        return _check_multiline_text(value, "質疑応答", TICKET_COMMENT_MAX_LENGTH)


class TicketHistoryItem(BaseModel):
    """対応履歴の 1 件。

    対応者は表示名だけを返す（メールアドレスは含めない）。システムが残したものは null。
    """

    id: int
    kind: TicketHistoryKind
    # 対応日時。UTC で返し、画面で日本時間に変える
    created_at: datetime
    actor_name: str | None
    content: str
    # 返信先の質疑応答の ID。返信でなければ null（まとまりは画面で組み立てる）
    parent_id: int | None

    @field_serializer("created_at")
    def serialize_created_at(self, value: datetime) -> str:
        return to_utc_iso(value)

    @classmethod
    def from_history(cls, history: TicketHistory) -> "TicketHistoryItem":
        return cls(
            id=history.id,
            kind=history.kind,
            created_at=history.created_at,
            actor_name=history.actor.display_name if history.actor else None,
            content=history.content,
            parent_id=history.parent_id,
        )


class TicketHistoryListResponse(BaseModel):
    """対応履歴の一覧。あとから項目を足せるよう、配列をそのまま返さずに包む。"""

    items: list[TicketHistoryItem]
