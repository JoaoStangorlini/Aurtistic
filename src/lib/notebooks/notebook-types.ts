// Este programa é um software livre (Licença AGPLv3)

export type NotebookRoleRule = 'admins_only' | 'subteam_leads' | 'all_members';
export type NotebookEditOthersRule = 'admins_only' | 'subteam_leads' | 'never';
export type NotebookDeleteOthersRule = 'admins_only' | 'never';

export interface NotebookAttachment {
  id: string;
  name: string;
  path: string;
  size?: number;
  mimeType?: string;
  uploadedAt?: string;
}

export interface NotebookRecord {
  id: string;
  organization_id: string | null;
  owner_user_id: string | null;
  title: string;
  slug: string;
  description: string | null;
  icon: string;
  color: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface NotebookEntryRecord {
  id: string;
  notebook_id: string;
  organization_id: string | null;
  author_user_id: string;
  title: string;
  content: string;
  entry_date: string;
  dimension_ids: string[];
  linked_task_ids: string[];
  linked_project_ids: string[];
  attachments: NotebookAttachment[];
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  author_name?: string | null;
  author_avatar_url?: string | null;
}

export interface OrgNotebookPolicy {
  id: string;
  organization_id: string;
  notebook_id: string | null;
  create_notebook_role: NotebookRoleRule;
  create_entry_role: NotebookRoleRule;
  edit_own_entry: boolean;
  edit_others_role: NotebookEditOthersRule;
  delete_others_role: NotebookDeleteOthersRule;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DefaultNotebookSeed {
  title: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
}

export const PERSONAL_DEFAULT_NOTEBOOKS: readonly DefaultNotebookSeed[] = [
  {
    title: 'Caderno de Ideias',
    slug: 'caderno-de-ideias',
    description: 'Insights rápidos, rascunhos de projetos e conexões criativas.',
    icon: 'lightbulb',
    color: '#FFCC00',
  },
  {
    title: 'Caderno da Autoestima',
    slug: 'caderno-da-autoestima',
    description: 'Conquistas, gratidão, afirmações e cuidados com o bem-estar.',
    icon: 'favorite',
    color: '#F472B6',
  },
  {
    title: 'Caderno de Experiências',
    slug: 'caderno-de-experiencias',
    description: 'Reflexões diárias, aprendizados e vivências marcantes.',
    icon: 'auto_stories',
    color: '#38BDF8',
  },
];

export const ORG_DEFAULT_NOTEBOOKS: readonly DefaultNotebookSeed[] = [
  {
    title: 'Ocorrências',
    slug: 'ocorrencias',
    description: 'Registro oficial de ocorrências operacionais e administrativas.',
    icon: 'report',
    color: '#F87171',
  },
  {
    title: 'Relatos',
    slug: 'relatos',
    description: 'Relatos de atividades, atendimentos, reuniões e visitas.',
    icon: 'description',
    color: '#38BDF8',
  },
  {
    title: 'Acidentes',
    slug: 'acidentes',
    description: 'Comunicação e acompanhamento de incidentes e acidentes.',
    icon: 'warning',
    color: '#FB923C',
  },
  {
    title: 'Observações',
    slug: 'observacoes',
    description: 'Notas gerais, melhorias sugeridas e observações de equipe.',
    icon: 'visibility',
    color: '#34D399',
  },
];

export function normalizeNotebookSlug(raw: string): string {
  return raw
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

export function getNotebookAttachmentPrefix(
  organizationId: string | null,
  userId: string,
  notebookId: string
): string {
  if (organizationId) {
    return `.notebook-attachments/${notebookId}/`;
  }
  return `.workspace-attachments/${userId}/`;
}
