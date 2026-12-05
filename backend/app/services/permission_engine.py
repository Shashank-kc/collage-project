"""
CodeGuard Teams - Advanced Permission Engine
============================================
Enforces role-based and resource-level permissions across projects, folders,
and individual files with deny-by-default, least privilege, explicit overrides,
and hierarchical inheritance.
"""

import logging
from typing import Optional, Tuple
from fastapi import HTTPException, status

from app.database.session import get_db_connection
from app.database.teams_db import normalize_path

logger = logging.getLogger(__name__)


class PermissionEngine:
    """
    Evaluates access control policies for CodeGuard Teams.
    
    Resolution Order:
    1. Membership Check: Deny-by-default if user is not in the team.
    2. Owner Precedence: Team Owner has universal access within team.
    3. Explicit File Restrictions: File-level explicit deny overrides all grants.
    4. Explicit File Grants: File-level explicit allow grants access.
    5. Folder Hierarchy Inheritance: Traverses parent folders upwards;
       explicit folder deny blocks all child files; explicit folder allow grants access.
    6. Project Explicit Restrictions / Grants: Evaluates project-level explicit rules.
    7. Private Resource Guard: Private files/folders require explicit grants or Admin/Owner.
    8. Role-Based Permissions: Checks effective role permissions from role_permissions table.
    """

    @staticmethod
    def check_permission(
        user_id: int,
        action: str,
        resource_type: str,
        resource_id: str | int,
        project_id: Optional[int] = None,
        team_id: Optional[int] = None,
    ) -> Tuple[bool, str]:
        """
        Determines whether user_id is authorized to perform action on the resource.
        Returns: (allowed: bool, reason: str)
        """
        with get_db_connection() as conn:
            # 1. Resolve project_id, team_id and file attributes if necessary
            file_path = None
            is_private = False
            is_directory = False

            if resource_type in ("file", "folder"):
                if isinstance(resource_id, int) or (isinstance(resource_id, str) and resource_id.isdigit()):
                    file_row = conn.execute("""
                        SELECT id, project_id, path, is_private, is_directory
                        FROM project_files WHERE id = ?
                    """, (int(resource_id),)).fetchone()
                else:
                    norm = normalize_path(str(resource_id))
                    file_row = conn.execute("""
                        SELECT id, project_id, path, is_private, is_directory
                        FROM project_files WHERE project_id = ? AND path = ?
                    """, (project_id, norm)).fetchone()

                if file_row:
                    project_id = file_row["project_id"]
                    file_path = file_row["path"]
                    is_private = bool(file_row["is_private"])
                    is_directory = bool(file_row["is_directory"])
                elif resource_type == "folder" and project_id:
                    file_path = normalize_path(str(resource_id))
                    is_directory = True

            if project_id and not team_id:
                proj_row = conn.execute("SELECT team_id FROM projects WHERE id = ?", (project_id,)).fetchone()
                if proj_row:
                    team_id = proj_row["team_id"]

            if not team_id:
                return False, "Unable to resolve target team for permission check"

            # 2. Check team membership
            member_row = conn.execute("""
                SELECT tm.role_id, r.name as role_name
                FROM team_members tm
                JOIN roles r ON tm.role_id = r.id
                WHERE tm.team_id = ? AND tm.user_id = ? AND tm.status = 'active'
            """, (team_id, user_id)).fetchone()

            if not member_row:
                return False, "Access denied: User is not an active member of this team"

            role_id = member_row["role_id"]
            role_name = member_row["role_name"]

            # 3. Team Owner has universal access
            if role_name == "Owner":
                return True, "Granted: Team Owner access"

            # 4. Check explicit file/folder/project restrictions & grants
            # Walk paths: [file_path, parent_folder, grand_parent, ..., project]
            if file_path:
                paths_to_check = []
                cur_path = file_path
                while cur_path and cur_path != "/":
                    paths_to_check.append(cur_path)
                    parts = cur_path.rstrip("/").split("/")[:-1]
                    cur_path = "/".join(parts) if parts else "/"

                # Step 4a: File/folder-level explicit rules (most specific to least specific)
                for p in paths_to_check:
                    # User-specific explicit rules first
                    rule = conn.execute("""
                        SELECT effect FROM resource_permissions
                        WHERE project_id = ? AND resource_id = ? AND subject_type = 'user'
                          AND subject_id = ? AND action = ?
                    """, (project_id, p, user_id, action)).fetchone()
                    if rule:
                        if rule["effect"] == "deny":
                            return False, f"Access denied: Explicit restriction on {p}"
                        if rule["effect"] == "allow":
                            return True, f"Granted: Explicit permission on {p}"

                    # Role-specific explicit rules
                    rule = conn.execute("""
                        SELECT effect FROM resource_permissions
                        WHERE project_id = ? AND resource_id = ? AND subject_type = 'role'
                          AND subject_id = ? AND action = ?
                    """, (project_id, p, role_id, action)).fetchone()
                    if rule:
                        if rule["effect"] == "deny":
                            return False, f"Access denied: Role restriction on {p}"
                        if rule["effect"] == "allow":
                            return True, f"Granted: Role permission on {p}"

            # Step 4b: Project-level explicit rules
            if project_id:
                # User-specific project rule
                rule = conn.execute("""
                    SELECT effect FROM resource_permissions
                    WHERE project_id = ? AND resource_type = 'project' AND subject_type = 'user'
                      AND subject_id = ? AND action = ?
                """, (project_id, user_id, action)).fetchone()
                if rule:
                    if rule["effect"] == "deny":
                        return False, "Access denied: Explicit project restriction"
                    if rule["effect"] == "allow":
                        return True, "Granted: Explicit project permission"

                # Role-specific project rule
                rule = conn.execute("""
                    SELECT effect FROM resource_permissions
                    WHERE project_id = ? AND resource_type = 'project' AND subject_type = 'role'
                      AND subject_id = ? AND action = ?
                """, (project_id, role_id, action)).fetchone()
                if rule:
                    if rule["effect"] == "deny":
                        return False, "Access denied: Role project restriction"
                    if rule["effect"] == "allow":
                        return True, "Granted: Role project permission"

            # 5. Private Resource Guard:
            # If the file/folder is private, only Owner and Admin can access it without explicit grant
            if is_private and role_name not in ("Owner", "Admin"):
                return False, "Access denied: Private resource requires explicit grant or Admin role"

            # 6. Fallback to Role Permissions Matrix
            role_perm = conn.execute("""
                SELECT 1 FROM role_permissions WHERE role_id = ? AND action = ?
            """, (role_id, action)).fetchone()

            if role_perm:
                return True, f"Granted: Allowed by role '{role_name}'"

            return False, f"Access denied: Action '{action}' is not permitted by role '{role_name}' (least privilege)"

    @classmethod
    def enforce(
        cls,
        user_id: int,
        action: str,
        resource_type: str,
        resource_id: str | int,
        project_id: Optional[int] = None,
        team_id: Optional[int] = None,
    ) -> None:
        """
        FastAPI authorization guard. Raises HTTP 403 Forbidden with security detail
        if permission evaluation fails.
        """
        allowed, reason = cls.check_permission(
            user_id=user_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            project_id=project_id,
            team_id=team_id,
        )
        if not allowed:
            logger.warning(
                "Permission denied: user_id=%s, action=%s, resource_type=%s, resource_id=%s: %s",
                user_id, action, resource_type, resource_id, reason
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=reason
            )


permission_engine = PermissionEngine()
