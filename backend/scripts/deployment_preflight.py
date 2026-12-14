"""CLI entrypoint for BriefReady strictly read-only deployment preflight checks.

Usage examples (read-only, never applies migrations or modifies data):
  python scripts/deployment_preflight.py --mode offline-repo
  python scripts/deployment_preflight.py --print-pre-migration-audit-sql
  python scripts/deployment_preflight.py --print-post-migration-audit-sql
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
    POST_MIGRATION_READONLY_AUDIT_SQL,
    PRE_MIGRATION_READONLY_AUDIT_SQL,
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
        help=(
            "offline-repo checks local SQL migrations statically; "
            "supabase-rpc calls read-only get_briefready_schema_capabilities() "
            "(requires Migration 012 applied; use --print-pre-migration-audit-sql on 001-006)."
        ),
    )
    parser.add_argument(
        "--migrations-dir",
        type=Path,
        default=REPO_ROOT / "supabase" / "migrations",
        help="Path to supabase migrations directory.",
    )
    audit_group = parser.add_mutually_exclusive_group()
    audit_group.add_argument(
        "--print-pre-migration-audit-sql",
        action="store_true",
        help=(
            "Print strictly read-only SQL audit compatible with Production schema 001-006 "
            "to inspect Migration 007 backfill and coherence preconditions BEFORE migrating."
        ),
    )
    audit_group.add_argument(
        "--print-post-migration-audit-sql",
        action="store_true",
        help=(
            "Print strictly read-only post-migration (007-013) invariant, hash, and "
            "provenance audit SQL. Requires migrations 007-013 to be applied."
        ),
    )
    audit_group.add_argument(
        "--print-audit-sql",
        action="store_true",
        help=(
            "Alias for --print-post-migration-audit-sql (requires migrations 007-013; "
            "do NOT run on 001-006 Production before migrating)."
        ),
    )
    args = parser.parse_args(argv)

    if args.print_pre_migration_audit_sql:
        print(PRE_MIGRATION_READONLY_AUDIT_SQL)
        return 0

    if args.print_post_migration_audit_sql or args.print_audit_sql:
        print(POST_MIGRATION_READONLY_AUDIT_SQL)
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
