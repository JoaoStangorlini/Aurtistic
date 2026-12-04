// Este programa é um software livre (Licença AGPLv3)
export interface TaskColumnOption {
  value: string;
  label: string;
  color?: string;
  id?: string;
}

export interface TaskColumn {
  id: string;
  key: string;
  name: string;
  type: 'select' | 'text' | 'date' | 'checkbox';
  options: TaskColumnOption[];
  is_native: boolean;
  order_num: number;
}

export interface Task {
  is_personal?: boolean;
  organization_id?: string | null;
  subteam_id?: string | null;
  assigned_subteam_ids?: string[];
  assignee_id?: string | null;
  goal_id?: string | null;
  assigned_member_ids?: string[];
  id: string;
  created_at: string;
  nome: string;
  status: string;
  prioridade: string | null;
  categoria: string | null;
  responsavel: string | null;
  inicio: string | null;
  prazo: string | null;
  descricao: string | null;
  frequencia: string | null;
  dimensao: string | null;
  concluida_em: string | null;
  user_id: string;
  ordem_manual?: number;
  is_favorite?: boolean;
  parent_id?: string | null;
  project_id?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  custom_fields?: Record<string, any>;
}

export interface HorarioSemanal {
  inicio: string; // formato "HH:mm"
  fim: string;    // formato "HH:mm"
}

export interface AgendaEvent {
  id: string;
  user_id: string;
  nome: string;
  descricao: string | null;
  status?: string | null;
  data_inicio: string | null; // formato "YYYY-MM-DD"
  data_fim: string | null;    // formato "YYYY-MM-DD"
  horarios_semanais: Record<string, HorarioSemanal> | null; // ex: { "Segunda": { "inicio": "19:00", "fim": "21:00" } }
  frequencia: string | null;
  dimensao: string | null;
  is_labdiv: boolean;
  is_favorite?: boolean;
  created_at: string;
}

export interface AdvancedSettings {
  enable_subtasks?: boolean;
  enable_multilevel_subtasks?: boolean;
  subtask_progress_mode?: 'recursive' | 'direct';
  enable_workspaces?: boolean;
  sync_curriculum_photo?: boolean;
  completion_statuses?: string[];
  auto_fill_dimension?: boolean;
  pre_fill_defaults?: boolean;
  default_task_values?: Record<string, unknown>;
  default_display_mode?: string;
  default_view_mode?: string;
  start_in_daily_followup?: boolean;
  show_quick_links?: boolean;
  show_quick_filters?: boolean;
  auto_complete_parent?: boolean;
  auto_complete_subtasks?: boolean;
  inherit_parent_attributes?: boolean;
  prevent_parent_completion_if_subtasks_pending?: boolean;
  auto_expand_descriptions?: boolean;
  pin_favorites_to_top?: boolean;
  enable_badge_quick_edit?: boolean;
  show_export_buttons?: boolean;
  confirm_on_delete?: boolean;
  soft_delete_to_discarded?: boolean;
  /** Ordena opções de Dimensões, Status e Prioridade por frequência de uso (default: true). */
  sort_selectors_by_usage?: boolean;
}

export * from './storage';
export * from './portfolio';
export * from './organizations';

