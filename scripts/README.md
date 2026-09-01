# scripts

- `check-age.mjs` — npm 7-day age gate (§8.6)
- `check-python-age.py` — Python 7-day age gate (§8.6)

Run locally:

```bash
node scripts/check-age.mjs
python scripts/check-python-age.py --lockfile apps/api/uv.lock
```

CI runs these after `pnpm install --frozen-lockfile` / `uv sync --frozen`.
