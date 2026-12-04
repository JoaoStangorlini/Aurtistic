// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/types/studio-projects.ts

import type { AspectRatioKey, StudioSlide } from '@/components/organizacoes/studio/types';

export type StudioProjectPhase =
  | 'sugestao'
  | 'elaboracao'
  | 'criacao'
  | 'revisao'
  | 'aprovado'
  | 'arquivado';

export type StudioProjectType =
  | 'post'
  | 'roteiro'
  | 'campanha'
  | 'proposta'
  | 'texto'
  | 'insta_imagem'
  | 'insta_carrossel'
  | 'poster'
  | 'panfleto'
  | 'post_hub'
  | 'video'
  | 'latex';

export type ProjectVisibility = 'org' | 'subteam' | 'admin_only';
export type StudioHubChannel = 'fluxo' | 'arte' | 'logs';
export type StudioDocumentKind = 'proposta' | 'roteiro' | 'legenda' | 'notas' | 'script_av';
export type StudioBranchStatus = 'open' | 'merged' | 'archived' | 'deleted';
export type StudioCommitApprovalStatus = 'auto_accepted' | 'pending_review' | 'approved' | 'rejected';
export type StudioCommentAnchorType =
  | 'project'
  | 'document_line'
  | 'branch_line'
  | 'commit_review'
  | 'canvas_pin'
  | 'video_timestamp';

export type StudioPublishAuditTarget =
  | 'org_vault_prontos'
  | 'org_vault_modelos'
  | 'hub_feed'
  | 'org_drive_entrega';

export type StudioApprovalGate =
  | 'sugestao'
  | 'roteiro'
  | 'criacao'
  | 'final'
  | 'post_approval_commit';

export type StudioApprovalDecision = 'approved' | 'changes_requested' | 'rejected';

export interface StudioProjectCanvasPayload {
  slides: StudioSlide[];
  updatedAt?: string;
}

export interface StudioProjectSummaryBlocksConfig {
  description: boolean;
  objectives: boolean;
  methodology: boolean;
  targetAudience: boolean;
  tags: boolean;
  stats: boolean;
  qrCode: boolean;
}

export interface StudioProjectSummaryConfig {
  visibleBlocks: StudioProjectSummaryBlocksConfig;
  customHeadline?: string | null;
}

export interface StudioProject {
  id: string;
  organization_id: string | null;
  subteam_id?: string | null;
  dimensao?: string | null;
  visibility?: ProjectVisibility;
  created_by?: string | null;
  owner_member_id?: string | null;
  script_approver_member_id?: string | null;
  visual_approver_member_id?: string | null;
  title: string;
  summary?: string | null;
  project_type: StudioProjectType;
  phase: StudioProjectPhase;
  archived_from_phase?: Exclude<StudioProjectPhase, 'arquivado'> | null;
  skip_phases: string[];
  objectives_markdown: string;
  methodology_markdown: string;
  target_audience?: string | null;
  tags: string[];
  canvas_aspect_ratio: AspectRatioKey;
  canvas_payload: StudioProjectCanvasPayload;
  canvas_version: number;
  script_approved_at?: string | null;
  script_approved_by?: string | null;
  final_approved_at?: string | null;
  final_approved_by?: string | null;
  linked_task_id?: string | null;
  linked_goal_id?: string | null;
  source_request_id?: string | null;
  // Expansões Studio 2.0 (Migration 21)
  parent_project_id?: string | null;
  derived_from_methodology_version?: number | null;
  methodology_json?: Record<string, unknown> | null;
  methodology_version?: number;
  drive_folder_path?: string | null;
  video_timeline_payload?: Record<string, unknown> | null;
  video_timeline_version?: number;
  hub_post_metadata?: Record<string, unknown> | null;
  hub_channel?: StudioHubChannel | null;
  folder_id?: string | null;
  vault_relative_path?: string | null;
  vault_sync_status?: 'synced' | 'pending' | 'error' | null;
  summary_config?: StudioProjectSummaryConfig | null;
  created_at: string;
  updated_at: string;
}

export interface StudioProjectFolder {
  id: string;
  organization_id: string | null;
  owner_user_id: string;
  parent_folder_id: string | null;
  name: string;
  dimensao?: string | null;
  vault_relative_path?: string | null;
  vault_sync_status?: 'synced' | 'pending' | 'error' | null;
  summary_config?: StudioProjectSummaryConfig | null;
  created_at: string;
  updated_at: string;
}

export interface StudioProjectSummary extends StudioProject {
  open_comments_count: number;
  open_branches_count: number;
  pending_commits_count: number;
  subteam_name?: string | null;
  subteam_color?: string | null;
  creator_name?: string | null;
}

export interface StudioProjectDocument {
  id: string;
  project_id: string;
  file_path: string;
  doc_kind: StudioDocumentKind;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudioDocumentBranch {
  id: string;
  document_id: string;
  project_id: string;
  branch_name: string;
  is_main: boolean;
  base_commit_id?: string | null;
  head_commit_id?: string | null;
  current_content: string;
  current_version: number;
  status: StudioBranchStatus;
  created_by?: string | null;
  owner_user_id?: string | null;
  assigned_to_member_id?: string | null;
  branch_description?: string | null;
  deleted_by?: string | null;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
  author_name?: string | null;
}

export interface StudioDocumentCommit {
  id: string;
  document_id: string;
  branch_id: string;
  parent_commit_id?: string | null;
  merged_from_branch_id?: string | null;
  version_number: number;
  content: string;
  commit_message: string;
  author_id?: string | null;
  author_name?: string | null;
  approval_status: StudioCommitApprovalStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface StudioProjectComment {
  id: string;
  project_id: string;
  document_id?: string | null;
  branch_id?: string | null;
  commit_id?: string | null;
  parent_comment_id?: string | null;
  anchor_type: StudioCommentAnchorType;
  line_start?: number | null;
  line_end?: number | null;
  quoted_text?: string | null;
  suggested_replacement?: string | null;
  canvas_slide_id?: string | null;
  canvas_x?: number | null;
  canvas_y?: number | null;
  video_timestamp_sec?: number | null;
  body_markdown: string;
  status: 'open' | 'resolved';
  author_id?: string | null;
  author_name?: string | null;
  resolved_by?: string | null;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudioProjectApproval {
  id: string;
  project_id: string;
  gate: StudioApprovalGate;
  decision: StudioApprovalDecision;
  decided_by: string;
  decider_name?: string | null;
  approver_role_snapshot?: string | null;
  notes_markdown?: string | null;
  commit_snapshot_id?: string | null;
  created_at: string;
}

export interface StudioPublishAuditEntry {
  id: string;
  project_id?: string | null;
  organization_id: string;
  target: StudioPublishAuditTarget;
  project_phase_snapshot?: string | null;
  was_approved: boolean;
  was_override: boolean;
  override_reason?: string | null;
  published_by: string;
  vault_relative_path?: string | null;
  created_at: string;
}

export type StudioMethodologyOrgApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'not_applicable';

export type StudioMethodologyGlobalApprovalStatus =
  | 'none'
  | 'requested'
  | 'approved'
  | 'rejected';

export interface StudioMethodologyDimensionRow {
  id: string;
  organization_id?: string | null;
  dimension_key: string;
  label: string;
  description: string;
  prompt_question: string;
  placeholder: string;
  tier: 'essential' | 'recommended' | 'custom';
  display_order: number;
  is_active: boolean;
  org_approval_status: StudioMethodologyOrgApprovalStatus;
  org_reviewed_by?: string | null;
  org_reviewed_at?: string | null;
  org_review_notes?: string | null;
  global_approval_status: StudioMethodologyGlobalApprovalStatus;
  global_reviewed_by?: string | null;
  global_reviewed_at?: string | null;
  global_review_notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StudioVirtualShortcutEntry {
  id: string;
  organization_id?: string | null;
  relative_path: string;
  filename: string;
  is_directory: boolean;
  is_virtual_shortcut: boolean;
  shortcut_target_path?: string | null;
  shortcut_target_org_id?: string | null;
  display_name_snapshot?: string | null;
}

export interface StudioApprovalCapabilities {
  isOrgOwner: boolean;
  isOrgAdmin: boolean;
  canApproveIdea: boolean;
  canApproveScript: boolean;
  canApproveCreation: boolean;
  canApproveFinal: boolean;
  canApprovePostCommit: boolean;
  canMergeBranches: boolean;
  canDeleteAnyBranch: boolean;
  canDirectEditMain: boolean;
  canViewAllDrafts: boolean;
  canArchiveProject: boolean;
  canOverridePublish: boolean;
}

export interface StudioDraftFeedbackItem {
  id: string;
  draft_id: string;
  organization_id: string;
  author_id: string;
  author_name?: string | null;
  body_markdown: string;
  read_at?: string | null;
  created_at: string;
}

export type StudioSharePermissionLevel = 'read' | 'comment' | 'write';

export type StudioSharePart = 'summary' | 'script' | 'script_av' | 'canvas' | 'video';

export interface StudioProjectShare {
  id: string;
  project_id: string;
  organization_id?: string | null;
  token: string;
  label?: string | null;
  permission_level: StudioSharePermissionLevel;
  allowed_parts: StudioSharePart[];
  allow_guest_comments?: boolean;
  expires_at?: string | null;
  revoked_at?: string | null;
  created_by?: string | null;
  creator_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface CreateStudioProjectShareInput {
  projectId: string;
  label?: string | null;
  permissionLevel: StudioSharePermissionLevel;
  allowedParts: StudioSharePart[];
  allowGuestComments?: boolean;
  expiresAt?: string | null;
}

export interface StudioPublicShareDocument extends StudioProjectDocument {
  main_branch?: {
    id: string;
    branch_name: string;
    current_content: string;
    current_version: number;
    head_commit_id?: string | null;
    updated_at: string;
  } | null;
}

export interface StudioPublicShareGuestBranch {
  id: string;
  document_id: string;
  project_id: string;
  branch_name: string;
  current_content: string;
  current_version: number;
  head_commit_id?: string | null;
  status: string;
  updated_at: string;
}

export interface StudioPublicSharePayload {
  ok: boolean;
  error?: string;
  is_authenticated?: boolean;
  share?: StudioProjectShare;
  project?: StudioProject;
  organizationName?: string | null;
  organizationSlug?: string | null;
  documents?: StudioPublicShareDocument[];
  branches?: StudioDocumentBranch[];
  guest_branches?: StudioPublicShareGuestBranch[];
  comments?: StudioProjectComment[];
  brandColors?: {
    backgroundHex: string;
    surfaceHex: string;
    primaryHex: string;
    secondaryHex: string;
    textHex: string;
    mutedHex: string;
  };
}
