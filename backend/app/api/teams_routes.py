"""
CodeGuard Teams - REST & WebSocket API Router
=============================================
Endpoints for team management, access control, virtual project storage,
real-time collaboration, branching, code reviews, and audit tracking.
"""

import difflib
import json
import logging
import os
import secrets
from typing import Any, Dict, List, Optional
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import PlainTextResponse

from app.database.session import get_session_user
from app.database.teams_db import (
    ALL_ACTIONS,
    SYSTEM_ROLES,
    accept_team_invitation,
    add_review,
    add_team_member,
    create_branch,
    create_change_request,
    create_custom_role,
    create_project,
    create_project_file,
    create_team,
    create_team_invitation,
    delete_custom_role,
    delete_project,
    delete_project_file,
    delete_resource_permission,
    delete_team,
    get_active_collab_sessions_for_file,
    get_audit_logs,
    get_branch_by_id,
    get_branch_file_content,
    get_change_request_by_id,
    get_file_versions,
    get_invitation_by_id,
    get_project_by_id,
    get_project_file_by_id,
    get_project_file_by_path,
    get_resource_permission_by_id,
    get_role_by_id,
    get_team_by_id,
    get_team_member,
    get_team_members,
    get_team_roles,
    get_user_teams,
    list_branches,
    list_change_requests,
    list_project_files,
    list_resource_permissions,
    list_team_invitations,
    list_team_projects,
    log_audit_event,
    merge_change_request,
    normalize_path,
    register_collab_session,
    remove_collab_session,
    remove_team_member,
    rollback_file_version,
    set_resource_permission,
    update_branch_file,
    update_custom_role,
    update_file_content,
    update_member_role,
    update_project,
    update_team,
)
from app.schemas.auth import UserResponse
from app.schemas.teams import (
    AuditLogResponse,
    BranchCreate,
    BranchResponse,
    ChangeRequestCreate,
    ChangeRequestResponse,
    CustomRoleCreate,
    CustomRoleUpdate,
    FileVersionResponse,
    FileUpdateContent,
    FileUploadPayload,
    ProjectCreate,
    ProjectFileCreate,
    ProjectFileResponse,
    ProjectResponse,
    ProjectUpdate,
    ResourcePermissionResponse,
    ResourcePermissionSet,
    ReviewCreate,
    ReviewResponse,
    RoleResponse,
    TeamCreate,
    TeamDetailResponse,
    TeamInvitationCreate,
    TeamInvitationResponse,
    TeamMemberResponse,
    TeamResponse,
    TeamUpdate,
)
from app.services.auth_service import get_current_user
from app.services.coordinator import AnalysisCoordinator
from app.services.ai_provider import get_ai_service
from app.services.permission_engine import permission_engine

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/teams", tags=["CodeGuard Teams"])
coordinator = AnalysisCoordinator()


# =========================================================================
# 1. TEAM MANAGEMENT
# =========================================================================
@router.post("", response_model=TeamResponse, status_code=status.HTTP_201_CREATED)
async def api_create_team(
    data: TeamCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Creates a new team, assigning the caller as Owner."""
    team = create_team(name=data.name, created_by=current_user.id, description=data.description)
    log_audit_event(
        action="team_created",
        resource_type="team",
        resource_id=str(team["id"]),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team["id"],
        ip_address=request.client.host if request.client else None,
        details={"name": team["name"]},
    )
    return team


@router.get("", response_model=List[TeamResponse])
async def api_list_user_teams(current_user: UserResponse = Depends(get_current_user)):
    """Lists all teams the authenticated user belongs to."""
    return get_user_teams(current_user.id)


@router.get("/{team_id}", response_model=TeamDetailResponse)
async def api_get_team_detail(team_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves full team details, members, and available roles."""
    team = get_team_by_id(team_id, user_id=current_user.id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found")

    # Verify team membership
    member = get_team_member(team_id, current_user.id)
    if not member:
        raise HTTPException(status_code=403, detail="You are not a member of this team")

    members = get_team_members(team_id)
    roles = get_team_roles(team_id)

    team["members"] = members
    team["roles"] = roles
    return team


@router.put("/{team_id}", response_model=TeamResponse)
async def api_update_team(
    team_id: int,
    data: TeamUpdate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Updates team metadata (requires manage_permissions or Owner role)."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    updated = update_team(team_id, name=data.name, description=data.description)
    if not updated:
        raise HTTPException(status_code=404, detail="Team not found")

    log_audit_event(
        action="team_updated",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
        details={"name": data.name, "description": data.description},
    )
    return updated


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_delete_team(
    team_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Deletes team (restricted to Owner)."""
    member = get_team_member(team_id, current_user.id)
    if not member or member.get("role_name") != "Owner":
        raise HTTPException(status_code=403, detail="Only the Team Owner can delete a team")

    log_audit_event(
        action="team_deleted",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
    )
    delete_team(team_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# =========================================================================
# 2. MEMBERS & INVITATIONS
# =========================================================================
@router.get("/{team_id}/members", response_model=List[TeamMemberResponse])
async def api_list_team_members(team_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists active members of the team."""
    member = get_team_member(team_id, current_user.id)
    if not member:
        raise HTTPException(status_code=403, detail="Not a team member")
    return get_team_members(team_id)


@router.post("/{team_id}/members/invite", response_model=TeamInvitationResponse, status_code=status.HTTP_201_CREATED)
async def api_invite_team_member(
    team_id: int,
    data: TeamInvitationCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Invites a user by email to join the team with a designated role."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_members",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    invite = create_team_invitation(
        team_id=team_id,
        email=data.email,
        role_id=data.role_id,
        invited_by=current_user.id,
    )
    log_audit_event(
        action="member_invited",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
        details={"invited_email": data.email, "role_id": data.role_id},
    )
    return invite


@router.get("/{team_id}/invitations", response_model=List[TeamInvitationResponse])
async def api_list_invitations(team_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists pending invitations for the team."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_members",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    return list_team_invitations(team_id)


@router.post("/invitations/{invite_id}/accept")
async def api_accept_invitation(
    invite_id: str,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Accepts an invitation."""
    inv = get_invitation_by_id(invite_id)
    if not inv:
        raise HTTPException(status_code=404, detail="Invitation not found")

    success = accept_team_invitation(invite_id, current_user.id, current_user.email)
    if not success:
        raise HTTPException(status_code=400, detail="Invalid, expired, or email mismatched invitation")

    log_audit_event(
        action="invitation_accepted",
        resource_type="team",
        resource_id=str(inv["team_id"]),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=inv["team_id"],
        ip_address=request.client.host if request.client else None,
    )
    return {"message": "Invitation accepted successfully", "team_id": inv["team_id"]}


@router.put("/{team_id}/members/{user_id}/role")
async def api_update_member_role(
    team_id: int,
    user_id: int,
    body: Dict[str, int],
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Updates a member's role (manage_members required)."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_members",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    role_id = body.get("role_id")
    if not role_id:
        raise HTTPException(status_code=400, detail="role_id is required")

    success = update_member_role(team_id, user_id, role_id)
    if not success:
        raise HTTPException(status_code=404, detail="Member not found")

    log_audit_event(
        action="member_role_changed",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
        details={"target_user_id": user_id, "new_role_id": role_id},
    )
    return {"message": "Role updated successfully"}


@router.delete("/{team_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_remove_team_member(
    team_id: int,
    user_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Removes a member from the team and revokes active sessions."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_members",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    # Prevent removing owner
    member = get_team_member(team_id, user_id)
    if member and member.get("role_name") == "Owner":
        raise HTTPException(status_code=400, detail="Cannot remove Team Owner")

    remove_team_member(team_id, user_id)
    log_audit_event(
        action="member_removed",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
        details={"removed_user_id": user_id},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# =========================================================================
# 3. ROLES & CUSTOM ROLES
# =========================================================================
@router.get("/{team_id}/roles", response_model=List[RoleResponse])
async def api_get_roles(team_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists available system roles and team-specific custom roles."""
    return get_team_roles(team_id)


@router.post("/{team_id}/roles", response_model=RoleResponse, status_code=status.HTTP_201_CREATED)
async def api_create_custom_role(
    team_id: int,
    data: CustomRoleCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Creates a custom role with defined permissions (manage_permissions required)."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    role = create_custom_role(
        team_id=team_id,
        name=data.name,
        description=data.description,
        permissions=[p for p in data.permissions],
    )
    log_audit_event(
        action="custom_role_created",
        resource_type="team",
        resource_id=str(team_id),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        ip_address=request.client.host if request.client else None,
        details={"role_name": data.name, "permissions": data.permissions},
    )
    return role


@router.put("/{team_id}/roles/{role_id}", response_model=RoleResponse)
async def api_update_custom_role(
    team_id: int,
    role_id: int,
    data: CustomRoleUpdate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Updates custom role permissions."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    updated = update_custom_role(
        role_id=role_id,
        team_id=team_id,
        name=data.name,
        description=data.description,
        permissions=[p for p in data.permissions] if data.permissions is not None else None,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Custom role not found or is a system role")
    return updated


@router.delete("/{team_id}/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_delete_custom_role(
    team_id: int,
    role_id: int,
    current_user: UserResponse = Depends(get_current_user),
):
    """Deletes custom role if not currently assigned to members."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    deleted = delete_custom_role(role_id, team_id)
    if not deleted:
        raise HTTPException(status_code=400, detail="Cannot delete role in use or system role")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# =========================================================================
# 4. PROJECTS MANAGEMENT
# =========================================================================
@router.post("/{team_id}/projects", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
async def api_create_project(
    team_id: int,
    data: ProjectCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Creates a new shared project within the team."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="create",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    proj = create_project(
        team_id=team_id,
        name=data.name,
        created_by=current_user.id,
        description=data.description,
        is_public_in_team=data.is_public_in_team,
    )
    log_audit_event(
        action="project_created",
        resource_type="project",
        resource_id=str(proj["id"]),
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=team_id,
        project_id=proj["id"],
        ip_address=request.client.host if request.client else None,
        details={"name": data.name},
    )
    return proj


@router.get("/{team_id}/projects", response_model=List[ProjectResponse])
async def api_list_projects(team_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists projects in the team."""
    member = get_team_member(team_id, current_user.id)
    if not member:
        raise HTTPException(status_code=403, detail="Not a team member")
    return list_team_projects(team_id, user_id=current_user.id)


@router.get("/projects/{project_id}", response_model=ProjectResponse)
async def api_get_project(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves project metadata."""
    proj = get_project_by_id(project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return proj


@router.put("/projects/{project_id}", response_model=ProjectResponse)
async def api_update_project(
    project_id: int,
    data: ProjectUpdate,
    current_user: UserResponse = Depends(get_current_user),
):
    """Updates project properties."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="edit",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    updated = update_project(project_id, name=data.name, description=data.description, is_public_in_team=data.is_public_in_team)
    if not updated:
        raise HTTPException(status_code=404, detail="Project not found")
    return updated


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_delete_project(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Deletes project (delete permission required)."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="delete",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    delete_project(project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# =========================================================================
# 5. RESOURCE PERMISSION ENGINE (GRANTS & DENIES)
# =========================================================================
@router.get("/projects/{project_id}/permissions", response_model=List[ResourcePermissionResponse])
async def api_list_resource_permissions(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists explicit resource rules for a project."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return list_resource_permissions(project_id)


@router.post("/projects/{project_id}/permissions", response_model=ResourcePermissionResponse, status_code=status.HTTP_201_CREATED)
async def api_set_resource_permission(
    project_id: int,
    data: ResourcePermissionSet,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Sets an explicit grant or explicit deny rule for project, folder, or file."""
    proj = get_project_by_id(project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    rule = set_resource_permission(
        team_id=proj["team_id"],
        project_id=project_id,
        resource_type=data.resource_type,
        resource_id=data.resource_id,
        subject_type=data.subject_type,
        subject_id=data.subject_id,
        action=data.action,
        effect=data.effect,
        created_by=current_user.id,
    )
    log_audit_event(
        action="permission_changed",
        resource_type=data.resource_type,
        resource_id=data.resource_id,
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=proj["team_id"],
        project_id=project_id,
        ip_address=request.client.host if request.client else None,
        details={
            "effect": data.effect,
            "action": data.action,
            "subject_type": data.subject_type,
            "subject_id": data.subject_id,
        },
    )
    return rule


@router.delete("/projects/{project_id}/permissions/{perm_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_delete_resource_permission(
    project_id: int,
    perm_id: int,
    current_user: UserResponse = Depends(get_current_user),
):
    """Revokes an explicit permission rule."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="manage_permissions",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    deleted = delete_resource_permission(perm_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Rule not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# =========================================================================
# 6. CENTRAL PROJECT STORAGE (FILES, FOLDERS & VERSIONS)
# =========================================================================
@router.get("/projects/{project_id}/files", response_model=List[ProjectFileResponse])
async def api_list_files(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists files and folders, filtering out private resources user lacks access to."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    all_files = list_project_files(project_id)
    # Secure filter: check view permission for each file/folder
    allowed_files = []
    for f in all_files:
        allowed, _ = permission_engine.check_permission(
            user_id=current_user.id,
            action="view",
            resource_type="folder" if f["is_directory"] else "file",
            resource_id=f["id"],
            project_id=project_id,
        )
        if allowed:
            allowed_files.append(f)
    return allowed_files


@router.post("/projects/{project_id}/files", response_model=ProjectFileResponse, status_code=status.HTTP_201_CREATED)
async def api_create_file(
    project_id: int,
    data: ProjectFileCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Creates a new file or directory in central storage."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="create",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    proj = get_project_by_id(project_id)
    file_record = create_project_file(
        project_id=project_id,
        path=data.path,
        created_by=current_user.id,
        content=data.content or "",
        is_directory=data.is_directory,
        is_private=data.is_private,
        commit_message=data.commit_message or "Initial commit",
    )
    log_audit_event(
        action="file_created",
        resource_type="file" if not data.is_directory else "folder",
        resource_id=file_record["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        team_id=proj["team_id"] if proj else None,
        project_id=project_id,
        ip_address=request.client.host if request.client else None,
        details={"path": file_record["path"], "is_private": data.is_private},
    )
    return file_record


@router.get("/files/{file_id}", response_model=ProjectFileResponse)
async def api_get_file(file_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves file content and metadata (enforcing view permission)."""
    f = get_project_file_by_id(file_id, include_content=True)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    return f


@router.put("/files/{file_id}", response_model=ProjectFileResponse)
async def api_update_file(
    file_id: int,
    data: FileUpdateContent,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Updates file content, creating an immutable version record."""
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="edit",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    updated = update_file_content(
        file_id=file_id,
        content=data.content,
        author_id=current_user.id,
        commit_message=data.commit_message or "Update",
    )
    log_audit_event(
        action="file_modified",
        resource_type="file",
        resource_id=f["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=f["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"path": f["path"], "commit_message": data.commit_message},
    )
    return updated


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def api_delete_file(
    file_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Deletes a file or directory."""
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="delete",
        resource_type="folder" if f["is_directory"] else "file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    delete_project_file(file_id)
    log_audit_event(
        action="file_deleted",
        resource_type="file",
        resource_id=f["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=f["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"path": f["path"]},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/files/{file_id}/versions", response_model=List[FileVersionResponse])
async def api_get_file_versions(file_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves full commit history of a file."""
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    return get_file_versions(file_id)


@router.post("/files/{file_id}/rollback/{version_id}", response_model=ProjectFileResponse)
async def api_rollback_file(
    file_id: int,
    version_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Rolls back file to a target historical version."""
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")
    permission_engine.enforce(
        user_id=current_user.id,
        action="edit",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    rolled_back = rollback_file_version(file_id, version_id, rolled_back_by=current_user.id)
    if not rolled_back:
        raise HTTPException(status_code=404, detail="Version not found")

    log_audit_event(
        action="file_rollback",
        resource_type="file",
        resource_id=f["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=f["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"path": f["path"], "rolled_back_to_version_id": version_id},
    )
    return rolled_back


@router.get("/files/{file_id}/download")
async def api_download_file(
    file_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Securely downloads file content (download permission required)."""
    f = get_project_file_by_id(file_id, include_content=True)
    if not f or f.get("is_directory"):
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="download",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    log_audit_event(
        action="file_downloaded",
        resource_type="file",
        resource_id=f["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=f["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"path": f["path"], "size_bytes": f["size_bytes"]},
    )
    return PlainTextResponse(
        content=f.get("content", ""),
        headers={
            "Content-Disposition": f'attachment; filename="{f["name"]}"',
            "Content-Type": "text/plain; charset=utf-8",
        },
    )


@router.post("/projects/{project_id}/upload", response_model=ProjectFileResponse)
async def api_upload_file(
    project_id: int,
    data: FileUploadPayload,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Securely uploads source file to project storage (upload permission required)."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="upload",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )

    dest_path = normalize_path(data.path)
    existing = get_project_file_by_path(project_id, dest_path, include_content=False)
    if existing:
        updated = update_file_content(
            file_id=existing["id"],
            content=data.content,
            author_id=current_user.id,
            commit_message=data.commit_message or "Uploaded file",
        )
        return updated

    created = create_project_file(
        project_id=project_id,
        path=dest_path,
        created_by=current_user.id,
        content=data.content,
        is_directory=False,
        is_private=data.is_private,
        commit_message=data.commit_message or "Uploaded file",
    )
    log_audit_event(
        action="file_uploaded",
        resource_type="file",
        resource_id=dest_path,
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=project_id,
        ip_address=request.client.host if request.client else None,
        details={"path": dest_path, "size_bytes": len(data.content.encode('utf-8'))},
    )
    return created


# =========================================================================
# 7. BRANCHES & CHANGE REQUESTS
# =========================================================================
@router.get("/projects/{project_id}/branches", response_model=List[BranchResponse])
async def api_list_branches(project_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Lists branches in project."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return list_branches(project_id)


@router.post("/projects/{project_id}/branches", response_model=BranchResponse, status_code=status.HTTP_201_CREATED)
async def api_create_branch(
    project_id: int,
    data: BranchCreate,
    current_user: UserResponse = Depends(get_current_user),
):
    """Creates an isolated development branch."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="create",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return create_branch(project_id, name=data.name, user_id=current_user.id)


@router.get("/branches/{branch_id}/files/{file_id}")
async def api_get_branch_file(branch_id: int, file_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves file content within a branch."""
    b = get_branch_by_id(branch_id)
    if not b:
        raise HTTPException(status_code=404, detail="Branch not found")
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="file",
        resource_id=file_id,
        project_id=b["project_id"],
    )
    content = get_branch_file_content(branch_id, file_id)
    return {"branch_id": branch_id, "file_id": file_id, "content": content or ""}


@router.put("/branches/{branch_id}/files/{file_id}")
async def api_update_branch_file(
    branch_id: int,
    file_id: int,
    data: FileUpdateContent,
    current_user: UserResponse = Depends(get_current_user),
):
    """Saves isolated edits inside a branch."""
    b = get_branch_by_id(branch_id)
    if not b:
        raise HTTPException(status_code=404, detail="Branch not found")
    f = get_project_file_by_id(file_id, include_content=False)
    if not f:
        raise HTTPException(status_code=404, detail="File not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="edit",
        resource_type="file",
        resource_id=file_id,
        project_id=b["project_id"],
    )
    update_branch_file(branch_id, file_id, data.content)
    return {"message": "Branch file updated successfully"}


@router.get("/projects/{project_id}/change-requests", response_model=List[ChangeRequestResponse])
async def api_list_change_requests(
    project_id: int,
    status_filter: Optional[str] = Query(None, alias="status"),
    current_user: UserResponse = Depends(get_current_user),
):
    """Lists change requests for a project."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return list_change_requests(project_id, status_filter)


@router.post("/projects/{project_id}/change-requests", response_model=ChangeRequestResponse, status_code=status.HTTP_201_CREATED)
async def api_create_change_request(
    project_id: int,
    data: ChangeRequestCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Submits a change request."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="create",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    cr = create_change_request(
        project_id=project_id,
        title=data.title,
        source_branch_id=data.source_branch_id,
        target_branch_id=data.target_branch_id,
        author_id=current_user.id,
        description=data.description,
    )
    log_audit_event(
        action="change_request_opened",
        resource_type="change_request",
        resource_id=str(cr["id"]),
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=project_id,
        ip_address=request.client.host if request.client else None,
        details={"title": data.title, "source": data.source_branch_id, "target": data.target_branch_id},
    )
    return cr


@router.get("/change-requests/{cr_id}", response_model=ChangeRequestResponse)
async def api_get_change_request(cr_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Retrieves change request details and reviews."""
    cr = get_change_request_by_id(cr_id)
    if not cr:
        raise HTTPException(status_code=404, detail="Change request not found")
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=cr["project_id"],
        project_id=cr["project_id"],
    )
    return cr


@router.get("/change-requests/{cr_id}/diff")
async def api_get_cr_diff(cr_id: int, current_user: UserResponse = Depends(get_current_user)):
    """Computes unified line-by-line diff between source and target branches."""
    cr = get_change_request_by_id(cr_id)
    if not cr:
        raise HTTPException(status_code=404, detail="Change request not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=cr["project_id"],
        project_id=cr["project_id"],
    )

    # Compare files between source and target branches
    files = list_project_files(cr["project_id"])
    diffs = []
    for f in files:
        if f["is_directory"]:
            continue
        # Verify view permission for this file
        allowed, _ = permission_engine.check_permission(
            user_id=current_user.id,
            action="view",
            resource_type="file",
            resource_id=f["id"],
            project_id=cr["project_id"],
        )
        if not allowed:
            continue

        target_content = get_branch_file_content(cr["target_branch_id"], f["id"]) or ""
        source_content = get_branch_file_content(cr["source_branch_id"], f["id"]) or ""

        if target_content != source_content:
            diff_lines = list(difflib.unified_diff(
                target_content.splitlines(keepends=True),
                source_content.splitlines(keepends=True),
                fromfile=f"a{f['path']}",
                tofile=f"b{f['path']}",
            ))
            diffs.append({
                "file_id": f["id"],
                "path": f["path"],
                "target_content": target_content,
                "source_content": source_content,
                "diff_text": "".join(diff_lines),
            })

    return {"change_request_id": cr_id, "diffs": diffs}


@router.post("/change-requests/{cr_id}/reviews", response_model=ChangeRequestResponse)
async def api_submit_review(
    cr_id: int,
    data: ReviewCreate,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Submits review decision (approve_changes required)."""
    cr = get_change_request_by_id(cr_id)
    if not cr:
        raise HTTPException(status_code=404, detail="Change request not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="approve_changes",
        resource_type="project",
        resource_id=cr["project_id"],
        project_id=cr["project_id"],
    )

    comments = []
    if data.comment:
        comments.append({
            "line": data.line,
            "file_path": data.file_path,
            "comment": data.comment,
            "author_id": current_user.id,
            "author_name": current_user.full_name,
        })

    updated_cr = add_review(
        change_request_id=cr_id,
        reviewer_id=current_user.id,
        status=data.status,
        comments=comments,
    )
    log_audit_event(
        action=f"review_{data.status}",
        resource_type="change_request",
        resource_id=str(cr_id),
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=cr["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"status": data.status, "comment": data.comment},
    )
    return updated_cr


@router.post("/change-requests/{cr_id}/merge")
async def api_merge_cr(
    cr_id: int,
    request: Request,
    current_user: UserResponse = Depends(get_current_user),
):
    """Merges approved change request into target project files (approve_changes required)."""
    cr = get_change_request_by_id(cr_id)
    if not cr:
        raise HTTPException(status_code=404, detail="Change request not found")

    permission_engine.enforce(
        user_id=current_user.id,
        action="approve_changes",
        resource_type="project",
        resource_id=cr["project_id"],
        project_id=cr["project_id"],
    )

    merged = merge_change_request(cr_id, merged_by_user_id=current_user.id)
    if not merged:
        raise HTTPException(status_code=400, detail="Change request cannot be merged")

    log_audit_event(
        action="change_request_merged",
        resource_type="change_request",
        resource_id=str(cr_id),
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=cr["project_id"],
        ip_address=request.client.host if request.client else None,
        details={"source": cr["source_branch_name"], "target": cr["target_branch_name"]},
    )
    return {"message": "Change request merged successfully", "change_request_id": cr_id}


# =========================================================================
# 8. SECURITY SCANNING & AI INTEGRATION
# =========================================================================
@router.post("/projects/{project_id}/scan")
async def api_scan_project_file(
    project_id: int,
    file_id: int = Query(...),
    request: Request = None,
    current_user: UserResponse = Depends(get_current_user),
):
    """Runs Ruff & Bandit static analysis on a project file (enforcing scan & view_findings)."""
    f = get_project_file_by_id(file_id, include_content=True)
    if not f or f.get("is_directory"):
        raise HTTPException(status_code=404, detail="File not found")

    # 1. Check scan permission
    permission_engine.enforce(
        user_id=current_user.id,
        action="scan",
        resource_type="file",
        resource_id=file_id,
        project_id=project_id,
    )

    # 2. Check view_findings permission
    can_view_findings, _ = permission_engine.check_permission(
        user_id=current_user.id,
        action="view_findings",
        resource_type="file",
        resource_id=file_id,
        project_id=project_id,
    )

    # Run analysis coordinator
    code_content = f.get("content", "")
    analysis_res = coordinator.run_analysis(code_content, f["name"])

    # Log audit event
    log_audit_event(
        action="scan_executed",
        resource_type="file",
        resource_id=f["path"],
        user_email=current_user.email,
        user_id=current_user.id,
        project_id=project_id,
        ip_address=request.client.host if request and request.client else None,
        details={"findings_count": analysis_res.summary.total_findings},
    )

    # If caller lacks view_findings, sanitize/redact the findings list
    if not can_view_findings:
        return {
            "file_id": file_id,
            "filename": f["name"],
            "path": f["path"],
            "summary": {
                "health_score": analysis_res.summary.health_score,
                "health_grade": analysis_res.summary.health_grade,
                "total_findings": analysis_res.summary.total_findings,
                "security_findings": analysis_res.summary.security_findings,
                "quality_findings": analysis_res.summary.quality_findings,
            },
            "findings": [],
            "redacted_reason": "You lack 'view_findings' permission to inspect specific vulnerability details",
        }

    return {
        "file_id": file_id,
        "filename": f["name"],
        "path": f["path"],
        "summary": analysis_res.summary,
        "findings": analysis_res.findings,
        "execution_time_ms": analysis_res.execution_time_ms,
    }


@router.post("/assistant/query")
async def api_team_assistant_query(
    body: Dict[str, Any],
    current_user: UserResponse = Depends(get_current_user),
):
    """
    Permission-aware AI Assistant endpoint.
    Filters out any project file or source code the user lacks view permission for.
    """
    project_id = body.get("project_id")
    file_id = body.get("file_id")
    prompt = body.get("prompt", "")

    code_context = ""
    if file_id and project_id:
        f = get_project_file_by_id(file_id, include_content=True)
        if f:
            allowed, _ = permission_engine.check_permission(
                user_id=current_user.id,
                action="view",
                resource_type="file",
                resource_id=file_id,
                project_id=project_id,
            )
            if allowed:
                code_context = f.get("content", "")
            else:
                code_context = "[ACCESS RESTRICTED: You lack view permission for this file]"

    system_prompt = (
        "You are CodeGuard Teams Assistant, an AI security engineering expert. "
        "Provide precise, secure remediation recommendations. "
        "Never disclose private source code if flagged as access restricted."
    )
    user_message = f"File Context:\n{code_context}\n\nUser Question:\n{prompt}" if code_context else prompt

    ai_svc = get_ai_service()
    response_text = ai_svc.generate_chat_completion(
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ]
    )

    return {"response": response_text, "filtered_context": bool(code_context and "ACCESS RESTRICTED" in code_context)}


# =========================================================================
# 9. AUDIT LOGS
# =========================================================================
@router.get("/{team_id}/audit-logs", response_model=List[AuditLogResponse])
async def api_get_team_audit_logs(
    team_id: int,
    limit: int = Query(50, ge=1, le=200),
    current_user: UserResponse = Depends(get_current_user),
):
    """Retrieves immutable audit trail for the team."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="team",
        resource_id=team_id,
        team_id=team_id,
    )
    return get_audit_logs(team_id=team_id, limit=limit)


@router.get("/projects/{project_id}/audit-logs", response_model=List[AuditLogResponse])
async def api_get_project_audit_logs(
    project_id: int,
    limit: int = Query(50, ge=1, le=200),
    current_user: UserResponse = Depends(get_current_user),
):
    """Retrieves immutable audit trail for a project."""
    permission_engine.enforce(
        user_id=current_user.id,
        action="view",
        resource_type="project",
        resource_id=project_id,
        project_id=project_id,
    )
    return get_audit_logs(project_id=project_id, limit=limit)


# =========================================================================
# 10. LIVE COLLABORATION WEBSOCKET HUB (MODULE 4 & 7)
# =========================================================================
class CollabConnectionManager:
    """Manages real-time collaborative document rooms and presence."""

    def __init__(self):
        # file_id -> dict of session_id -> {websocket, user_id, user_name, client_id, read_only}
        self.rooms: dict[int, dict[str, dict[str, Any]]] = {}

    async def connect(self, file_id: int, session_id: str, websocket: WebSocket, user_info: dict, read_only: bool):
        await websocket.accept()
        if file_id not in self.rooms:
            self.rooms[file_id] = {}
        self.rooms[file_id][session_id] = {
            "websocket": websocket,
            "user_id": user_info["id"],
            "user_name": user_info["full_name"],
            "email": user_info["email"],
            "read_only": read_only,
        }

    def disconnect(self, file_id: int, session_id: str):
        if file_id in self.rooms and session_id in self.rooms[file_id]:
            del self.rooms[file_id][session_id]
            if not self.rooms[file_id]:
                del self.rooms[file_id]

    async def broadcast_presence(self, file_id: int):
        if file_id not in self.rooms:
            return
        active_users = [
            {
                "session_id": sid,
                "user_id": data["user_id"],
                "user_name": data["user_name"],
                "email": data["email"],
                "read_only": data["read_only"],
            }
            for sid, data in self.rooms[file_id].items()
        ]
        msg = json.dumps({"type": "presence", "collaborators": active_users})
        await self.broadcast(file_id, msg)

    async def broadcast(self, file_id: int, message: str, sender_session_id: Optional[str] = None):
        if file_id not in self.rooms:
            return
        dead_sessions = []
        for sid, client in self.rooms[file_id].items():
            if sid == sender_session_id:
                continue
            try:
                await client["websocket"].send_text(message)
            except Exception:
                dead_sessions.append(sid)
        for ds in dead_sessions:
            self.disconnect(file_id, ds)

    async def disconnect_user(self, user_id: int, reason: str = "Permission revoked"):
        """Terminates active WebSocket connections across rooms when permissions are revoked."""
        for file_id, clients in list(self.rooms.items()):
            for sid, data in list(clients.items()):
                if data["user_id"] == user_id:
                    try:
                        await data["websocket"].send_text(json.dumps({"type": "revocation", "reason": reason}))
                        await data["websocket"].close(code=4403, reason=reason)
                    except Exception:
                        pass
                    self.disconnect(file_id, sid)


collab_manager = CollabConnectionManager()


@router.websocket("/collab/{file_id}/ws")
async def websocket_collab_endpoint(
    websocket: WebSocket,
    file_id: int,
    token: Optional[str] = Query(None),
):
    """
    Authenticated WebSocket room for real-time document collaboration.
    Enforces view permission to join; edit permission for real-time mutations.
    """
    # 1. Authenticate session
    if not token:
        # Check cookie
        token = websocket.cookies.get("codeguard_session")

    if not token:
        await websocket.close(code=4401, reason="Authentication required")
        return

    user = get_session_user(token)
    if not user:
        await websocket.close(code=4401, reason="Invalid or expired session")
        return

    # 2. Check file existence and view permission
    f = get_project_file_by_id(file_id, include_content=True)
    if not f or f.get("is_directory"):
        await websocket.close(code=4404, reason="File not found")
        return

    allowed_view, reason = permission_engine.check_permission(
        user_id=user["id"],
        action="view",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    if not allowed_view:
        await websocket.close(code=4403, reason=f"Access denied: {reason}")
        return

    # 3. Check edit permission
    allowed_edit, _ = permission_engine.check_permission(
        user_id=user["id"],
        action="edit",
        resource_type="file",
        resource_id=file_id,
        project_id=f["project_id"],
    )
    is_read_only = not allowed_edit

    # 4. Register session
    client_id = f"client-{secrets.token_hex(4)}"
    session_id = register_collab_session(file_id, user["id"], client_id, is_read_only)
    await collab_manager.connect(file_id, session_id, websocket, user, is_read_only)

    try:
        # Send initial snapshot
        await websocket.send_text(json.dumps({
            "type": "init",
            "file_id": file_id,
            "read_only": is_read_only,
            "content": f.get("content", ""),
            "version": f.get("current_version_id", 1),
            "user": {"id": user["id"], "name": user["full_name"]},
        }))
        await collab_manager.broadcast_presence(file_id)

        while True:
            raw_text = await websocket.receive_text()
            try:
                data = json.loads(raw_text)
            except Exception:
                continue

            msg_type = data.get("type")

            # Cursor movement / selection broadcast
            if msg_type == "cursor":
                await collab_manager.broadcast(
                    file_id,
                    json.dumps({
                        "type": "cursor",
                        "session_id": session_id,
                        "user_id": user["id"],
                        "user_name": user["full_name"],
                        "line": data.get("line"),
                        "column": data.get("column"),
                        "selection": data.get("selection"),
                    }),
                    sender_session_id=session_id,
                )

            # Document text edit / change broadcast
            elif msg_type == "edit":
                if is_read_only:
                    await websocket.send_text(json.dumps({
                        "type": "error",
                        "code": "PERMISSION_DENIED",
                        "message": "You have read-only access to this file and cannot submit changes.",
                    }))
                    continue

                new_content = data.get("content", "")
                # Re-validate edit permission in case permissions were altered live
                recheck_edit, _ = permission_engine.check_permission(
                    user_id=user["id"],
                    action="edit",
                    resource_type="file",
                    resource_id=file_id,
                    project_id=f["project_id"],
                )
                if not recheck_edit:
                    await websocket.send_text(json.dumps({
                        "type": "error",
                        "code": "PERMISSION_REVOKED",
                        "message": "Your edit permission has been revoked.",
                    }))
                    continue

                # Broadcast document change to peers
                await collab_manager.broadcast(
                    file_id,
                    json.dumps({
                        "type": "edit",
                        "session_id": session_id,
                        "user_id": user["id"],
                        "user_name": user["full_name"],
                        "content": new_content,
                    }),
                    sender_session_id=session_id,
                )

                # Persist to database if requested
                if data.get("save"):
                    update_file_content(
                        file_id=file_id,
                        content=new_content,
                        author_id=user["id"],
                        commit_message=data.get("commit_message", "Collaborative update"),
                    )

    except WebSocketDisconnect:
        pass
    finally:
        collab_manager.disconnect(file_id, session_id)
        remove_collab_session(session_id)
        await collab_manager.broadcast_presence(file_id)
