from enum import StrEnum


class TicketHistoryKind(StrEnum):
    """対応履歴の種類。

    DB と API にはこの値（英字）で保存・返却する。
    担当者になる・担当解除は、それぞれを作るときに足す。
    """

    COMMENT = "comment"  # 質疑応答（質問・返信）
    TICKET_UPDATED = "ticket_updated"  # 起票者が要件・詳細を変更した
    STATUS_CHANGED = "status_changed"  # 担当者・管理者がステータスを変更した
    VISIBILITY_CHANGED = "visibility_changed"  # 起票者・サポート担当・管理者が公開設定を変更した
