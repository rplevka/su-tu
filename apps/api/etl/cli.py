"""ETL CLI compat shim - delegates to etl.ingest per 6.2 6.3 6.4 14."""

from etl.ingest import main

if __name__ == "__main__":
    raise SystemExit(main())
