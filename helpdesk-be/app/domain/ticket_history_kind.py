from enum import StrEnum


class TicketHistoryKind(StrEnum):
    """対応履歴の種類。

    DB と API にはこの値（英字）で保存・返却する。
    """

    COMMENT = "comment"  # 質疑応答（質問・返信）
    TICKET_UPDATED = "ticket_updated"  # 起票者が要件・詳細を変更した
    STATUS_CHANGED = "status_changed"  # 担当者・管理者がステータスを変更した
    VISIBILITY_CHANGED = "visibility_changed"  # 起票者・サポート担当・管理者が公開設定を変更した
    ASSIGNED = "assigned"  # サポート担当が担当者になった（対応者はシステム）
    UNASSIGNED = "unassigned"  # 担当者が担当を解除した（対応者はシステム）
