"""ETL CLI placeholder — DIBAVOD + OSM ingestion (§6)."""

import argparse


def main():
    parser = argparse.ArgumentParser(
        description="su-tu ingestion — DIBAVOD + OSM -> staging_pois (§6.4)"
    )
    parser.add_argument("--dry-run", action="store_true", help="do not write to DB")
    parser.add_argument("--source", choices=["dibavod", "osm", "csgs", "all"], default="all")
    args = parser.parse_args()
    print(f"[etl] placeholder — source={args.source} dry_run={args.dry_run}")
    print("[etl] TODO: implement per §6.2 confluence derivation + §6.3 spring ingestion")


if __name__ == "__main__":
    main()
