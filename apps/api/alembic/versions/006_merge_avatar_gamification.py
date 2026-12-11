"""Merge avatar and gamification heads.

Revision ID: 006_merge_avatar_gamification
Revises: 005_user_avatar, 005_gamification_core
Create Date: 2026-12-11

The avatar migration landed on the live database before the gamification
slice. It was never committed, so both branches descended from
004_fix_soutok_coord. This merge revision makes the chain linear again for
fresh databases and for the live database.
"""

from collections.abc import Sequence

revision: str = "006_merge_avatar_gamification"
down_revision: tuple[str, str] | None = ("005_user_avatar", "005_gamification_core")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
