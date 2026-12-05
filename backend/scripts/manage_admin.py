"""
CodeGuard AI v3.0 - Server-Side Administrator & 2FA Recovery Utility
====================================================================
Allows server operators to create/promote administrator accounts and
perform emergency 2FA resets (which revoke active sessions and require
fresh mandatory 2FA enrollment on next login).

Usage:
    python -m scripts.manage_admin create --email admin@codeguard.local --name "Security Admin"
    python -m scripts.manage_admin promote --email existing@codeguard.local
    python -m scripts.manage_admin reset-2fa --email admin@codeguard.local
"""

import argparse
import getpass
import sys
from pathlib import Path

# Ensure backend root is importable
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database.session import (
    create_user,
    get_user_by_email,
    init_db,
    log_security_audit_event,
    reset_admin_two_factor_recovery,
    set_user_role_internal,
)
from app.services.auth_service import hash_password


def main() -> int:
    init_db()
    parser = argparse.ArgumentParser(description="CodeGuard AI Admin & SecureAuth Recovery CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create", help="Create a new administrator account")
    p_create.add_argument("--email", required=True, help="Administrator email address")
    p_create.add_argument("--name", required=True, help="Full name")
    p_create.add_argument("--password", help="Password (prompted securely if omitted)")

    p_promote = sub.add_parser("promote", help="Promote an existing user to administrator")
    p_promote.add_argument("--email", required=True, help="Existing user email")

    p_reset = sub.add_parser("reset-2fa", help="Emergency 2FA reset (forces re-enrollment on next login)")
    p_reset.add_argument("--email", required=True, help="Administrator email")

    args = parser.parse_args()
    email = args.email.strip().lower()

    if args.command == "create":
        existing = get_user_by_email(email)
        if existing:
            print(f"Error: Account {email} already exists. Use 'promote' instead.")
            return 1
        pwd = args.password or getpass.getpass("Admin password (min 8 chars, mixed): ")
        if len(pwd) < 8 or pwd.isdigit() or pwd.isalpha():
            print("Error: Password must be at least 8 characters and include letters plus numbers/symbols.")
            return 1
        created = create_user(
            email=email,
            password_hash=hash_password(pwd),
            full_name=args.name.strip(),
            role="admin",
        )
        log_security_audit_event(
            action="admin_created_cli",
            user_email=email,
            user_id=created["id"],
            details={"source": "cli"},
        )
        print(f"Created administrator account: {email} (mandatory 2FA enrollment required on first login).")
        return 0

    if args.command == "promote":
        user = get_user_by_email(email)
        if not user:
            print(f"Error: User {email} not found.")
            return 1
        set_user_role_internal(user["id"], "admin")
        log_security_audit_event(
            action="user_promoted_admin_cli",
            user_email=email,
            user_id=user["id"],
            details={"source": "cli"},
        )
        print(f"Promoted {email} to administrator. 2FA will be enforced on next login.")
        return 0

    if args.command == "reset-2fa":
        user = get_user_by_email(email)
        if not user:
            print(f"Error: User {email} not found.")
            return 1
        reset_admin_two_factor_recovery(user["id"])
        log_security_audit_event(
            action="admin_2fa_emergency_reset_cli",
            user_email=email,
            user_id=user["id"],
            details={"source": "cli"},
        )
        print(f"2FA reset for {email}. Active sessions revoked; fresh 2FA enrollment required on next login.")
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
