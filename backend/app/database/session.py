"""
CodeGuard AI - SQLite Database Manager & User Data Isolation
============================================================
Stores past scan runs, user accounts, sessions, and AI conversations locally
using Python's built-in sqlite3.
Enforces multi-user isolation on scans, analytics, and assistant history.
"""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import logging
import sqlite3
from typing import Generator, List, Optional, Dict, Any, Tuple

from app.config import DATABASE_PATH
from app.schemas.analysis import DashboardMetrics, ScanHistoryItem

logger = logging.getLogger(__name__)


@contextmanager
def get_db_connection() -> Generator[sqlite3.Connection, None, None]:
    """Context manager for SQLite database connection with foreign key support."""
    conn = sqlite3.connect(str(DATABASE_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Initializes database schema and runs safe, non-destructive migrations."""
    with get_db_connection() as conn:
        # 1. Scans Table
        conn.execute("""
            CREATE TABLE IF NOT EXISTS scans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                filename TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'completed',
                lines_analyzed INTEGER NOT NULL,
                health_score INTEGER NOT NULL,
                health_grade TEXT NOT NULL,
                total_findings INTEGER NOT NULL,
                security_findings INTEGER NOT NULL,
                quality_findings INTEGER NOT NULL,
                execution_time_ms REAL NOT NULL,
                code_preview TEXT NOT NULL,
                user_id INTEGER DEFAULT NULL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_scans_timestamp ON scans(timestamp DESC)")

        # Run non-destructive column migrations on scans table
        try:
            cursor = conn.execute("PRAGMA table_info(scans)")
            columns = [row["name"] for row in cursor.fetchall()]
            if "status" not in columns:
                conn.execute("ALTER TABLE scans ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'")
            if "user_id" not in columns:
                conn.execute("ALTER TABLE scans ADD COLUMN user_id INTEGER DEFAULT NULL")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_scans_user_id ON scans(user_id)")
        except Exception as exc:
            logger.debug("Scans table migration note: %s", exc)

        # 2. Users Table
        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                full_name TEXT NOT NULL,
                created_at TEXT NOT NULL,
                theme_preference TEXT NOT NULL DEFAULT 'system'
            )
        """)
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)")

        # Run non-destructive column migrations on users table
        try:
            cursor = conn.execute("PRAGMA table_info(users)")
            user_columns = [row["name"] for row in cursor.fetchall()]
            if "theme_preference" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN theme_preference TEXT NOT NULL DEFAULT 'system'")
            if "role" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")
            if "two_factor_enabled" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN two_factor_enabled INTEGER NOT NULL DEFAULT 0")
            if "two_factor_secret_encrypted" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN two_factor_secret_encrypted TEXT DEFAULT NULL")
            if "two_factor_pending_secret_encrypted" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN two_factor_pending_secret_encrypted TEXT DEFAULT NULL")
            if "two_factor_confirmed_at" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN two_factor_confirmed_at TEXT DEFAULT NULL")
            if "last_accepted_totp_step" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN last_accepted_totp_step INTEGER DEFAULT NULL")
            if "backup_codes_hashes" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN backup_codes_hashes TEXT DEFAULT NULL")
            if "failed_2fa_attempts" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN failed_2fa_attempts INTEGER NOT NULL DEFAULT 0")
            if "two_factor_locked_until" not in user_columns:
                conn.execute("ALTER TABLE users ADD COLUMN two_factor_locked_until TEXT DEFAULT NULL")
        except Exception as exc:
            logger.debug("Users table migration note: %s", exc)

        # 3. Sessions Table (Stateful server sessions with TTL)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                session_id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                two_factor_verified INTEGER NOT NULL DEFAULT 1,
                csrf_token TEXT NOT NULL DEFAULT ''
            )
        """)
        try:
            s_cursor = conn.execute("PRAGMA table_info(sessions)")
            session_columns = [row["name"] for row in s_cursor.fetchall()]
            if "two_factor_verified" not in session_columns:
                conn.execute("ALTER TABLE sessions ADD COLUMN two_factor_verified INTEGER NOT NULL DEFAULT 1")
            if "csrf_token" not in session_columns:
                conn.execute("ALTER TABLE sessions ADD COLUMN csrf_token TEXT NOT NULL DEFAULT ''")
        except Exception as exc:
            logger.debug("Sessions table migration note: %s", exc)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)")

        # 3b. Pre-Authentication Sessions Table (Short-lived restricted 2FA challenge sessions)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS pre_auth_sessions (
                pre_auth_id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                purpose TEXT NOT NULL,
                remember_me INTEGER NOT NULL DEFAULT 0,
                csrf_token TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                consumed INTEGER NOT NULL DEFAULT 0
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pre_auth_user_id ON pre_auth_sessions(user_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pre_auth_expires_at ON pre_auth_sessions(expires_at)")

        # 4. Conversations Table (AI Assistant Threads)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at DESC)")

        # 5. Messages Table (AI Assistant Messages within a Thread)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                sender TEXT NOT NULL,
                content TEXT NOT NULL,
                finding_context TEXT DEFAULT NULL,
                created_at TEXT NOT NULL
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC)")

        # 6. Initialize CodeGuard Teams Schema (Teams, Roles, Permissions, Storage, Collab, Audits)
        from app.database.teams_db import init_teams_schema
        init_teams_schema(conn)

    logger.info("SQLite database initialized and migrations applied at: %s", DATABASE_PATH)


# =========================================================================
# SCAN MANAGEMENT & USER ISOLATION
# =========================================================================

def save_scan_record(
    filename: str,
    lines_analyzed: int,
    health_score: int,
    health_grade: str,
    total_findings: int,
    security_findings: int,
    quality_findings: int,
    execution_time_ms: float,
    source_code: str,
    status: str = "completed",
    user_id: Optional[int] = None
) -> int:
    """Saves a scan record associated with the authenticated user ID and returns new record ID."""
    preview = source_code.strip()[:300]
    now_iso = datetime.now(timezone.utc).isoformat()

    with get_db_connection() as conn:
        cursor = conn.execute("""
            INSERT INTO scans (
                timestamp, filename, status, lines_analyzed, health_score, health_grade,
                total_findings, security_findings, quality_findings,
                execution_time_ms, code_preview, user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            now_iso,
            filename,
            status,
            lines_analyzed,
            health_score,
            health_grade,
            total_findings,
            security_findings,
            quality_findings,
            execution_time_ms,
            preview,
            user_id
        ))
        return cursor.lastrowid or 0


def get_recent_scans(limit: int = 10, user_id: Optional[int] = None) -> List[ScanHistoryItem]:
    """
    Retrieves recent scan records ordered by most recent first.
    Enforces user isolation: authenticated users only see their own scans.
    """
    with get_db_connection() as conn:
        if user_id is not None:
            rows = conn.execute("""
                SELECT id, timestamp, status, total_findings, security_findings,
                       quality_findings, health_score, health_grade,
                       execution_time_ms, code_preview
                FROM scans
                WHERE user_id = ?
                ORDER BY id DESC
                LIMIT ?
            """, (user_id, limit)).fetchall()
        else:
            # Anonymous / unassigned legacy scans
            rows = conn.execute("""
                SELECT id, timestamp, status, total_findings, security_findings,
                       quality_findings, health_score, health_grade,
                       execution_time_ms, code_preview
                FROM scans
                WHERE user_id IS NULL
                ORDER BY id DESC
                LIMIT ?
            """, (limit,)).fetchall()

    items = []
    for row in rows:
        items.append(
            ScanHistoryItem(
                id=row["id"],
                timestamp=row["timestamp"],
                status=row["status"] if "status" in row.keys() else "completed",
                total_findings=row["total_findings"],
                security_findings=row["security_findings"],
                quality_findings=row["quality_findings"],
                health_score=row["health_score"],
                health_grade=row["health_grade"],
                execution_time_ms=row["execution_time_ms"],
                code_preview=row["code_preview"],
            )
        )
    return items


def get_scan_by_id(scan_id: int, user_id: Optional[int] = None) -> Optional[ScanHistoryItem]:
    """Retrieves a single scan record by ID with authorization verification."""
    with get_db_connection() as conn:
        if user_id is not None:
            row = conn.execute("""
                SELECT id, timestamp, status, total_findings, security_findings,
                       quality_findings, health_score, health_grade,
                       execution_time_ms, code_preview
                FROM scans
                WHERE id = ? AND (user_id = ? OR user_id IS NULL)
            """, (scan_id, user_id)).fetchone()
        else:
            row = conn.execute("""
                SELECT id, timestamp, status, total_findings, security_findings,
                       quality_findings, health_score, health_grade,
                       execution_time_ms, code_preview
                FROM scans
                WHERE id = ?
            """, (scan_id,)).fetchone()

    if not row:
        return None

    return ScanHistoryItem(
        id=row["id"],
        timestamp=row["timestamp"],
        status=row["status"] if "status" in row.keys() else "completed",
        total_findings=row["total_findings"],
        security_findings=row["security_findings"],
        quality_findings=row["quality_findings"],
        health_score=row["health_score"],
        health_grade=row["health_grade"],
        execution_time_ms=row["execution_time_ms"],
        code_preview=row["code_preview"],
    )


def get_dashboard_metrics(user_id: Optional[int] = None) -> DashboardMetrics:
    """Aggregates scan history from SQLite for the developer dashboard, isolated per user."""
    with get_db_connection() as conn:
        if user_id is not None:
            user_filter = "user_id = ?"
            params = (user_id,)
            completed_filter = "status = 'completed' AND user_id = ?"
            failed_filter = "status != 'completed' AND user_id = ?"
        else:
            user_filter = "user_id IS NULL"
            params = ()
            completed_filter = "status = 'completed' AND user_id IS NULL"
            failed_filter = "status != 'completed' AND user_id IS NULL"

        total_scans = conn.execute(
            f"SELECT COUNT(*) as count FROM scans WHERE {user_filter}", params
        ).fetchone()["count"]

        completed_scans = conn.execute(
            f"SELECT COUNT(*) as count FROM scans WHERE {completed_filter}", params
        ).fetchone()["count"]

        failed_scans = conn.execute(
            f"SELECT COUNT(*) as count FROM scans WHERE {failed_filter}", params
        ).fetchone()["count"]

        aggregates = conn.execute(f"""
            SELECT 
                AVG(health_score) as avg_score,
                SUM(security_findings) as sum_security,
                SUM(quality_findings) as sum_quality
            FROM scans
            WHERE {completed_filter}
        """, params).fetchone()

        avg_score = round(aggregates["avg_score"] or 100.0, 1) if aggregates and aggregates["avg_score"] is not None else 100.0
        sum_security = aggregates["sum_security"] or 0 if aggregates and aggregates["sum_security"] is not None else 0
        sum_quality = aggregates["sum_quality"] or 0 if aggregates and aggregates["sum_quality"] is not None else 0

        grade_rows = conn.execute(f"""
            SELECT health_grade, COUNT(*) as count
            FROM scans
            WHERE {completed_filter}
            GROUP BY health_grade
        """, params).fetchall()

        grades = {"A": 0, "B": 0, "C": 0, "D": 0, "F": 0}
        for r in grade_rows:
            if r["health_grade"] in grades:
                grades[r["health_grade"]] = r["count"]

    recent = get_recent_scans(limit=5, user_id=user_id)

    return DashboardMetrics(
        total_scans=total_scans,
        completed_scans=completed_scans,
        failed_scans=failed_scans,
        average_health_score=avg_score,
        total_security_issues=sum_security,
        total_quality_issues=sum_quality,
        grade_distribution=grades,
        recent_scans=recent
    )


# =========================================================================
# USER & SESSION REPOSITORY (ARGON2ID + SECURE COOKIES)
# =========================================================================

def create_user(
    email: str,
    password_hash: str,
    full_name: str,
    theme_preference: str = "system",
    role: str = "user"
) -> Dict[str, Any]:
    """Persists a new user record with securely hashed password, role, and theme preference."""
    now_iso = datetime.now(timezone.utc).isoformat()
    theme = theme_preference.lower().strip() if theme_preference in ("light", "dark", "system") else "system"
    safe_role = role if role in ("user", "admin") else "user"
    with get_db_connection() as conn:
        cursor = conn.execute("""
            INSERT INTO users (email, password_hash, full_name, created_at, theme_preference, role)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (email.lower().strip(), password_hash, full_name.strip(), now_iso, theme, safe_role))
        user_id = cursor.lastrowid
        return {
            "id": user_id,
            "email": email.lower().strip(),
            "full_name": full_name.strip(),
            "created_at": now_iso,
            "theme_preference": theme,
            "role": safe_role,
            "two_factor_enabled": False,
        }


def get_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    """Retrieves user by normalized email address (internal auth lookup)."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id, email, password_hash, full_name, created_at, theme_preference,
                   role, two_factor_enabled, two_factor_confirmed_at,
                   failed_2fa_attempts, two_factor_locked_until
            FROM users
            WHERE email = ?
        """, (email.lower().strip(),)).fetchone()

    if not row:
        return None
    data = dict(row)
    if "theme_preference" not in data or not data["theme_preference"]:
        data["theme_preference"] = "system"
    data["role"] = data.get("role") or "user"
    data["two_factor_enabled"] = bool(data.get("two_factor_enabled", 0))
    return data


def get_user_by_id(user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves safe user profile by ID without password hash or TOTP secrets."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id, email, full_name, created_at, theme_preference,
                   role, two_factor_enabled, two_factor_confirmed_at
            FROM users
            WHERE id = ?
        """, (user_id,)).fetchone()

    if not row:
        return None
    data = dict(row)
    if "theme_preference" not in data or not data["theme_preference"]:
        data["theme_preference"] = "system"
    data["role"] = data.get("role") or "user"
    data["two_factor_enabled"] = bool(data.get("two_factor_enabled", 0))
    return data


def get_user_2fa_internal(user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves internal 2FA state for verification. Never return directly in API responses."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id, email, password_hash, full_name, created_at, theme_preference,
                   role, two_factor_enabled, two_factor_secret_encrypted,
                   two_factor_pending_secret_encrypted, two_factor_confirmed_at,
                   last_accepted_totp_step, backup_codes_hashes,
                   failed_2fa_attempts, two_factor_locked_until
            FROM users
            WHERE id = ?
        """, (user_id,)).fetchone()
    if not row:
        return None
    data = dict(row)
    data["role"] = data.get("role") or "user"
    data["two_factor_enabled"] = bool(data.get("two_factor_enabled", 0))
    return data


def set_user_role_internal(user_id: int, role: str) -> bool:
    """Internal/CLI-only role assignment. Never expose on ordinary user-facing endpoints."""
    if role not in ("user", "admin"):
        raise ValueError("Invalid role; must be 'user' or 'admin'.")
    with get_db_connection() as conn:
        cursor = conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user_id))
        return cursor.rowcount > 0


def update_user_theme(user_id: int, theme_preference: str) -> bool:
    """Updates user's persisted theme preference (system, light, or dark)."""
    theme = theme_preference.lower().strip()
    if theme not in ("light", "dark", "system"):
        theme = "system"
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET theme_preference = ?
            WHERE id = ?
        """, (theme, user_id))
        return cursor.rowcount > 0


def save_pending_totp_secret(user_id: int, encrypted_secret: str) -> bool:
    """Stores an encrypted unverified TOTP secret pending initial OTP verification."""
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET two_factor_pending_secret_encrypted = ?
            WHERE id = ?
        """, (encrypted_secret, user_id))
        return cursor.rowcount > 0


def activate_two_factor(
    user_id: int,
    encrypted_secret: str,
    confirmed_at: str,
    last_step: int,
    backup_codes_json: str,
) -> bool:
    """Atomically activates 2FA on user account and clears pending setup secret."""
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET two_factor_enabled = 1,
                two_factor_secret_encrypted = ?,
                two_factor_pending_secret_encrypted = NULL,
                two_factor_confirmed_at = ?,
                last_accepted_totp_step = ?,
                backup_codes_hashes = ?,
                failed_2fa_attempts = 0,
                two_factor_locked_until = NULL
            WHERE id = ?
        """, (encrypted_secret, confirmed_at, last_step, backup_codes_json, user_id))
        return cursor.rowcount > 0


def consume_totp_step(user_id: int, step: int) -> bool:
    """
    Atomically records an accepted TOTP step for replay prevention.
    Returns True only if the step is strictly newer than last_accepted_totp_step.
    """
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET last_accepted_totp_step = ?,
                failed_2fa_attempts = 0,
                two_factor_locked_until = NULL
            WHERE id = ?
              AND (last_accepted_totp_step IS NULL OR last_accepted_totp_step < ?)
        """, (step, user_id, step))
        return cursor.rowcount > 0


def update_backup_codes_hashes(user_id: int, backup_codes_json: str) -> bool:
    """Persists updated JSON list of hashed backup codes."""
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET backup_codes_hashes = ?
            WHERE id = ?
        """, (backup_codes_json, user_id))
        return cursor.rowcount > 0


def record_failed_2fa_attempt(
    user_id: int,
    max_attempts: int = 5,
    lockout_minutes: int = 15,
) -> Tuple[int, Optional[str]]:
    """Increments failed 2FA counter and sets lockout timestamp when threshold is reached."""
    with get_db_connection() as conn:
        row = conn.execute(
            "SELECT failed_2fa_attempts FROM users WHERE id = ?",
            (user_id,)
        ).fetchone()
        current = int(row["failed_2fa_attempts"]) if row and row["failed_2fa_attempts"] else 0
        new_attempts = current + 1
        locked_until: Optional[str] = None
        if new_attempts >= max_attempts:
            locked_until = (datetime.now(timezone.utc) + timedelta(minutes=lockout_minutes)).isoformat()
        conn.execute("""
            UPDATE users
            SET failed_2fa_attempts = ?,
                two_factor_locked_until = COALESCE(?, two_factor_locked_until)
            WHERE id = ?
        """, (new_attempts, locked_until, user_id))
        return new_attempts, locked_until


def reset_failed_2fa_attempts(user_id: int) -> None:
    """Resets failed 2FA attempts and clears any temporary lockout."""
    with get_db_connection() as conn:
        conn.execute("""
            UPDATE users
            SET failed_2fa_attempts = 0,
                two_factor_locked_until = NULL
            WHERE id = ?
        """, (user_id,))


def disable_user_two_factor(user_id: int) -> bool:
    """
    Disables 2FA for a non-admin user and wipes secret/backup metadata.
    SQL WHERE clause enforces role != 'admin' as defense-in-depth.
    """
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET two_factor_enabled = 0,
                two_factor_secret_encrypted = NULL,
                two_factor_pending_secret_encrypted = NULL,
                two_factor_confirmed_at = NULL,
                last_accepted_totp_step = NULL,
                backup_codes_hashes = NULL,
                failed_2fa_attempts = 0,
                two_factor_locked_until = NULL
            WHERE id = ? AND role != 'admin'
        """, (user_id,))
        return cursor.rowcount > 0


def reset_admin_two_factor_recovery(user_id: int) -> bool:
    """
    Server/CLI emergency recovery for locked-out admin: clears existing 2FA secret
    so the admin is forced into fresh mandatory 2FA enrollment on next login,
    and revokes all active sessions.
    """
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE users
            SET two_factor_enabled = 0,
                two_factor_secret_encrypted = NULL,
                two_factor_pending_secret_encrypted = NULL,
                two_factor_confirmed_at = NULL,
                last_accepted_totp_step = NULL,
                backup_codes_hashes = NULL,
                failed_2fa_attempts = 0,
                two_factor_locked_until = NULL
            WHERE id = ?
        """, (user_id,))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM pre_auth_sessions WHERE user_id = ?", (user_id,))
        return cursor.rowcount > 0


def create_session(
    session_id: str,
    user_id: int,
    expires_at: str,
    two_factor_verified: bool = True,
    csrf_token: str = "",
) -> None:
    """Stores an authenticated session token with expiration and 2FA verification flag."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO sessions (session_id, user_id, created_at, expires_at, two_factor_verified, csrf_token)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (session_id, user_id, now_iso, expires_at, 1 if two_factor_verified else 0, csrf_token))


def update_session_csrf_token(session_id: str, csrf_token: str) -> bool:
    """Rotates the CSRF token associated with an active authenticated session."""
    with get_db_connection() as conn:
        cursor = conn.execute(
            "UPDATE sessions SET csrf_token = ? WHERE session_id = ?",
            (csrf_token, session_id),
        )
        return cursor.rowcount > 0


def update_pre_auth_csrf_token(pre_auth_id: str, csrf_token: str) -> bool:
    """Rotates the CSRF token associated with an active pre-authentication session."""
    with get_db_connection() as conn:
        cursor = conn.execute(
            "UPDATE pre_auth_sessions SET csrf_token = ? WHERE pre_auth_id = ? AND consumed = 0",
            (csrf_token, pre_auth_id),
        )
        return cursor.rowcount > 0


def get_session_user(session_id: str) -> Optional[Dict[str, Any]]:
    """
    Validates a session token, checks TTL expiration, and returns the user object.
    Automatically deletes expired sessions.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT u.id, u.email, u.full_name, u.created_at, u.theme_preference,
                   u.role, u.two_factor_enabled, u.two_factor_confirmed_at,
                   s.expires_at, s.two_factor_verified, s.csrf_token
            FROM sessions s
            JOIN users u ON s.user_id = u.id
            WHERE s.session_id = ?
        """, (session_id,)).fetchone()

        if not row:
            return None

        # Check expiration
        if row["expires_at"] <= now_iso:
            # Session expired: clean up
            conn.execute("DELETE FROM sessions WHERE session_id = ?", (session_id,))
            return None

        theme = row["theme_preference"] if "theme_preference" in row.keys() and row["theme_preference"] else "system"
        return {
            "id": row["id"],
            "email": row["email"],
            "full_name": row["full_name"],
            "created_at": row["created_at"],
            "theme_preference": theme,
            "role": row["role"] or "user",
            "two_factor_enabled": bool(row["two_factor_enabled"]),
            "two_factor_confirmed_at": row["two_factor_confirmed_at"],
            "two_factor_verified": bool(row["two_factor_verified"]),
            "csrf_token": row["csrf_token"] or "",
        }


def create_pre_auth_session(
    pre_auth_id: str,
    user_id: int,
    purpose: str,
    remember_me: bool,
    csrf_token: str,
    expires_at: str,
) -> None:
    """Stores a short-lived restricted pre-authentication session for 2FA completion."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO pre_auth_sessions (
                pre_auth_id, user_id, purpose, remember_me, csrf_token, created_at, expires_at, consumed
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        """, (pre_auth_id, user_id, purpose, 1 if remember_me else 0, csrf_token, now_iso, expires_at))


def get_pre_auth_session(pre_auth_id: str) -> Optional[Dict[str, Any]]:
    """
    Validates a pre-authentication session, checking expiration and consumption status.
    Deletes expired pre-auth sessions automatically.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT p.pre_auth_id, p.user_id, p.purpose, p.remember_me, p.csrf_token,
                   p.created_at, p.expires_at, p.consumed,
                   u.email, u.full_name, u.role, u.two_factor_enabled
            FROM pre_auth_sessions p
            JOIN users u ON p.user_id = u.id
            WHERE p.pre_auth_id = ?
        """, (pre_auth_id,)).fetchone()
        if not row:
            return None
        if row["consumed"]:
            return None
        if row["expires_at"] <= now_iso:
            conn.execute("DELETE FROM pre_auth_sessions WHERE pre_auth_id = ?", (pre_auth_id,))
            return None
        return {
            "pre_auth_id": row["pre_auth_id"],
            "user_id": row["user_id"],
            "purpose": row["purpose"],
            "remember_me": bool(row["remember_me"]),
            "csrf_token": row["csrf_token"] or "",
            "created_at": row["created_at"],
            "expires_at": row["expires_at"],
            "email": row["email"],
            "full_name": row["full_name"],
            "role": row["role"] or "user",
            "two_factor_enabled": bool(row["two_factor_enabled"]),
        }


def consume_pre_auth_session(pre_auth_id: str) -> bool:
    """Atomically marks a pre-auth session as consumed so it cannot be reused."""
    with get_db_connection() as conn:
        cursor = conn.execute("""
            UPDATE pre_auth_sessions
            SET consumed = 1
            WHERE pre_auth_id = ? AND consumed = 0
        """, (pre_auth_id,))
        return cursor.rowcount > 0


def delete_pre_auth_sessions_for_user(user_id: int) -> None:
    """Deletes all pre-auth sessions for a given user."""
    with get_db_connection() as conn:
        conn.execute("DELETE FROM pre_auth_sessions WHERE user_id = ?", (user_id,))


def log_security_audit_event(
    action: str,
    user_email: str,
    user_id: Optional[int] = None,
    ip_address: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
) -> int:
    """Records a sanitized security/2FA audit event in audit_logs without secrets."""
    now_iso = datetime.now(timezone.utc).isoformat()
    safe_details = {
        k: v for k, v in (details or {}).items()
        if k.lower() not in ("secret", "totp_secret", "otp", "otp_code", "code", "password", "backup_code", "backup_codes")
    }
    with get_db_connection() as conn:
        cursor = conn.execute("""
            INSERT INTO audit_logs (
                team_id, project_id, user_id, user_email, action,
                resource_type, resource_id, ip_address, details_json, timestamp
            ) VALUES (NULL, NULL, ?, ?, ?, 'auth_2fa', ?, ?, ?, ?)
        """, (
            user_id,
            user_email,
            action,
            str(user_id) if user_id is not None else "anonymous",
            ip_address,
            json.dumps(safe_details),
            now_iso,
        ))
        return cursor.lastrowid or 0


def get_user_security_activity(user_id: int, limit: int = 15) -> List[Dict[str, Any]]:
    """Returns recent authentication/2FA security activity for a user."""
    clamped = max(1, min(limit, 50))
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT id, action, resource_type, ip_address, details_json, timestamp
            FROM audit_logs
            WHERE user_id = ? AND resource_type = 'auth_2fa'
            ORDER BY id DESC
            LIMIT ?
        """, (user_id, clamped)).fetchall()
    result = []
    for r in rows:
        try:
            details = json.loads(r["details_json"]) if r["details_json"] else {}
        except Exception:
            details = {}
        result.append({
            "id": r["id"],
            "action": r["action"],
            "resource_type": r["resource_type"],
            "ip_address": r["ip_address"],
            "details": details,
            "timestamp": r["timestamp"],
        })
    return result


def delete_session(session_id: str) -> None:
    """Invalidates an active session token on logout."""
    with get_db_connection() as conn:
        conn.execute("DELETE FROM sessions WHERE session_id = ?", (session_id,))


def delete_user_sessions(user_id: int) -> None:
    """Invalidates all sessions for a specific user."""
    with get_db_connection() as conn:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))


# =========================================================================
# AI ASSISTANT CHAT CONVERSATIONS REPOSITORY
# =========================================================================

def create_conversation(conv_id: str, user_id: int, title: str) -> Dict[str, Any]:
    """Creates a new AI Assistant conversation associated with the authenticated user."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO conversations (id, user_id, title, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
        """, (conv_id, user_id, title.strip()[:100], now_iso, now_iso))
    return {
        "id": conv_id,
        "user_id": user_id,
        "title": title.strip()[:100],
        "created_at": now_iso,
        "updated_at": now_iso
    }


def get_user_conversations(user_id: int) -> List[Dict[str, Any]]:
    """Retrieves all conversation metadata belonging exclusively to the user."""
    with get_db_connection() as conn:
        rows = conn.execute("""
            SELECT id, user_id, title, created_at, updated_at
            FROM conversations
            WHERE user_id = ?
            ORDER BY updated_at DESC
        """, (user_id,)).fetchall()
    return [dict(r) for r in rows]


def get_conversation(conv_id: str, user_id: int) -> Optional[Dict[str, Any]]:
    """Retrieves a single conversation ensuring user ownership."""
    with get_db_connection() as conn:
        row = conn.execute("""
            SELECT id, user_id, title, created_at, updated_at
            FROM conversations
            WHERE id = ? AND user_id = ?
        """, (conv_id, user_id)).fetchone()
    if not row:
        return None
    return dict(row)


def delete_conversation(conv_id: str, user_id: int) -> bool:
    """Deletes a conversation and its messages, enforcing user authorization."""
    with get_db_connection() as conn:
        cursor = conn.execute("""
            DELETE FROM conversations
            WHERE id = ? AND user_id = ?
        """, (conv_id, user_id))
        return cursor.rowcount > 0


def save_message(
    msg_id: str,
    conv_id: str,
    sender: str,
    content: str,
    finding_context: Optional[str] = None
) -> Dict[str, Any]:
    """Stores a chat message within an authorized conversation thread."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as conn:
        conn.execute("""
            INSERT INTO messages (id, conversation_id, sender, content, finding_context, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (msg_id, conv_id, sender, content, finding_context, now_iso))

        # Update conversation updated_at
        conn.execute("""
            UPDATE conversations
            SET updated_at = ?
            WHERE id = ?
        """, (now_iso, conv_id))

    return {
        "id": msg_id,
        "conversation_id": conv_id,
        "sender": sender,
        "content": content,
        "finding_context": finding_context,
        "created_at": now_iso
    }


def delete_message(msg_id: str) -> None:
    """Removes a message from the database if a downstream error occurred."""
    with get_db_connection() as conn:
        conn.execute("DELETE FROM messages WHERE id = ?", (msg_id,))


def get_conversation_messages(conv_id: str, user_id: int) -> Optional[List[Dict[str, Any]]]:
    """Retrieves all messages for a conversation, validating user ownership."""
    with get_db_connection() as conn:
        # Check ownership first
        owner = conn.execute("""
            SELECT id FROM conversations WHERE id = ? AND user_id = ?
        """, (conv_id, user_id)).fetchone()

        if not owner:
            return None

        rows = conn.execute("""
            SELECT id, conversation_id, sender, content, finding_context, created_at
            FROM messages
            WHERE conversation_id = ?
            ORDER BY created_at ASC
        """, (conv_id,)).fetchall()

    return [dict(r) for r in rows]
