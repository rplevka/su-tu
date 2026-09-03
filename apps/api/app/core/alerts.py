"""Telegram alerts helper - fail-open, no new deps (§16).

Uses httpx (already a dep) to post to the Telegram Bot API.
Missing env or network error never raises, it returns False.
No secrets are logged.
"""

import logging

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

_TELEGRAM_API = "https://api.telegram.org"
_TIMEOUT_SECONDS = 5.0
_MAX_TEXT_LEN = 4000


def _is_configured() -> bool:
    token = (settings.telegram_bot_token or "").strip()
    chat_id = (settings.telegram_chat_id or "").strip()
    return bool(token) and bool(chat_id)


async def send_telegram(text: str, client: httpx.AsyncClient | None = None) -> bool:
    """Send a Telegram alert, fail-open.

    Returns True when Telegram accepted the message, False otherwise
    (missing env, network error, non-2xx). Never raises and never logs
    the bot token. Accepts an optional httpx.AsyncClient so tests can
    inject a mocked transport with no real network calls.
    """
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    if not _is_configured():
        logger.debug("telegram not configured, skipping alert")
        return False
    if len(cleaned) > _MAX_TEXT_LEN:
        cleaned = cleaned[:_MAX_TEXT_LEN]

    token = settings.telegram_bot_token.strip()
    chat_id = settings.telegram_chat_id.strip()
    url = f"{_TELEGRAM_API}/bot{token}/sendMessage"
    payload = {"chat_id": chat_id, "text": cleaned}

    owns_client = client is None
    try:
        if owns_client:
            async with httpx.AsyncClient(timeout=_TIMEOUT_SECONDS) as c:
                resp = await c.post(url, json=payload)
        else:
            resp = await client.post(url, json=payload)  # type: ignore[union-attr]
        if 200 <= resp.status_code < 300:
            return True
        logger.warning("telegram send failed with status %s", resp.status_code)
        return False
    except Exception as exc:
        logger.warning("telegram send failed: %s", type(exc).__name__)
        return False
    finally:
        pass
