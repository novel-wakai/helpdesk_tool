from enum import StrEnum


class TicketStatus(StrEnum):
    """チケットのステータス。

    DB と API にはこの値（英字）で保存・返却し、画面で日本語の表記に変える。
    """

    NEW = "new"  # 新規質問
    ASSIGNED = "assigned"  # 担当者割り当て済み
    IN_PROGRESS = "in_progress"  # 対応中
    RESOLVED = "resolved"  # 解決済み
    CLOSED = "closed"  # クローズ


# 対応履歴に残す、ステータスの日本語の表記（画面の表記と同じ）
TICKET_STATUS_LABELS: dict[TicketStatus, str] = {
    TicketStatus.NEW: "新規質問",
    TicketStatus.ASSIGNED: "担当者割り当て済み",
    TicketStatus.IN_PROGRESS: "対応中",
    TicketStatus.RESOLVED: "解決済み",
    TicketStatus.CLOSED: "クローズ",
}

# 画面から変えられるステータスの移り先（業務の決まり）。ここにない移り方はできない。
# 新規質問からは変えられない（担当者になると、担当者割り当て済みに進む。別の操作）
STATUS_TRANSITIONS: dict[TicketStatus, tuple[TicketStatus, ...]] = {
    TicketStatus.NEW: (),
    TicketStatus.ASSIGNED: (TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED, TicketStatus.CLOSED),
    TicketStatus.IN_PROGRESS: (TicketStatus.ASSIGNED, TicketStatus.RESOLVED, TicketStatus.CLOSED),
    TicketStatus.RESOLVED: (TicketStatus.IN_PROGRESS, TicketStatus.CLOSED),
    TicketStatus.CLOSED: (TicketStatus.IN_PROGRESS,),
}
