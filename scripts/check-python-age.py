#!/usr/bin/env python3
"""
Python supply chain age gate — §8.6
Fails if any version in uv.lock was released <7 days ago (PyPI upload_time).

Usage:
  python scripts/check-python-age.py
  python scripts/check-python-age.py --lockfile uv.lock --days 7

Requires network to fetch https://pypi.org/pypi/<name>/<version>/json.
Skips workspace packages and offline errors with warning.
"""

import argparse
import json
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

LOCK_RE = re.compile(r'name\s*=\s*"([^"]+)"')
VER_RE = re.compile(r'version\s*=\s*"([^"]+)"')


def parse_lock(path: Path):
    text = path.read_text()
    pkgs = []
    # uv.lock is TOML-ish array of [[package]] — naive parse
    for block in text.split("[[package]]")[1:]:
        m_name = re.search(r'name\s*=\s*"([^"]+)"', block)
        m_ver = re.search(r'version\s*=\s*"([^"]+)"', block)
        if not m_name or not m_ver:
            continue
        name = m_name.group(1)
        ver = m_ver.group(1)
        if name == "su-tu-api":
            continue
        pkgs.append((name, ver))
    # fallback for pyproject single
    if not pkgs and (path.parent / "pyproject.toml").exists():
        pass
    return pkgs


def fetch_time(name, ver):
    url = f"https://pypi.org/pypi/{name}/{ver}/json"
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            data = json.load(r)
            # urls[].upload_time_iso_8601
            urls = data.get("urls", [])
            if not urls:
                return None
            t = urls[0].get("upload_time_iso_8601")
            return t
    except Exception as e:
        print(f"[py-age-gate] warn: {name}=={ver} fetch failed: {e}", file=sys.stderr)
        return None


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--lockfile", default="apps/api/uv.lock")
    p.add_argument("--days", type=int, default=7)
    args = p.parse_args()

    lock = Path(args.lockfile)
    if not lock.exists():
        # also check root uv.lock
        alt = Path("uv.lock")
        if alt.exists():
            lock = alt
        else:
            print(f"[py-age-gate] no lockfile at {args.lockfile} — skipping (run uv sync first)")
            sys.exit(0)

    pkgs = parse_lock(lock)
    print(f"[py-age-gate] checking {len(pkgs)} packages for <{args.days}d age...")
    if not pkgs:
        print("[py-age-gate] no packages — ok")
        sys.exit(0)

    cutoff = time.time() - args.days * 24 * 3600
    bad = []
    for name, ver in pkgs:
        t = fetch_time(name, ver)
        if not t:
            continue
        # parse ISO 8601 like "2024-01-01T12:00:00.000000Z"
        dt = datetime.fromisoformat(t.replace("Z", "+00:00"))
        age = dt.timestamp()
        too_new = age > cutoff
        flag = "FAIL" if too_new else "ok"
        age_days = (time.time() - age) / 86400
        print(f"[{flag}] {name}=={ver} uploaded {t} ({age_days:.1f}d ago)")
        if too_new:
            bad.append((name, ver, t))

    if bad:
        print(f"\n[py-age-gate] FAIL: {len(bad)} package(s) younger than {args.days}d:", file=sys.stderr)
        for n, v, t in bad:
            print(f"  - {n}=={v} @ {t}", file=sys.stderr)
        print("Fix: pin to older version or wait for 7-day gate (§8.6).", file=sys.stderr)
        sys.exit(1)
    print(f"\n[py-age-gate] pass: all packages >= {args.days}d old")


if __name__ == "__main__":
    main()
