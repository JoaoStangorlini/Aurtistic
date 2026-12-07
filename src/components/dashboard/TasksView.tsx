// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Task, TaskColumn, AgendaEvent, UserFileIndexRow } from '@/types';
import type { StudioProjectType } from '@/types/studio-projects';
import { useAurtisticMedia } from '@/components/media/AurtisticMediaContext';
import { formatStorageBytes } from '@/lib/edge-urls';
import { OrganizationScopeToolbar } from '@/components/organizacoes/OrganizationScopeToolbar';
import {
  getUserOrganizationsAction,
  getOrganizationDetailsAction,
  getOrganizationMeetingsAction,
} from '@/app/(dashboard)/organizacoes/actions';

import { Badge, getBadgeColorClass } from './Badge';
import { TagPicker } from '@/components/shared/TagPicker';
import { listEntityTagsBatchAction } from '@/app/(dashboard)/tags-actions';
import type { WorkspaceTag } from '@/lib/workspace-tags';
import { useSearchParams, usePathname } from 'next/navigation';

const OrganizationManagementView = dynamic(
  () => import('@/components/organizacoes/OrganizationManagementView').then((m) => m.OrganizationManagementView),
  { ssr: false }
);
const JoinOrganizationModal = dynamic(
  () => import('@/components/organizacoes/JoinOrganizationModal').then((m) => m.JoinOrganizationModal),
  { ssr: false }
);
const CreateOrganizationModal = dynamic(
  () => import('@/components/organizacoes/CreateOrganizationModal').then((m) => m.CreateOrganizationModal),
  { ssr: false }
);
const TaskFormModal = dynamic(() => import('./TaskFormModal').then((m) => m.TaskFormModal), { ssr: false });
const EventFormModal = dynamic(() => import('./EventFormModal').then((m) => m.EventFormModal), { ssr: false });
const ImportICSModal = dynamic(() => import('./ImportICSModal').then((m) => m.ImportICSModal), { ssr: false });
const ImportScreenshotModal = dynamic(
  () => import('@/components/tarefas/ImportScreenshotModal').then((m) => m.ImportScreenshotModal),
  { ssr: false }
);
const BulkEditModal = dynamic(() => import('./BulkEditModal').then((m) => m.BulkEditModal), { ssr: false });
const OptionsEditorModal = dynamic(() => import('./OptionsEditorModal').then((m) => m.OptionsEditorModal), { ssr: false });
const TaskCalendar = dynamic(() => import('./TaskCalendar'), {
  ssr: false,
  loading: () => <div className="h-72 rounded-2xl bg-surface border border-border-subtle animate-pulse" />,
});
const FinanceSummaryCard = dynamic(() => import('@/components/finance/FinanceSummaryCard'), {
  ssr: false,
  loading: () => <div className="h-64 rounded-2xl bg-surface border border-border-subtle animate-pulse" />,
});
import {
  mergeDimensionsWithOrganizations,
  extractDimensionOptionsFromColumns,
  type MergedDimensionOption,
} from '@/lib/dimensions-helper';
import { sortSelectorOptionsByUsage } from '@/lib/selector-usage-sort';
import { createClient } from '@/utils/supabase/client';
import {
  updateTaskOrders,
  saveTaskColumn,
  updateEvent,
  createEvent,
  listAssignableProjectsAction,
  moveTaskToProjectAction,
  createProjectFromTaskAction,
  type AssignableStudioProject,
} from '@/app/(dashboard)/actions';
import { saveTask, deleteTask, deleteMultipleTasks, updateMultipleTasks, toggleSubtaskCompletion } from '@/lib/offlineActions';
import {
  buildTaskTree,
  countTaskDescendants,
  getSubtaskCompletionStats,
  canAddChildAtDepth,
  reorderSiblings,
  type TaskTreeNodeData,
} from '@/lib/task-tree-utils';
import { useTaskAccordion } from '@/components/tarefas/useTaskAccordion';
import { TaskTreeNode } from '@/components/tarefas/TaskTreeNode';
import { TaskDeleteCascadeModal } from '@/components/tarefas/TaskDeleteCascadeModal';
import { TaskDelegationBadges } from './TaskDelegationBadges';
import { Preferences } from '@capacitor/preferences';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { saveTasksToCache, getTasksFromCache, getMutations, removeMutation } from '@/lib/offlineSync';
import { syncTaskNotifications } from '@/lib/notifications';
import { downloadICS } from '@/utils/ics';
import { downloadCSV } from '@/utils/csv';

export interface WidgetPluginPlugin {
  updateWidget(): Promise<void>;
}
const globalForWidget = globalThis as unknown as {
  __aurtisticWidgetPlugin?: WidgetPluginPlugin;
};
export const WidgetPlugin: WidgetPluginPlugin =
  globalForWidget.__aurtisticWidgetPlugin ??
  (globalForWidget.__aurtisticWidgetPlugin = Capacitor.isPluginAvailable('WidgetPlugin')
    ? (Capacitor as unknown as { Plugins: { WidgetPlugin: WidgetPluginPlugin } }).Plugins.WidgetPlugin
    : registerPlugin<WidgetPluginPlugin>('WidgetPlugin'));

function formatDate(dateStr: string | null) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function getDaysUntil(dateStr: string | null, concluidaEm: string | null = null) {
  if (!dateStr) return null;
  const today = new Date();
  if (concluidaEm) {
    const concluida = new Date(concluidaEm);
    if (!isNaN(concluida.getTime())) {
      today.setTime(concluida.getTime());
    }
  }
  today.setHours(0, 0, 0, 0);
  const deadline = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
  deadline.setHours(0, 0, 0, 0);
  const diffTime = deadline.getTime() - today.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

function getStatusWeight(status: string | null) {
  const s = (status || '').toLowerCase();
  if (s.includes('descartada')) return 1;
  if (s.includes('completa') || s.includes('conclu')) return 2;
  if (s.includes('falta testar')) return 3;
  if (s.includes('progresso') || s.includes('andamento')) return 4;
  if (s.includes('não iniciada') || s.includes('nao iniciada')) return 5;
  return 6;
}

function getPriorityWeight(p: string | null) {
  const v = (p || '').toLowerCase();
  if (v.includes('alta')) return 3;
  if (v.includes('média') || v.includes('media')) return 2;
  if (v.includes('baixa')) return 1;
  return 0;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HighlightedText = ({ text, highlight }: { text: string | null, highlight: string }) => {
  if (!text) return null;
  const clean = (highlight || '').trim();
  if (!clean) return <>{text}</>;

  try {
    const parts = text.split(new RegExp(`(${escapeRegExp(clean)})`, 'gi'));
    return (
      <>
        {parts.map((part, index) =>
          part.toLowerCase() === clean.toLowerCase() ? (
            <span key={index} className="bg-accent-primary/50 text-on-accent-primary rounded-sm px-0.5">{part}</span>
          ) : (
            part
          )
        )}
      </>
    );
  } catch {
    return <>{text}</>;
  }
};

export function TasksView({
  initialTasks: rawInitialTasks,
  initialEvents = [],
  displayMode: propDisplayMode = 'tarefas',
  onDisplayModeChange,
  initialColumns = [],
  isPersonalScope = false,
  userId,
  initialQuickFilters = ['responsavel', 'dimensao'],
  initialQuickSorts = ['status', 'prazo', 'prioridade', 'manual'],
  advancedSettings = {},
  initialUserFiles = [],
  initialOrganizations = [],
  showUnassignedBanner,
}: {
  initialTasks: Task[];
  initialEvents?: AgendaEvent[];
  displayMode?: 'tarefas' | 'eventos' | 'ambos';
  onDisplayModeChange?: (mode: 'tarefas' | 'eventos' | 'ambos') => void;
  initialColumns?: TaskColumn[];
  isPersonalScope?: boolean;
  userId?: string;
  initialQuickFilters?: string[];
  initialQuickSorts?: string[];
  advancedSettings?: any;
  initialUserFiles?: UserFileIndexRow[];
  initialOrganizations?: any[];
  showUnassignedBanner?: boolean;
}) {
  const [internalDisplayMode, setInternalDisplayMode] = useState<'tarefas' | 'eventos' | 'ambos'>(propDisplayMode);
  const displayMode = onDisplayModeChange ? propDisplayMode : internalDisplayMode;
  const setDisplayMode = (m: 'tarefas' | 'eventos' | 'ambos') => {
    setInternalDisplayMode(m);
    onDisplayModeChange?.(m);
  };
  const searchInputRef = useRef<HTMLInputElement>(null);
  const enableSubtasks = advancedSettings.enable_subtasks !== false;
  const enableMultilevel = advancedSettings.enable_multilevel_subtasks !== false;
  const subtaskProgressMode: 'recursive' | 'direct' =
    advancedSettings.subtask_progress_mode === 'direct' ? 'direct' : 'recursive';
  const enableAdminFilters = advancedSettings.enable_admin_filters !== false;
  const sortSelectorsByUsage = advancedSettings?.sort_selectors_by_usage !== false;

  const searchParams = useSearchParams();
  const globalQuery = searchParams.get('q') || '';

  const [columns, setColumns] = useState<TaskColumn[]>(initialColumns);
  const [taskTagsMap, setTaskTagsMap] = useState<Record<string, WorkspaceTag[]>>({});

  useEffect(() => {
    const byOrg = new Map<string, string[]>();
    for (const t of rawInitialTasks || []) {
      if (!t?.id) continue;
      const key = t.organization_id || '__personal__';
      const arr = byOrg.get(key) || [];
      arr.push(t.id);
      byOrg.set(key, arr);
    }
    if (byOrg.size === 0) return;
    let cancelled = false;
    void Promise.all(
      Array.from(byOrg.entries()).map(([scopeKey, entityIds]) =>
        listEntityTagsBatchAction({
          entityType: 'task',
          entityIds,
          organizationId: scopeKey === '__personal__' ? null : scopeKey,
        })
      )
    ).then((responses) => {
      if (cancelled) return;
      const merged: Record<string, WorkspaceTag[]> = {};
      for (const r of responses) {
        if (r.ok) Object.assign(merged, r.tagsByEntity);
      }
      setTaskTagsMap(merged);
    });
    return () => {
      cancelled = true;
    };
  }, [rawInitialTasks]);

  const getColColor = (key: string, val: string | null | undefined) => {
    const col = columns.find(c => c.key === key);
    const opt = col?.options?.find(o => o.value === (val || ''));
    if (opt?.color) return opt.color;
    if (key === 'dimensao' && val) {
      return mergedDimensionByKey.get(val.trim().toLowerCase())?.primary_color;
    }
    return undefined;
  };

  const [viewMode, setViewMode] = useState<'list' | 'weekly' | 'monthly' | 'org_management'>(advancedSettings.default_view_mode || 'list');

  useEffect(() => {
    if (displayMode === 'eventos') {
      setViewMode('monthly');
    } else if (displayMode === 'ambos') {
      setViewMode('weekly');
    } else {
      setViewMode(advancedSettings.default_view_mode || 'list');
    }
  }, [displayMode, advancedSettings.default_view_mode]);
  const [calendarCurrentDate, setCalendarCurrentDate] = useState(new Date());

  const [organizations, setOrganizations] = useState<any[]>(initialOrganizations || []);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(
    (initialOrganizations && initialOrganizations.length > 0) ? initialOrganizations[0].id : null
  );
  const [activeScope, setActiveScope] = useState<'all' | 'individual' | 'organization'>('individual');
  const [activeOrgDetails, setActiveOrgDetails] = useState<any>(null);
  const [orgMeetings, setOrgMeetings] = useState<any[]>([]);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [userFiles, setUserFiles] = useState<UserFileIndexRow[]>(initialUserFiles || []);
  const [onlyMyTasks, setOnlyMyTasks] = useState(false);
  const [isQuickFiltersExpanded, setIsQuickFiltersExpanded] = useState(false);
  const [isUnassignedTasksExpanded, setIsUnassignedTasksExpanded] = useState(false);
  const [isBatchAssigningUnassigned, setIsBatchAssigningUnassigned] = useState(false);

  const activeOrg = organizations.find((o) => o.id === activeOrgId) || organizations[0] || null;

  const toggleQuickFiltersExpanded = useCallback(() => {
    setIsQuickFiltersExpanded((prev) => !prev);
  }, []);

  useEffect(() => {
    let ignore = false;
    async function loadOrgs() {
      const res = await getUserOrganizationsAction();
      if (!ignore && res.ok && Array.isArray(res.organizations)) {
        const orgs = res.organizations;
        setOrganizations(orgs);
        if (orgs.length > 0) {
          setActiveOrgId(prev => prev || orgs[0].id);
        } else {
          setActiveScope('individual');
        }
      }
    }
    loadOrgs();
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    if ((activeScope === 'organization' || activeScope === 'all') && activeOrgId) {
      getOrganizationDetailsAction(activeOrgId).then(res => {
        if (res.ok && res.organization) {
          setActiveOrgDetails(res);
        }
      });
      getOrganizationMeetingsAction(activeOrgId).then(res => {
        if (res.ok && res.meetings) {
          setOrgMeetings(res.meetings);
        }
      });
    }
  }, [activeScope, activeOrgId]);

  // Normalizar os dados que vêm do banco (migração temporária na UI)
  const initialTasks = useMemo(() =>
    rawInitialTasks.map(t =>
      t.dimensao && t.dimensao.toLowerCase() === 'pessoal'
        ? { ...t, dimensao: 'urgente' }
        : t
    ),
    [rawInitialTasks]);

  const [localTasks, setLocalTasks] = useState(initialTasks);

  const handleToggleSubtaskQuick = async (subtaskId: string, completed: boolean) => {
    const prev = localTasks;
    const primary = (advancedSettings?.completion_statuses?.[0] || 'completa') as string;
    setLocalTasks(curr => curr.map(t => t.id === subtaskId
      ? { ...t, status: completed ? primary : 'não iniciada', concluida_em: completed ? new Date().toISOString() : null }
      : t));
    try {
      await toggleSubtaskCompletion(subtaskId, completed);
    } catch (err) {
      setLocalTasks(prev);
      alert('Erro ao atualizar subtarefa: ' + String(err));
    }
  };
  const [localEvents, setLocalEvents] = useState(initialEvents);
  const [isDailyFollowup, setIsDailyFollowup] = useState(advancedSettings.start_in_daily_followup || false);


  const STORAGE_COLS_V7_KEY = 'aurtistic_visible_columns_v7';
  const TASKS_PRIVACY_MASK_KEY = 'aurtistic_tasks_privacy_masked';
  const TASKS_START_MASKED_KEY = 'aurtistic_tasks_start_masked';
  const DEFAULT_ESSENTIAL_EXTRA_COLS = ['responsavel'];

  const [isPrivacyMasked, setIsPrivacyMasked] = useState(false);
  const [startPrivacyMasked, setStartPrivacyMasked] = useState(false);

  useEffect(() => {
    try {
      const startClosed = localStorage.getItem(TASKS_START_MASKED_KEY) === 'true';
      setStartPrivacyMasked(startClosed);
      if (startClosed) {
        setIsPrivacyMasked(true);
      } else if (localStorage.getItem(TASKS_PRIVACY_MASK_KEY) === 'true') {
        setIsPrivacyMasked(true);
      }
    } catch { }
  }, []);

  const togglePrivacyMask = useCallback(() => {
    setIsPrivacyMasked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TASKS_PRIVACY_MASK_KEY, String(next));
      } catch { }
      return next;
    });
  }, []);

  const toggleStartPrivacyMasked = useCallback(() => {
    setStartPrivacyMasked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TASKS_START_MASKED_KEY, String(next));
        if (next) {
          localStorage.setItem(TASKS_PRIVACY_MASK_KEY, 'true');
          setIsPrivacyMasked(true);
        }
      } catch { }
      return next;
    });
  }, []);

  const maskTaskText = useCallback(
    (text: string | null | undefined) => {
      if (!text) return '';
      return isPrivacyMasked ? '••••••••••••' : text;
    },
    [isPrivacyMasked]
  );

  const [visibleExtraCols, setVisibleExtraCols] = useState<string[]>(DEFAULT_ESSENTIAL_EXTRA_COLS);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_COLS_V7_KEY);
      if (stored) {
        setVisibleExtraCols(JSON.parse(stored));
        return;
      }
    } catch { }
    import('@capacitor/preferences').then(({ Preferences }) => {
      Preferences.get({ key: STORAGE_COLS_V7_KEY }).then(res => {
        if (res.value) setVisibleExtraCols(JSON.parse(res.value));
      });
    });
  }, []);

  const toggleExtraCol = (col: string) => {
    const newCols = visibleExtraCols.includes(col) ? visibleExtraCols.filter(c => c !== col) : [...visibleExtraCols, col];
    setVisibleExtraCols(newCols);
    try {
      localStorage.setItem(STORAGE_COLS_V7_KEY, JSON.stringify(newCols));
    } catch { }
    import('@capacitor/preferences').then(({ Preferences }) => {
      Preferences.set({ key: STORAGE_COLS_V7_KEY, value: JSON.stringify(newCols) });
    });
  };

  const resetToEssentialColumns = () => {
    setVisibleExtraCols(DEFAULT_ESSENTIAL_EXTRA_COLS);
    try {
      localStorage.setItem(STORAGE_COLS_V7_KEY, JSON.stringify(DEFAULT_ESSENTIAL_EXTRA_COLS));
    } catch { }
    import('@capacitor/preferences').then(({ Preferences }) => {
      Preferences.set({ key: STORAGE_COLS_V7_KEY, value: JSON.stringify(DEFAULT_ESSENTIAL_EXTRA_COLS) });
    });
  };

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [taskToEdit, setTaskToEdit] = useState<Task | null>(null);

  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [eventToEdit, setEventToEdit] = useState<AgendaEvent | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isScreenshotModalOpen, setIsScreenshotModalOpen] = useState(false);

  const [expandedTasks, setExpandedTasks] = useState<string[]>([]);

  const toggleTaskExpansion = (taskId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedTasks(prev =>
      prev.includes(taskId) ? prev.filter(id => id !== taskId) : [...prev, taskId]
    );
  };

  const handleNewEvent = () => {
    setEventToEdit(null);
    setIsEventModalOpen(true);
  };
  const [isBulkEditModalOpen, setIsBulkEditModalOpen] = useState(false);
  const [editingColumn, setEditingColumn] = useState<TaskColumn | null>(null);

  useEffect(() => {
    const syncOffline = async () => {
      if (window.navigator.onLine) {
        // We are online. The initialTasks from server are fresh.
        setLocalTasks(initialTasks);
        await saveTasksToCache(initialTasks);

        // Check if we have pending mutations
        const mutations = await getMutations();
        if (mutations.length > 0) {
          console.log('Processing offline mutations...', mutations);
          for (const m of mutations) {
            try {
              if (m.type === 'update') await saveTask(m.payload);
              if (m.type === 'delete') await deleteMultipleTasks([m.taskId]);
              await removeMutation(m.id);
            } catch (e) {
              console.error('Failed to sync mutation', m, e);
            }
          }
        }
      } else {
        // We are offline. Load from cache.
        const cached = await getTasksFromCache();
        if (cached && cached.length > 0) {
          setLocalTasks(cached);
        } else {
          setLocalTasks(initialTasks);
        }
      }
    };

    syncOffline();

    const handleOnline = () => syncOffline();
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [initialTasks]);

  // Keep offline cache in sync with local UI state
  useEffect(() => {
    if (localTasks) {
      saveTasksToCache(localTasks).catch(e => console.error("Erro salvando cache offline", e));
    }
  }, [localTasks]);

  // Sync Events to Native Android Widget
  useEffect(() => {
    const syncEvents = async () => {
      try {
        const { Preferences } = await import('@capacitor/preferences');
        await Preferences.set({
          key: 'user_events',
          value: JSON.stringify(localEvents)
        });
        if (Capacitor.isNativePlatform()) {
          try { await WidgetPlugin.updateWidget(); } catch (err) { }
        }
      } catch (e) {
        console.warn('Erro ao salvar eventos no widget:', e);
      }
    };
    syncEvents();
  }, [localEvents]);

  // Sync Favorites to Native Android Widget
  useEffect(() => {
    const syncFavorites = async () => {
      if (!Capacitor.isNativePlatform()) return;
      try {
        const { Preferences } = await import('@capacitor/preferences');
        // Ler preferências de filtro
        let hiddenStatuses = ['completa', 'descartada', 'concluída'];
        let sortOrder = 'recentes';
        let hiddenTaskIds: string[] = [];

        const safeParse = (str: string | null, fallback: any) => {
          if (!str) return fallback;
          try { return JSON.parse(str); } catch (e) { return fallback; }
        };

        try {
          const { value: hiddenStatsVal } = await Preferences.get({ key: 'widget_hidden_statuses' });
          if (hiddenStatsVal) hiddenStatuses = safeParse(hiddenStatsVal, []);

          const { value: sortOrderVal } = await Preferences.get({ key: 'widget_sort_order' });
          if (sortOrderVal) sortOrder = sortOrderVal;

          const { value: hiddenIdsVal } = await Preferences.get({ key: 'widget_hidden_task_ids' });
          if (hiddenIdsVal) hiddenTaskIds = safeParse(hiddenIdsVal, []);
        } catch (e) { console.warn('Erro ao ler prefs do widget em TasksView', e); }

        let filteredTasks = localTasks.filter(t =>
          !hiddenStatuses.includes(t.status || 'não iniciada') &&
          !hiddenTaskIds.includes(t.id)
        );

        // Aplicar ordenação
        if (sortOrder === 'recentes') {
          filteredTasks.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
        } else if (sortOrder === 'antigas') {
          filteredTasks.sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
        } else if (sortOrder === 'alfabetica') {
          filteredTasks.sort((a, b) => a.nome.localeCompare(b.nome));
        } else if (sortOrder === 'prazo_asc') {
          filteredTasks.sort((a, b) => {
            if (!a.prazo) return 1;
            if (!b.prazo) return -1;
            return new Date(a.prazo).getTime() - new Date(b.prazo).getTime();
          });
        }

        const widgetTasks = filteredTasks.map(t => ({
          id: t.id,
          nome: t.nome,
          prazo: t.prazo,
          status: t.status,
          dimensao: t.dimensao,
          is_favorite: t.is_favorite,
          created_at: t.created_at || new Date().toISOString()
        }));
        await Preferences.set({
          key: 'favorite_tasks',
          value: JSON.stringify(widgetTasks)
        });

        // Extract and save unique dimensions for the widget filter
        const dims = Array.from(new Set(localTasks.map(t => t.dimensao).filter(Boolean)));
        await Preferences.set({
          key: 'unique_dimensions',
          value: JSON.stringify(dims)
        });

        // Save status colors mapping for Widget pencil icons
        const statusColors: Record<string, string> = {
          'completa': '#0f9d58',
          'concluída': '#0f9d58',
          'concluida': '#0f9d58',
          'falta testar': '#f4b400',
          'descartada': '#db4437',
          'em progresso': '#4285f4',
          'em andamento': '#4285f4',
          'não iniciada': '#E0E0E0',
          'nao iniciada': '#E0E0E0',
          'rascunho': '#8E8E8E'
        };
        await Preferences.set({
          key: 'status_colors',
          value: JSON.stringify(statusColors)
        });

        if (Capacitor.isNativePlatform()) {
          try { await WidgetPlugin.updateWidget(); } catch (err) { console.warn('Widget update failed', err); }
        }
      } catch (err) {
        console.error('Error syncing favorites to native widget', err);
      }
    };
    syncFavorites();
  }, [localTasks]);

  // Sync Notifications
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      syncTaskNotifications(localTasks);
    }
  }, [localTasks]);

  // Handle App Open from Widget
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const processWidgetIntents = async () => {
      try {
        // 1. Process pending status updates
        const { value: pendingStr } = await Preferences.get({ key: 'pending_widget_updates' });
        if (pendingStr && pendingStr !== '[]') {
          const updates = JSON.parse(pendingStr);
          if (updates.length > 0) {
            console.log("Processando fila do widget", updates);
            await Preferences.set({ key: 'pending_widget_updates', value: '[]' });

            let newTasks = [...localTasks];
            let modified = false;

            for (const update of updates) {
              if (update.action === 'create') {
                const { taskId, taskName, taskDimension } = update;
                const newTask = {
                  id: taskId,
                  nome: taskName || 'Novo Rascunho de Tarefa',
                  status: 'rascunho',
                  is_favorite: true,
                  ordem: 0,
                  prazo: new Date(Date.now() + 7 * 86400000).toISOString(),
                  dimensao: 'Rascunho'
                };
                newTasks.unshift(newTask as any);
                modified = true;
                saveTask(newTask as any).catch(e => console.error("Erro criando task do widget", e));
              } else if (update.action === 'create_event') {
                const { eventId, eventName } = update;
                const newEvent: Partial<AgendaEvent> = {
                  id: eventId,
                  nome: eventName || 'Novo Rascunho de Evento',
                  status: 'rascunho',
                  data_inicio: new Date().toISOString(),
                  dimensao: 'Rascunho',
                  is_labdiv: !isPersonalScope
                };
                setLocalEvents(prev => [newEvent as AgendaEvent, ...prev]);
                createEvent(newEvent).catch(e => console.error("Erro criando evento do widget", e));
              } else {
                const { taskId, status } = update;
                const taskIndex = newTasks.findIndex(t => t.id === taskId);
                if (taskIndex !== -1) {
                  newTasks[taskIndex] = { ...newTasks[taskIndex], status };
                  modified = true;
                  saveTask({ ...newTasks[taskIndex], status }).catch(e => console.error(e));
                }
              }
            }
            if (modified) setLocalTasks(newTasks);
          }
        }

        // 2. Process open task intent
        const { value: openTaskId } = await Preferences.get({ key: 'widget_action_open_task' });
        if (openTaskId) {
          console.log("Abrindo tarefa a partir do widget:", openTaskId);
          await Preferences.remove({ key: 'widget_action_open_task' });
          const taskToOpen = localTasks.find(t => t.id === openTaskId);
          if (taskToOpen) {
            setTaskToEdit(taskToOpen);
            setIsModalOpen(true);
          }
        }
      } catch (err) {
        console.error('Error processing widget intent', err);
      }
    };

    // Run immediately
    processWidgetIntents();

    // Run on resume
    const listener = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        processWidgetIntents();
      }
    });

    return () => {
      listener.then(l => l.remove());
    };
  }, [localTasks]); // Depends on localTasks to correctly update states if something changes

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [isUpdatingOrder, setIsUpdatingOrder] = useState(false);

  const [history, setHistory] = useState<Task[][]>([]);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'top' | 'bottom'>('top');

  const [isClient, setIsClient] = useState(false);
  const pathname = usePathname();
  const isAurtistic = pathname?.includes('aurtistic');


  const [activeTooltip, setActiveTooltip] = useState<{
    text: string;
    top: number | 'auto';
    bottom?: number | 'auto';
    left: number;
  } | null>(null);

  const handleTooltipClick = (e: React.MouseEvent, text: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceNeeded = 100;

    setActiveTooltip({
      text,
      top: spaceBelow < spaceNeeded ? 'auto' : rect.bottom + 5,
      bottom: spaceBelow < spaceNeeded ? window.innerHeight - rect.top + 5 : 'auto',
      left: Math.max(10, rect.left - 64)
    });
  };

  const [quickEdit, setQuickEdit] = useState<{
    taskId: string;
    field: 'status' | 'responsavel' | 'prioridade' | 'categoria' | 'dimensao';
    top: number | 'auto';
    bottom?: number | 'auto';
    left: number;
    value: string | null;
  } | null>(null);
  const quickEditRef = useRef<HTMLDivElement>(null);

  const [inlineSubtaskParentId, setInlineSubtaskParentId] = useState<string | null>(null);
  const [inlineSubtaskTitle, setInlineSubtaskTitle] = useState('');
  const inlineSubtaskInputRef = useRef<HTMLInputElement>(null);
  const [quickTaskTitle, setQuickTaskTitle] = useState('');

  const accordion = useTaskAccordion();
  const [deleteCascadeTarget, setDeleteCascadeTarget] = useState<{
    task: Task;
    descendantCount: number;
  } | null>(null);
  const [isDeletingCascade, setIsDeletingCascade] = useState(false);

  const [projectModalTask, setProjectModalTask] = useState<Task | null>(null);
  const [assignableProjects, setAssignableProjects] = useState<AssignableStudioProject[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectType, setNewProjectType] = useState<StudioProjectType>('post');
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectActionError, setProjectActionError] = useState<string | null>(null);

  useEffect(() => {
    const handleClickOutside = () => { setQuickEdit(null); setActiveTooltip(null); };
    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && quickEditRef.current && quickEditRef.current.contains(target)) {
        return;
      }
      setQuickEdit(null);
      setActiveTooltip(null);
    };
    if (quickEdit || activeTooltip) {
      window.addEventListener('click', handleClickOutside);
      window.addEventListener('scroll', handleScroll, { passive: true, capture: true });
    }
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, { capture: true });
    };
  }, [quickEdit, activeTooltip]);

  const handleBadgeClick = (e: React.MouseEvent, task: Task, field: 'status' | 'responsavel' | 'prioridade' | 'categoria' | 'dimensao') => {
    e.stopPropagation();
    if (advancedSettings?.enable_badge_quick_edit === false) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const spaceNeeded = 260;
    const menuWidth = 200;
    const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
    const clampedLeft = Math.min(Math.max(8, rect.left), maxLeft);

    if (spaceBelow < spaceNeeded && spaceAbove > spaceBelow) {
      setQuickEdit({
        taskId: task.id,
        field,
        top: 'auto',
        bottom: Math.max(8, window.innerHeight - rect.top + 4),
        left: clampedLeft,
        value: task[field] || ''
      });
    } else {
      setQuickEdit({
        taskId: task.id,
        field,
        top: Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - 120)),
        bottom: 'auto',
        left: clampedLeft,
        value: task[field] || ''
      });
    }
  };

  const openInlineSubtaskInput = (parentId: string) => {
    setCollapsedTasks(prev => {
      const next = new Set(prev);
      next.delete(parentId);
      return next;
    });
    if (
      accordion.activeRootMenu?.taskId !== parentId ||
      accordion.activeRootMenu?.menu !== 'subtasks'
    ) {
      accordion.toggleRootMenu(parentId, 'subtasks');
    }
    setInlineSubtaskParentId(parentId);
    setInlineSubtaskTitle('');
    setTimeout(() => inlineSubtaskInputRef.current?.focus(), 20);
  };

  const handleCreateQuickTask = async () => {
    const cleanTitle = quickTaskTitle.trim();
    if (!cleanTitle) return;

    const maxOrder = localTasks
      .filter((t) => !t.parent_id)
      .reduce((max, t) => Math.max(max, t.ordem_manual || 0), 0);

    const newTask: Task = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      nome: cleanTitle,
      status: 'não iniciada',
      prioridade: 'Baixa',
      categoria: 'Programar',
      responsavel: null,
      inicio: null,
      prazo: null,
      descricao: null,
      frequencia: null,
      dimensao:
        selectedDimensions.length === 1 && selectedDimensions[0] !== 'favoritas'
          ? selectedDimensions[0]
          : null,
      concluida_em: null,
      user_id: userId || '',
      ordem_manual: maxOrder + 1,
      is_favorite: false,
      parent_id: null,
      is_personal: isPersonalScope,
    };

    const prevTasks = localTasks;
    setLocalTasks((prev) => [newTask, ...prev]);
    setQuickTaskTitle('');

    try {
      await saveTask(newTask);
    } catch (err) {
      setLocalTasks(prevTasks);
      const msg = err instanceof Error ? err.message : String(err);
      alert('Erro ao criar tarefa rápida: ' + msg);
    }
  };

  const handleCreateInlineSubtask = async (parentTask: Task) => {
    const cleanTitle = inlineSubtaskTitle.trim();
    if (!cleanTitle) return;

    const existingChildren = localTasks.filter(t => t.parent_id === parentTask.id);
    const maxOrder = existingChildren.reduce((max, t) => Math.max(max, t.ordem_manual || 0), 0);

    const newSubtask: Task = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      nome: cleanTitle,
      status: 'rascunho',
      prioridade: parentTask.prioridade || 'Baixa',
      categoria: parentTask.categoria || 'Programar',
      responsavel: parentTask.responsavel || null,
      inicio: null,
      prazo: parentTask.prazo || null,
      descricao: null,
      frequencia: null,
      dimensao: parentTask.dimensao || null,
      concluida_em: null,
      user_id: userId || parentTask.user_id,
      ordem_manual: maxOrder + 1,
      is_favorite: false,
      parent_id: parentTask.id,
      project_id: parentTask.project_id ?? null,
      organization_id: parentTask.organization_id ?? null,
      is_personal: parentTask.is_personal ?? undefined,
    };

    const prevTasks = localTasks;
    setLocalTasks(prev => [...prev, newSubtask]);
    setInlineSubtaskTitle('');
    setTimeout(() => inlineSubtaskInputRef.current?.focus(), 10);

    try {
      await saveTask(newSubtask);
    } catch (err) {
      setLocalTasks(prevTasks);
      const msg = err instanceof Error ? err.message : String(err);
      alert('Erro ao criar subtarefa rápida: ' + msg);
    }
  };

  const openProjectModal = async (task: Task) => {
    setProjectModalTask(task);
    setSelectedProjectId(task.project_id || '');
    setNewProjectTitle(task.nome);
    setNewProjectType('post');
    setProjectActionError(null);
    setLoadingProjects(true);
    try {
      const targetOrgId = task.organization_id || (activeScope === 'organization' ? activeOrgId : null);
      const res = await listAssignableProjectsAction(targetOrgId);
      if (res.ok) {
        setAssignableProjects(res.projects);
      } else {
        setProjectActionError(res.error || 'Erro ao carregar projetos.');
      }
    } catch (err: any) {
      setProjectActionError(err?.message || 'Erro ao carregar projetos.');
    } finally {
      setLoadingProjects(false);
    }
  };

  const handleAssignExistingProject = async () => {
    if (!projectModalTask) return;
    setProjectSaving(true);
    setProjectActionError(null);
    try {
      const targetProjId = selectedProjectId.trim() || null;
      const res = await moveTaskToProjectAction(projectModalTask.id, targetProjId);
      if (!res.ok) {
        setProjectActionError(res.error || 'Falha ao vincular projeto.');
        return;
      }
      setLocalTasks(prev => prev.map(t => {
        if (t.id !== projectModalTask.id && t.parent_id !== projectModalTask.id) return t;
        return {
          ...t,
          project_id: targetProjId,
          ...(res.dimensaoUpdated ? { dimensao: res.dimensaoUpdated } : {}),
        };
      }));
      setProjectModalTask(null);
    } catch (err: any) {
      setProjectActionError(err?.message || 'Falha ao vincular projeto.');
    } finally {
      setProjectSaving(false);
    }
  };

  const handleCreateProjectFromTask = async () => {
    if (!projectModalTask) return;
    setProjectSaving(true);
    setProjectActionError(null);
    try {
      const targetOrgId = projectModalTask.organization_id || (activeScope === 'organization' ? activeOrgId : null);
      const res = await createProjectFromTaskAction({
        taskId: projectModalTask.id,
        title: newProjectTitle.trim() || projectModalTask.nome,
        projectType: newProjectType,
        organizationId: targetOrgId,
      });
      if (!res.ok || !res.project) {
        setProjectActionError(res.error || 'Falha ao criar projeto.');
        return;
      }
      setAssignableProjects(prev => [res.project!, ...prev]);
      setLocalTasks(prev => prev.map(t =>
        (t.id === projectModalTask.id || t.parent_id === projectModalTask.id)
          ? { ...t, project_id: res.project!.id }
          : t
      ));
      setProjectModalTask(null);
    } catch (err: any) {
      setProjectActionError(err?.message || 'Falha ao criar projeto.');
    } finally {
      setProjectSaving(false);
    }
  };

  const handleFavoriteToggle = async (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    const task = localTasks.find(t => t.id === taskId);
    if (!task) return;

    const newValue = !task.is_favorite;

    // Find children to cascade the favorite status
    const children = localTasks.filter(t => t.parent_id === taskId);
    const taskIdsToUpdate = [taskId, ...children.map(c => c.id)];

    const updatedTasks = localTasks.map(t => taskIdsToUpdate.includes(t.id) ? { ...t, is_favorite: newValue } : t);
    setLocalTasks(updatedTasks);

    try {
      for (const id of taskIdsToUpdate) {
        const t = localTasks.find(x => x.id === id);
        if (t) await saveTask({ ...t, is_favorite: newValue });
      }
    } catch (err: any) {
      alert("Erro ao atualizar favorito: " + err.message);
    }
  };

  const handleEventFavoriteToggle = async (e: React.MouseEvent, event: AgendaEvent) => {
    e.stopPropagation();
    const newValue = !event.is_favorite;
    const updatedEvents = localEvents.map(evt => evt.id === event.id ? { ...evt, is_favorite: newValue } : evt);
    setLocalEvents(updatedEvents);
    try {
      await updateEvent(event.id, { is_favorite: newValue });
    } catch (err: any) {
      alert("Erro ao favoritar evento: " + err.message);
    }
  };

  const handleQuickSave = async (taskId: string, field: 'status' | 'responsavel' | 'prioridade' | 'categoria' | 'dimensao', newValue: string) => {
    setQuickEdit(null);

    const isBulkEdit = selectedTasks.has(taskId) && selectedTasks.size > 1;
    const taskIdsToUpdate = isBulkEdit ? Array.from(selectedTasks) : [taskId];

    const completionStatuses = (advancedSettings?.completion_statuses || ['completa', 'concluída', 'descartada']).map((s: string) => s.toLowerCase());
    const isNewCompleted = completionStatuses.includes(newValue.toLowerCase());

    // Se a regra de alertar subtarefas pendentes estiver ativa
    if (field === 'status' && isNewCompleted && advancedSettings?.prevent_parent_completion_if_subtasks_pending) {
      for (const id of taskIdsToUpdate) {
        const subtasks = localTasks.filter(t => t.parent_id === id);
        const pendingSubtasks = subtasks.filter(st => !completionStatuses.includes((st.status || '').toLowerCase()));
        if (pendingSubtasks.length > 0) {
          const confirmComp = confirm(`Esta tarefa possui ${pendingSubtasks.length} subtarefa(s) pendente(s). Deseja realmente marcá-la como concluída?`);
          if (!confirmComp) return;
        }
      }
    }

    let updatedTasks = localTasks.map(t => taskIdsToUpdate.includes(t.id) ? { ...t, [field]: newValue } : t);
    let autoTasksToSave: Task[] = [];

    if (field === 'status') {
      const autoCompleteParent = advancedSettings?.auto_complete_parent !== false;
      const autoCompleteSubtasks = advancedSettings?.auto_complete_subtasks === true;
      const primaryCompletion = completionStatuses[0] || 'completa';

      // Regra 1: Ao concluir a tarefa mãe, se auto_complete_subtasks tiver ativo, conclui todas as filhas
      if (autoCompleteSubtasks && isNewCompleted) {
        taskIdsToUpdate.forEach(parentId => {
          const subs = updatedTasks.filter(t => t.parent_id === parentId);
          subs.forEach(sub => {
            if (!completionStatuses.includes((sub.status || '').toLowerCase())) {
              const updatedSub = { ...sub, status: newValue };
              updatedTasks = updatedTasks.map(t => t.id === sub.id ? updatedSub : t);
              autoTasksToSave.push(updatedSub);
            }
          });
        });
      }

      // Regra 2: Ao alterar status de subtarefa, se todas as filhas da mãe estiverem concluídas, conclui a mãe
      if (autoCompleteParent) {
        const parentIdsToCheck = new Set<string>();
        taskIdsToUpdate.forEach(id => {
          const t = localTasks.find(item => item.id === id);
          if (t?.parent_id) parentIdsToCheck.add(t.parent_id);
        });

        parentIdsToCheck.forEach(parentId => {
          const parentTask = updatedTasks.find(t => t.id === parentId);
          if (parentTask) {
            const allSiblings = updatedTasks.filter(t => t.parent_id === parentId);
            const allCompleted = allSiblings.every(s => completionStatuses.includes((s.status || '').toLowerCase()));

            if (allCompleted && !completionStatuses.includes((parentTask.status || '').toLowerCase())) {
              const updatedParent = { ...parentTask, status: primaryCompletion };
              updatedTasks = updatedTasks.map(t => t.id === parentId ? updatedParent : t);
              autoTasksToSave.push(updatedParent);
            }
          }
        });
      }
    }

    setLocalTasks(updatedTasks);

    try {
      if (isBulkEdit) {
        await updateMultipleTasks(taskIdsToUpdate, { [field]: newValue });
      } else {
        const task = localTasks.find(t => t.id === taskId);
        if (task) await saveTask({ ...task, [field]: newValue });
      }

      for (const autoT of autoTasksToSave) {
        await saveTask(autoT);
      }
    } catch (err: any) {
      alert("Erro ao atualizar: " + err.message);
    }
  };


  // Filters UI State
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  const [isColumnsMenuOpen, setIsColumnsMenuOpen] = useState(false);
  const columnsMenuRef = useRef<HTMLDivElement>(null);

  const [collapsedTasks, setCollapsedTasks] = useState<Set<string>>(new Set());

  const toggleExpand = (e: React.MouseEvent, taskId: string) => {
    e.stopPropagation();
    setCollapsedTasks(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  // Filters State
  const [localSearchTerm, setLocalSearchTerm] = useState('');

  // Se a Navbar global mandar ?q=... nós usamos ela. Senão a local.
  const searchTerm = globalQuery || localSearchTerm;

  type SortOption = 'status' | 'status_inv' | 'prazo' | 'categoria' | 'prioridade_desc' | 'prioridade_asc' | 'manual' | string;
  const [sortBy, setSortBy] = useState<SortOption>('status');

  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [showFavoritesOnly, setShowFavoritesOnly] = useState<boolean>(false);
  const [showDraftsOnly, setShowDraftsOnly] = useState<boolean>(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [selectedDimensions, setSelectedDimensions] = useState<string[]>([]);

  // Quick Filters & Custom Filters
  const [quickFilters, setQuickFilters] = useState<string[]>(initialQuickFilters || ['responsavel', 'dimensao']);
  const [quickSorts, setQuickSorts] = useState<string[]>(initialQuickSorts || ['status', 'prazo', 'prioridade', 'manual']);
  const [isQuickFiltersModalOpen, setIsQuickFiltersModalOpen] = useState(false);
  const [quickFiltersTab, setQuickFiltersTab] = useState<'visibilidade' | 'ordem'>('visibilidade');
  const [customFilters, setCustomFilters] = useState<Record<string, string[]>>({});

  // Selection
  const [selectedTasks, setSelectedTasks] = useState<Set<string>>(new Set());
  const [lastSelectedTaskId, setLastSelectedTaskId] = useState<string | null>(null);
  const [desktopTaskLayout, setDesktopTaskLayout] = useState<'cards' | 'table'>('cards');

  const defaultTaskValues = useMemo(() => {
    // Respeita flag pre_fill_defaults das Configurações Avançadas
    const shouldPreFill = advancedSettings?.pre_fill_defaults !== false;
    let vals = shouldPreFill ? { ...(advancedSettings.default_task_values || {}) } : {};
    if (advancedSettings.auto_fill_dimension !== false && selectedDimensions.length === 1) {
      vals.dimensao = selectedDimensions[0];
    }

    if (vals.prazo) {
      const today = new Date();
      if (vals.prazo === 'amanha') {
        today.setDate(today.getDate() + 1);
      } else if (vals.prazo === 'proxima_semana') {
        today.setDate(today.getDate() + 7);
      } else if (vals.prazo === 'proximo_mes') {
        today.setMonth(today.getMonth() + 1);
      }
      if (['amanha', 'proxima_semana', 'proximo_mes'].includes(vals.prazo)) {
        today.setHours(12, 0, 0, 0); // Padrão: 12:00
        vals.prazo = new Date(today.getTime() - (today.getTimezoneOffset() * 60000)).toISOString().slice(0, 16);
      }
    }

    return vals;
  }, [advancedSettings, selectedDimensions]);

  // Refs for scrolling
  const desktopContainerRef = useRef<HTMLDivElement>(null);
  const mobileContainerRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const quickCreateMenuRef = useRef<HTMLDivElement>(null);
  const [isQuickCreateMenuOpen, setIsQuickCreateMenuOpen] = useState(false);

  // Close filter menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
        setIsFilterMenuOpen(false);
      }
      if (columnsMenuRef.current && !columnsMenuRef.current.contains(event.target as Node)) {
        setIsColumnsMenuOpen(false);
      }
      if (quickCreateMenuRef.current && !quickCreateMenuRef.current.contains(event.target as Node)) {
        setIsQuickCreateMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Global Keybinds (Escape, Delete, Ctrl+Z, e atalhos rápidos N / com guarda estrita)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Guarda estrita: Ignora se qualquer modal estiver aberto
      if (isModalOpen || isEventModalOpen || isBulkEditModalOpen || isImportModalOpen) return;

      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const isInputFocused =
        (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) ||
        (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT' || activeEl.isContentEditable));

      if (e.key === 'Escape') {
        setSelectedTasks(new Set());
        setLastSelectedTaskId(null);
        return;
      }

      // Atalhos N e / (Apenas quando não houver modificador ctrl/meta/alt e foco em campo de texto)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !isInputFocused) {
        if (e.key === 'n' || e.key === 'N') {
          e.preventDefault();
          handleNew();
          return;
        }
        if (e.key === '/') {
          e.preventDefault();
          if (searchInputRef.current) {
            searchInputRef.current.focus();
          } else {
            const navSearch = document.querySelector('input[type="search"], input[placeholder*="Buscar"], input[placeholder*="buscar"]') as HTMLInputElement | null;
            navSearch?.focus();
          }
          return;
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (isInputFocused) return;
        if (selectedTasks.size > 0) {
          const taskIds = Array.from(selectedTasks);

          if (advancedSettings?.soft_delete_to_discarded) {
            const tasksToDelete = localTasks.filter(t => taskIds.includes(t.id));
            const allDiscarded = tasksToDelete.every(t => t.status?.toLowerCase() === 'descartada');

            if (!allDiscarded) {
              updateMultipleTasks(taskIds, { status: 'descartada' }).then(() => {
                setLocalTasks(prev => prev.map(t => taskIds.includes(t.id) ? { ...t, status: 'descartada' } : t));
                setSelectedTasks(new Set());
                setLastSelectedTaskId(null);
              }).catch(err => alert("Erro ao descartar tarefas: " + err.message));
              return;
            }
          }

          if (advancedSettings?.confirm_on_delete === false || confirm(`Tem certeza que deseja excluir as ${selectedTasks.size} tarefas selecionadas permanentemente?`)) {
            deleteMultipleTasks(taskIds).then(() => {
              setSelectedTasks(new Set());
              setLastSelectedTaskId(null);
            }).catch(err => alert("Erro ao excluir tarefas: " + err.message));
          }
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        setHistory(prev => {
          if (prev.length === 0) return prev;
          const prevTasks = prev[prev.length - 1];
          setLocalTasks(prevTasks);

          // Sync with Supabase asynchronously using Server Action
          updateTaskOrders(prevTasks.map(t => ({ id: t.id, ordem_manual: t.ordem_manual || 0 })))
            .catch(err => alert("Erro ao desfazer ordem: " + err.message));

          return prev.slice(0, -1);
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, isEventModalOpen, isBulkEditModalOpen, isImportModalOpen, selectedTasks, localTasks, advancedSettings]);

  const localTasksRef = useRef(localTasks);
  localTasksRef.current = localTasks;

  const handleEdit = useCallback((task: Task) => {
    // Inject subtasks if this is a parent task
    const subtasks = localTasksRef.current
      .filter(t => t.parent_id === task.id)
      .sort((a, b) => (a.ordem_manual || 0) - (b.ordem_manual || 0));
    setTaskToEdit({ ...task, subtasks } as any);
    setIsModalOpen(true);
  }, []);

  const handleDragStart = (e: React.DragEvent, taskId: string) => {
    if (sortBy !== 'manual') {
      e.preventDefault();
      alert("Para reordenar, mude a ordenação para 'Manual / Personalizada' nos Filtros.");
      return;
    }
    setDraggedTaskId(taskId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const isTop = e.clientY < rect.top + rect.height / 2;
    setDropTargetId(targetId);
    setDropPosition(isTop ? 'top' : 'bottom');
  };

  const handleDragLeave = () => {
    setDropTargetId(null);
  };

  const handleDrop = async (e: React.DragEvent, targetTaskId: string) => {
    e.preventDefault();
    if (!draggedTaskId || draggedTaskId === targetTaskId || sortBy !== 'manual') return;

    setIsUpdatingOrder(true);
    setDropTargetId(null);

    setHistory(prev => [...prev, [...localTasks]]);

    // Precisamos trabalhar com a lista já ordenada da mesma forma que o usuário vê (manual sort)
    const sortedLocal = [...localTasks].sort((a, b) => {
      let diff = (a.ordem_manual || 0) - (b.ordem_manual || 0);
      if (diff === 0) diff = getStatusWeight(a.status) - getStatusWeight(b.status);
      if (diff === 0) {
        const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
        diff = dateA - dateB;
      }
      return diff;
    });

    const draggedIndex = sortedLocal.findIndex(t => t.id === draggedTaskId);
    let targetIndex = sortedLocal.findIndex(t => t.id === targetTaskId);

    if (draggedIndex === -1 || targetIndex === -1) {
      setIsUpdatingOrder(false);
      return;
    }

    let tasksToMove = [sortedLocal[draggedIndex]];

    if (selectedTasks.has(draggedTaskId) && selectedTasks.size > 1) {
      tasksToMove = sortedLocal.filter(t => selectedTasks.has(t.id));
      for (let i = sortedLocal.length - 1; i >= 0; i--) {
        if (selectedTasks.has(sortedLocal[i].id)) {
          sortedLocal.splice(i, 1);
        }
      }
    } else {
      sortedLocal.splice(draggedIndex, 1);
    }

    let newTargetIndex = sortedLocal.findIndex(t => t.id === targetTaskId);
    if (newTargetIndex === -1) newTargetIndex = sortedLocal.length;
    if (dropPosition === 'bottom') newTargetIndex += 1;

    sortedLocal.splice(newTargetIndex, 0, ...tasksToMove);

    const updatedTasks = sortedLocal.map((t, index) => ({
      ...t,
      ordem_manual: index
    }));

    setLocalTasks(updatedTasks);
    setDraggedTaskId(null);

    try {
      const updates = updatedTasks.map(t => ({
        id: t.id,
        ordem_manual: t.ordem_manual
      }));
      await updateTaskOrders(updates);
    } catch (err: any) {
      console.error("Erro ao atualizar ordem:", err);
      alert("Aviso: Falha ao salvar no banco. A coluna 'ordem_manual' existe no seu Supabase? Erro original: " + err.message);
    } finally {
      setIsUpdatingOrder(false);
    }
  };

  const handleNew = () => {
    let newTask: any = { id: crypto.randomUUID(), status: 'não iniciada', prioridade: 'Baixa', categoria: 'Programar' };

    if (selectedDimensions.length === 1 && selectedDimensions[0] !== 'favoritas') {
      newTask.dimensao = selectedDimensions[0];
    }
    if (isPersonalScope) {
      newTask.is_personal = true;
    }

    setTaskToEdit(newTask);
    setIsModalOpen(true);
  };

  const isCreatingDraftRef = useRef(false);

  const handleNewDraftTask = async () => {
    if (isCreatingDraftRef.current) return;
    isCreatingDraftRef.current = true;
    const newTask: any = {
      id: crypto.randomUUID(),
      nome: 'Novo Rascunho de Tarefa',
      status: 'rascunho',
      is_favorite: true,
      prazo: new Date(Date.now() + 7 * 86400000).toISOString(),
      dimensao: selectedDimensions.length === 1 && selectedDimensions[0] !== 'favoritas' ? selectedDimensions[0] : 'Rascunho',
      is_personal: isPersonalScope
    };
    setLocalTasks(prev => (prev.some(t => t.id === newTask.id) ? prev : [newTask, ...prev]));
    try {
      await saveTask(newTask);
    } catch (e) {
      console.error("Erro ao salvar rascunho de tarefa", e);
    } finally {
      isCreatingDraftRef.current = false;
    }
  };

  const handleNewDraftEvent = async () => {
    if (isCreatingDraftRef.current) return;
    isCreatingDraftRef.current = true;
    const newEvent: Partial<AgendaEvent> = {
      id: crypto.randomUUID(),
      nome: 'Novo Rascunho de Evento',
      status: 'rascunho',
      data_inicio: new Date().toISOString(),
      dimensao: selectedDimensions.length === 1 && selectedDimensions[0] !== 'favoritas' ? selectedDimensions[0] : 'Rascunho',
      is_labdiv: !isPersonalScope
    };
    setLocalEvents(prev => (prev.some(ev => ev.id === newEvent.id) ? prev : [newEvent as AgendaEvent, ...prev]));
    try {
      await createEvent(newEvent);
    } catch (e) {
      console.error("Erro ao salvar rascunho de evento", e);
    } finally {
      isCreatingDraftRef.current = false;
    }
  };

  const handleRowClick = (e: React.MouseEvent, taskId: string) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.tagName === 'INPUT' || target.tagName === 'A' || target.textContent === 'drag_indicator') {
      return;
    }

    const isShift = e.shiftKey;
    const isCtrl = e.ctrlKey || e.metaKey;

    let newSet = new Set(selectedTasks);

    if (isShift && lastSelectedTaskId) {
      const startIdx = processedTasks.findIndex(t => t.id === lastSelectedTaskId);
      const endIdx = processedTasks.findIndex(t => t.id === taskId);

      if (startIdx !== -1 && endIdx !== -1) {
        const minIdx = Math.min(startIdx, endIdx);
        const maxIdx = Math.max(startIdx, endIdx);

        if (!isCtrl) newSet.clear();

        for (let i = minIdx; i <= maxIdx; i++) {
          newSet.add(processedTasks[i].id);
        }
      }
    } else if (isCtrl) {
      if (newSet.has(taskId)) {
        newSet.delete(taskId);
      } else {
        newSet.add(taskId);
      }
    } else {
      newSet.clear();
      newSet.add(taskId);
    }

    setSelectedTasks(newSet);
    setLastSelectedTaskId(taskId);
  };

  const toggleCheckbox = (e: React.MouseEvent | React.ChangeEvent, taskId: string) => {
    const isShift = (e.nativeEvent as any)?.shiftKey;

    let newSet = new Set(selectedTasks);

    if (isShift && lastSelectedTaskId) {
      const startIdx = processedTasks.findIndex(t => t.id === lastSelectedTaskId);
      const endIdx = processedTasks.findIndex(t => t.id === taskId);

      if (startIdx !== -1 && endIdx !== -1) {
        const minIdx = Math.min(startIdx, endIdx);
        const maxIdx = Math.max(startIdx, endIdx);

        for (let i = minIdx; i <= maxIdx; i++) {
          newSet.add(processedTasks[i].id);
        }
      }
    } else {
      if (newSet.has(taskId)) {
        newSet.delete(taskId);
      } else {
        newSet.add(taskId);
      }
    }

    setSelectedTasks(newSet);
    setLastSelectedTaskId(taskId);
  };

  const scrollToBottom = () => {
    const mainElement = document.querySelector('main');
    if (mainElement) {
      mainElement.scrollTo({ top: mainElement.scrollHeight, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    }
  };

  const scrollToTop = () => {
    const mainElement = document.querySelector('main');
    if (mainElement) {
      mainElement.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const uniqueStatuses = useMemo(() => {
    const statusCol = columns.find(c => c.key === 'status');
    const predefined = statusCol ? statusCol.options.map(o => o.value) : ['rascunho', 'não iniciada', 'em progresso', 'falta testar', 'completa', 'descartada'];
    const fromTasks = localTasks.map(t => t.status).filter(Boolean) as string[];
    const list = Array.from(new Set([...predefined, 'rascunho', ...fromTasks]));
    return sortSelectorOptionsByUsage(list, localTasks, 'status', sortSelectorsByUsage);
  }, [localTasks, columns, sortSelectorsByUsage]);

  const uniqueCategories = useMemo(() => {
    const isJoao = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e';
    const catCol = columns.find(c => c.key === 'categoria');
    let predefined = catCol ? catCol.options.map(o => o.value) : ['Programar', 'Design', 'Marketing', 'Geral'];
    if (!isJoao) predefined = ['Trabalho', 'Estudo', 'Casa', 'Geral'];

    const fromTasks = localTasks.map(t => t.categoria).filter(Boolean) as string[];
    return Array.from(new Set([...predefined, ...fromTasks]));
  }, [localTasks, columns, userId]);

  const resolveResponsavelLabel = React.useCallback((task: Task): string => {
    const members: Array<{ id: string; user_id?: string | null; full_name: string; display_name?: string | null; username?: string | null }> = activeOrgDetails?.members || [];
    const getMemberDisplayName = (m: { full_name: string; display_name?: string | null; username?: string | null; user_id?: string | null }): string => {
      if (m.user_id === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e') {
        return m.display_name || 'Stangorlini';
      }
      return m.display_name || (m.username && m.username !== 'joao' ? m.username : '') || m.full_name;
    };

    if (task.assigned_member_ids && task.assigned_member_ids.length > 0) {
      const m = members.find((mem) => task.assigned_member_ids?.includes(mem.id) || (mem.user_id && task.assigned_member_ids?.includes(mem.user_id)));
      if (m) return getMemberDisplayName(m);
    }
    const raw = (task.responsavel || '').trim();
    if (raw) {
      const lowerRaw = raw.toLowerCase();
      const matchedMember = members.find(
        (m) => m.full_name.toLowerCase() === lowerRaw ||
               (m.display_name && m.display_name.toLowerCase() === lowerRaw) ||
               (m.username && m.username.toLowerCase() === lowerRaw) ||
               (lowerRaw.length >= 3 && m.full_name.toLowerCase().startsWith(`${lowerRaw} `))
      );
      if (matchedMember) return getMemberDisplayName(matchedMember);
      if ((lowerRaw === 'joão' || lowerRaw === 'joao' || lowerRaw.includes('stangorlini')) && userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e') {
        return 'Stangorlini';
      }
      return raw;
    }
    if (task.user_id) {
      const ownerMember = members.find((m) => m.user_id === task.user_id);
      if (ownerMember) return getMemberDisplayName(ownerMember);
      if (task.user_id === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e') return 'Stangorlini';
    }
    return '';
  }, [activeOrgDetails?.members, userId]);

  const uniqueUsers = useMemo(() => {
    const isJoao = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e';
    const userCol = columns.find(c => c.key === 'responsavel');
    let predefined = userCol ? userCol.options.map(o => ((o.value === 'João' || o.value === 'João Paulo Stangorlini') && isJoao ? 'Stangorlini' : o.value)) : ['Stangorlini', 'Andy', 'Leo', 'Dani', 'Lorenzo', 'Nacky'];
    if (!isJoao) predefined = ['Você'];

    const fromTasks = localTasks.map(t => resolveResponsavelLabel(t)).filter(Boolean);
    return Array.from(new Set([...predefined, ...fromTasks])).sort();
  }, [localTasks, columns, userId, resolveResponsavelLabel]);

  const mergedDimensions = useMemo(() => {
    const isJoao = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e';
    const colOpts = isJoao
      ? extractDimensionOptionsFromColumns(columns)
      : ['Pessoal', 'Trabalho', 'Estudos', 'Saúde'];
    const fallbackOpts = colOpts.length > 0 ? colOpts : ['Pessoal', 'Trabalho', 'Estudos', 'Saúde'];
    return mergeDimensionsWithOrganizations(fallbackOpts, organizations);
  }, [columns, organizations, userId]);

  const mergedDimensionByKey = useMemo(() => {
    const map = new Map<string, MergedDimensionOption>();
    for (const item of mergedDimensions) {
      map.set(item.label.trim().toLowerCase(), item);
    }
    return map;
  }, [mergedDimensions]);

  const uniqueDimensions = useMemo(() => {
    const isJoao = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e';
    const predefined = mergedDimensions.map(d => d.label);

    const fromTasks = localTasks.map(t => t.dimensao).filter(Boolean) as string[];
    const fromEvents = localEvents.map(e => e.dimensao).filter(Boolean) as string[];
    let dims = Array.from(new Set([...predefined, ...fromTasks, ...fromEvents]));

    // Remove "favoritas" que estava repetido com visibilidade
    dims = dims.filter(d => d !== 'favoritas');

    if (isPersonalScope && isJoao) {
      dims = dims.filter(d => !['HUB', 'cin', 'stangorlini.web', 'tatuagens'].includes(d));
    }

    return sortSelectorOptionsByUsage(dims.sort(), localTasks, 'dimensao', sortSelectorsByUsage);
  }, [localTasks, localEvents, mergedDimensions, isPersonalScope, userId, sortSelectorsByUsage]);

  const getTaskProjectHref = useCallback(
    (task: Task): string | null => {
      if (!task.project_id) return null;
      if (task.organization_id) {
        const org = organizations.find((o) => o.id === task.organization_id);
        if (org?.slug) {
          return `/labdiv?org=${encodeURIComponent(org.slug)}&projectId=${encodeURIComponent(task.project_id)}`;
        }
      }
      return `/studio?projectId=${encodeURIComponent(task.project_id)}`;
    },
    [organizations]
  );

  const toggleFilter = (list: string[], setList: (l: string[]) => void, value: string) => {
    if (list.includes(value)) {
      setList(list.filter(item => item !== value));
    } else {
      setList([...list, value]);
    }
  };

  const toggleCustomFilter = (key: string, value: string) => {
    setCustomFilters(prev => {
      const current = prev[key] || [];
      const updated = current.includes(value) ? current.filter(v => v !== value) : [...current, value];
      return { ...prev, [key]: updated };
    });
  };
  // Active filter pills for compact view
  const activeFilterPills = useMemo(() => {
    const pills: { key: string; label: string; onRemove: () => void }[] = [];
    if (showFavoritesOnly) {
      pills.push({
        key: 'fav',
        label: '★ Favoritas',
        onRemove: () => setShowFavoritesOnly(false),
      });
    }
    if (showDraftsOnly) {
      pills.push({
        key: 'draft',
        label: '📝 Rascunhos',
        onRemove: () => setShowDraftsOnly(false),
      });
    }
    selectedStatuses.forEach((s) => {
      pills.push({
        key: `status_${s}`,
        label: `Status: ${s}`,
        onRemove: () => setSelectedStatuses((prev) => prev.filter((x) => x !== s)),
      });
    });
    selectedCategories.forEach((c) => {
      pills.push({
        key: `cat_${c}`,
        label: `Cat: ${c}`,
        onRemove: () => setSelectedCategories((prev) => prev.filter((x) => x !== c)),
      });
    });
    selectedDimensions.forEach((d) => {
      pills.push({
        key: `dim_${d}`,
        label: `Dim: ${d}`,
        onRemove: () => setSelectedDimensions((prev) => prev.filter((x) => x !== d)),
      });
    });
    selectedUsers.forEach((u) => {
      pills.push({
        key: `user_${u}`,
        label: `@${u}`,
        onRemove: () => setSelectedUsers((prev) => prev.filter((x) => x !== u)),
      });
    });
    Object.entries(customFilters).forEach(([colKey, vals]) => {
      if (Array.isArray(vals)) {
        vals.forEach((v) => {
          const colName = columns.find((c) => c.key === colKey)?.name || colKey;
          pills.push({
            key: `custom_${colKey}_${v}`,
            label: `${colName}: ${v}`,
            onRemove: () =>
              setCustomFilters((prev) => ({
                ...prev,
                [colKey]: (prev[colKey] || []).filter((x) => x !== v),
              })),
          });
        });
      }
    });
    return pills;
  }, [
    showFavoritesOnly,
    showDraftsOnly,
    selectedStatuses,
    selectedCategories,
    selectedDimensions,
    selectedUsers,
    customFilters,
    columns,
  ]);

  const clearAllQuickFilters = useCallback(() => {
    setShowFavoritesOnly(false);
    setShowDraftsOnly(false);
    setSelectedStatuses([]);
    setSelectedCategories([]);
    setSelectedDimensions([]);
    setSelectedUsers([]);
    setCustomFilters({});
    setLocalSearchTerm('');
  }, []);

  // Process Events: Filter
  const processedEvents = (() => {
    let evts = [...localEvents];

    const isLabdivDim = (d?: string | null) => {
      const v = (d || '').trim().toLowerCase();
      return v === 'hub' || v === 'labdiv';
    };

    if (activeScope === 'individual') {
      evts = evts.filter(e => !e.is_labdiv && !isLabdivDim(e.dimensao));
    } else if (activeScope === 'organization') {
      const currentOrg = organizations.find(o => o.id === activeOrgId) || organizations[0];
      const isLabdivActive = !currentOrg || currentOrg.id === '1ab41410-0000-4000-8000-000000000001' ||
        currentOrg.slug?.toLowerCase().includes('labdiv') || currentOrg.name?.toLowerCase().includes('labdiv');

      evts = evts.filter(e => {
        if (isLabdivActive && (e.is_labdiv || isLabdivDim(e.dimensao))) return true;
        if ((e as any).organization_id && (e as any).organization_id === currentOrg?.id) return true;
        if (currentOrg?.name && (e.dimensao || '').trim().toLowerCase() === currentOrg.name.trim().toLowerCase()) return true;
        return false;
      });

      if (orgMeetings && orgMeetings.length > 0) {
        const meetingEvents: AgendaEvent[] = orgMeetings.map(m => ({
          id: m.id,
          user_id: userId || '',
          nome: `🏛️ [Reunião] ${m.title}`,
          descricao: m.description || `Reunião da organização ${currentOrg?.name || ''}${m.meet_url ? ` | Link: ${m.meet_url}` : ''}`,
          status: 'confirmado',
          data_inicio: m.scheduled_at ? m.scheduled_at.split('T')[0] : null,
          data_fim: m.scheduled_at ? m.scheduled_at.split('T')[0] : null,
          horarios_semanais: null,
          frequencia: 'Pontual',
          categoria: 'Reunião',
          dimensao: currentOrg?.name || 'HUB',
          created_at: m.created_at || new Date().toISOString(),
          is_labdiv: isLabdivActive,
        }));
        evts = [...evts, ...meetingEvents];
      }
    } else if (activeScope === 'all') {
      if (orgMeetings && orgMeetings.length > 0) {
        const meetingEvents: AgendaEvent[] = orgMeetings.map(m => ({
          id: m.id,
          user_id: userId || '',
          nome: `🏛️ [Reunião] ${m.title}`,
          descricao: m.description || `Reunião institucional${m.meet_url ? ` | Link: ${m.meet_url}` : ''}`,
          status: 'confirmado',
          data_inicio: m.scheduled_at ? m.scheduled_at.split('T')[0] : null,
          data_fim: m.scheduled_at ? m.scheduled_at.split('T')[0] : null,
          horarios_semanais: null,
          frequencia: 'Pontual',
          categoria: 'Reunião',
          dimensao: 'HUB',
          created_at: m.created_at || new Date().toISOString(),
          is_labdiv: true,
        }));
        evts = [...evts, ...meetingEvents];
      }
    }
    if (showDraftsOnly) {
      evts = evts.filter(e => e.status === 'rascunho');
    }
    if (selectedStatuses.length > 0) {
      evts = evts.filter(e => selectedStatuses.includes(e.status || 'confirmado'));
    }
    if (isDailyFollowup && displayMode !== 'tarefas') {
      const todayStr = new Date().toISOString().split('T')[0];
      const todayName = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][new Date().getDay()];
      evts = evts.filter(e => {
        if (e.data_inicio && e.data_inicio.startsWith(todayStr)) return true;
        if (e.horarios_semanais && (e.horarios_semanais as any)[todayName]) {
          const evtStart = e.data_inicio ? new Date(e.data_inicio) : null;
          const evtEnd = e.data_fim ? new Date(e.data_fim) : null;
          const cellTime = new Date().getTime();
          const isAfterStart = !evtStart || cellTime >= evtStart.getTime();
          const isBeforeEnd = !evtEnd || cellTime <= evtEnd.getTime();
          if (isAfterStart && isBeforeEnd) return true;
        }
        return false;
      });
    }
    return evts;
  })();

  // Process Tasks: Filter and Sort
  const processedData = (() => {
    // 0. Sanitização de auto-referência e detecção de ciclos na árvore de tarefas
    const taskMap = new Map<string, Task>();
    localTasks.forEach(t => taskMap.set(t.id, t));

    const sanitizeParent = (t: Task): Task => {
      if (!t.parent_id) return t;
      if (t.parent_id === t.id) {
        return { ...t, parent_id: null };
      }
      const visited = new Set<string>([t.id]);
      let currId: string | null = t.parent_id;
      while (currId) {
        if (visited.has(currId)) {
          // Ciclo detectado -> promove à raiz para evitar sumiço
          return { ...t, parent_id: null };
        }
        visited.add(currId);
        const parent = taskMap.get(currId);
        if (!parent) {
          // Pai não existe no mapa local (órfã) -> promove à raiz
          return { ...t, parent_id: null };
        }
        currId = parent.parent_id || null;
      }
      return t;
    };

    let tasks = localTasks.map(sanitizeParent);

    const isOrgTask = (t: Task) => {
      if (t.is_personal === true) return false;
      if (t.organization_id) return true;
      const dim = (t.dimensao || '').trim().toLowerCase();
      if (dim === 'hub' || dim === 'labdiv') return true;
      if (organizations.some(o => (o.name && o.name.trim().toLowerCase() === dim) || (o.slug && o.slug.trim().toLowerCase() === dim))) {
        return true;
      }
      return false;
    };

    if (activeScope === 'individual') {
      tasks = tasks.filter(t => !isOrgTask(t));
    } else if (activeScope === 'organization') {
      const currentOrg = organizations.find(o => o.id === activeOrgId) || organizations[0];
      if (!currentOrg) {
        tasks = [];
      } else {
        const currentOrgId = currentOrg.id;
        const currentOrgName = (currentOrg.name || '').trim().toLowerCase();
        const currentOrgSlug = ((currentOrg as any).slug || '').trim().toLowerCase();
        const isLabdivActive = currentOrgId === '1ab41410-0000-4000-8000-000000000001' || currentOrgSlug.includes('labdiv') || currentOrgName.includes('labdiv');

        tasks = tasks.filter(t => {
          if (t.is_personal === true) return false;
          if (t.organization_id && t.organization_id === currentOrgId) return true;
          const dim = (t.dimensao || '').trim().toLowerCase();
          if (isLabdivActive && (dim === 'hub' || dim === 'labdiv')) return true;
          if (currentOrg.name && dim === currentOrgName) return true;
          return false;
        });
      }
    }

    if (onlyMyTasks && userId) {
      tasks = tasks.filter(t => t.user_id === userId || (t.responsavel && t.responsavel.toLowerCase().includes('stangorlini')));
    }

    if (isDailyFollowup && displayMode !== 'eventos') {
      const today = new Date().toISOString().split('T')[0];
      tasks = tasks.filter(t => {
        if (!t.prazo) return false; // Se não tem prazo, não tem como saber se é pra hoje ou atrasada (esconde no modo foco)
        const taskDate = t.prazo.split('T')[0];
        const isToday = taskDate === today;
        const isPast = taskDate < today;
        const completionStatuses = advancedSettings?.completion_statuses || ['completa', 'descartada'];
        const isPending = !completionStatuses.includes(t.status || '');

        return isToday || (isPast && isPending);
      });
    }

    // 1. Filter Search
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase();
      tasks = tasks.filter(t =>
        t.parent_id || (t.nome && t.nome.toLowerCase().includes(term)) ||
        (t.descricao && t.descricao.toLowerCase().includes(term))
      );
    }
    // 2. Filter Statuses
    if (selectedStatuses.length > 0) {
      tasks = tasks.filter(t => t.parent_id || (t.status && selectedStatuses.includes(t.status)));
    }
    // 2.5 Filter Favorites
    if (showFavoritesOnly) {
      tasks = tasks.filter(t => t.parent_id || t.is_favorite);
    }
    // 2.6 Filter Drafts
    if (showDraftsOnly) {
      tasks = tasks.filter(t => t.parent_id || t.status === 'rascunho');
    }
    // 3. Filter Categories
    if (selectedCategories.length > 0) {
      tasks = tasks.filter(t => t.parent_id || (t.categoria && selectedCategories.includes(t.categoria)));
    }
    // 4. Filter Users
    if (selectedUsers.length > 0) {
      tasks = tasks.filter(t => {
        if (t.parent_id) return true;
        const resolved = resolveResponsavelLabel(t);
        return (resolved && selectedUsers.includes(resolved)) || (t.responsavel && selectedUsers.includes(t.responsavel));
      });
    }
    // 5. Filter Dimensions
    if (selectedDimensions.length > 0) {
      if (selectedDimensions.includes('favoritas')) {
        tasks = tasks.filter(t =>
          t.parent_id || (t.is_favorite && selectedDimensions.includes('favoritas')) ||
          (t.dimensao && selectedDimensions.includes(t.dimensao))
        );
      } else {
        tasks = tasks.filter(t => t.parent_id || (t.dimensao && selectedDimensions.includes(t.dimensao)));
      }
    }

    // Keep only children/descendants whose root parent survived the filtering (up to 5 levels)
    const taskByIdForFilter = new Map(tasks.map(t => [t.id, t]));
    const hasSurvivingRoot = (task: Task): boolean => {
      const visited = new Set<string>();
      let curr: Task | undefined = task;
      while (curr) {
        if (!curr.parent_id) return true;
        if (visited.has(curr.id)) return true;
        visited.add(curr.id);
        curr = taskByIdForFilter.get(curr.parent_id);
      }
      return false;
    };
    tasks = tasks.filter(hasSurvivingRoot);

    const getColIndex = (key: string, val: string | null | undefined) => {
      const col = columns.find(c => c.key === key);
      if (!col || !col.options) return 9999;
      const idx = col.options.findIndex(opt => opt.value === (val || ''));
      return idx === -1 ? 9999 : idx;
    };

    // 5. Sort
    tasks.sort((a, b) => {
      if (advancedSettings?.pin_favorites_to_top) {
        if (a.is_favorite !== b.is_favorite) return a.is_favorite ? -1 : 1;
      }
      let primaryDiff = 0;

      switch (sortBy) {
        case 'status':
          primaryDiff = getColIndex('status', a.status) - getColIndex('status', b.status);
          break;
        case 'status_inv':
          primaryDiff = getColIndex('status', b.status) - getColIndex('status', a.status);
          break;
        case 'prazo':
          const pA = a.prazo ? new Date(a.prazo).getTime() : Infinity;
          const pB = b.prazo ? new Date(b.prazo).getTime() : Infinity;
          primaryDiff = pA - pB;
          break;
        case 'categoria':
          primaryDiff = getColIndex('categoria', a.categoria) - getColIndex('categoria', b.categoria);
          if (primaryDiff === 0) {
            primaryDiff = (a.categoria || '').localeCompare(b.categoria || '');
          }
          break;
        case 'prioridade_desc':
          primaryDiff = getColIndex('prioridade', a.prioridade) - getColIndex('prioridade', b.prioridade);
          break;
        case 'prioridade_asc':
          primaryDiff = getColIndex('prioridade', b.prioridade) - getColIndex('prioridade', a.prioridade);
          break;
        case 'manual':
          primaryDiff = (a.ordem_manual || 0) - (b.ordem_manual || 0);
          if (primaryDiff === 0) {
            primaryDiff = getColIndex('status', a.status) - getColIndex('status', b.status);
          }
          break;
        default:
          if (sortBy.startsWith('custom_')) {
            const colKey = sortBy.replace('custom_', '');
            const col = columns.find(c => c.key === colKey);
            const vA = (a as any)[colKey] ?? (a.custom_fields as any)?.[colKey] ?? '';
            const vB = (b as any)[colKey] ?? (b.custom_fields as any)?.[colKey] ?? '';
            if (col && col.options && col.options.length > 0) {
              const idxA = col.options.findIndex(opt => opt.value === vA);
              const idxB = col.options.findIndex(opt => opt.value === vB);
              const finalIdxA = idxA === -1 ? 9999 : idxA;
              const finalIdxB = idxB === -1 ? 9999 : idxB;
              primaryDiff = finalIdxA - finalIdxB;
            } else {
              primaryDiff = vA.localeCompare(vB);
            }
          }
          break;
      }

      if (primaryDiff !== 0) return primaryDiff;

      // Secundário: created_at DESC (mais novas no topo, mais antigas no fundo)
      const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
      const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
      return dateB - dateA;
    });

    const interleaved: Task[] = [];
    const parentTasks = tasks.filter(t => !t.parent_id);

    // Group children by parent
    const childTasksByParent: Record<string, Task[]> = {};
    for (const t of tasks) {
      if (t.parent_id) {
        if (!childTasksByParent[t.parent_id]) childTasksByParent[t.parent_id] = [];
        childTasksByParent[t.parent_id].push(t);
      }
    }

    for (const parent of parentTasks) {
      interleaved.push(parent);
      if (!collapsedTasks.has(parent.id) && childTasksByParent[parent.id]) {
        interleaved.push(...[...childTasksByParent[parent.id]].sort((a, b) => (a.ordem_manual || 0) - (b.ordem_manual || 0)));
      }
    }

    return {
      processedTasks: interleaved,
      sortedRootTasks: parentTasks,
      filteredTasksList: tasks,
    };
  })();

  const processedTasks = processedData.processedTasks;
  const sortedRootTasks = processedData.sortedRootTasks;
  const filteredTasksList = processedData.filteredTasksList;

  const { taskTreeRoots, taskTreeNodeMap } = useMemo(() => {
    const roots = buildTaskTree(filteredTasksList, sortedRootTasks);
    const map = new Map<string, TaskTreeNodeData>();
    const walk = (nodes: TaskTreeNodeData[]) => {
      for (const n of nodes) {
        map.set(n.task.id, n);
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(roots);
    return { taskTreeRoots: roots, taskTreeNodeMap: map };
  }, [filteredTasksList, sortedRootTasks]);

  const taskTreeNodeMapRef = useRef(taskTreeNodeMap);
  taskTreeNodeMapRef.current = taskTreeNodeMap;
  const accordionRef = useRef(accordion);
  accordionRef.current = accordion;
  const advancedSettingsRef = useRef(advancedSettings);
  advancedSettingsRef.current = advancedSettings;
  const enableMultilevelRef = useRef(enableMultilevel);
  enableMultilevelRef.current = enableMultilevel;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const handleTreeToggleComplete = useCallback(async (task: Task, completed: boolean) => {
    const prevTasks = localTasksRef.current;
    const primary = (advancedSettingsRef.current?.completion_statuses?.[0] || 'completa') as string;
    const nextStatus = completed ? primary : 'não iniciada';
    const nextConcluidaEm = completed ? new Date().toISOString() : null;

    setLocalTasks((curr) =>
      curr.map((t) =>
        t.id === task.id
          ? { ...t, status: nextStatus, concluida_em: nextConcluidaEm }
          : t,
      ),
    );

    try {
      await saveTask({ ...task, status: nextStatus, concluida_em: nextConcluidaEm });
    } catch (err) {
      setLocalTasks(prevTasks);
      alert('Erro ao atualizar subtarefa: ' + String(err));
    }
  }, []);

  const handleTreeReorderSiblings = useCallback(async (
    siblings: Task[],
    sourceId: string,
    targetIdOrDirection: string | 'up' | 'down',
  ) => {
    const updates = reorderSiblings(siblings, sourceId, targetIdOrDirection);
    if (updates.length === 0) return;

    const orderMap = new Map(updates.map((u) => [u.id, u.ordem_manual]));
    const prevTasks = localTasksRef.current;
    setLocalTasks((curr) =>
      curr.map((t) =>
        orderMap.has(t.id) ? { ...t, ordem_manual: orderMap.get(t.id)! } : t,
      ),
    );

    try {
      await updateTaskOrders(updates);
    } catch (err) {
      setLocalTasks(prevTasks);
      alert('Erro ao reordenar subtarefas: ' + String(err));
    }
  }, []);

  const handleTreeCreateChild = useCallback(async (parentTask: Task, title: string) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    const parentNode = taskTreeNodeMapRef.current.get(parentTask.id);
    const parentDepth = parentNode?.depth ?? 1;
    if (!canAddChildAtDepth(parentDepth, enableMultilevelRef.current)) {
      alert('Limite máximo de profundidade de subtarefas atingido.');
      return;
    }

    const currentTasks = localTasksRef.current;
    const taskById = new Map(currentTasks.map((t) => [t.id, t]));
    const ancestorIdsReversed: string[] = [];
    let currParentId = parentTask.parent_id ?? null;
    const visited = new Set<string>([parentTask.id]);
    let rootId = parentTask.id;

    while (currParentId && !visited.has(currParentId)) {
      visited.add(currParentId);
      ancestorIdsReversed.push(currParentId);
      rootId = currParentId;
      const ancestor = taskById.get(currParentId);
      currParentId = ancestor?.parent_id ?? null;
    }
    const ancestorIds = ancestorIdsReversed.reverse();

    const existingChildren = currentTasks.filter((t) => t.parent_id === parentTask.id);
    const maxOrder = existingChildren.reduce(
      (max, t) => Math.max(max, t.ordem_manual ?? 0),
      -1,
    );

    const inheritAttrs = advancedSettingsRef.current?.inherit_parent_attributes !== false;
    const newSubtask: Task = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      nome: cleanTitle,
      status: 'rascunho',
      prioridade: inheritAttrs ? parentTask.prioridade || 'Baixa' : 'Baixa',
      categoria: inheritAttrs ? parentTask.categoria || 'Programar' : 'Programar',
      responsavel: inheritAttrs ? parentTask.responsavel || null : null,
      inicio: null,
      prazo: inheritAttrs ? parentTask.prazo || null : null,
      descricao: null,
      frequencia: null,
      dimensao: inheritAttrs ? parentTask.dimensao || null : null,
      concluida_em: null,
      user_id: userIdRef.current || parentTask.user_id,
      ordem_manual: maxOrder + 1,
      is_favorite: false,
      parent_id: parentTask.id,
      project_id: parentTask.project_id ?? null,
      organization_id: parentTask.organization_id ?? null,
      is_personal: parentTask.is_personal ?? undefined,
    };

    const prevTasks = currentTasks;
    setLocalTasks((prev) => [...prev, newSubtask]);

    const acc = accordionRef.current;
    if (
      acc.activeRootMenu?.taskId !== rootId ||
      acc.activeRootMenu?.menu !== 'subtasks'
    ) {
      acc.toggleRootMenu(rootId, 'subtasks');
    }
    acc.expandForNewChild(parentTask.id, parentDepth, ancestorIds);

    try {
      await saveTask(newSubtask);
    } catch (err) {
      setLocalTasks(prevTasks);
      const rawMsg = err instanceof Error ? err.message : String(err);
      const lower = rawMsg.toLowerCase();
      if (lower.includes('profundidade') || lower.includes('níve') || lower.includes('depth') || lower.includes('5')) {
        alert('Limite máximo de 5 níveis de subtarefas atingido.');
      } else if (lower.includes('ciclo') || lower.includes('circular') || lower.includes('cycle')) {
        alert('Operação bloqueada: referência circular detectada.');
      } else {
        alert('Erro ao criar subtarefa: ' + rawMsg);
      }
    }
  }, []);

  const handleTreeCreateSibling = useCallback(async (
    parentId: string | null,
    title: string,
  ) => {
    if (!parentId) return;
    const parentTask = localTasksRef.current.find((t) => t.id === parentId);
    if (!parentTask) return;
    await handleTreeCreateChild(parentTask, title);
  }, [handleTreeCreateChild]);

  const handleTreeRequestDelete = useCallback((node: TaskTreeNodeData) => {
    const descendantCount = countTaskDescendants(node, node.task.id);
    setDeleteCascadeTarget({ task: node.task, descendantCount });
  }, []);

  const handleConfirmCascadeDelete = async () => {
    if (!deleteCascadeTarget || isDeletingCascade) return;
    const targetId = deleteCascadeTarget.task.id;
    setIsDeletingCascade(true);

    const idsToRemove = new Set<string>([targetId]);
    let added = true;
    while (added) {
      added = false;
      for (const t of localTasks) {
        if (t.parent_id && idsToRemove.has(t.parent_id) && !idsToRemove.has(t.id)) {
          idsToRemove.add(t.id);
          added = true;
        }
      }
    }

    try {
      await deleteTask(targetId);
      setLocalTasks((prev) => prev.filter((t) => !idsToRemove.has(t.id)));
      setDeleteCascadeTarget(null);
    } catch (err) {
      alert('Erro ao excluir tarefa: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsDeletingCascade(false);
    }
  };

  const renderSubtasksDrawer = (rootTask: Task) => {
    if (!enableSubtasks) return null;
    const isSubtasksActive =
      accordion.activeRootMenu?.taskId === rootTask.id &&
      accordion.activeRootMenu?.menu === 'subtasks';
    if (!isSubtasksActive) return null;

    const rootNode = taskTreeNodeMap.get(rootTask.id);
    const childrenNodes = rootNode?.children ?? [];
    const childSiblings = childrenNodes.map((c) => c.task);

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="ml-4 sm:ml-6 border-l-2 border-l-[#FFCC00]/70 pl-3 py-2 space-y-2"
      >
        {childrenNodes.map((childNode, index) => (
          <TaskTreeNode
            key={childNode.task.id}
            node={childNode}
            siblings={childSiblings}
            isFirstSibling={index === 0}
            isLastSibling={index === childrenNodes.length - 1}
            accordion={accordion}
            enableMultilevel={enableMultilevel}
            subtaskProgressMode={subtaskProgressMode}
            completionStatuses={advancedSettings?.completion_statuses}
            isSubtasksActive={isSubtasksActive}
            onToggleComplete={handleTreeToggleComplete}
            onEditTask={handleEdit}
            onRequestDelete={handleTreeRequestDelete}
            onReorderSiblings={handleTreeReorderSiblings}
            onCreateChild={handleTreeCreateChild}
            onCreateSibling={handleTreeCreateSibling}
            isPrivacyMasked={isPrivacyMasked}
          />
        ))}

        {inlineSubtaskParentId === rootTask.id ? (
          <div className="flex items-center gap-2 bg-app/70 border border-[#FFCC00]/40 rounded-lg px-3 py-1.5">
            <span className="material-symbols-outlined text-[16px] text-[#FFCC00]">
              subdirectory_arrow_right
            </span>
            <input
              ref={inlineSubtaskInputRef}
              type="text"
              autoFocus
              value={inlineSubtaskTitle}
              onChange={(e) => setInlineSubtaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.nativeEvent.isComposing) return;
                  if (!isSubtasksActive) return;
                  const target = e.target as HTMLElement | null;
                  if (
                    target &&
                    target !== inlineSubtaskInputRef.current &&
                    (target.tagName === 'INPUT' ||
                      target.tagName === 'TEXTAREA' ||
                      target.isContentEditable)
                  ) {
                    return;
                  }
                  e.preventDefault();
                  e.stopPropagation();
                  void handleCreateInlineSubtask(rootTask);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setInlineSubtaskParentId(null);
                  setInlineSubtaskTitle('');
                }
              }}
              placeholder="Nova subtarefa (rascunho)... Enter salva e empilha, Esc cancela"
              className="flex-1 bg-transparent text-xs text-fg placeholder:text-fg-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCreateInlineSubtask(rootTask)}
              aria-label="Salvar subtarefa"
              title="Adicionar subtarefa"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-secondary)] text-[var(--on-accent-secondary)] font-black hover:brightness-110 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setInlineSubtaskParentId(null);
                setInlineSubtaskTitle('');
              }}
              className="text-[11px] text-fg-muted hover:text-fg px-1 cursor-pointer"
            >
              Esc
            </button>
          </div>
        ) : (
          childrenNodes.length === 0 && (
            <button
              type="button"
              onClick={() => openInlineSubtaskInput(rootTask.id)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-fg-muted hover:text-[#FFCC00] px-2 py-1 rounded-md hover:bg-surface-hover transition-colors cursor-pointer"
              title="Adicionar subtarefa rápida (rascunho)"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Adicionar subtarefa</span>
            </button>
          )
        )}
      </div>
    );
  };

  const hasAnyPrazo = processedTasks.some(t => t.prazo);

  return (
    <div className="w-full flex flex-col relative">

      {/* Aviso de Criptografia & Privacidade de Tarefas (padrão Cofre/Cuidados) */}
      {displayMode !== 'eventos' && (
        <div
          role="status"
          className="mb-3 rounded-2xl border-2 border-emerald-500/45 bg-emerald-500/10 dark:bg-emerald-500/15 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-sm"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-xl bg-emerald-600 dark:bg-emerald-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0 shadow-sm">
              <span className="material-symbols-outlined text-[18px]">verified_user</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                  Tarefas Protegidas com Criptografia Privada
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600/15 text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-200 border border-emerald-600/30 dark:border-emerald-400/30">
                  AES-256-GCM
                </span>
              </div>
              <p className="text-[11px] text-emerald-950/90 dark:text-emerald-100/90 mt-0.5 leading-snug">
                Títulos e descrições de tarefas e subtarefas são cifrados no servidor antes da gravação no banco.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleStartPrivacyMasked}
              aria-pressed={startPrivacyMasked}
              title="Quando ativo, as tarefas iniciam sempre ocultas ao abrir a página"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                startPrivacyMasked
                  ? 'bg-emerald-600/20 text-emerald-900 dark:text-emerald-200 border-emerald-500/50'
                  : 'bg-surface/80 text-fg-muted hover:text-fg border-border-subtle'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]">
                {startPrivacyMasked ? 'lock' : 'lock_open'}
              </span>
              <span>Iniciar fechado</span>
            </button>
            <button
              type="button"
              onClick={togglePrivacyMask}
              aria-pressed={isPrivacyMasked}
              title={isPrivacyMasked ? 'Revelar títulos e descrições das tarefas' : 'Ocultar títulos e descrições das tarefas (Olho de Privacidade)'}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                isPrivacyMasked
                  ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/50'
                  : 'bg-surface/80 text-fg-secondary hover:text-fg border-border-subtle'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">
                {isPrivacyMasked ? 'visibility_off' : 'visibility'}
              </span>
              <span>{isPrivacyMasked ? 'Privado' : 'Ocultar'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================
          BARRA DE COMANDO UNIFICADA (Unified Command Toolbar)
          Substitui as 4 camadas horizontais anteriores por uma
          única faixa elegante de alta densidade (~48px)
          ======================================================== */}
      <div className="w-full flex flex-col gap-2.5 mb-4 shrink-0">
        <div className="org-card w-full bg-surface border border-border-subtle rounded-2xl p-2 md:p-2.5 shadow-lg flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">

          {/* Lado Esquerdo: Escopo + Seletor de Modos (Tarefas / Eventos / Ambos) integrado (Frente 2.7.3) */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <span className="text-[10px] font-black text-fg-muted uppercase tracking-wider mr-1 hidden sm:inline">Escopo:</span>
            <div className="inline-flex p-1 bg-app rounded-xl border border-border-subtle">
              {organizations && organizations.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveScope('all');
                    if (viewMode === 'org_management') setViewMode('list');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${activeScope === 'all'
                      ? 'bg-gradient-brand text-[var(--on-accent-primary)] shadow-sm font-black'
                      : 'text-neutral-400 hover:text-white hover:bg-white/5'
                    }`}
                  title="Ver tarefas e eventos individuais e organizacionais juntos"
                >
                  <span className="material-symbols-outlined text-[15px]">public</span>
                  Tudo
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveScope('individual');
                  if (viewMode === 'org_management') setViewMode('list');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${activeScope === 'individual'
                    ? 'bg-accent-primary text-on-accent-primary shadow-sm font-black'
                    : 'text-fg-secondary hover:text-fg hover:bg-surface-hover'
                  }`}
              >
                <span className="material-symbols-outlined text-[15px]">person</span>
                Individual
              </button>

              {organizations && organizations.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setActiveScope('organization')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${activeScope === 'organization'
                      ? 'bg-surface text-fg border border-border-strong shadow-sm'
                      : 'text-neutral-400 hover:text-white hover:bg-white/5'
                    }`}
                >
                  <span className="material-symbols-outlined text-[15px]">domain</span>
                  <span>Organizações</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsJoinModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold text-teal-300 hover:bg-teal-500/10 transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Entrar com Código ou Criar Organização"
                >
                  <span className="material-symbols-outlined text-[15px]">domain_add</span>
                  <span>🏛️ + Entrar ou Criar Org</span>
                </button>
              )}
            </div>

            {/* Seletor Tarefas / Eventos / Ambos integrado na toolbar (Frente 2.7.3) */}
            <div className="inline-flex p-1 bg-app rounded-xl border border-border-subtle" data-tour="workspace-mode-switcher">
              <button
                type="button"
                onClick={() => setDisplayMode('tarefas')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${displayMode === 'tarefas'
                    ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)] shadow-sm'
                    : 'text-fg-secondary hover:text-fg hover:bg-white/5'
                  }`}
                title="Visualizar apenas Tarefas"
              >
                <span className="material-symbols-outlined text-[14px]">task_alt</span>
                <span className="hidden sm:inline">Tarefas</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('eventos')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${displayMode === 'eventos'
                    ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)] shadow-sm'
                    : 'text-fg-secondary hover:text-fg hover:bg-white/5'
                  }`}
                title="Visualizar apenas Eventos"
              >
                <span className="material-symbols-outlined text-[14px]">event</span>
                <span className="hidden sm:inline">Eventos</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('ambos')}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${displayMode === 'ambos'
                    ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)] shadow-sm'
                    : 'text-fg-secondary hover:text-fg hover:bg-white/5'
                  }`}
                title="Visualizar Tarefas e Eventos integrados"
              >
                <span className="material-symbols-outlined text-[14px]">category</span>
                <span className="hidden sm:inline">Ambos</span>
              </button>
            </div>

            {/* Seletor em pílulas se tiver mais de uma organização (zero <select> nativo) */}
            {activeScope === 'organization' && organizations.length > 1 && (
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-app rounded-xl border border-border-subtle">
                {organizations.map((org) => {
                  const isActiveOrg = (activeOrgId || organizations[0]?.id) === org.id;
                  return (
                    <button
                      key={org.id}
                      type="button"
                      onClick={() => setActiveOrgId(org.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        isActiveOrg
                          ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)] shadow-xs'
                          : 'text-fg-secondary hover:text-fg hover:bg-surface-hover'
                      }`}
                    >
                      {org.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Ações rápidas de organização (Entrar / Criar) */}
            <div className="flex items-center gap-1 ml-1">
              <button
                type="button"
                onClick={() => setIsJoinModalOpen(true)}
                className="p-1.5 text-neutral-400 hover:text-white hover:bg-white/5 rounded-lg border border-transparent hover:border-border-subtle transition-colors cursor-pointer"
                title="Entrar com Código de Convite"
              >
                <span className="material-symbols-outlined text-[16px]">key</span>
              </button>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="p-1.5 text-neutral-400 hover:text-white hover:bg-white/5 rounded-lg border border-transparent hover:border-border-subtle transition-colors cursor-pointer"
                title="Criar Nova Organização"
              >
                <span className="material-symbols-outlined text-[16px]">add_business</span>
              </button>
            </div>
          </div>

          {/* Centro: Modos de Visualização (Lista | Semanal | Mensal | Equipe) */}
          <div className="flex items-center justify-center gap-1 bg-app p-1 rounded-xl border border-border-subtle shrink-0 self-center lg:self-auto">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${viewMode === 'list'
                  ? 'bg-accent-primary text-on-accent-primary shadow-sm font-black'
                  : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
            >
              <span className="material-symbols-outlined text-[16px]">format_list_bulleted</span>
              <span>Lista</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('weekly')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${viewMode === 'weekly'
                  ? 'bg-accent-primary text-on-accent-primary shadow-sm font-black'
                  : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
            >
              <span className="material-symbols-outlined text-[16px]">view_week</span>
              <span>Semanal</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode('monthly')}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${viewMode === 'monthly'
                  ? 'bg-accent-primary text-on-accent-primary shadow-sm font-black'
                  : 'text-neutral-400 hover:text-white hover:bg-white/5'
                }`}
            >
              <span className="material-symbols-outlined text-[16px]">calendar_month</span>
              <span>Mensal</span>
            </button>
          </div>

          {/* Lado Direito: Ações (Filtros, Colunas, Foco, Criação, Contadores) */}
          <div className="flex items-center gap-2 justify-end min-w-0 flex-wrap" data-tour="tasks-toolbar">
            {/* Contador de tarefas e Bulk Edit */}
            <div className="flex items-center text-fg-muted text-[11px] font-bold px-2.5 py-1 bg-app rounded-lg border border-border-subtle h-[34px] text-fg-muted">
              <span className="text-accent-secondary text-xs mr-1">{processedTasks.length}</span>
              <span className="hidden xl:inline mr-1">/</span>
              <span className="text-white text-xs mr-1">{localTasks.length}</span>
              <span className="hidden xl:inline">visíveis</span>
              {selectedTasks.size > 1 && (
                <button
                  type="button"
                  onClick={() => setIsBulkEditModalOpen(true)}
                  className="ml-2 bg-accent-primary/20 text-accent-primary hover:bg-accent-primary hover:text-on-accent-primary border border-accent-primary/50 px-2 py-0.5 rounded text-[10px] flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[12px]">edit</span>
                  Editar ({selectedTasks.size})
                </button>
              )}
            </div>

            {/* Gatilho de Filtros */}
            {displayMode !== 'eventos' && advancedSettings.show_quick_filters !== false && (
              <button
                type="button"
                data-tour="tasks-quick-filters"
                onClick={toggleQuickFiltersExpanded}
                className={`h-[34px] px-3 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border ${isQuickFiltersExpanded || activeFilterPills.length > 0
                    ? 'bg-[var(--accent-secondary,#FFCC00)]/15 border-[var(--accent-secondary,#FFCC00)] text-[var(--accent-secondary,#FFCC00)]'
                    : 'bg-app border border-border-subtle text-fg-secondary hover:text-fg hover:border-border-strong hover:bg-surface-hover'
                  }`}
                title="Filtros e Ordenação"
              >
                <span className="material-symbols-outlined text-[16px]">tune</span>
                <span>Filtros</span>
                {activeFilterPills.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-[var(--accent-secondary,#FFCC00)] text-black">
                    {activeFilterPills.length}
                  </span>
                )}
                <span className={`material-symbols-outlined text-[16px] transition-transform duration-200 ${isQuickFiltersExpanded ? 'rotate-180' : ''}`}>
                  expand_more
                </span>
              </button>
            )}

            {/* Editar Colunas (Frente 2.7.5 e Trava Técnica 3) */}
            {displayMode !== 'eventos' && (
              <div className="relative" ref={columnsMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsColumnsMenuOpen(!isColumnsMenuOpen)}
                  className="h-[34px] bg-app border border-border-subtle text-fg-secondary hover:text-fg hover:border-border-strong hover:bg-surface-hover px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Editar Colunas Visíveis (6 Essenciais por Padrão)"
                >
                  <span className="material-symbols-outlined text-[16px]">view_column</span>
                  <span className="hidden sm:inline">Colunas</span>
                  <span className="material-symbols-outlined text-[14px]">expand_more</span>
                </button>

                {isColumnsMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 w-[270px] bg-surface border border-border-subtle rounded-xl shadow-2xl z-50 overflow-hidden flex flex-col animate-in fade-in slide-in-from-top-1 duration-150">
                    <div className="p-3 border-b border-border-subtle bg-app/50 flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold text-fg uppercase tracking-wider">Colunas da Tabela</h3>
                        <p className="text-[10px] text-fg-muted">6 colunas essenciais ativas</p>
                      </div>
                      <button
                        type="button"
                        onClick={resetToEssentialColumns}
                        className="text-[10px] text-[var(--accent-secondary)] hover:underline font-bold"
                        title="Restaurar padrão de 6 colunas essenciais"
                      >
                        Restaurar padrão
                      </button>
                    </div>

                    <div className="p-2 space-y-1 max-h-[280px] overflow-y-auto">
                      <div className="px-2 py-1 text-[10px] font-bold text-fg-muted uppercase tracking-wider">
                        Colunas Opcionais
                      </div>
                      {[
                        { key: 'responsavel', label: 'Responsável' },
                        { key: 'categoria', label: 'Categoria' },
                        { key: 'dimensao', label: 'Dimensão' },
                        { key: 'criada_em', label: 'Criada em' },
                        { key: 'inicio', label: 'Data de Início' },
                        { key: 'dias_restantes', label: 'Dias Restantes' },
                        { key: 'concluida_em', label: 'Concluída em' },
                        { key: 'frequencia', label: 'Frequência' },
                      ].map((col) => {
                        const isChecked = visibleExtraCols.includes(col.key);
                        return (
                          <label
                            key={col.key}
                            className="flex items-center justify-between px-2.5 py-1.5 hover:bg-surface-hover rounded-lg cursor-pointer text-xs transition-colors"
                          >
                            <span className={isChecked ? 'text-white font-medium' : 'text-fg-secondary'}>
                              {col.label}
                            </span>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleExtraCol(col.key)}
                              className="accent-[var(--accent-primary)] rounded cursor-pointer"
                            />
                          </label>
                        );
                      })}
                    </div>

                    {columns.length > 0 && (
                      <div className="p-2 border-t border-border-subtle bg-app/30">
                        <div className="px-2 py-1 text-[10px] font-bold text-fg-muted uppercase tracking-wider">
                          Colunas Customizadas
                        </div>
                        <div className="flex flex-col gap-1 max-h-[120px] overflow-y-auto">
                          {columns.map(col => (
                            <div key={col.id} className="flex justify-between items-center group px-2 py-1 hover:bg-surface-hover rounded-md transition-colors">
                              <span className="text-xs text-white truncate max-w-[150px]">{col.name}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsColumnsMenuOpen(false);
                                  setEditingColumn(col);
                                }}
                                className="text-fg-muted hover:text-[#FFCC00] transition-colors p-1"
                                title="Editar Coluna"
                              >
                                <span className="material-symbols-outlined text-[14px]">edit</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setIsColumnsMenuOpen(false);
                        setEditingColumn({
                          id: crypto.randomUUID(),
                          key: `custom_${Date.now()}`,
                          name: 'Nova Coluna',
                          type: 'select',
                          options: [],
                          is_native: false,
                          order_num: 0
                        });
                      }}
                      className="px-4 py-2 cursor-pointer transition-colors text-[#FFCC00] hover:bg-surface-hover font-bold text-xs flex items-center gap-2 border-t border-border-subtle"
                    >
                      <span className="material-symbols-outlined text-[16px]">add</span>
                      Adicionar Nova Coluna
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Só Minhas Tarefas (Frente 2.7.5) */}
            {displayMode !== 'eventos' && (
              <button
                type="button"
                onClick={() => setOnlyMyTasks(!onlyMyTasks)}
                className={`h-[34px] px-2.5 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border ${onlyMyTasks
                    ? 'bg-accent-secondary/20 text-accent-secondary border-accent-secondary/50 shadow-sm'
                    : 'bg-app border border-border-subtle text-fg-secondary hover:text-fg hover:border-border-strong hover:bg-surface-hover'
                  }`}
                title="Filtrar apenas tarefas atribuídas a mim"
              >
                <span className="material-symbols-outlined text-[16px]">person</span>
                <span className="hidden sm:inline">Só Minhas</span>
              </button>
            )}

            {/* Foco Diário */}
            {displayMode !== 'eventos' && (
              <button
                type="button"
                onClick={() => setIsDailyFollowup(!isDailyFollowup)}
                className={`h-[34px] px-2.5 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer border ${isDailyFollowup
                    ? 'bg-accent-primary text-on-accent-primary border-accent-primary'
                    : 'bg-app border border-border-subtle text-fg-secondary hover:text-fg hover:border-border-strong hover:bg-surface-hover'
                  }`}
                title="Foco Diário (Hoje & Pendentes)"
              >
                <span className="material-symbols-outlined text-[16px]">track_changes</span>
                <span className="hidden sm:inline">Foco</span>
              </button>
            )}

            {/* Alternar Cards (Opção A) / Tabela Clássica no Desktop */}
            {viewMode === 'list' && displayMode !== 'eventos' && (
              <button
                type="button"
                onClick={() => setDesktopTaskLayout((m) => (m === 'cards' ? 'table' : 'cards'))}
                className="hidden md:flex h-[34px] px-2.5 py-1 text-xs font-bold rounded-lg items-center gap-1.5 transition-colors cursor-pointer bg-app border border-border-subtle text-fg-secondary hover:text-fg hover:border-border-strong hover:bg-surface-hover"
                title={desktopTaskLayout === 'cards' ? 'Mudar para visualização em Tabela' : 'Mudar para visualização em Cards'}
              >
                <span className="material-symbols-outlined text-[16px]">
                  {desktopTaskLayout === 'cards' ? 'table_rows' : 'view_agenda'}
                </span>
                <span>{desktopTaskLayout === 'cards' ? 'Tabela' : 'Cards'}</span>
              </button>
            )}

            {/* Importar de print do WhatsApp */}
            {displayMode !== 'eventos' && (
              <button
                type="button"
                onClick={() => setIsScreenshotModalOpen(true)}
                className="h-[34px] bg-app border border-border-subtle text-fg font-bold px-2.5 py-1 text-xs rounded-lg hover:bg-surface-hover hover:border-[var(--accent-primary)] transition-colors shrink-0 flex items-center gap-1 cursor-pointer"
                title="Importar tarefas a partir de print do WhatsApp"
              >
                <span className="material-symbols-outlined text-[16px] text-[var(--accent-primary)]">screenshot_region</span>
                <span className="hidden sm:inline">Importar de print</span>
              </button>
            )}

            {/* Importar ICS se modo não for apenas tarefas */}
            {displayMode !== 'tarefas' && (
              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="h-[34px] bg-app border border-border-subtle text-fg font-bold px-2.5 py-1 text-xs rounded-lg hover:bg-surface-hover hover:border-[var(--accent-primary)] transition-colors shrink-0 flex items-center gap-1 cursor-pointer"
                title="Importar de Google Agenda / .ics"
              >
                <span className="material-symbols-outlined text-[16px]">file_upload</span>
                <span className="hidden sm:inline">.ics</span>
              </button>
            )}

            {/* Criação Rápida */}
            <div className="relative shrink-0" ref={quickCreateMenuRef}>
              <button
                type="button"
                onClick={() => setIsQuickCreateMenuOpen(!isQuickCreateMenuOpen)}
                className="h-[34px] bg-accent-secondary text-on-accent-secondary font-black px-3 py-1 text-xs rounded-lg hover:brightness-110 transition-all shadow-md flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">bolt</span>
                <span>Criar</span>
                <span className="material-symbols-outlined text-[14px]">{isQuickCreateMenuOpen ? 'expand_less' : 'expand_more'}</span>
              </button>

              {isQuickCreateMenuOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-surface border border-border-subtle rounded-xl shadow-2xl z-50 overflow-hidden py-1">
                  <div className="px-3 py-1.5 text-[10px] font-bold text-fg-muted uppercase tracking-wider border-b border-border-subtle">
                    Rascunhos Rápidos
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsQuickCreateMenuOpen(false); handleNewDraftTask(); }}
                    className="w-full text-left px-4 py-2.5 text-xs text-fg hover:bg-accent-primary/20 hover:text-accent-primary transition-colors flex items-center gap-2.5 font-bold cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-accent-secondary">edit_note</span>
                    Rascunho de Tarefa
                  </button>
                  <button
                    type="button"
                    onClick={() => { setIsQuickCreateMenuOpen(false); handleNewDraftEvent(); }}
                    className="w-full text-left px-4 py-2.5 text-xs text-fg hover:bg-accent-primary/20 hover:text-accent-primary transition-colors flex items-center gap-2.5 font-bold cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-accent-primary">event_note</span>
                    Rascunho de Evento
                  </button>

                  <div className="h-[1px] bg-border-subtle my-1" />

                  <div className="px-3 py-1.5 text-[10px] font-bold text-fg-muted uppercase tracking-wider border-b border-border-subtle">
                    Formulário Completo
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsQuickCreateMenuOpen(false); handleNew(); }}
                    className="w-full text-left px-4 py-2.5 text-xs text-fg-secondary hover:bg-surface-hover hover:text-white transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-accent-secondary">add_task</span>
                    Nova Tarefa Completa
                  </button>
                  <button
                    type="button"
                    onClick={() => { setIsQuickCreateMenuOpen(false); handleNewEvent(); }}
                    className="w-full text-left px-4 py-2.5 text-xs text-fg-secondary hover:bg-surface-hover hover:text-fg transition-colors flex items-center gap-2.5 font-medium cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-accent-primary">calendar_add_on</span>
                    Novo Evento Completo
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Chips de Filtros Ativos (quando recolhido, mas houver filtros aplicados) */}
        {!isQuickFiltersExpanded && activeFilterPills.length > 0 && (
          <div className="flex items-center gap-2 px-3 py-1.5 bg-surface/70 border border-border-subtle rounded-xl overflow-x-auto hide-scrollbar">
            <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider shrink-0">Filtros:</span>
            <div className="flex items-center gap-1.5 flex-1 overflow-x-auto hide-scrollbar">
              {activeFilterPills.map((p) => (
                <span
                  key={p.key}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-surface-hover border border-border-subtle text-fg shrink-0"
                >
                  <span className="truncate max-w-[130px]">{p.label}</span>
                  <button
                    type="button"
                    onClick={() => p.onRemove()}
                    className="text-fg-muted hover:text-white rounded-full w-3.5 h-3.5 flex items-center justify-center text-[10px] cursor-pointer"
                    title="Remover filtro"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={clearAllQuickFilters}
              className="text-[11px] font-bold text-fg-secondary hover:text-rose-400 px-2 py-0.5 rounded border border-border-subtle hover:border-rose-500/40 transition-colors shrink-0 cursor-pointer"
            >
              Limpar tudo
            </button>
          </div>
        )}

        {/* Painel Completo de Filtros quando Expandido */}
        {isQuickFiltersExpanded && (
          <div className="org-card w-full bg-surface border border-border-subtle rounded-2xl p-3 sm:p-4 shadow-xl flex flex-col gap-3">
            {/* Header do Painel */}
            <div className="flex items-center justify-between pb-2 border-b border-border-subtle">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-[var(--accent-secondary,#FFCC00)]">tune</span>
                <span className="text-xs font-bold text-white uppercase tracking-wider">Painel de Filtros e Ordenação</span>
                {activeFilterPills.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[var(--accent-secondary,#FFCC00)]/20 text-[var(--accent-secondary,#FFCC00)] border border-[var(--accent-secondary,#FFCC00)]/40">
                    {activeFilterPills.length} {activeFilterPills.length === 1 ? 'ativo' : 'ativos'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {activeFilterPills.length > 0 && (
                  <button
                    type="button"
                    onClick={clearAllQuickFilters}
                    className="text-[11px] font-bold text-fg-secondary hover:text-rose-400 px-2 py-0.5 rounded border border-border-subtle hover:border-rose-500/40 transition-colors cursor-pointer"
                  >
                    Limpar tudo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsQuickFiltersModalOpen(true)}
                  className="p-1 text-fg-muted hover:text-accent-primary hover:bg-surface-hover rounded transition-colors cursor-pointer"
                  title="Configurar Filtros Rápidos"
                >
                  <span className="material-symbols-outlined text-[16px]">settings</span>
                </button>
              </div>
            </div>

            {/* Row 1: Ordenação dinâmica */}
            {displayMode !== 'eventos' && quickSorts.length > 0 && (
              <div className="flex w-full overflow-x-auto hide-scrollbar items-center justify-start gap-2 shrink-0 pb-1">
                <span className="text-[10px] text-fg-muted px-1 font-bold uppercase tracking-wider shrink-0">Ordem:</span>
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {quickSorts.map(sortKey => {
                    if (sortKey === 'status') {
                      return (
                        <React.Fragment key="status">
                          <button type="button" onClick={() => setSortBy('status')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === 'status' ? 'bg-accent-primary/20 border-accent-primary text-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>Padrão</button>
                          <button type="button" onClick={() => setSortBy('status_inv')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === 'status_inv' ? 'bg-accent-secondary/15 border-accent-secondary text-accent-secondary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>Padrão (inv)</button>
                        </React.Fragment>
                      );
                    }
                    if (sortKey === 'manual') {
                      return <button type="button" key="manual" onClick={() => setSortBy('manual')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === 'manual' ? 'bg-accent-primary/20 border-accent-primary text-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>Manual</button>;
                    }
                    if (sortKey === 'prazo') {
                      return <button type="button" key="prazo" onClick={() => setSortBy('prazo')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === 'prazo' ? 'bg-accent-primary/20 border-accent-primary text-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>Prazo</button>;
                    }
                    if (sortKey === 'prioridade') {
                      return (
                        <React.Fragment key="prioridade">
                          <button type="button" onClick={() => setSortBy('prioridade_desc')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 flex items-center gap-1 cursor-pointer ${sortBy === 'prioridade_desc' ? getBadgeColorClass('prioridade', 'alta') : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}><span className="material-symbols-outlined text-[12px]">arrow_upward</span> Alta</button>
                          <button type="button" onClick={() => setSortBy('prioridade_asc')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 flex items-center gap-1 cursor-pointer ${sortBy === 'prioridade_asc' ? getBadgeColorClass('prioridade', 'baixa') : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}><span className="material-symbols-outlined text-[12px]">arrow_downward</span> Baixa</button>
                        </React.Fragment>
                      );
                    }
                    if (sortKey === 'categoria') {
                      return <button type="button" key="categoria" onClick={() => setSortBy('categoria')} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === 'categoria' ? 'bg-accent-primary/20 border-accent-primary text-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>Categoria</button>;
                    }
                    const col = columns.find(c => c.key === sortKey);
                    if (col) {
                      return (
                        <button type="button" key={`custom_${sortKey}`} onClick={() => setSortBy(`custom_${sortKey}`)} className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${sortBy === `custom_${sortKey}` ? 'bg-accent-primary/20 border-accent-primary text-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'}`}>{col.name}</button>
                      );
                    }
                    return null;
                  })}
                </div>
              </div>
            )}

            {/* Row 2: Status (Visibilidade) */}
            {displayMode !== 'eventos' && (
              <div className="flex w-full overflow-x-auto hide-scrollbar items-center gap-2 shrink-0 pb-1 justify-start">
                <span className="text-[10px] text-fg-muted px-1 font-bold uppercase tracking-wider shrink-0">Status:</span>
                <button
                  type="button"
                  onClick={() => setShowFavoritesOnly(!showFavoritesOnly)}
                  className={`h-[26px] px-2 text-[11px] rounded-md border transition-colors font-bold shrink-0 flex items-center justify-center gap-1 cursor-pointer ${showFavoritesOnly ? 'bg-[#FFCC00]/20 border-[#FFCC00] text-[#FFCC00]' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                    }`}
                  title="Apenas Favoritas"
                >
                  <span className={`material-symbols-outlined text-[12px] ${showFavoritesOnly ? 'text-[#FFCC00]' : ''}`}>star</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDraftsOnly(!showDraftsOnly)}
                  className={`h-[26px] px-2.5 text-[11px] rounded-md border transition-colors font-bold shrink-0 flex items-center justify-center gap-1 cursor-pointer ${showDraftsOnly ? 'bg-[#8E8E8E]/20 border-[#8E8E8E] text-fg-muted' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                    }`}
                >
                  <span className={`material-symbols-outlined text-[12px] ${showDraftsOnly ? 'text-fg-muted' : ''}`}>draft</span> Rascunhos
                </button>
                {uniqueStatuses.map(s => (
                  <button
                    type="button"
                    key={s}
                    onClick={() => toggleFilter(selectedStatuses, setSelectedStatuses, s)}
                    className={`h-[26px] px-2.5 text-[11px] rounded-md border transition-colors font-bold shrink-0 flex items-center justify-center cursor-pointer ${selectedStatuses.includes(s) ? getBadgeColorClass('status', s) : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                      }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {/* Filtros Customizados baseados no quickFilters */}
            {displayMode !== 'eventos' && quickFilters.map(filterKey => {
              const col = columns.find(c => c.key === filterKey);
              let options: string[] = [];
              let isSelected: (val: string) => boolean = () => false;
              let onToggle: (val: string) => void = () => { };
              let onClear: () => void = () => { };
              let isAllSelected = false;
              let isHidden = false;

              if (filterKey === 'responsavel') {
                options = uniqueUsers;
                isSelected = (v) => selectedUsers.includes(v);
                onToggle = (v) => toggleFilter(selectedUsers, setSelectedUsers, v);
                onClear = () => setSelectedUsers([]);
                isAllSelected = selectedUsers.length === 0;
                if (isPersonalScope) isHidden = true;
              } else if (filterKey === 'dimensao') {
                options = uniqueDimensions;
                isSelected = (v) => selectedDimensions.includes(v);
                onToggle = (v) => toggleFilter(selectedDimensions, setSelectedDimensions, v);
                onClear = () => setSelectedDimensions([]);
                isAllSelected = selectedDimensions.length === 0;
              } else if (filterKey === 'status') {
                options = uniqueStatuses;
                isSelected = (v) => selectedStatuses.includes(v);
                onToggle = (v) => toggleFilter(selectedStatuses, setSelectedStatuses, v);
                onClear = () => setSelectedStatuses([]);
                isAllSelected = selectedStatuses.length === 0;
              } else if (filterKey === 'categoria') {
                options = uniqueCategories;
                isSelected = (v) => selectedCategories.includes(v);
                onToggle = (v) => toggleFilter(selectedCategories, setSelectedCategories, v);
                onClear = () => setSelectedCategories([]);
                isAllSelected = selectedCategories.length === 0;
              } else if (col) {
                options = col.options.map(o => o.value);
                if (filterKey === 'prioridade') {
                  options = sortSelectorOptionsByUsage(options, localTasks, 'prioridade', sortSelectorsByUsage);
                }
                isSelected = (v) => (customFilters[filterKey] || []).includes(v);
                onToggle = (v) => toggleCustomFilter(filterKey, v);
                onClear = () => setCustomFilters(prev => ({ ...prev, [filterKey]: [] }));
                isAllSelected = (customFilters[filterKey] || []).length === 0;
              }

              options = options.filter(o => o && o.trim() !== '');
              if (isHidden || options.length === 0) return null;

              return (
                <div key={filterKey} className="flex w-full overflow-x-auto hide-scrollbar items-center gap-2 shrink-0 pb-1 justify-start">
                  <span className="text-[10px] text-fg-muted px-1 font-bold uppercase tracking-wider shrink-0">
                    {col ? col.name : filterKey}:
                  </span>
                  {options.length > 1 && (
                    <button
                      type="button"
                      onClick={onClear}
                      className={`h-[26px] px-2.5 text-[11px] rounded-md border transition-colors font-bold shrink-0 cursor-pointer ${isAllSelected ? 'bg-[#FFCC00]/20 border-[#FFCC00] text-[#FFCC00]' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                        }`}
                    >
                      Todas
                    </button>
                  )}
                  {filterKey === 'dimensao' && (
                    <button
                      type="button"
                      data-tour="filter-only-mine"
                      onClick={() => setOnlyMyTasks((prev) => !prev)}
                      className={`h-[26px] px-2.5 text-[11px] rounded-md border transition-all font-bold shrink-0 flex items-center gap-1.5 cursor-pointer ${onlyMyTasks
                          ? 'bg-accent-primary text-on-accent-primary border-accent-primary shadow-sm'
                          : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                        }`}
                    >
                      <span>🎯 Apenas Minhas</span>
                    </button>
                  )}
                  {options.map(o => {
                    const dimMeta = filterKey === 'dimensao' ? mergedDimensionByKey.get(o.trim().toLowerCase()) : undefined;
                    const selected = isSelected(o);
                    const customStyle = selected && dimMeta?.primary_color
                      ? {
                          borderColor: dimMeta.primary_color,
                          backgroundColor: `${dimMeta.primary_color}26`,
                          color: dimMeta.primary_color,
                        }
                      : undefined;
                    return (
                      <button
                        type="button"
                        key={o}
                        onClick={() => onToggle(o)}
                        style={customStyle}
                        className={`h-[26px] px-2.5 text-[11px] ${filterKey === 'responsavel' ? 'rounded-full' : 'rounded-md'} border transition-colors font-bold flex items-center justify-center gap-1 shrink-0 cursor-pointer ${selected ? (customStyle ? '' : getBadgeColorClass(filterKey, o)) : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                          }`}
                      >
                        {filterKey === 'responsavel' && <span className="material-symbols-outlined text-[12px]">person</span>}
                        {dimMeta?.avatar_url ? (
                          <img src={dimMeta.avatar_url} alt="" className="w-3.5 h-3.5 rounded-full object-cover shrink-0" />
                        ) : dimMeta?.icon ? (
                          <span className="text-[11px] leading-none shrink-0">{dimMeta.icon}</span>
                        ) : dimMeta?.primary_color ? (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: dimMeta.primary_color }}
                          />
                        ) : null}
                        {o}
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {/* Acompanhamento se estiver em eventos ou ambos */}
            {(displayMode === 'eventos' || displayMode === 'ambos') && (
              <div className="flex w-full overflow-x-auto hide-scrollbar items-center gap-2 shrink-0 pb-1 justify-start">
                <span className="text-[10px] text-fg-muted px-1 font-bold uppercase tracking-wider shrink-0">
                  Acompanhamento:
                </span>
                <button
                  type="button"
                  onClick={() => setIsDailyFollowup(!isDailyFollowup)}
                  className={`h-[26px] px-3 text-[11px] rounded-md border transition-colors font-bold flex items-center justify-center gap-1 shrink-0 cursor-pointer ${isDailyFollowup ? 'bg-accent-primary text-on-accent-primary border-accent-primary' : 'bg-surface border border-border-subtle text-fg-muted hover:text-fg hover:bg-surface-hover'
                    }`}
                >
                  <span className="material-symbols-outlined text-[12px]">today</span>
                  Hoje & Pendentes
                </button>
              </div>
            )}

            {/* Exportação */}
            {advancedSettings?.show_export_buttons !== false && (
              <div className="pt-2 border-t border-border-subtle flex items-center justify-between flex-wrap gap-2">
                <span className="text-[10px] text-fg-muted font-bold uppercase tracking-wider">
                  Exportar ({processedTasks.length} visíveis):
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => downloadCSV(processedTasks, 'tarefas.csv')}
                    className="flex items-center gap-1.5 px-2.5 py-1 border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 rounded text-xs font-semibold transition-colors cursor-pointer"
                    title="Baixar em formato CSV"
                  >
                    <span className="material-symbols-outlined text-[14px]">table</span>
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadICS(processedTasks, 'tarefas.ics')}
                    className="flex items-center gap-1.5 px-2.5 py-1 border border-accent-primary/40 text-accent-primary hover:bg-accent-primary/10 rounded text-xs font-semibold transition-colors cursor-pointer"
                    title="Baixar em formato de calendário ICS"
                  >
                    <span className="material-symbols-outlined text-[14px]">calendar_month</span>
                    Agenda (ICS)
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Seção Expansível de Tarefas Sem Responsável na Área de Tarefas (Apenas na aba Gestão ou no filtro de Organização) */}
      {(() => {
        const isOrgContext =
          showUnassignedBanner === true ||
          activeScope === 'organization';

        if (!isOrgContext) return null;

        const unassignedList = localTasks.filter(
          (t) =>
            (!t.responsavel || t.responsavel.trim() === '' || t.responsavel === 'Sem Responsável') &&
            (!t.assigned_member_ids || t.assigned_member_ids.length === 0)
        );
        if (unassignedList.length === 0) return null;

        return (
          <div className="w-full mt-3 p-3 sm:p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col gap-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setIsUnassignedTasksExpanded((prev) => !prev)}
                className="flex items-center gap-2 cursor-pointer text-left group"
              >
                <span className="material-symbols-outlined text-amber-400 text-[20px] group-hover:scale-110 transition-transform">
                  assignment_late
                </span>
                <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                  Tarefas Sem Responsável ({unassignedList.length})
                </span>
                <span className="material-symbols-outlined text-amber-400/80 text-[16px]">
                  {isUnassignedTasksExpanded ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBatchAssigningUnassigned}
                  onClick={async () => {
                    setIsBatchAssigningUnassigned(true);
                    try {
                      const myName = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e' ? 'João' : 'Eu';
                      for (const t of unassignedList) {
                        const updated: Task = {
                          ...t,
                          responsavel: myName,
                          user_id: userId || t.user_id,
                        };
                        await saveTask(updated);
                      }
                      setLocalTasks((prev) =>
                        prev.map((t) => {
                          const isUn =
                            (!t.responsavel || t.responsavel.trim() === '' || t.responsavel === 'Sem Responsável') &&
                            (!t.assigned_member_ids || t.assigned_member_ids.length === 0);
                          if (isUn) {
                            return {
                              ...t,
                              responsavel: myName,
                              user_id: userId || t.user_id,
                            };
                          }
                          return t;
                        })
                      );
                    } finally {
                      setIsBatchAssigningUnassigned(false);
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer shadow-sm disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[15px]">done_all</span>
                  <span>{isBatchAssigningUnassigned ? 'Atribuindo...' : 'Atribuir Todas para Mim'}</span>
                </button>
              </div>
            </div>

            {isUnassignedTasksExpanded && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-amber-500/20">
                {unassignedList.map((task) => (
                  <div
                    key={task.id}
                    className="p-2.5 rounded-lg bg-surface border border-border-subtle flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-fg block truncate">{maskTaskText(task.nome)}</span>
                      <span className="text-[10px] text-fg-muted">{task.categoria || 'Geral'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const myName = userId === 'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e' ? 'João' : 'Eu';
                        const updated: Task = {
                          ...task,
                          responsavel: myName,
                          user_id: userId || task.user_id,
                        };
                        await saveTask(updated);
                        setLocalTasks((prev) =>
                          prev.map((t) => (t.id === task.id ? updated : t))
                        );
                      }}
                      className="px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500 hover:text-slate-950 border border-amber-500/40 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                    >
                      Assumir
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {activeScope === 'individual' && viewMode !== 'org_management' && (
        <div className="mt-4">
          <React.Suspense fallback={null}>
            <FinanceSummaryCard dimensionOptions={mergedDimensions} />
          </React.Suspense>
        </div>
      )}

      {viewMode === 'list' && displayMode !== 'eventos' && (
        <div data-tour="tasks-main-view" className="flex flex-col gap-2 mt-4 custom-scrollbar w-full relative" style={{ minHeight: '600px' }}>
          {/* Input rápido inline de nova tarefa com botão › */}
          <div className="flex items-center gap-2 rounded-xl border border-border-subtle bg-surface/80 px-3 py-1.5 focus-within:border-[var(--accent-secondary)] transition-colors">
            <span className="material-symbols-outlined text-[16px] text-fg-muted shrink-0">add_task</span>
            <input
              type="text"
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  void handleCreateQuickTask();
                } else if (e.key === 'Escape') {
                  setQuickTaskTitle('');
                }
              }}
              placeholder="Nova tarefa rápida... (pressione Enter ou ›)"
              className="flex-1 min-w-0 bg-transparent text-xs text-fg placeholder:text-fg-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCreateQuickTask()}
              disabled={!quickTaskTitle.trim()}
              aria-label="Adicionar tarefa rápida"
              title="Adicionar tarefa rápida"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-secondary)] text-[var(--on-accent-secondary)] font-black hover:brightness-110 transition-all disabled:opacity-40 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">chevron_right</span>
            </button>
          </div>

          {/* Opção A — Desktop Cards com Pílulas Acima do Título (sem scroll horizontal) */}
          {desktopTaskLayout === 'cards' && (
            <div className="hidden md:flex flex-col gap-2.5">
              <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-surface/80 border border-border-subtle text-xs text-fg-muted">
                <label
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-2 cursor-pointer font-semibold select-none"
                >
                  {(() => {
                    const allSelected = processedTasks.length > 0 && selectedTasks.size === processedTasks.length;
                    const isIndeterminate = selectedTasks.size > 0 && !allSelected;
                    return (
                      <>
                        <input
                          type="checkbox"
                          className="sr-only"
                          aria-checked={allSelected ? 'true' : isIndeterminate ? 'mixed' : 'false'}
                          ref={(el) => {
                            if (el) el.indeterminate = isIndeterminate;
                          }}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedTasks(new Set(processedTasks.map(t => t.id)));
                            } else {
                              setSelectedTasks(new Set());
                            }
                          }}
                          checked={allSelected}
                        />
                        <span
                          data-checked={allSelected ? 'true' : 'false'}
                          data-indeterminate={isIndeterminate ? 'true' : 'false'}
                          className="org-task-checkbox w-4 h-4 flex items-center justify-center shrink-0"
                        >
                          {allSelected && <span className="material-symbols-outlined text-[13px] font-bold">check</span>}
                          {isIndeterminate && <span className="material-symbols-outlined text-[13px] font-bold">remove</span>}
                        </span>
                      </>
                    );
                  })()}
                  <span>Selecionar todas ({processedTasks.length})</span>
                </label>
                <span className="text-[11px]">Clique nas pílulas para editar Status, Dimensão, Prioridade ou Responsável</span>
              </div>

              {localTasks.length === 0 ? (
                <div className="org-card p-8 text-center text-fg-muted text-sm bg-surface border border-border-subtle rounded-2xl">
                  Nenhuma tarefa encontrada. Clique em <span className="text-[#FFCC00] font-bold">+ Nova Tarefa</span> para começar.
                </div>
              ) : processedTasks.length === 0 ? (
                <div className="org-card p-8 text-center text-fg-muted text-sm bg-surface border border-border-subtle rounded-2xl">
                  Nenhuma tarefa encontrada.
                </div>
              ) : (
                processedTasks.filter((t) => !t.parent_id).map((task) => {
                  const displayResp = resolveResponsavelLabel(task);
                  const rootNode = taskTreeNodeMap.get(task.id);
                  const hasChildren = Boolean(rootNode && rootNode.children.length > 0);
                  const isSubtasksDrawerOpen =
                    accordion.activeRootMenu?.taskId === task.id &&
                    accordion.activeRootMenu?.menu === 'subtasks';
                  const subtaskStats =
                    rootNode && hasChildren
                      ? getSubtaskCompletionStats(
                          rootNode,
                          subtaskProgressMode,
                          advancedSettings?.completion_statuses,
                        )
                      : null;
                  return (
                    <React.Fragment key={task.id}>
                    <div
                      draggable={sortBy === 'manual' ? true : undefined}
                      onDragStart={sortBy === 'manual' ? (e) => handleDragStart(e, task.id) : undefined}
                      onDragOver={sortBy === 'manual' ? (e) => handleDragOver(e, task.id) : undefined}
                      onDragLeave={sortBy === 'manual' ? handleDragLeave : undefined}
                      onDrop={sortBy === 'manual' ? (e) => handleDrop(e, task.id) : undefined}
                      onDragEnd={sortBy === 'manual' ? () => setDropTargetId(null) : undefined}
                      onClick={(e) => handleRowClick(e, task.id)}
                      className={`backdrop-card group border-b border-border-subtle p-3.5 transition-all ${
                        task.parent_id ? 'ml-6 border-l-4 border-l-[#FFCC00]' : ''
                      } ${
                        selectedTasks.has(task.id)
                          ? 'ring-2 ring-[var(--accent-primary)] bg-accent-primary/10'
                          : 'border-border-subtle hover:border-[var(--accent-primary)]/60'
                      } ${draggedTaskId === task.id ? 'opacity-50' : ''} ${
                        dropTargetId === task.id
                          ? dropPosition === 'top'
                            ? 'border-t-2 border-t-accent-primary'
                            : 'border-b-2 border-b-accent-primary'
                          : ''
                      }`}
                    >
                      {/* Linha 1 (Acima do Título): Check + Status + Dimensão + Prioridade + Categoria + Responsável + Prazo + Ações */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center cursor-pointer shrink-0"
                            title="Selecionar tarefa"
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={selectedTasks.has(task.id)}
                              onChange={(e) => toggleCheckbox(e, task.id)}
                            />
                            <span
                              data-checked={selectedTasks.has(task.id) ? 'true' : 'false'}
                              className="org-task-checkbox w-4 h-4 flex items-center justify-center shrink-0"
                            >
                              {selectedTasks.has(task.id) && <span className="material-symbols-outlined text-[13px] font-bold">check</span>}
                            </span>
                          </label>
                          {hasChildren && enableSubtasks && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                accordion.toggleRootMenu(task.id, 'subtasks');
                                if (isSubtasksDrawerOpen && inlineSubtaskParentId === task.id) {
                                  setInlineSubtaskParentId(null);
                                  setInlineSubtaskTitle('');
                                }
                              }}
                              aria-expanded={isSubtasksDrawerOpen}
                              className="text-fg-muted hover:text-fg transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
                              title={isSubtasksDrawerOpen ? 'Recolher subtarefas' : 'Expandir subtarefas'}
                            >
                              <span className="material-symbols-outlined text-[18px]">
                                {isSubtasksDrawerOpen ? 'expand_more' : 'chevron_right'}
                              </span>
                              {subtaskStats && subtaskStats.total > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-surface-hover text-fg-secondary">
                                  {subtaskStats.completed}/{subtaskStats.total} ({subtaskStats.percentage}%)
                                </span>
                              )}
                            </button>
                          )}
                          <div
                            onClick={(e) => handleBadgeClick(e, task, 'status')}
                            className="cursor-pointer hover:opacity-85 transition-opacity"
                            title="Alterar Status"
                          >
                            <Badge type="status" value={task.status} customColor={getColColor('status', task.status)} />
                          </div>
                          <div
                            onClick={(e) => handleBadgeClick(e, task, 'dimensao')}
                            className="cursor-pointer hover:opacity-85 transition-opacity"
                            title="Alterar Dimensão"
                          >
                            <Badge type="dimensao" value={task.dimensao} customColor={getColColor('dimensao', task.dimensao)} />
                          </div>
                          <div
                            onClick={(e) => handleBadgeClick(e, task, 'prioridade')}
                            className="cursor-pointer hover:opacity-85 transition-opacity"
                            title="Alterar Prioridade"
                          >
                            <Badge type="prioridade" value={task.prioridade} customColor={getColColor('prioridade', task.prioridade)} />
                          </div>
                          {visibleExtraCols.includes('categoria') && task.categoria && (
                            <div
                              onClick={(e) => handleBadgeClick(e, task, 'categoria')}
                              className="cursor-pointer hover:opacity-85 transition-opacity"
                              title="Alterar Categoria"
                            >
                              <Badge type="categoria" value={task.categoria} customColor={getColColor('categoria', task.categoria)} />
                            </div>
                          )}
                          <TagPicker
                            entityType="task"
                            entityId={task.id}
                            entityLabel={task.nome}
                            organizationId={task.organization_id || null}
                            initialTags={taskTagsMap[task.id] || []}
                            compact
                            onTagsChange={(next) => setTaskTagsMap((prev) => ({ ...prev, [task.id]: next }))}
                          />
                          {(() => {
                            const projectHref = getTaskProjectHref(task);
                            if (!projectHref) return null;
                            return (
                              <Link
                                href={projectHref}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-accent-primary/15 text-accent-primary border border-accent-primary/30 hover:bg-accent-primary/25 transition-colors shrink-0"
                                title="Abrir projeto no Studio"
                              >
                                <span className="material-symbols-outlined text-[13px]">palette</span>
                                <span>Studio</span>
                              </Link>
                            );
                          })()}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {!isPersonalScope && (
                            <div
                              onClick={(e) => handleBadgeClick(e, task, 'responsavel')}
                              className="cursor-pointer hover:opacity-85 transition-opacity"
                              title="Alterar Responsável"
                            >
                              <Badge type="responsavel" value={displayResp} customColor={getColColor('responsavel', displayResp || task.responsavel)} />
                            </div>
                          )}
                          {task.prazo && (
                            <span className="text-[11px] font-semibold text-fg-secondary px-2 py-0.5 rounded-md bg-app border border-border-subtle">
                              {formatDate(task.prazo)}
                              {(() => {
                                if (task.status === 'completa' || task.status === 'descartada') return null;
                                const days = getDaysUntil(task.prazo);
                                if (days === null) return null;
                                if (days < 0) return <span className="ml-1 text-[#db4437] font-bold">({-days}d atraso)</span>;
                                if (days === 0) return <span className="ml-1 text-[#db4437] font-bold">(Hoje!)</span>;
                                return <span className="ml-1 text-[#FFCC00] font-bold">({days}d)</span>;
                              })()}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => handleFavoriteToggle(e, task.id)}
                            className={`transition-colors p-1 rounded-lg hover:bg-surface-hover cursor-pointer ${
                              task.is_favorite ? 'text-[#FFCC00]' : 'text-fg-muted hover:text-[#FFCC00] opacity-50 group-hover:opacity-100'
                            }`}
                            title="Favoritar"
                          >
                            <span
                              className={`material-symbols-outlined text-[17px] ${task.is_favorite ? 'filled' : ''}`}
                              style={task.is_favorite ? { fontVariationSettings: "'FILL' 1" } : {}}
                            >
                              star
                            </span>
                          </button>
                          {!task.parent_id && enableSubtasks && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openInlineSubtaskInput(task.id);
                              }}
                              className="text-fg-muted hover:text-[#FFCC00] p-1 rounded-lg hover:bg-surface-hover transition-colors cursor-pointer"
                              title="Adicionar subtarefa rápida (rascunho)"
                            >
                              <span className="material-symbols-outlined text-[17px]">playlist_add</span>
                            </button>
                          )}
                  {!task.parent_id && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openProjectModal(task);
                              }}
                              className={`p-1 rounded-lg hover:bg-surface-hover transition-colors cursor-pointer ${
                                task.project_id ? 'text-accent-primary' : 'text-fg-muted hover:text-accent-primary'
                              }`}
                              title={task.project_id ? 'Projeto vinculado (gerenciar)' : 'Vincular ou criar projeto'}
                            >
                              <span className="material-symbols-outlined text-[17px]">folder_special</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleEdit(task);
                            }}
                            className="text-fg-muted hover:text-accent-primary p-1 rounded-lg hover:bg-surface-hover transition-colors cursor-pointer"
                            title="Editar tarefa"
                          >
                            <span className="material-symbols-outlined text-[17px]">edit</span>
                          </button>
                        </div>
                      </div>

                      {/* Linha 2: Título em destaque + Subtarefas + Descrição */}
                      <div className="pl-6 min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[15px] font-bold text-fg leading-snug">
                            <HighlightedText text={maskTaskText(task.nome)} highlight={isPrivacyMasked ? '' : searchTerm} />
                          </h3>
                          {(task as any).custom_fields?.foto_url && (
                            <a
                              href={(task as any).custom_fields.foto_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-fg-muted hover:text-accent-primary flex items-center transition-colors"
                              title="Ver foto"
                            >
                              <span className="material-symbols-outlined text-[16px]">image</span>
                            </a>
                          )}
                        </div>
                        <TaskDelegationBadges
                          task={task}
                          allTasks={localTasks}
                          subteams={activeOrgDetails?.subteams || []}
                          members={activeOrgDetails?.members || []}
                          completionStatuses={advancedSettings?.completion_statuses}
                          onToggleSubtask={handleToggleSubtaskQuick}
                        />
                        {task.descricao && (
                          <div className="mt-1 flex flex-col items-start w-full">
                            <p
                              className={`text-xs text-fg-secondary transition-all ${
                                expandedTasks.includes(task.id) || advancedSettings?.auto_expand_descriptions
                                  ? 'whitespace-pre-wrap'
                                  : 'line-clamp-2'
                              }`}
                            >
                              <HighlightedText text={maskTaskText(task.descricao)} highlight={isPrivacyMasked ? '' : searchTerm} />
                            </p>
                            {!isPrivacyMasked && !advancedSettings?.auto_expand_descriptions && (task.descricao.length > 100 || task.descricao.includes('\n')) && (
                              <button
                                type="button"
                                onClick={(e) => toggleTaskExpansion(task.id, e)}
                                className="text-accent-primary text-[10px] font-bold mt-0.5 flex items-center hover:underline cursor-pointer"
                              >
                                {expandedTasks.includes(task.id) ? (
                                  <>Ver menos <span className="material-symbols-outlined text-[14px]">expand_less</span></>
                                ) : (
                                  <>Ver mais <span className="material-symbols-outlined text-[14px]">expand_more</span></>
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    {renderSubtasksDrawer(task)}
                    </React.Fragment>
                  );
                })
              )}
            </div>
          )}

          <div ref={desktopContainerRef} style={{ overflowAnchor: 'none' }} className={desktopTaskLayout === 'table' ? 'hidden md:block overflow-x-auto bg-surface border border-border-subtle rounded-lg relative' : 'hidden'}>
            <table className="w-full text-left border-collapse min-w-[1400px]">
              <thead className="bg-surface-hover border-b border-border-subtle sticky top-0 z-10">
                <tr>
                  {/* Check + Ação unificados em 64px (Frente 2.7.5) */}
                  <th className="py-2.5 px-2 w-[64px] text-center shrink-0">
                    <div className="flex items-center justify-center gap-1">
                      {(() => {
                        const allSelected = processedTasks.length > 0 && selectedTasks.size === processedTasks.length;
                        const isIndeterminate = selectedTasks.size > 0 && !allSelected;
                        return (
                          <label className="inline-flex items-center cursor-pointer" title="Selecionar todas">
                            <input
                              type="checkbox"
                              className="sr-only"
                              aria-checked={allSelected ? 'true' : isIndeterminate ? 'mixed' : 'false'}
                              ref={(el) => {
                                if (el) el.indeterminate = isIndeterminate;
                              }}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedTasks(new Set(processedTasks.map(t => t.id)));
                                } else {
                                  setSelectedTasks(new Set());
                                }
                              }}
                              checked={allSelected}
                            />
                            <span
                              data-checked={allSelected ? 'true' : 'false'}
                              data-indeterminate={isIndeterminate ? 'true' : 'false'}
                              className="org-task-checkbox w-4 h-4 flex items-center justify-center shrink-0"
                            >
                              {allSelected && <span className="material-symbols-outlined text-[13px] font-bold">check</span>}
                              {isIndeterminate && <span className="material-symbols-outlined text-[13px] font-bold">remove</span>}
                            </span>
                          </label>
                        );
                      })()}
                    </div>
                  </th>
                  {/* 6 Colunas Essenciais: Título / Descrição */}
                  <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider min-w-[260px]">
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      Tarefa <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-left font-normal normal-case tracking-normal left-0">
                        O nome principal da sua tarefa.
                      </div>
                    </div>
                  </th>
                  {/* 6 Colunas Essenciais: Status */}
                  <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider w-[120px]">
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      Status <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal left-1/2 -translate-x-1/2">
                        O estágio atual da tarefa.
                      </div>
                    </div>
                  </th>
                  {/* 6 Colunas Essenciais: Prioridade */}
                  <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider w-[110px]">
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      Prioridade <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal left-1/2 -translate-x-1/2">
                        Nível de urgência (Alta, Média, Baixa).
                      </div>
                    </div>
                  </th>
                  {/* 6 Colunas Essenciais: Prazo */}
                  <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider w-[110px]">Prazo</th>
                  {/* 6 Colunas Essenciais: Responsável (quando ativo e não é escopo pessoal) */}
                  {!isPersonalScope && visibleExtraCols.includes("responsavel") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider w-[120px]">Responsável</th>
                  )}

                  {/* Colunas Opcionais (Configuradas em [ Colunas ]) */}
                  {visibleExtraCols.includes("categoria") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Categoria</th>
                  )}
                  {visibleExtraCols.includes("criada_em") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Criada em</th>
                  )}
                  {visibleExtraCols.includes("inicio") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Início</th>
                  )}
                  {hasAnyPrazo && visibleExtraCols.includes("dias_restantes") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Dias Restantes</th>
                  )}
                  {visibleExtraCols.includes("concluida_em") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Concluída em</th>
                  )}
                  {visibleExtraCols.includes("frequencia") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Freq.</th>
                  )}
                  {visibleExtraCols.includes("dimensao") && (
                    <th className="py-2.5 px-3 text-xs font-semibold text-fg-muted uppercase tracking-wider">Dimensão</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {localTasks.length === 0 && (
                  <tr>
                    <td colSpan={10} className="p-8 text-center text-fg-muted text-sm">
                      Nenhuma tarefa encontrada. Clique em <span className="text-accent-primary font-bold">+ Nova Tarefa</span> para começar.
                    </td>
                  </tr>
                )}
                {processedTasks.map(task => (
                  <React.Fragment key={task.id}>
                    <tr
                      draggable={sortBy === 'manual' ? true : undefined}
                      onDragStart={sortBy === 'manual' ? (e) => handleDragStart(e, task.id) : undefined}
                      onDragOver={sortBy === 'manual' ? (e) => handleDragOver(e, task.id) : undefined}
                      onDragLeave={sortBy === 'manual' ? handleDragLeave : undefined}
                      onDrop={sortBy === 'manual' ? (e) => handleDrop(e, task.id) : undefined}
                      onDragEnd={sortBy === 'manual' ? () => setDropTargetId(null) : undefined}
                      onClick={(e) => handleRowClick(e, task.id)}
                      className={`transition-colors group ${selectedTasks.has(task.id) ? 'bg-accent-primary/10' : 'even:bg-surface-hover/30 hover:bg-surface-hover'} ${draggedTaskId === task.id ? 'opacity-50' : ''} ${dropTargetId === task.id ? (dropPosition === 'top' ? 'border-t-2 border-accent-primary' : 'border-b-2 border-accent-primary') : 'border-b border-border-subtle hover:border-accent-primary'}`}
                    >
                      {/* Check + Ação unificados em 64px (Frente 2.7.5) */}
                      <td className="py-2.5 px-2 w-[64px] text-center shrink-0">
                        <div className="flex items-center justify-center gap-1">
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center cursor-pointer"
                            title="Selecionar tarefa"
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={selectedTasks.has(task.id)}
                              onChange={(e) => toggleCheckbox(e, task.id)}
                            />
                            <span
                              data-checked={selectedTasks.has(task.id) ? 'true' : 'false'}
                              className="org-task-checkbox w-4 h-4 flex items-center justify-center shrink-0"
                            >
                              {selectedTasks.has(task.id) && <span className="material-symbols-outlined text-[13px] font-bold">check</span>}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => handleEdit(task)}
                            className="text-fg-muted hover:text-accent-primary opacity-40 group-hover:opacity-100 transition-opacity p-0.5"
                            title="Editar tarefa"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleFavoriteToggle(e, task.id)}
                            className={`transition-colors p-0.5 ${task.is_favorite ? 'text-[#FFCC00]' : 'text-fg-muted hover:text-[#FFCC00] opacity-30 group-hover:opacity-100'}`}
                            title="Favoritar"
                          >
                            <span className={`material-symbols-outlined text-[16px] ${task.is_favorite ? 'filled' : ''}`} style={task.is_favorite ? { fontVariationSettings: "'FILL' 1" } : {}}>star</span>
                          </button>
                        </div>
                      </td>

                      {/* Título / Descrição */}
                      <td className="py-2.5 px-3 text-sm font-medium text-white break-words" title={isPrivacyMasked ? '' : (task.descricao || '')}>
                        <div className={`flex items-center gap-2 ${task.parent_id ? 'pl-3 border-l-2 border-[#FFCC00] ml-4 scale-[0.97] origin-left' : ''}`}>
                          {!task.parent_id && localTasks.some(t => t.parent_id === task.id) && (
                            <button onClick={(e) => toggleExpand(e, task.id)} className="text-fg-muted hover:text-white transition-colors flex items-center justify-center shrink-0">
                              <span className="material-symbols-outlined text-[20px]">{!collapsedTasks.has(task.id) ? 'expand_more' : 'chevron_right'}</span>
                            </button>
                          )}
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-2">
                              <HighlightedText text={maskTaskText(task.nome)} highlight={isPrivacyMasked ? '' : searchTerm} />
                              {(task as any).custom_fields?.foto_url && (
                                <a href={(task as any).custom_fields.foto_url} target="_blank" rel="noopener noreferrer" className="text-fg-muted hover:text-accent-primary flex items-center transition-colors" title="Ver foto">
                                  <span className="material-symbols-outlined text-[16px]">image</span>
                                </a>
                              )}
                            </div>
                            <TaskDelegationBadges
                              task={task}
                              allTasks={localTasks}
                              subteams={activeOrgDetails?.subteams || []}
                              members={activeOrgDetails?.members || []}
                              completionStatuses={advancedSettings?.completion_statuses}
                              onToggleSubtask={handleToggleSubtaskQuick}
                            />
                            {task.descricao && (
                              <div className="mt-0.5 flex flex-col items-start w-full pr-2">
                                <div className={`text-xs text-fg-secondary transition-all ${(expandedTasks.includes(task.id) || advancedSettings?.auto_expand_descriptions) ? 'whitespace-pre-wrap' : 'line-clamp-1'}`}>
                                  <HighlightedText text={maskTaskText(task.descricao)} highlight={isPrivacyMasked ? '' : searchTerm} />
                                </div>
                                {(!isPrivacyMasked && !advancedSettings?.auto_expand_descriptions && (task.descricao.length > 80 || task.descricao.includes('\n'))) && (
                                  <button
                                    onClick={(e) => toggleTaskExpansion(task.id, e)}
                                    className="text-accent-primary text-[10px] font-bold mt-0.5 flex items-center hover:underline"
                                  >
                                    {expandedTasks.includes(task.id) ? (
                                      <>Ver menos <span className="material-symbols-outlined text-[14px]">expand_less</span></>
                                    ) : (
                                      <>Ver mais <span className="material-symbols-outlined text-[14px]">expand_more</span></>
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Status com Dropdown Rápido */}
                      <td className="py-2.5 px-3" onClick={(e) => handleBadgeClick(e, task, 'status')}>
                        <div className="cursor-pointer hover:opacity-80 transition-opacity inline-block" title="Clique para alterar status">
                          <Badge type="status" value={task.status} customColor={getColColor('status', task.status)} />
                        </div>
                      </td>

                      {/* Prioridade com Dropdown Rápido */}
                      <td className="py-2.5 px-3" onClick={(e) => handleBadgeClick(e, task, 'prioridade')}>
                        <div className="cursor-pointer hover:opacity-80 transition-opacity inline-block" title="Clique para alterar prioridade">
                          <Badge type="prioridade" value={task.prioridade} customColor={getColColor('prioridade', task.prioridade)} />
                        </div>
                      </td>

                      {/* Prazo */}
                      <td className="py-2.5 px-3 text-xs text-fg-secondary">{formatDate(task.prazo)}</td>

                      {/* Responsável (6 Colunas Essenciais) */}
                      {!isPersonalScope && visibleExtraCols.includes("responsavel") && (() => {
                        const displayResp = resolveResponsavelLabel(task);
                        return (
                          <td className="py-2.5 px-3" onClick={(e) => handleBadgeClick(e, task, 'responsavel')}>
                            <div className="cursor-pointer hover:opacity-80 transition-opacity inline-block" title="Clique para alterar responsável">
                              <Badge type="responsavel" value={displayResp} customColor={getColColor('responsavel', displayResp || task.responsavel)} />
                            </div>
                          </td>
                        );
                      })()}

                      {/* Colunas Opcionais */}
                      {visibleExtraCols.includes("categoria") && (
                        <td className="py-2.5 px-3" onClick={(e) => handleBadgeClick(e, task, 'categoria')}>
                          <div className="cursor-pointer hover:opacity-80 transition-opacity inline-block" title="Clique para alterar categoria">
                            <Badge type="categoria" value={task.categoria} customColor={getColColor('categoria', task.categoria)} />
                          </div>
                        </td>
                      )}
                      {visibleExtraCols.includes("criada_em") && (
                        <td className="py-2.5 px-3 text-xs text-fg-secondary">{formatDate(task.created_at)}</td>
                      )}
                      {visibleExtraCols.includes("inicio") && (
                        <td className="py-2.5 px-3 text-xs text-fg-secondary">{formatDate(task.inicio)}</td>
                      )}
                      {hasAnyPrazo && visibleExtraCols.includes("dias_restantes") && (
                        <td className="py-2.5 px-3 text-xs">
                          {task.prazo ? (
                            (() => {
                              if (task.status === 'completa') {
                                const days = getDaysUntil(task.prazo, task.concluida_em);
                                if (days === null) return <span className="text-accent-primary font-bold">Concluída</span>;
                                return <span className="text-accent-primary font-bold">Concluída ({days > 0 ? `+${days}d` : `${days}d`})</span>;
                              }
                              if (task.status === 'descartada') return <span className="text-fg-muted font-bold">-</span>;
                              const days = getDaysUntil(task.prazo);
                              if (days === null) return '-';
                              if (days < 0) return <span className="text-[#db4437] font-bold">Atrasada ({-days}d)</span>;
                              if (days === 0) return <span className="text-[#db4437] font-bold">Hoje!</span>;
                              return <span className="text-[#FFCC00] font-bold">{days} dias</span>;
                            })()
                          ) : '-'}
                        </td>
                      )}
                      {visibleExtraCols.includes("concluida_em") && (
                        <td className="py-2.5 px-3 text-xs text-fg-secondary">{formatDate(task.concluida_em)}</td>
                      )}
                      {visibleExtraCols.includes("frequencia") && (
                        <td className="py-2.5 px-3 text-xs text-fg-secondary">{task.frequencia || '-'}</td>
                      )}
                      {visibleExtraCols.includes("dimensao") && (
                        <td className="py-2.5 px-3" onClick={(e) => handleBadgeClick(e, task, 'dimensao')}>
                          <div className="cursor-pointer hover:opacity-80 transition-opacity inline-block" title="Clique para alterar dimensão">
                            <Badge type="dimensao" value={task.dimensao} customColor={getColColor('dimensao', task.dimensao)} />
                          </div>
                        </td>
                      )}
                    </tr>
                  </React.Fragment>
                ))}
                {processedTasks.length === 0 && (
                  <tr>
                    <td colSpan={10} className="p-8 text-center text-fg-muted text-sm">Nenhuma tarefa encontrada.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile View (Cards) */}
          <div ref={mobileContainerRef} style={{ overflowAnchor: 'none' }} className="md:hidden space-y-4 pb-20 mt-4">
            {processedTasks.filter((t) => !t.parent_id).map((task) => {
              const rootNode = taskTreeNodeMap.get(task.id);
              const hasChildren = Boolean(rootNode && rootNode.children.length > 0);
              const isSubtasksDrawerOpen =
                accordion.activeRootMenu?.taskId === task.id &&
                accordion.activeRootMenu?.menu === 'subtasks';
              return (
              <React.Fragment key={task.id}>
              <div
                draggable={sortBy === 'manual' ? true : undefined}
                onDragStart={sortBy === 'manual' ? (e) => handleDragStart(e, task.id) : undefined}
                onDragOver={sortBy === 'manual' ? (e) => handleDragOver(e, task.id) : undefined}
                onDragLeave={sortBy === 'manual' ? handleDragLeave : undefined}
                onDrop={sortBy === 'manual' ? (e) => handleDrop(e, task.id) : undefined}
                onDragEnd={sortBy === 'manual' ? () => setDropTargetId(null) : undefined}
                onClick={(e) => handleRowClick(e, task.id)}
                className={`border rounded-lg p-4 flex flex-col gap-3 relative transition-colors ${selectedTasks.has(task.id) ? 'bg-accent-primary/10 border-accent-primary/30' : 'bg-surface border border-border-subtle hover:border-accent-primary'} ${draggedTaskId === task.id ? 'opacity-50' : ''} ${dropTargetId === task.id ? (dropPosition === 'top' ? 'border-t-2 border-accent-primary' : 'border-b-2 border-accent-primary') : ''} ${task.parent_id ? 'border-l-2 border-l-accent-secondary ml-4 scale-[0.97] origin-left' : ''}`}
              >
                <div className="absolute top-4 right-4 flex items-center gap-3">
                  <button onClick={(e) => handleFavoriteToggle(e, task.id)} className={`transition-colors flex items-center justify-center ${task.is_favorite ? 'text-accent-secondary' : 'text-fg-muted hover:text-accent-secondary'}`}>
                    <span className={`material-symbols-outlined text-[18px] ${task.is_favorite ? 'filled' : ''}`} style={task.is_favorite ? { fontVariationSettings: "'FILL' 1" } : {}}>star</span>
                  </button>
                  <label
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex items-center cursor-pointer"
                    title="Selecionar tarefa"
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={selectedTasks.has(task.id)}
                      onChange={(e) => toggleCheckbox(e, task.id)}
                    />
                    <span
                      data-checked={selectedTasks.has(task.id) ? 'true' : 'false'}
                      className="org-task-checkbox w-4 h-4 flex items-center justify-center shrink-0"
                    >
                      {selectedTasks.has(task.id) && <span className="material-symbols-outlined text-[13px] font-bold">check</span>}
                    </span>
                  </label>
                  {!task.parent_id && enableSubtasks && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openInlineSubtaskInput(task.id);
                      }}
                      className="text-fg-muted hover:text-[#FFCC00] cursor-pointer"
                      title="Adicionar subtarefa rápida (rascunho)"
                    >
                      <span className="material-symbols-outlined text-[18px]">playlist_add</span>
                    </button>
                  )}
                  {!task.parent_id && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openProjectModal(task);
                      }}
                      className={task.project_id ? 'text-accent-primary' : 'text-fg-muted hover:text-accent-primary'}
                      title={task.project_id ? 'Projeto vinculado' : 'Vincular ou criar projeto'}
                    >
                      <span className="material-symbols-outlined text-[18px]">folder_special</span>
                    </button>
                  )}
                  <button
                    onClick={() => handleEdit(task)}
                    className="text-fg-muted hover:text-accent-primary"
                  >
                    <span className="material-symbols-outlined text-[18px]">edit</span>
                  </button>
                </div>

                <div className={`pr-16 flex items-start gap-2`}>
                  {hasChildren && enableSubtasks && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        accordion.toggleRootMenu(task.id, 'subtasks');
                        if (isSubtasksDrawerOpen && inlineSubtaskParentId === task.id) {
                          setInlineSubtaskParentId(null);
                          setInlineSubtaskTitle('');
                        }
                      }}
                      aria-expanded={isSubtasksDrawerOpen}
                      className="text-fg-muted hover:text-white transition-colors flex items-center justify-center shrink-0 mt-0.5 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[20px]">
                        {isSubtasksDrawerOpen ? 'expand_more' : 'chevron_right'}
                      </span>
                    </button>
                  )}
                  {(!task.parent_id || !localTasks.some(t => t.parent_id === task.id)) && (
                    <span className={`material-symbols-outlined text-fg-muted text-[18px] mt-0.5 ${sortBy === 'manual' ? 'cursor-grab' : 'cursor-not-allowed'}`} title={sortBy !== 'manual' ? 'Mude para ordenação Manual para arrastar' : 'Arrastar'}>drag_indicator</span>
                  )}
                  <div>
                    <h3 className="text-sm font-bold text-fg mb-1">
                      <div className="flex items-center gap-2">
                        <HighlightedText text={maskTaskText(task.nome)} highlight={isPrivacyMasked ? '' : searchTerm} />
                        {(task as any).custom_fields?.foto_url && (
                          <a href={(task as any).custom_fields.foto_url} target="_blank" rel="noopener noreferrer" className="text-fg-muted hover:text-accent-primary flex items-center transition-colors" title="Ver foto">
                            <span className="material-symbols-outlined text-[16px]">image</span>
                          </a>
                        )}
                      </div>
                    </h3>
                    <TaskDelegationBadges
                      task={task}
                      allTasks={localTasks}
                      subteams={activeOrgDetails?.subteams || []}
                      members={activeOrgDetails?.members || []}
                      completionStatuses={advancedSettings?.completion_statuses}
                      onToggleSubtask={handleToggleSubtaskQuick}
                    />
                    {(() => {
                      const projectHref = getTaskProjectHref(task);
                      if (!projectHref) return null;
                      return (
                        <div className="mt-1">
                          <Link
                            href={projectHref}
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-accent-primary/15 text-accent-primary border border-accent-primary/30 hover:bg-accent-primary/25 transition-colors"
                            title="Abrir projeto no Studio"
                          >
                            <span className="material-symbols-outlined text-[12px]">palette</span>
                            <span>Abrir no Studio</span>
                          </Link>
                        </div>
                      );
                    })()}
                    {task.descricao && (
                      <div className="mt-1 flex flex-col items-start w-full">
                        <p className={`text-[11px] text-fg-secondary transition-all ${(expandedTasks.includes(task.id) || advancedSettings?.auto_expand_descriptions) ? 'whitespace-pre-wrap' : 'line-clamp-2'}`}>
                          <HighlightedText text={maskTaskText(task.descricao)} highlight={isPrivacyMasked ? '' : searchTerm} />
                        </p>
                        {(!isPrivacyMasked && !advancedSettings?.auto_expand_descriptions && (task.descricao.length > 100 || task.descricao.includes('\n'))) && (
                          <button
                            onClick={(e) => toggleTaskExpansion(task.id, e)}
                            className="text-accent-primary text-[10px] font-bold mt-1 flex items-center hover:underline"
                          >
                            {expandedTasks.includes(task.id) ? (
                              <>Ver menos <span className="material-symbols-outlined text-[14px]">expand_less</span></>
                            ) : (
                              <>Ver mais <span className="material-symbols-outlined text-[14px]">expand_more</span></>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-1 pl-6 pr-2">
                  <div className="flex justify-between items-center text-center mb-1 gap-1">
                    <span className="flex-1 text-[9px] text-fg-muted font-semibold uppercase tracking-wider truncate">Status</span>
                    <span className="flex-1 text-[9px] text-fg-muted font-semibold uppercase tracking-wider truncate">Prio</span>
                    <span className="flex-1 text-[9px] text-fg-muted font-semibold uppercase tracking-wider truncate">Categ</span>
                    {visibleExtraCols.includes("responsavel") && <span className="text-[9px] text-fg-muted font-semibold uppercase tracking-wider flex-1 truncate">Resp</span>}
                    <span className="flex-1 text-[9px] text-fg-muted font-semibold uppercase tracking-wider truncate">Dim</span>
                  </div>
                  <div className="flex justify-between items-center text-center gap-1">
                    <div className="flex-1 flex justify-center overflow-hidden" onClick={(e) => handleBadgeClick(e, task, 'status')}><div className="cursor-pointer hover:opacity-80 transition-opacity inline-block"><Badge type="status" value={task.status} customColor={getColColor('status', task.status)} /></div></div>
                    <div className="flex-1 flex justify-center overflow-hidden" onClick={(e) => handleBadgeClick(e, task, 'prioridade')}><div className="cursor-pointer hover:opacity-80 transition-opacity inline-block"><Badge type="prioridade" value={task.prioridade} customColor={getColColor('prioridade', task.prioridade)} /></div></div>
                    <div className="flex-1 flex justify-center overflow-hidden" onClick={(e) => handleBadgeClick(e, task, 'categoria')}><div className="cursor-pointer hover:opacity-80 transition-opacity inline-block"><Badge type="categoria" value={task.categoria} customColor={getColColor('categoria', task.categoria)} /></div></div>
                    <div className="flex-1 flex justify-center overflow-hidden" onClick={(e) => handleBadgeClick(e, task, 'responsavel')}><div className="cursor-pointer hover:opacity-80 transition-opacity inline-block"><Badge type="responsavel" value={resolveResponsavelLabel(task)} customColor={getColColor('responsavel', resolveResponsavelLabel(task) || task.responsavel)} /></div></div>
                    <div className="flex-1 flex justify-center overflow-hidden" onClick={(e) => handleBadgeClick(e, task, 'dimensao')}><div className="cursor-pointer hover:opacity-80 transition-opacity inline-block"><Badge type="dimensao" value={task.dimensao} customColor={getColColor('dimensao', task.dimensao)} /></div></div>
                  </div>
                </div>

                <div className="flex items-center justify-between mt-2 border-t border-border-subtle pt-2 pb-1 text-[9px] text-fg-secondary pl-6 pr-2">
                  <span className="truncate">Cria: {formatDate(task.created_at)}</span>
                  <span className="truncate">Ini: {formatDate(task.inicio)}</span>
                  <span className="truncate flex items-center gap-1">
                    Fim: {formatDate(task.prazo)}
                    {task.prazo && (
                      (() => {
                        if (task.status === 'completa') {
                          const days = getDaysUntil(task.prazo, task.concluida_em);
                          if (days === null) return <span className="text-accent-primary font-bold">Concluída</span>;
                          return <span className="text-accent-primary font-bold">Concluída ({days > 0 ? `+${days}d` : `${days}d`})</span>;
                        }
                        if (task.status === 'descartada') return <span className="text-fg-muted font-bold">-</span>;
                        const days = getDaysUntil(task.prazo);
                        if (days === null) return null;
                        if (days < 0) return <span className="text-[#db4437] font-bold">({-days}d)</span>;
                        if (days === 0) return <span className="text-[#db4437] font-bold">Hoje!</span>;
                        return <span className="text-[#FFCC00] font-bold">{days}d</span>;
                      })()
                    )}
                  </span>
                  <span className="truncate">Concl: {formatDate(task.concluida_em)}</span>
                </div>
                {task.descricao && (
                  <div className="mt-2 text-xs text-gray-300">
                    <div className="font-semibold text-gray-500 mb-1">Descrição</div>
                    <div className="whitespace-pre-wrap">{maskTaskText(task.descricao)}</div>
                  </div>
                )}
              </div>
              {renderSubtasksDrawer(task)}
              </React.Fragment>
              );
            })}
            {localTasks.length === 0 && (
              <div className="p-4 bg-surface rounded-lg border border-border-subtle shadow-sm relative animate-pulse-slow">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-bold text-white mb-1 flex items-center gap-2">
                      Bem-vindo! Tarefa de exemplo.
                      <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                        <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                        <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-left font-normal normal-case tracking-normal left-0">
                          O nome principal da sua tarefa.
                        </div>
                      </div>
                    </h3>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <div className="flex items-center justify-between text-[10px] bg-surface-hover p-2 rounded text-fg">
                    <span className="text-fg-muted font-bold uppercase tracking-wider">Status</span>
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal right-0">
                        O estágio atual da tarefa (Ex: Em progresso).
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] bg-surface-hover p-2 rounded text-fg">
                    <span className="text-fg-muted font-bold uppercase tracking-wider">Dimensão</span>
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal right-0">
                        A grande área da sua vida (Pessoal, Saúde, etc).
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] bg-surface-hover p-2 rounded text-fg">
                    <span className="text-fg-muted font-bold uppercase tracking-wider">Prioridade</span>
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal right-0">
                        Nível de urgência (Alta, Média, Baixa).
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] bg-surface-hover p-2 rounded text-fg">
                    <span className="text-fg-muted font-bold uppercase tracking-wider">Categoria</span>
                    <div className="flex items-center gap-1 relative group/tooltip cursor-help w-fit">
                      <span className="material-symbols-outlined text-[6px] text-fg-muted">help</span>
                      <div className="absolute top-full mt-2 w-48 p-2 bg-app text-fg text-[11px] rounded border border-border-subtle shadow-xl opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible z-50 text-center font-normal normal-case tracking-normal right-0">
                        O tipo de ação (Ex: Programar, Estudar).
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-6 text-center text-fg-muted text-xs">
                  Nenhuma tarefa encontrada.<br />Clique em <span className="text-[#FFCC00] font-bold">+ Nova Tarefa</span> para começar.
                </div>
              </div>
            )}
            {processedTasks.length === 0 && localTasks.length > 0 && (
              <div className="p-8 text-center text-fg-muted text-sm bg-surface rounded-lg border border-border-subtle">
                Nenhuma tarefa encontrada.
              </div>
            )}
          </div>
        </div>
      )}

      {viewMode !== 'list' && (
        <TaskCalendar
          currentDate={calendarCurrentDate}
          onDateChange={setCalendarCurrentDate}
          format={viewMode === 'monthly' ? 'monthly' : 'weekly'}
          tasks={
            displayMode === 'eventos'
              ? []
              : isPrivacyMasked
                ? processedTasks.map((t) => ({
                    ...t,
                    nome: '••••••••••••',
                    descricao: t.descricao ? '••••••••••••' : t.descricao,
                  }))
                : processedTasks
          }
          events={displayMode === 'tarefas' ? [] : processedEvents}
          onTaskClick={(t) => { setTaskToEdit(t); setIsModalOpen(true); }}
          onEventClick={(e) => { setEventToEdit(e); setIsEventModalOpen(true); }}
        />
      )}

      {/* Events List */}
      {displayMode !== 'tarefas' && (
        <div className="mt-8 border border-border-subtle rounded-lg p-4 bg-surface/50">
          <h3 className="text-fg-muted uppercase font-bold text-xs mb-4">Próximos Eventos</h3>
          {processedEvents.length === 0 ? (
            <div className="text-sm text-fg-muted">Nenhum evento programado.</div>
          ) : (
            <div className="flex flex-col gap-2">
              {processedEvents.map(evt => (
                <div key={evt.id} onClick={() => { setEventToEdit(evt); setIsEventModalOpen(true); }} className="flex flex-col p-3 bg-surface border border-border-subtle hover:bg-surface-hover rounded hover:border-accent-primary/50 transition-colors cursor-pointer relative group">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[#26a69a] text-[16px]">event</span>
                      <span className="font-bold text-sm text-fg-secondary">{evt.nome}</span>
                    </div>
                    <button onClick={(e) => handleEventFavoriteToggle(e, evt)} className={`transition-colors flex items-center justify-center ${evt.is_favorite ? 'text-[#FFCC00]' : 'text-fg-muted hover:text-[#FFCC00] opacity-0 group-hover:opacity-100'}`}>
                      <span className={`material-symbols-outlined text-[18px] ${evt.is_favorite ? 'filled' : ''}`} style={evt.is_favorite ? { fontVariationSettings: "'FILL' 1" } : {}}>star</span>
                    </button>
                  </div>
                  {(evt.data_inicio || evt.horarios_semanais) && (
                    <div className="text-xs text-fg-muted mt-1 pl-6">
                      {evt.frequencia === 'Semanal' && evt.horarios_semanais
                        ? Object.entries(evt.horarios_semanais).map(([dia, h]: [string, any]) => `${dia} (${h.inicio} - ${h.fim})`).join(', ')
                        : evt.data_inicio ? new Date(evt.data_inicio).toLocaleDateString() : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <button className="mt-4 px-4 py-2 bg-accent-primary text-on-accent-primary font-bold text-xs rounded-md hover:bg-accent-primary-hover transition-colors shadow-sm" onClick={handleNewEvent}>
            + Novo Evento
          </button>
        </div>
      )}

      {/* Floating Action Bar Discreta quando houver seleção múltipla (Frente 2.7.6) */}
      {selectedTasks.size > 0 && (
        <div className="fixed bottom-6 right-6 z-[99] flex items-center gap-2 bg-surface/95 border border-accent-primary/50 backdrop-blur-md px-4 py-2 rounded-xl shadow-2xl animate-in fade-in slide-in-from-bottom duration-200">
          <span className="text-xs font-bold text-fg">
            <span className="text-accent-secondary">{selectedTasks.size}</span> selecionadas
          </span>
          <button
            type="button"
            onClick={() => setIsBulkEditModalOpen(true)}
            className="bg-accent-primary hover:bg-accent-primary-hover text-on-accent-primary px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[14px]">edit</span>
            Editar em Lote
          </button>
          <button
            type="button"
            onClick={() => setSelectedTasks(new Set())}
            className="text-fg-muted hover:text-white p-1 transition-colors cursor-pointer"
            title="Limpar seleção"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* Modals */}
      <TaskFormModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        task={taskToEdit}
        defaultValues={defaultTaskValues}
        uniqueCategories={uniqueCategories}
        uniqueDimensions={uniqueDimensions}
        columns={columns}
        onEditColumn={(col) => setEditingColumn(col)}
        advancedSettings={advancedSettings}
        activeScope={activeScope}
        activeOrgId={activeOrgId}
        organizations={organizations}
        subteams={activeOrgDetails?.subteams || []}
        members={activeOrgDetails?.members || []}
        userFiles={userFiles}
        onFilesUpdated={() => { }}
      />
      <TaskDeleteCascadeModal
        isOpen={Boolean(deleteCascadeTarget)}
        taskTitle={deleteCascadeTarget?.task.nome || ''}
        descendantCount={deleteCascadeTarget?.descendantCount || 0}
        isDeleting={isDeletingCascade}
        onConfirm={handleConfirmCascadeDelete}
        onCancel={() => {
          if (!isDeletingCascade) setDeleteCascadeTarget(null);
        }}
      />
      <BulkEditModal
        isOpen={isBulkEditModalOpen}
        onClose={() => setIsBulkEditModalOpen(false)}
        taskIds={Array.from(selectedTasks)}
        tasks={localTasks}
        onSuccess={() => { setIsBulkEditModalOpen(false); setSelectedTasks(new Set()); setLastSelectedTaskId(null); }}
        uniqueCategories={uniqueCategories}
        uniqueDimensions={uniqueDimensions}
        columns={columns}
        onEditColumn={(col) => setEditingColumn(col)}
      />

      <EventFormModal
        isOpen={isEventModalOpen}
        onClose={() => setIsEventModalOpen(false)}
        event={eventToEdit}
        defaultValues={defaultTaskValues}
        uniqueDimensions={uniqueDimensions}
        isLabdivScope={!isPersonalScope}
        columns={columns}
        onEditColumn={(col) => setEditingColumn(col)}
        onSuccess={() => {
          setIsEventModalOpen(false);
          // O NextJS revalidatePath atualizará a página para mostrar o novo evento
          window.location.reload();
        }}
      />

      <ImportICSModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onSuccess={() => {
          setIsImportModalOpen(false);
          window.location.reload();
        }}
      />

      <ImportScreenshotModal
        isOpen={isScreenshotModalOpen}
        onClose={() => setIsScreenshotModalOpen(false)}
        dimensions={mergedDimensions}
        onTasksCreated={(created) => {
          setLocalTasks((prev) => [...created, ...prev]);
          setIsScreenshotModalOpen(false);
        }}
      />

      {editingColumn && (
        <OptionsEditorModal
          column={editingColumn!}
          onClose={() => setEditingColumn(null)}
          onSave={async (updatedColumn) => {
            await saveTaskColumn(updatedColumn);
            setColumns(prev => prev.map(c => c.id === updatedColumn.id ? updatedColumn : c));
          }}
        />
      )}


      {/* Active Tooltip Dropdown */}
      {activeTooltip && (
        <div
          className="fixed z-[100] w-32 p-2 bg-app text-fg text-[10px] rounded border border-border-subtle shadow-xl text-center font-normal normal-case tracking-normal"
          style={{ top: activeTooltip.top, bottom: activeTooltip.bottom, left: activeTooltip.left }}
          onClick={(e) => e.stopPropagation()}
        >
          {activeTooltip.text}
        </div>
      )}

      {/* Quick Edit Dropdown */}
      {quickEdit && (
        <div
          ref={quickEditRef}
          className="fixed z-[100] bg-surface border border-border-subtle rounded-md shadow-[0_8px_32px_rgba(0,0,0,0.8)] overflow-hidden min-w-[160px] max-w-[240px]"
          style={{ top: quickEdit.top, bottom: quickEdit.bottom, left: quickEdit.left }}
          onClick={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
        >
          <div className="max-h-[250px] overflow-y-auto overscroll-contain flex flex-col py-1">
            {(() => {
              const col = columns.find(c => c.key === quickEdit.field);
              let opts = (col?.options || []).map((o: any) => o.value || o);

              // Se for categoria, dimensão, status ou prioridade, mescla e ordena por uso
              if (quickEdit.field === 'status') {
                opts = sortSelectorOptionsByUsage(
                  Array.from(new Set(['rascunho', ...opts, ...uniqueStatuses])),
                  localTasks,
                  'status',
                  sortSelectorsByUsage
                );
              }
              if (quickEdit.field === 'categoria') opts = Array.from(new Set([...opts, ...uniqueCategories]));
              if (quickEdit.field === 'dimensao') {
                opts = sortSelectorOptionsByUsage(
                  Array.from(new Set([...opts, ...uniqueDimensions.filter(d => d !== 'favoritas')])),
                  localTasks,
                  'dimensao',
                  sortSelectorsByUsage
                );
              }
              if (quickEdit.field === 'prioridade') {
                opts = sortSelectorOptionsByUsage(opts, localTasks, 'prioridade', sortSelectorsByUsage);
              }

              const displayOpts = Array.from(new Set([...opts, ""])); // Sempre permite limpar (Nenhum)

              return displayOpts.map(option => {
                const optStr = String(option);
                return (
                  <button
                    key={optStr}
                    className={`text-left px-3 py-2 text-xs hover:bg-surface-hover transition-colors ${quickEdit.value?.toLowerCase() === optStr.toLowerCase() ? 'text-accent-primary font-bold bg-accent-primary/10' : 'text-fg-secondary'}`}
                    onClick={() => handleQuickSave(quickEdit.taskId, quickEdit.field, optStr)}
                  >
                    {optStr === "" ? "Nenhum" : (quickEdit.field === 'status' ? optStr.charAt(0).toUpperCase() + optStr.slice(1) : optStr)}
                  </button>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* Modal Mover Tarefa para Projeto / Criar Projeto */}
      {projectModalTask && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[110] flex items-center justify-center p-4"
          onClick={() => !projectSaving && setProjectModalTask(null)}
        >
          <div
            className="bg-surface border border-border-subtle rounded-xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-border-subtle flex items-center justify-between bg-app">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-fg flex items-center gap-2">
                  <span className="material-symbols-outlined text-accent-primary text-[20px]">folder_special</span>
                  Projeto da Tarefa
                </h2>
                <p className="text-xs text-fg-muted truncate mt-0.5">{projectModalTask.nome}</p>
              </div>
              <button
                type="button"
                onClick={() => !projectSaving && setProjectModalTask(null)}
                className="text-fg-muted hover:text-fg p-1 rounded-full hover:bg-surface-hover cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="p-4 space-y-4">
              {projectActionError && (
                <div className="text-xs text-[#db4437] bg-[#db4437]/10 border border-[#db4437]/30 rounded-lg px-3 py-2">
                  {projectActionError}
                </div>
              )}

              {/* Vincular a Projeto Existente */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-fg-secondary uppercase tracking-wider block">
                  Mover para projeto existente
                </label>
                {loadingProjects ? (
                  <p className="text-xs text-fg-muted">Carregando projetos...</p>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={selectedProjectId}
                      onChange={(e) => setSelectedProjectId(e.target.value)}
                      className="flex-1 bg-app border border-border-subtle rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-accent-primary"
                    >
                      <option value="">Sem projeto (desvincular)</option>
                      {assignableProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}{p.dimensao ? ` · ${p.dimensao}` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={projectSaving}
                      onClick={handleAssignExistingProject}
                      className="px-3 py-2 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold hover:bg-accent-primary-hover disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {projectSaving ? 'Salvando...' : 'Aplicar'}
                    </button>
                  </div>
                )}
                <p className="text-[11px] text-fg-muted">
                  Se o projeto destino tiver dimensão preenchida, a tarefa e suas filhas herdarão essa dimensão.
                </p>
              </div>

              <div className="border-t border-border-subtle pt-4 space-y-2.5">
                <label className="text-xs font-bold text-fg-secondary uppercase tracking-wider block">
                  Ou criar novo projeto a partir desta tarefa
                </label>
                <input
                  type="text"
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="Título do novo projeto"
                  className="w-full bg-app border border-border-subtle rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-accent-primary"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={newProjectType}
                    onChange={(e) => setNewProjectType(e.target.value as StudioProjectType)}
                    className="flex-1 bg-app border border-border-subtle rounded-lg px-3 py-2 text-xs text-fg focus:outline-none focus:border-accent-primary"
                  >
                    <option value="post">Post / Arte</option>
                    <option value="insta_carrossel">Carrossel</option>
                    <option value="roteiro">Roteiro</option>
                    <option value="video">Vídeo</option>
                    <option value="campanha">Campanha</option>
                    <option value="proposta">Proposta</option>
                    <option value="texto">Texto</option>
                  </select>
                  <button
                    type="button"
                    disabled={projectSaving || !newProjectTitle.trim()}
                    onClick={handleCreateProjectFromTask}
                    className="px-3 py-2 rounded-lg bg-[#FFCC00] text-black text-xs font-bold hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {projectSaving ? 'Criando...' : 'Criar Projeto'}
                  </button>
                </div>
                {projectModalTask.dimensao && (
                  <p className="text-[11px] text-fg-muted">
                    O novo projeto herdará a dimensão <strong className="text-fg">{projectModalTask.dimensao}</strong>.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal Quick Filters */}
      {isQuickFiltersModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-surface border border-border-subtle rounded-xl shadow-2xl w-full max-w-sm overflow-hidden flex flex-col">
            <div className="p-4 border-b border-border-subtle flex items-center justify-between bg-app">
              <h2 className="text-lg font-bold text-fg flex items-center gap-2">
                <span className="material-symbols-outlined text-[var(--accent-secondary)]">settings</span>
                Filtros Rápidos
              </h2>
              <button
                onClick={() => setIsQuickFiltersModalOpen(false)}
                className="text-fg-muted hover:text-fg transition-colors flex items-center justify-center p-1 rounded-full hover:bg-surface-hover"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="flex w-full border-b border-border-subtle bg-surface">
              <button className={`flex-1 py-3 text-sm font-bold transition-colors cursor-pointer ${quickFiltersTab === 'visibilidade' ? 'text-[var(--accent-secondary)] border-b-2 border-[var(--accent-secondary)]' : 'text-fg-muted hover:text-fg'}`} onClick={() => setQuickFiltersTab('visibilidade')}>Visibilidade</button>
              <button className={`flex-1 py-3 text-sm font-bold transition-colors cursor-pointer ${quickFiltersTab === 'ordem' ? 'text-[var(--accent-secondary)] border-b-2 border-[var(--accent-secondary)]' : 'text-fg-muted hover:text-fg'}`} onClick={() => setQuickFiltersTab('ordem')}>Ordem</button>
            </div>

            <div className="p-4 flex flex-col gap-3 max-h-[60vh] overflow-y-auto">

              {quickFiltersTab === 'visibilidade' ? (
                <>
                  <p className="text-xs text-fg-secondary mb-2">Selecione quais colunas você quer que apareçam como botões para filtrar as tarefas.</p>

                  {['status', 'categoria', 'responsavel', 'dimensao'].map(key => {
                    if (isPersonalScope && key === 'responsavel') return null;
                    const isSelected = quickFilters.includes(key);
                    const labels: Record<string, string> = {
                      'status': 'Status',
                      'categoria': 'Categoria',
                      'responsavel': 'Responsável',
                      'dimensao': 'Dimensão'
                    };
                    return (
                      <label key={key} className="flex items-center gap-3 cursor-pointer group p-2 hover:bg-surface-hover rounded-md transition-colors">
                        <input type="checkbox" className="accent-[var(--accent-primary)] w-4 h-4 cursor-pointer" checked={isSelected} onChange={(e) => {
                          let newFilters = [...quickFilters];
                          if (e.target.checked) newFilters.push(key);
                          else newFilters = newFilters.filter(k => k !== key);
                          setQuickFilters(newFilters);
                        }}
                        />
                        <span className={`text-sm font-bold ${isSelected ? 'text-white' : 'text-fg-muted group-hover:text-fg-secondary'}`}>{labels[key]}</span>
                      </label>
                    );
                  })}

                  {columns.length > 0 && <hr className="border-border-subtle my-2" />}

                  {columns.map(col => {
                    if (col.type !== 'select') return null;
                    const staticKeys = ['status', 'categoria', 'responsavel', 'dimensao', 'prioridade', 'prazo', 'manual'];
                    if (staticKeys.includes(col.key)) return null;
                    const isSelected = quickFilters.includes(col.key);
                    return (
                      <label key={col.id} className="flex items-center gap-3 cursor-pointer group p-2 hover:bg-surface-hover rounded-md transition-colors">
                        <input type="checkbox" className="accent-[var(--accent-primary)] w-4 h-4 cursor-pointer" checked={isSelected} onChange={(e) => {
                          let newFilters = [...quickFilters];
                          if (e.target.checked) newFilters.push(col.key);
                          else newFilters = newFilters.filter(k => k !== col.key);
                          setQuickFilters(newFilters);
                        }}
                        />
                        <span className={`text-sm font-bold ${isSelected ? 'text-white' : 'text-fg-muted group-hover:text-fg-secondary'}`}>{col.name}</span>
                      </label>
                    );
                  })}
                </>
              ) : (
                <>
                  <p className="text-xs text-fg-secondary mb-2">Selecione quais colunas podem ser usadas para ordenar a visualização das tarefas (Linha ORDEM).</p>

                  {['status', 'prazo', 'prioridade', 'categoria', 'manual'].map(key => {
                    const isSelected = quickSorts.includes(key);
                    const labels: Record<string, string> = {
                      'status': 'Status (Padrão)',
                      'prazo': 'Prazo',
                      'prioridade': 'Prioridade',
                      'categoria': 'Categoria',
                      'manual': 'Manual (Arrastar)'
                    };
                    return (
                      <label key={key} className="flex items-center gap-3 cursor-pointer group p-2 hover:bg-surface-hover rounded-md transition-colors">
                        <input type="checkbox" className="accent-[var(--accent-primary)] w-4 h-4 cursor-pointer" checked={isSelected} onChange={(e) => {
                          let newSorts = [...quickSorts];
                          if (e.target.checked) newSorts.push(key);
                          else newSorts = newSorts.filter(k => k !== key);
                          setQuickSorts(newSorts);
                        }}
                        />
                        <span className={`text-sm font-bold ${isSelected ? 'text-white' : 'text-fg-muted group-hover:text-fg-secondary'}`}>{labels[key]}</span>
                      </label>
                    );
                  })}

                  {columns.length > 0 && <hr className="border-border-subtle my-2" />}

                  {columns.map(col => {
                    const staticKeys = ['status', 'categoria', 'responsavel', 'dimensao', 'prioridade', 'prazo', 'manual'];
                    if (staticKeys.includes(col.key)) return null;
                    const isSelected = quickSorts.includes(col.key);
                    return (
                      <label key={col.id} className="flex items-center gap-3 cursor-pointer group p-2 hover:bg-surface-hover rounded-md transition-colors">
                        <input type="checkbox" className="accent-[var(--accent-primary)] w-4 h-4 cursor-pointer" checked={isSelected} onChange={(e) => {
                          let newSorts = [...quickSorts];
                          if (e.target.checked) newSorts.push(col.key);
                          else newSorts = newSorts.filter(k => k !== col.key);
                          setQuickSorts(newSorts);
                        }}
                        />
                        <span className={`text-sm font-bold ${isSelected ? 'text-white' : 'text-fg-muted group-hover:text-fg-secondary'}`}>{col.name}</span>
                      </label>
                    );
                  })}
                </>
              )}

            </div>

            <div className="p-4 border-t border-border-subtle bg-app flex justify-end">
              <button
                onClick={async () => {
                  try {
                    const { saveQuickPreferences } = await import('@/app/(dashboard)/actions');
                    await saveQuickPreferences(quickFilters, quickSorts);
                    setIsQuickFiltersModalOpen(false);
                  } catch (e: any) {
                    alert('Erro ao salvar preferências: ' + e.message);
                  }
                }}
                className="bg-[#FFCC00] hover:bg-[#e6b800] text-[#121212] font-bold py-2 px-6 rounded-md transition-colors text-sm"
              >
                Salvar Preferências
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Módulo de Gestão da Organização (quando viewMode === 'org_management') */}
      {viewMode === 'org_management' && activeScope === 'organization' && (
        <div className="w-full mt-4">
          <OrganizationManagementView
            organization={activeOrgDetails?.organization || activeOrgDetails || activeOrg}
            subteams={activeOrgDetails?.subteams || []}
            members={activeOrgDetails?.members || []}
            tasks={processedTasks}
            meetings={orgMeetings}
            currentUserId={userId || ''}
            userEvents={processedEvents}
            onMeetingsUpdated={async () => {
              if (activeOrgId) {
                const res = await getOrganizationMeetingsAction(activeOrgId);
                if (res.ok && res.meetings) {
                  setOrgMeetings(res.meetings);
                }
              }
            }}
            onTaskCreated={(t) => {
              setLocalTasks((prev) => [t, ...prev.filter((p) => p.id !== t.id)]);
            }}
            onTaskUpdated={(t) => {
              setLocalTasks((prev) => prev.map((p) => (p.id === t.id ? t : p)));
            }}
          />
        </div>
      )}

      {/* Modais de Gestão e Criação de Organizações */}
      <JoinOrganizationModal
        isOpen={isJoinModalOpen}
        onClose={() => setIsJoinModalOpen(false)}
        onJoinedSuccess={async (orgId) => {
          setIsJoinModalOpen(false);
          setActiveOrgId(orgId);
          setActiveScope('organization');
          const res = await getUserOrganizationsAction();
          if (res.ok && res.organizations) {
            setOrganizations(res.organizations);
          }
        }}
      />

      <CreateOrganizationModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreatedSuccess={async (orgId) => {
          setIsCreateModalOpen(false);
          setActiveOrgId(orgId);
          setActiveScope('organization');
          const res = await getUserOrganizationsAction();
          if (res.ok && res.organizations) {
            setOrganizations(res.organizations);
          }
        }}
      />
    </div>
  );
}
