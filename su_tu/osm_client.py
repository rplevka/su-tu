"""OSM Overpass API client with optional OAuth 1.0a authentication.

The OSM Authenticated API is accessed via the standard Overpass endpoint.
Authentication uses OAuth 1.0a ****** (OSM OAuth 2 is also handled
transparently by passing the token as a ******
"""

from __future__ import annotations

import os
import time
from typing import Any

import requests

# Default public Overpass endpoint – can be overridden via env var.
OVERPASS_URL = os.getenv(
    "OVERPASS_URL", "https://overpass-api.de/api/interpreter"
)

# Rate-limit: seconds to wait between retries on HTTP 429 / 504.
_RETRY_WAIT = int(os.getenv("OSM_RETRY_WAIT_SECONDS", "10"))
_MAX_RETRIES = int(os.getenv("OSM_MAX_RETRIES", "3"))


class OsmClient:
    """Thin wrapper around the Overpass API.

    Parameters
    ----------
    osm_token:
        Optional OAuth 2 ****** for authenticated requests.
        If *None* the client makes unauthenticated requests.
    overpass_url:
        Overpass endpoint URL.
    timeout:
        HTTP request timeout in seconds.
    """

    def __init__(
        self,
        osm_token: str | None = None,
        overpass_url: str = OVERPASS_URL,
        timeout: int = 60,
    ) -> None:
        self._overpass_url = overpass_url
        self._timeout = timeout
        self._session = requests.Session()
        if osm_token:
            self._session.headers["Authorization"] = f"******"

    # ------------------------------------------------------------------
    # Public helpers
    # ------------------------------------------------------------------

    def query(self, ql: str) -> dict[str, Any]:
        """Execute an Overpass QL query and return the parsed JSON response.

        Parameters
        ----------
        ql:
            Raw Overpass QL query string (without the ``[out:json]`` prefix –
            the method adds that automatically).
        """
        payload = f"[out:json][timeout:{self._timeout}];\n{ql}"
        last_exc: Exception | None = None
        for attempt in range(_MAX_RETRIES):
            try:
                resp = self._session.post(
                    self._overpass_url,
                    data={"data": payload},
                    timeout=self._timeout,
                )
                if resp.status_code in (429, 504):
                    wait = _RETRY_WAIT * (attempt + 1)
                    last_exc = requests.HTTPError(
                        f"HTTP {resp.status_code}", response=resp
                    )
                    time.sleep(wait)
                    continue
                resp.raise_for_status()
                return resp.json()
            except requests.RequestException as exc:
                last_exc = exc
                time.sleep(_RETRY_WAIT)
        raise RuntimeError(
            f"Overpass query failed after {_MAX_RETRIES} attempts"
        ) from last_exc
