"""
CodeGuard Teams - Pydantic Schemas & Data Contracts
===================================================
Models for team management, role-based access control, resource permissions,
central project storage, branching, reviews, and audit logs.
"""

from datetime import datetime
import re
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")

# Valid permission actions
PermissionAction = Literal[
    "view",
    "edit",
    "create",
    "delete",
    "upload",
    "download",
    "scan",
    "view_findings",
    "apply_fixes",
    "approve_changes",
    "export",
    "manage_members",
    "manage_permissions",
]

ResourceType = Literal["project", "folder", "file"]
PermissionEffect = Literal["allow", "deny"]
SubjectType = Literal["role", "user"]


# ---------------------------------------------------------------------------
# Roles & Permissions
# ---------------------------------------------------------------------------
class RoleResponse(BaseModel):
    id: int
    team_id: Optional[int] = None
    name: str
    description: str = ""
    is_system: bool = False
    permissions: List[str] = Field(default_factory=list)
    created_at: str


class CustomRoleCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=50)
    description: str = Field("", max_length=255)
    permissions: List[PermissionAction] = Field(..., min_length=1)


class CustomRoleUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=50)
    description: Optional[str] = Field(None, max_length=255)
    permissions: Optional[List[PermissionAction]] = None


# ---------------------------------------------------------------------------
# Teams
# ---------------------------------------------------------------------------
class TeamCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    description: str = Field("", max_length=500)


class TeamUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=100)
    description: Optional[str] = Field(None, max_length=500)


class TeamMemberResponse(BaseModel):
    id: int
    team_id: int
    user_id: int
    email: str
    full_name: str
    role_id: int
    role_name: str
    joined_at: str
    status: str = "active"


class TeamResponse(BaseModel):
    id: int
    name: str
    slug: str
    description: str = ""
    created_by: int
    created_at: str
    updated_at: str
    member_count: int = 1
    project_count: int = 0
    current_user_role: Optional[str] = None


class TeamDetailResponse(TeamResponse):
    members: List[TeamMemberResponse] = Field(default_factory=list)
    roles: List[RoleResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Invitations
# ---------------------------------------------------------------------------
class TeamInvitationCreate(BaseModel):
    email: str = Field(..., description="Recipient email address")
    role_id: int

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        clean = v.strip().lower()
        if not clean or not EMAIL_REGEX.match(clean):
            raise ValueError("Invalid email address format.")
        return clean


class TeamInvitationResponse(BaseModel):
    id: str
    team_id: int
    team_name: str
    email: str
    role_id: int
    role_name: str
    invited_by: int
    inviter_name: str
    status: str
    created_at: str
    expires_at: str


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------
class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    description: str = Field("", max_length=500)
    is_public_in_team: bool = True


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=100)
    description: Optional[str] = Field(None, max_length=500)
    is_public_in_team: Optional[bool] = None


class ProjectResponse(BaseModel):
    id: int
    team_id: int
    name: str
    description: str = ""
    is_public_in_team: bool = True
    created_by: int
    created_at: str
    updated_at: str
    file_count: int = 0


# ---------------------------------------------------------------------------
# Resource Permissions
# ---------------------------------------------------------------------------
class ResourcePermissionSet(BaseModel):
    resource_type: ResourceType
    resource_id: str  # project id or file/folder path (e.g., "/src/secrets.py")
    subject_type: SubjectType
    subject_id: int  # role_id or user_id
    action: PermissionAction
    effect: PermissionEffect


class ResourcePermissionResponse(BaseModel):
    id: int
    team_id: int
    project_id: int
    resource_type: str
    resource_id: str
    subject_type: str
    subject_id: int
    subject_label: Optional[str] = None
    action: str
    effect: str
    created_by: int
    created_at: str


# ---------------------------------------------------------------------------
# Project Storage & Files
# ---------------------------------------------------------------------------
class ProjectFileCreate(BaseModel):
    path: str = Field(..., min_length=1, max_length=500)
    is_directory: bool = False
    is_private: bool = False
    content: Optional[str] = ""
    commit_message: Optional[str] = "Initial commit"


class ProjectFileResponse(BaseModel):
    id: int
    project_id: int
    path: str
    name: str
    is_directory: bool
    is_private: bool
    size_bytes: int
    current_version_id: Optional[int] = None
    created_by: int
    created_at: str
    updated_at: str
    content: Optional[str] = None


class FileVersionResponse(BaseModel):
    id: int
    file_id: int
    version_number: int
    content: str
    author_id: int
    author_name: Optional[str] = None
    commit_message: str
    size_bytes: int
    created_at: str


class FileUpdateContent(BaseModel):
    content: str
    commit_message: Optional[str] = "Updated content"


class FileUploadPayload(BaseModel):
    path: str = Field(..., description="Target file path or folder")
    content: str = Field(..., description="UTF-8 text file content")
    is_private: bool = False
    commit_message: Optional[str] = "Uploaded file"


# ---------------------------------------------------------------------------
# Branches & Change Requests
# ---------------------------------------------------------------------------
class BranchCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)


class BranchResponse(BaseModel):
    id: int
    project_id: int
    name: str
    user_id: int
    creator_name: Optional[str] = None
    is_default: bool
    created_at: str


class ChangeRequestCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    description: str = Field("", max_length=2000)
    source_branch_id: int
    target_branch_id: int


class ReviewComment(BaseModel):
    line: Optional[int] = None
    file_path: Optional[str] = None
    comment: str
    author_id: int
    author_name: str
    created_at: str


class ReviewCreate(BaseModel):
    status: Literal["approved", "rejected", "changes_requested"]
    comment: Optional[str] = ""
    line: Optional[int] = None
    file_path: Optional[str] = None


class ReviewResponse(BaseModel):
    id: int
    change_request_id: int
    reviewer_id: int
    reviewer_name: str
    status: str
    comments: List[Dict[str, Any]] = Field(default_factory=list)
    created_at: str


class ChangeRequestResponse(BaseModel):
    id: int
    project_id: int
    title: str
    description: str
    source_branch_id: int
    source_branch_name: str
    target_branch_id: int
    target_branch_name: str
    author_id: int
    author_name: str
    status: str
    created_at: str
    updated_at: str
    reviews: List[ReviewResponse] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Audit Logs
# ---------------------------------------------------------------------------
class AuditLogResponse(BaseModel):
    id: int
    team_id: Optional[int] = None
    project_id: Optional[int] = None
    user_id: Optional[int] = None
    user_email: str
    action: str
    resource_type: str
    resource_id: str
    ip_address: Optional[str] = None
    details: Dict[str, Any] = Field(default_factory=dict)
    timestamp: str
