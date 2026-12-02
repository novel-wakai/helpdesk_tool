import re
import unicodedata
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_serializer, field_validator

from app.domain.ticket_status import TicketStatus
from app.models.ticket import TICKET_DETAIL_MAX_LENGTH, TICKET_TITLE_MAX_LENGTH, Ticket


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
        # DB の日時はタイムゾーンを持たない（UTC で保存している）ため、
        # UTC であることを明示して返す。
        # 秒未満がちょうど 0 のときも、桁数をそろえる（いつも同じ形で返す）
        return value.replace(tzinfo=UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")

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
    """チケット詳細の画面に表示する項目。一覧の項目に、詳細の本文を加える。

    返す項目は、ここと TicketListItem に書いたものだけ（表の列を増やしても、勝手には返さない）。
    質問者・担当者は表示名だけを返す（メールアドレスは含めない）。
    """

    detail: str

    @classmethod
    def from_ticket(cls, ticket: Ticket) -> "TicketDetail":
        item = TicketListItem.from_ticket(ticket)
        return cls(
            **{name: getattr(item, name) for name in TicketListItem.model_fields},
            detail=ticket.detail,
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
# 詳細でだけ使ってよい制御文字（改行とタブ）
_DETAIL_ALLOWED_CONTROLS = frozenset({"\n", "\r", "\t"})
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


class TicketCreateRequest(BaseModel):
    """チケットを作るときに受け取る項目。

    ステータス・質問者・担当者は受け取らない（BE で決める）。知らない項目は 422 にする。
    """

    model_config = ConfigDict(extra="forbid")

    # 要件（タイトル）。前後の空白を取り除いて 1〜100 文字。改行・制御文字などは不可
    title: str = Field(max_length=_RAW_MAX_LENGTH)
    # 詳細。改行はそのまま残す。1〜1000 文字（空白だけは不可）
    detail: str = Field(max_length=_RAW_MAX_LENGTH)
    # 公開設定。true / false だけを受け付ける（"true" や 1 などは 422）
    is_public: StrictBool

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
        if _has_forbidden_char(value, _DETAIL_ALLOWED_CONTROLS):
            raise ValueError("詳細に使えない文字が含まれています")
        if not _has_visible_char(value):
            raise ValueError("詳細を入力してください")
        if len(value) > TICKET_DETAIL_MAX_LENGTH:
            raise ValueError(f"詳細は {TICKET_DETAIL_MAX_LENGTH} 文字以内で入力してください")
        return value
