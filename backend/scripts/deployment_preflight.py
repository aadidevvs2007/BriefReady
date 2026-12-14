"""CLI entrypoint for BriefReady strictly read-only deployment preflight checks.

Usage examples (read-only, never applies migrations or modifies data):
  python scripts/deployment_preflight.py --mode offline-repo
  python scripts/deployment_preflight.py --print-audit-sql
  python scripts/deployment_preflight.py --mode supabase-rpc
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings
from app.services.deployment_preflight import (
    HOSTED_READONLY_AUDIT_SQL,
    build_preflight_summary,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="BriefReady strictly read-only deployment preflight utility."
    )
    parser.add_argument(
        "--mode",
        choices=["offline-repo", "supabase-rpc"],
        default="offline-repo",
        help="offline-repo checks local SQL migrations statically; supabase-rpc calls read-only get_briefready_schema_capabilities().",
    )
    parser.add_argument(
        "--migrations-dir",
        type=Path,
        default=REPO_ROOT / "supabase" / "migrations",
        help="Path to supabase migrations directory.",
    )
    parser.add_argument(
        "--print-audit-sql",
        action="store_true",
        help="Print the strictly read-only PostgreSQL invariant & data-integrity audit SQL.",
    )
    args = parser.parse_args(argv)

    if args.print_audit_sql:
        print(HOSTED_READONLY_AUDIT_SQL)
        return 0

    settings = get_settings() if args.mode == "supabase-rpc" else None
    code, report = build_preflight_summary(
        migrations_dir=args.migrations_dir,
        mode=args.mode,
        settings=settings,
    )
    print(json.dumps(report, indent=2))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
