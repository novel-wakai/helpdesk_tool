from datetime import datetime

from sqlalchemy import Enum, ForeignKey, Index, Text, func
from sqlalchemy.dialects.mysql import DATETIME
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.domain.ticket_history_kind import TicketHistoryKind
from app.models.user import User

# 質疑応答の長さの上限。入力の確認は、質疑応答を送る API で行う
TICKET_COMMENT_MAX_LENGTH = 1000


class TicketHistory(Base):
    """チケットの対応履歴の 1 件（チケットで起きたこと。対応日時・対応者・対応内容）。"""

    __tablename__ = "ticket_histories"
    __table_args__ = (
        # チケットごとに、対応日時の新しい順に並べる（索引は逆向きにも読める）
        Index("ix_ticket_histories_ticket_id_created_at_id", "ticket_id", "created_at", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id"), comment="チケット")
    kind: Mapped[TicketHistoryKind] = mapped_column(
        # DB には Enum の名前（COMMENT）ではなく値（comment）で保存する
        Enum(TicketHistoryKind, values_callable=lambda kinds: [k.value for k in kinds]),
        comment="種類",
    )
    # システムが残す履歴（担当者になる・担当解除など）のために NULL を許す
    actor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), index=True, comment="対応者。システムが残したものは NULL"
    )
    # 返信先の質疑応答（元のコメント）。返信でなければ NULL。返信は 1 段だけ（返信先は、返信でない
    # 同じチケットの質疑応答に限る。API で確かめる）
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("ticket_histories.id", name="fk_ticket_histories_parent_id"),
        index=True,
        comment="返信先の質疑応答。返信でなければ NULL",
    )
    # 質疑応答の上限（TICKET_COMMENT_MAX_LENGTH 文字）は API で確かめる
    content: Mapped[str] = mapped_column(Text, comment="対応内容")
    # 秒未満（マイクロ秒）まで保存する（同じ秒に残った履歴も、残った順に並べるため）
    created_at: Mapped[datetime] = mapped_column(
        DATETIME(fsp=6), server_default=func.now(6), comment="対応日時（UTC）"
    )

    # lazy="raise"：読み込みの指定を忘れて、履歴ごとに SQL を発行する（N+1）のを防ぐ
    actor: Mapped[User | None] = relationship(lazy="raise")
