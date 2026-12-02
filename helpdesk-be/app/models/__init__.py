# モデルをここで読み込み、Base.metadata に登録する
# （alembic と pytest がテーブルを見つけられるように）
from app.models.login_attempt import LoginAttempt
from app.models.ticket import Ticket
from app.models.ticket_history import TicketHistory
from app.models.user import User

__all__ = ["LoginAttempt", "Ticket", "TicketHistory", "User"]
