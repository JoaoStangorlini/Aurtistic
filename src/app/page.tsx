// Este programa é um software livre (Licença AGPLv3)
import { createClient } from '@/utils/supabase/server';
import { getTaskColumns, getUserProfile } from '@/app/(dashboard)/actions';
import { getUserOrganizationsAction } from '@/app/(dashboard)/organizacoes/actions';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import type { Task, AgendaEvent, UserFileIndexRow } from '@/types';
import { decryptTaskList } from '@/lib/task-crypto';
import AurtisticWorkspaceClient from '@/components/dashboard/AurtisticWorkspaceClient';

export const dynamic = 'force-dynamic';

const TASK_SELECT =
  'id, created_at, nome, status, prioridade, categoria, responsavel, inicio, prazo, descricao, frequencia, dimensao, concluida_em, user_id, ordem_manual, is_favorite, parent_id, project_id, custom_fields, is_personal, organization_id, subteam_id, assigned_subteam_ids, goal_id, assigned_member_ids';

const CORE_TASK_SELECT =
  'id, created_at, nome, status, prioridade, categoria, responsavel, inicio, prazo, descricao, frequencia, dimensao, concluida_em, user_id, ordem_manual, is_favorite, parent_id, custom_fields, is_personal, organization_id';

const EVENT_SELECT =
  'id, user_id, nome, descricao, status, data_inicio, data_fim, horarios_semanais, frequencia, dimensao, is_labdiv, is_favorite, created_at';

const CORE_EVENT_SELECT =
  'id, user_id, nome, descricao, status, data_inicio, data_fim, horarios_semanais, frequencia, dimensao, is_labdiv, created_at';

const USER_FILE_TASK_SELECT =
  'id, user_id, relative_path, filename, mime_type, size_bytes, is_directory, has_pin, linked_task_id, linked_task_ids';

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42703' || (error.message || '').toLowerCase().includes('does not exist');
}

function formatPostgrestError(error: unknown): {
  message: string;
  code: string | null;
  details: string | null;
  hint: string | null;
} {
  if (!error || typeof error !== 'object') {
    return { message: String(error || 'Erro desconhecido'), code: null, details: null, hint: null };
  }
  const e = error as Record<string, unknown>;
  return {
    message: typeof e.message === 'string' ? e.message : String(e.message || 'Erro PostgREST'),
    code: typeof e.code === 'string' ? e.code : null,
    details: typeof e.details === 'string' ? e.details : null,
    hint: typeof e.hint === 'string' ? e.hint : null,
  };
}

export default async function AurtisticPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const isServidorUser = user.id === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e';
  const isLabdivExtraUser = user.id === '7dcfe172-1cf0-4389-9abd-f340b1408386';

  async function fetchAllTasks(
    label: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    buildQuery: (selectCols: string, from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>
  ): Promise<Task[]> {
    const runWithSelect = async (selectCols: string): Promise<{ list: Task[]; missingCol: boolean }> => {
      const list: Task[] = [];
      const CHUNK = 1000;
      for (let from = 0; from < 20000; from += CHUNK) {
        const { data, error } = await buildQuery(selectCols, from, from + CHUNK - 1);
        if (error) {
          if (from === 0 && isMissingColumnError(error)) {
            return { list: [], missingCol: true };
          }
          console.error(`[AurtisticPage] Erro ao carregar tarefas (${label}):`, formatPostgrestError(error));
          break;
        }
        if (!Array.isArray(data) || data.length === 0) break;
        list.push(...(data as Task[]));
        if (data.length < CHUNK) break;
      }
      return { list, missingCol: false };
    };

    const primary = await runWithSelect(TASK_SELECT);
    if (primary.missingCol) {
      const fallback = await runWithSelect(CORE_TASK_SELECT);
      return fallback.list;
    }
    return primary.list;
  }

  async function fetchEventsSafe(
    label: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    buildQuery: (selectCols: string) => PromiseLike<{ data: any[] | null; error: any }>
  ): Promise<AgendaEvent[]> {
    const primary = await buildQuery(EVENT_SELECT);
    if (primary.error) {
      if (isMissingColumnError(primary.error)) {
        const fallback = await buildQuery(CORE_EVENT_SELECT);
        if (fallback.error) {
          console.error(
            `[AurtisticPage] Erro no fallback de eventos (${label}):`,
            formatPostgrestError(fallback.error)
          );
          return [];
        }
        return (fallback.data || []) as AgendaEvent[];
      }
      console.error(`[AurtisticPage] Erro ao carregar eventos (${label}):`, formatPostgrestError(primary.error));
      return [];
    }
    return (primary.data || []) as AgendaEvent[];
  }

  // Dispara todas as queries independentes em paralelo (elimina waterfall SSR)
  const [
    profile,
    orgsRes,
    pessoalTasks,
    pessoalEvents,
    userFilesRes,
    columns,
    servidorData,
  ] = await Promise.all([
    getUserProfile(),
    getUserOrganizationsAction(),
    fetchAllTasks('pessoal', (cols, from, to) =>
      supabase
        .from('tasks')
        .select(cols)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .range(from, to)
    ),
    fetchEventsSafe('pessoal', (cols) =>
      supabase
        .from('events')
        .select(cols)
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
    ),
    supabase
      .from('user_files_index')
      .select(USER_FILE_TASK_SELECT)
      .eq('user_id', user.id)
      .or('linked_task_id.not.is.null,linked_task_ids.neq.{}'),
    getTaskColumns(),
    isServidorUser
      ? Promise.all([
          fetchAllTasks('servidor', (cols, from, to) =>
            supabase
              .from('tasks')
              .select(cols)
              .or('is_personal.is.null,is_personal.eq.false')
              .order('created_at', { ascending: false })
              .range(from, to)
          ),
          fetchEventsSafe('servidor', (cols) =>
            supabase
              .from('events')
              .select(cols)
              .or('is_labdiv.is.null,is_labdiv.eq.false')
              .order('created_at', { ascending: false })
          ),
        ])
      : Promise.resolve(null),
  ]);

  if (userFilesRes.error) {
    console.error('[AurtisticPage] Erro ao carregar user_files_index:', formatPostgrestError(userFilesRes.error));
  }

  const initialOrganizations = orgsRes.ok && Array.isArray(orgsRes.organizations) ? orgsRes.organizations : [];
  const hasLabdiv = initialOrganizations.some(
    (o) => o.id === '1ab41410-0000-4000-8000-000000000001' || o.slug === 'labdiv' || o.name?.toLowerCase().includes('labdiv')
  );

  const userFiles = (userFilesRes.data || []) as unknown as UserFileIndexRow[];
  const servidorTasks: Task[] = servidorData ? servidorData[0] : [];
  const servidorEvents: AgendaEvent[] = servidorData ? servidorData[1] : [];

  // LabDiv tasks + events em paralelo quando aplicável
  let labdivTasks: Task[] = [];
  let labdivEvents: AgendaEvent[] = [];
  if (hasLabdiv || isServidorUser || isLabdivExtraUser) {
    const [lTasks, lEvents] = await Promise.all([
      fetchAllTasks('labdiv', (cols, from, to) =>
        supabase
          .from('tasks')
          .select(cols)
          .or('dimensao.eq.HUB,dimensao.eq.LabDiv,dimensao.eq.labdiv')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchEventsSafe('labdiv', (cols) =>
        supabase
          .from('events')
          .select(cols)
          .or('is_labdiv.eq.true,dimensao.eq.HUB,dimensao.eq.LabDiv')
          .order('created_at', { ascending: false })
      ),
    ]);
    labdivTasks = lTasks;
    labdivEvents = lEvents;
  }

  return (
    <Suspense fallback={<div className="h-full bg-app flex items-center justify-center text-fg">Carregando painel...</div>}>
      <AurtisticWorkspaceClient
        initialProfile={profile}
        pessoalTasks={decryptTaskList(pessoalTasks || [])}
        servidorTasks={decryptTaskList(servidorTasks)}
        labdivTasks={decryptTaskList(labdivTasks)}
        pessoalEvents={pessoalEvents}
        servidorEvents={servidorEvents}
        labdivEvents={labdivEvents}
        columns={columns}
        userId={user.id}
        initialUserFiles={userFiles}
        initialOrganizations={initialOrganizations}
      />
    </Suspense>
  );
}
