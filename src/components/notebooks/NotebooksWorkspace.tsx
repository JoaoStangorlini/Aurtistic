// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  NotebookAttachment,
  NotebookEntryRecord,
  NotebookRecord,
} from '@/lib/notebooks/notebook-types';
import { getNotebookAttachmentPrefix } from '@/lib/notebooks/notebook-types';
import {
  createNotebookAction,
  createNotebookEntryAction,
  deleteNotebookAction,
  deleteNotebookEntryAction,
  listNotebookEntriesAction,
  listNotebooksAction,
  updateNotebookAction,
  updateNotebookEntryAction,
} from '@/app/(dashboard)/notebooks-actions';
import {
  attachTagToEntityAction,
  detachTagFromEntityAction,
  listEntityTagsBatchAction,
  listScopeTagsAction,
} from '@/app/(dashboard)/tags-actions';
import {
  issueTaskAttachmentTicketAction,
  refreshOrganizationTicketAction,
} from '@/app/(dashboard)/servidor/actions';
import { uploadTenantFileDirect } from '@/lib/edge-client';
import { buildTenantStreamUrl } from '@/lib/edge-urls';
import {
  mergeDimensionsWithOrganizations,
  type DimensionColumnOptionInput,
} from '@/lib/dimensions-helper';
import { WORKSPACE_TAG_PALETTE, type WorkspaceTag } from '@/lib/workspace-tags';
import type { NotebookExportPayload } from '@/lib/notebooks/notebook-exporter';
import { NotebookExportModal } from '@/components/notebooks/NotebookExportModal';

export interface NotebooksWorkspaceOrgItem {
  id: string;
  name: string;
  slug: string;
  accentColor?: string | null;
}

export interface NotebooksWorkspaceProps {
  initialOrganizationId?: string | null;
  initialNotebookId?: string | null;
  initialEntryId?: string | null;
  allowScopeSwitch?: boolean;
  organizations?: NotebooksWorkspaceOrgItem[];
  dimensions?: DimensionColumnOptionInput[];
  currentUserId?: string;
  className?: string;
}

const NOTEBOOK_ICONS = [
  'menu_book',
  'lightbulb',
  'favorite',
  'auto_stories',
  'report',
  'description',
  'warning',
  'visibility',
  'science',
  'edit_note',
  'folder_special',
  'star',
] as const;

const NOTEBOOK_COLORS = [
  '#FFCC00',
  '#38BDF8',
  '#34D399',
  '#F472B6',
  '#FB923C',
  '#F87171',
  '#A78BFA',
  '#94A3B8',
] as const;

function toFriendlyNotebookError(raw?: string | null, fallback = 'Erro ao carregar cadernos.'): string {
  const msg = (raw || '').trim();
  if (!msg) return fallback;
  const lower = msg.toLowerCase();
  if (
    lower.includes('schema cache') ||
    lower.includes('42p01') ||
    lower.includes('does not exist') ||
    lower.includes('relation "') ||
    lower.includes('could not find the table')
  ) {
    return 'O módulo de Anotações/Cadernos aguarda a aplicação da migration no Supabase (36_wave4_notebooks_and_org_rbac.sql).';
  }
  return msg;
}

function formatEntryDate(rawDate: string): string {
  if (!rawDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return rawDate;
  return parsed.toLocaleDateString('pt-BR');
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function NotebooksWorkspace({
  initialOrganizationId = null,
  initialNotebookId = null,
  initialEntryId = null,
  allowScopeSwitch = false,
  organizations = [],
  dimensions = [],
  currentUserId = '',
  className = '',
}: NotebooksWorkspaceProps) {
  const [scopeOrgId, setScopeOrgId] = useState<string | null>(initialOrganizationId ?? null);
  const [notebooks, setNotebooks] = useState<NotebookRecord[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(initialNotebookId ?? null);
  const [loadingNotebooks, setLoadingNotebooks] = useState(true);

  const [entries, setEntries] = useState<NotebookEntryRecord[]>([]);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(initialEntryId ?? null);

  const [scopeTags, setScopeTags] = useState<WorkspaceTag[]>([]);
  const [entryTagsMap, setEntryTagsMap] = useState<Record<string, WorkspaceTag[]>>({});

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDimensionId, setFilterDimensionId] = useState<string>('');
  const [filterTagId, setFilterTagId] = useState<string>('');

  // Feedback / Erros
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modal Criar/Editar Caderno/Diário
  const [notebookModalOpen, setNotebookModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<NotebookRecord | null>(null);
  const [nbTitle, setNbTitle] = useState('');
  const [nbDescription, setNbDescription] = useState('');
  const [nbIcon, setNbIcon] = useState<string>('menu_book');
  const [nbColor, setNbColor] = useState<string>('#FFCC00');
  const [savingNotebook, setSavingNotebook] = useState(false);

  // Editor de Entrada (novo ou editando)
  const [editorMode, setEditorMode] = useState<'view' | 'create' | 'edit'>('view');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [entryContent, setEntryContent] = useState('');
  const [entryPinned, setEntryPinned] = useState(false);
  const [entryDimensionIds, setEntryDimensionIds] = useState<string[]>([]);
  const [entryAttachments, setEntryAttachments] = useState<NotebookAttachment[]>([]);
  const [pendingTagIds, setPendingTagIds] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [newTagColor, setNewTagColor] = useState<string>(WORKSPACE_TAG_PALETTE[0]);
  const [savingEntry, setSavingEntry] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Ticket de leitura/escrita para anexos
  const [attachmentTicket, setAttachmentTicket] = useState<{ ticket: string; serverUrl?: string } | null>(null);

  // Modal Exportar
  const [exportModalOpen, setExportModalOpen] = useState(false);

  const isOrgScope = scopeOrgId !== null;
  const activeOrg = useMemo(
    () => organizations.find((o) => o.id === scopeOrgId) || null,
    [organizations, scopeOrgId]
  );

  // Nomenclatura contextual automática
  const labels = useMemo(() => {
    if (isOrgScope) {
      return {
        plural: 'Cadernos',
        singular: 'Caderno',
        newButton: 'Novo Caderno',
        scopeTitle: 'Caderno da Organização',
        emptyNotebooks: 'Nenhum caderno encontrado nesta organização.',
        emptyEntries: 'Nenhum registro neste caderno.',
        newEntry: 'Novo Registro',
      };
    }
    return {
      plural: 'Diários',
      singular: 'Diário',
      newButton: 'Novo Diário',
      scopeTitle: 'Diário Pessoal',
      emptyNotebooks: 'Nenhum diário pessoal encontrado.',
      emptyEntries: 'Nenhuma anotação neste diário.',
      newEntry: 'Nova Anotação',
    };
  }, [isOrgScope]);

  // Opções de dimensões mescladas
  const dimensionOptions = useMemo(() => {
    return mergeDimensionsWithOrganizations(
      dimensions,
      organizations.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        primary_color: o.accentColor || undefined,
      }))
    );
  }, [dimensions, organizations]);

  const activeNotebook = useMemo(
    () => notebooks.find((n) => n.id === activeNotebookId) || null,
    [notebooks, activeNotebookId]
  );

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) || null,
    [entries, selectedEntryId]
  );

  // Sincroniza mudança de prop externa initialOrganizationId quando allowScopeSwitch=false
  useEffect(() => {
    if (!allowScopeSwitch) {
      setScopeOrgId(initialOrganizationId ?? null);
    }
  }, [initialOrganizationId, allowScopeSwitch]);

  // Carrega cadernos + tags do escopo
  const loadScopeData = useCallback(async () => {
    setLoadingNotebooks(true);
    setFeedback(null);
    const [nbRes, tagsRes] = await Promise.all([
      listNotebooksAction(scopeOrgId),
      listScopeTagsAction(scopeOrgId),
    ]);

    if (nbRes.ok) {
      setNotebooks(nbRes.notebooks);
      setActiveNotebookId((prev) => {
        if (prev && nbRes.notebooks.some((n) => n.id === prev)) return prev;
        if (initialNotebookId && nbRes.notebooks.some((n) => n.id === initialNotebookId)) {
          return initialNotebookId;
        }
        return nbRes.notebooks[0]?.id || null;
      });
    } else {
      setNotebooks([]);
      setActiveNotebookId(null);
      setFeedback({ type: 'error', message: toFriendlyNotebookError(nbRes.error, 'Erro ao carregar cadernos.') });
    }

    if (tagsRes.ok) {
      setScopeTags(tagsRes.tags);
    } else {
      setScopeTags([]);
    }
    setLoadingNotebooks(false);
  }, [scopeOrgId, initialNotebookId]);

  useEffect(() => {
    void loadScopeData();
  }, [loadScopeData]);

  // Carrega entradas do caderno ativo
  const loadEntries = useCallback(async () => {
    if (!activeNotebookId) {
      setEntries([]);
      setEntryTagsMap({});
      return;
    }

    setLoadingEntries(true);
    const res = await listNotebookEntriesAction({
      notebookId: activeNotebookId,
      search: searchQuery.trim() || undefined,
      dimensionId: filterDimensionId || undefined,
      limit: 200,
    });

    if (res.ok) {
      setEntries(res.entries);
      const ids = res.entries.map((e) => e.id);
      if (ids.length > 0) {
        const batchRes = await listEntityTagsBatchAction({
          entityType: 'notebook_entry',
          entityIds: ids,
          organizationId: scopeOrgId,
        });
        if (batchRes.ok) {
          setEntryTagsMap(batchRes.tagsByEntity);
        }
      } else {
        setEntryTagsMap({});
      }

      setSelectedEntryId((prev) => {
        if (prev && res.entries.some((e) => e.id === prev)) return prev;
        if (initialEntryId && res.entries.some((e) => e.id === initialEntryId)) {
          return initialEntryId;
        }
        return res.entries[0]?.id || null;
      });
    } else {
      setEntries([]);
      setFeedback({ type: 'error', message: toFriendlyNotebookError(res.error, 'Erro ao carregar registros.') });
    }
    setLoadingEntries(false);
  }, [activeNotebookId, searchQuery, filterDimensionId, scopeOrgId, initialEntryId]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  // Prepara ticket para anexos
  const ensureAttachmentTicket = useCallback(async (): Promise<{ ticket: string; serverUrl?: string } | null> => {
    if (scopeOrgId) {
      const res = await refreshOrganizationTicketAction({ organizationId: scopeOrgId });
      if (res.ok && res.session) {
        const state = {
          ticket: res.session.vaultTicket.ticket,
          serverUrl: res.session.serverUrl,
        };
        setAttachmentTicket(state);
        return state;
      }
      setFeedback({
        type: 'error',
        message: res.error || 'Sem permissão para anexos na organização.',
      });
      return null;
    }

    const res = await issueTaskAttachmentTicketAction({
      organizationId: null,
      mode: 'write',
    });
    if (res.ok) {
      const state = {
        ticket: res.ticket.ticket,
        serverUrl: res.serverUrl,
      };
      setAttachmentTicket(state);
      return state;
    }
    setFeedback({
      type: 'error',
      message: res.error || 'Falha ao preparar ticket de anexo.',
    });
    return null;
  }, [scopeOrgId]);

  // Entradas filtradas por tag + ordenadas com fixados no topo
  const displayedEntries = useMemo(() => {
    const filtered = filterTagId
      ? entries.filter((entry) =>
          (entryTagsMap[entry.id] || []).some((t) => t.id === filterTagId)
        )
      : entries;

    return [...filtered].sort((a, b) => {
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      const dateCmp = (b.entry_date || '').localeCompare(a.entry_date || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [entries, entryTagsMap, filterTagId]);

  // Handlers de Caderno/Diário
  const openCreateNotebookModal = () => {
    setEditingNotebook(null);
    setNbTitle('');
    setNbDescription('');
    setNbIcon('menu_book');
    setNbColor(activeOrg?.accentColor || '#FFCC00');
    setNotebookModalOpen(true);
  };

  const openEditNotebookModal = (nb: NotebookRecord) => {
    setEditingNotebook(nb);
    setNbTitle(nb.title);
    setNbDescription(nb.description || '');
    setNbIcon(nb.icon || 'menu_book');
    setNbColor(nb.color || '#FFCC00');
    setNotebookModalOpen(true);
  };

  const handleSaveNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nbTitle.trim()) return;
    setSavingNotebook(true);
    setFeedback(null);

    if (editingNotebook) {
      const res = await updateNotebookAction({
        id: editingNotebook.id,
        title: nbTitle.trim(),
        description: nbDescription.trim() || null,
        icon: nbIcon,
        color: nbColor,
      });
      if (res.ok && res.notebook) {
        setNotebooks((prev) => prev.map((n) => (n.id === res.notebook!.id ? res.notebook! : n)));
        setNotebookModalOpen(false);
        setFeedback({ type: 'success', message: `${labels.singular} atualizado.` });
      } else {
        setFeedback({ type: 'error', message: res.error || `Erro ao atualizar ${labels.singular.toLowerCase()}.` });
      }
    } else {
      const res = await createNotebookAction({
        organizationId: scopeOrgId,
        title: nbTitle.trim(),
        description: nbDescription.trim() || null,
        icon: nbIcon,
        color: nbColor,
      });
      if (res.ok && res.notebook) {
        setNotebooks((prev) => [...prev, res.notebook!]);
        setActiveNotebookId(res.notebook.id);
        setEditorMode('view');
        setNotebookModalOpen(false);
        setFeedback({ type: 'success', message: `${labels.singular} criado.` });
      } else {
        setFeedback({ type: 'error', message: res.error || `Erro ao criar ${labels.singular.toLowerCase()}.` });
      }
    }
    setSavingNotebook(false);
  };

  const handleDeleteNotebook = async (nb: NotebookRecord) => {
    if (!window.confirm(`Excluir "${nb.title}"? Os registros internos ficarão arquivados.`)) return;
    setFeedback(null);
    const res = await deleteNotebookAction({ id: nb.id });
    if (res.ok) {
      const nextList = notebooks.filter((n) => n.id !== nb.id);
      setNotebooks(nextList);
      if (activeNotebookId === nb.id) {
        setActiveNotebookId(nextList[0]?.id || null);
      }
      setFeedback({ type: 'success', message: `${labels.singular} removido.` });
    } else {
      setFeedback({ type: 'error', message: res.error || `Não foi possível excluir ${labels.singular.toLowerCase()}.` });
    }
  };

  // Handlers de Entrada
  const startCreateEntry = async () => {
    let targetNotebookId = activeNotebookId;
    if (!targetNotebookId) {
      if (notebooks.length > 0) {
        targetNotebookId = notebooks[0].id;
        setActiveNotebookId(targetNotebookId);
      } else if (!scopeOrgId) {
        const created = await createNotebookAction({
          organizationId: null,
          title: 'Diário Pessoal',
          description: 'Anotações e registros pessoais',
          icon: 'menu_book',
          color: '#FFCC00',
        });
        if (created.ok && created.notebook) {
          setNotebooks([created.notebook]);
          targetNotebookId = created.notebook.id;
          setActiveNotebookId(targetNotebookId);
        } else {
          setFeedback({
            type: 'error',
            message: toFriendlyNotebookError(created.error, 'Crie um diário antes de adicionar uma anotação.'),
          });
          return;
        }
      } else {
        setFeedback({
          type: 'error',
          message: `Selecione ou crie um ${labels.singular.toLowerCase()} antes de adicionar uma anotação.`,
        });
        openCreateNotebookModal();
        return;
      }
    }
    setEditorMode('create');
    setEntryTitle('');
    setEntryDate(new Date().toISOString().slice(0, 10));
    setEntryContent('');
    setEntryPinned(false);
    setEntryDimensionIds([]);
    setEntryAttachments([]);
    setPendingTagIds([]);
    setNewTagInput('');
  };

  const startEditEntry = (entry: NotebookEntryRecord) => {
    setEditorMode('edit');
    setSelectedEntryId(entry.id);
    setEntryTitle(entry.title);
    setEntryDate((entry.entry_date || '').slice(0, 10) || new Date().toISOString().slice(0, 10));
    setEntryContent(entry.content || '');
    setEntryPinned(Boolean(entry.is_pinned));
    setEntryDimensionIds(entry.dimension_ids || []);
    setEntryAttachments(entry.attachments || []);
    setPendingTagIds((entryTagsMap[entry.id] || []).map((t) => t.id));
    setNewTagInput('');
  };

  const handleTogglePinEntry = async (entry: NotebookEntryRecord) => {
    const res = await updateNotebookEntryAction({
      id: entry.id,
      isPinned: !entry.is_pinned,
    });
    if (res.ok && res.entry) {
      setEntries((prev) => prev.map((e) => (e.id === res.entry!.id ? { ...e, ...res.entry! } : e)));
    } else {
      setFeedback({ type: 'error', message: res.error || 'Sem permissão para fixar registro.' });
    }
  };

  const handleDeleteEntry = async (entry: NotebookEntryRecord) => {
    if (!window.confirm(`Excluir o registro "${entry.title}"?`)) return;
    const res = await deleteNotebookEntryAction({ id: entry.id });
    if (res.ok) {
      const next = entries.filter((e) => e.id !== entry.id);
      setEntries(next);
      if (selectedEntryId === entry.id) {
        setSelectedEntryId(next[0]?.id || null);
        setEditorMode('view');
      }
      setFeedback({ type: 'success', message: 'Registro excluído.' });
    } else {
      setFeedback({ type: 'error', message: res.error || 'Sem permissão para excluir registro.' });
    }
  };

  const handleAttachExistingTag = async (tagId: string) => {
    if (editorMode === 'create') {
      setPendingTagIds((prev) => (prev.includes(tagId) ? prev : [...prev, tagId]));
      return;
    }
    if (!selectedEntry) return;
    const res = await attachTagToEntityAction({
      entityType: 'notebook_entry',
      entityId: selectedEntry.id,
      entityLabel: selectedEntry.title,
      organizationId: scopeOrgId,
      tagId,
    });
    if (res.ok && res.tag) {
      setEntryTagsMap((prev) => {
        const cur = prev[selectedEntry.id] || [];
        if (cur.some((t) => t.id === res.tag!.id)) return prev;
        return { ...prev, [selectedEntry.id]: [...cur, res.tag!] };
      });
      setPendingTagIds((prev) => (prev.includes(res.tag!.id) ? prev : [...prev, res.tag!.id]));
    } else {
      setFeedback({ type: 'error', message: res.error || 'Erro ao vincular tag.' });
    }
  };

  const handleCreateAndAttachTag = async () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    if (editorMode === 'edit' && selectedEntry) {
      const res = await attachTagToEntityAction({
        entityType: 'notebook_entry',
        entityId: selectedEntry.id,
        entityLabel: selectedEntry.title,
        organizationId: scopeOrgId,
        name: clean,
        color: newTagColor,
      });
      if (res.ok && res.tag) {
        setScopeTags((prev) =>
          prev.some((t) => t.id === res.tag!.id) ? prev : [...prev, res.tag!]
        );
        setEntryTagsMap((prev) => {
          const cur = prev[selectedEntry.id] || [];
          if (cur.some((t) => t.id === res.tag!.id)) return prev;
          return { ...prev, [selectedEntry.id]: [...cur, res.tag!] };
        });
        setPendingTagIds((prev) => (prev.includes(res.tag!.id) ? prev : [...prev, res.tag!.id]));
        setNewTagInput('');
      } else {
        setFeedback({ type: 'error', message: res.error || 'Erro ao criar tag.' });
      }
      return;
    }

    // No modo create, vincularemos após salvar a entrada (ou se já existir na lista, marca como pendente)
    const existing = scopeTags.find((t) => t.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      setPendingTagIds((prev) => (prev.includes(existing.id) ? prev : [...prev, existing.id]));
      setNewTagInput('');
    } else {
      setFeedback({
        type: 'error',
        message: 'Salve o registro primeiro para criar novas tags ou selecione uma tag existente.',
      });
    }
  };

  const handleDetachTag = async (entryId: string, tagId: string) => {
    if (editorMode === 'create') {
      setPendingTagIds((prev) => prev.filter((id) => id !== tagId));
      return;
    }
    const res = await detachTagFromEntityAction({
      entityType: 'notebook_entry',
      entityId: entryId,
      tagId,
      organizationId: scopeOrgId,
    });
    if (res.ok) {
      setEntryTagsMap((prev) => ({
        ...prev,
        [entryId]: (prev[entryId] || []).filter((t) => t.id !== tagId),
      }));
      setPendingTagIds((prev) => prev.filter((id) => id !== tagId));
    } else {
      setFeedback({ type: 'error', message: res.error || 'Erro ao remover tag.' });
    }
  };

  const handleUploadAttachment = async (file: File) => {
    if (!activeNotebook) return;
    setUploadingAttachment(true);
    setFeedback(null);
    try {
      const session = attachmentTicket || (await ensureAttachmentTicket());
      if (!session) {
        setUploadingAttachment(false);
        return;
      }

      const folderPrefix = getNotebookAttachmentPrefix(
        scopeOrgId,
        currentUserId || 'me',
        activeNotebook.id
      );
      const folderPath = folderPrefix.replace(/\/+$/, '');

      await uploadTenantFileDirect({
        file,
        folderPath,
        ticket: session.ticket,
        serverUrl: session.serverUrl,
      });

      const newAttachment: NotebookAttachment = {
        id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
        name: file.name,
        path: `${folderPrefix}${file.name}`,
        size: file.size,
        mimeType: file.type || undefined,
        uploadedAt: new Date().toISOString(),
      };

      setEntryAttachments((prev) => [...prev, newAttachment]);
      setFeedback({ type: 'success', message: `Anexo "${file.name}" enviado.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Falha ao enviar anexo.',
      });
    } finally {
      setUploadingAttachment(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownloadAttachment = async (att: NotebookAttachment) => {
    const session = attachmentTicket || (await ensureAttachmentTicket());
    if (!session) return;
    const url = buildTenantStreamUrl(att.path, session.ticket, {
      serverUrl: session.serverUrl,
      download: true,
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNotebookId || !entryTitle.trim()) return;
    setSavingEntry(true);
    setFeedback(null);

    if (editorMode === 'create') {
      const res = await createNotebookEntryAction({
        notebookId: activeNotebookId,
        title: entryTitle.trim(),
        content: entryContent,
        entryDate,
        dimensionIds: entryDimensionIds,
        attachments: entryAttachments,
        isPinned: entryPinned,
      });

      if (res.ok && res.entry) {
        const created = res.entry;
        // Vincula tags pendentes
        const attachedTags: WorkspaceTag[] = [];
        for (const tagId of pendingTagIds) {
          const tagRes = await attachTagToEntityAction({
            entityType: 'notebook_entry',
            entityId: created.id,
            entityLabel: created.title,
            organizationId: scopeOrgId,
            tagId,
          });
          if (tagRes.ok && tagRes.tag) attachedTags.push(tagRes.tag);
        }
        if (attachedTags.length > 0) {
          setEntryTagsMap((prev) => ({ ...prev, [created.id]: attachedTags }));
        }
        setEntries((prev) => [created, ...prev]);
        setSelectedEntryId(created.id);
        setEditorMode('view');
        setFeedback({ type: 'success', message: 'Registro salvo com sucesso.' });
      } else {
        setFeedback({ type: 'error', message: res.error || 'Erro ao criar registro.' });
      }
    } else if (editorMode === 'edit' && selectedEntry) {
      const res = await updateNotebookEntryAction({
        id: selectedEntry.id,
        title: entryTitle.trim(),
        content: entryContent,
        entryDate,
        dimensionIds: entryDimensionIds,
        attachments: entryAttachments,
        isPinned: entryPinned,
      });
      if (res.ok && res.entry) {
        setEntries((prev) =>
          prev.map((item) => (item.id === res.entry!.id ? { ...item, ...res.entry! } : item))
        );
        setEditorMode('view');
        setFeedback({ type: 'success', message: 'Registro atualizado.' });
      } else {
        setFeedback({ type: 'error', message: res.error || 'Erro ao atualizar registro.' });
      }
    }

    setSavingEntry(false);
  };

  // Payload de exportação
  const exportPayload: NotebookExportPayload = useMemo(() => {
    const dimLabelById = new Map<string, string>();
    for (const d of dimensionOptions) {
      if (d.id) dimLabelById.set(d.id, d.label);
      dimLabelById.set(d.value, d.label);
    }

    return {
      notebookTitle: activeNotebook?.title || labels.singular,
      notebookDescription: activeNotebook?.description || undefined,
      scopeLabel: labels.scopeTitle,
      organizationName: activeOrg?.name,
      orgAccentColor: activeOrg?.accentColor || activeNotebook?.color || undefined,
      entries: displayedEntries.map((entry) => ({
        id: entry.id,
        title: entry.title,
        content: entry.content,
        entryDate: entry.entry_date,
        authorName: entry.author_name || undefined,
        dimensions: (entry.dimension_ids || []).map((id) => dimLabelById.get(id) || id),
        tags: (entryTagsMap[entry.id] || []).map((t) => ({ name: t.name, color: t.color })),
        links: [
          ...(entry.linked_task_ids || []).map((id) => ({ type: 'task' as const, label: id })),
          ...(entry.linked_project_ids || []).map((id) => ({ type: 'project' as const, label: id })),
        ],
        attachments: (entry.attachments || []).map((a) => ({
          name: a.name,
          size: a.size,
          path: a.path,
        })),
      })),
    };
  }, [activeNotebook, activeOrg, displayedEntries, dimensionOptions, entryTagsMap, labels]);

  return (
    <div
      className={`flex flex-col rounded-2xl border border-border-subtle bg-surface text-fg shadow-sm overflow-hidden ${className}`}
    >
      {/* Barra superior: Escopo + Ações */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-app px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary">
            <span className="material-symbols-outlined text-[20px]">
              {isOrgScope ? 'menu_book' : 'auto_stories'}
            </span>
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-fg">
              {labels.plural} {activeOrg ? `• ${activeOrg.name}` : '• Pessoal'}
            </h2>
            <p className="truncate text-[11px] text-fg-muted">{labels.scopeTitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowScopeSwitch && (
            <select
              aria-label="Selecionar escopo dos cadernos"
              value={scopeOrgId ?? '__personal__'}
              onChange={(e) => {
                const next = e.target.value === '__personal__' ? null : e.target.value;
                setScopeOrgId(next);
                setActiveNotebookId(null);
                setSelectedEntryId(null);
                setEditorMode('view');
                setAttachmentTicket(null);
              }}
              className="rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
            >
              <option value="__personal__">Pessoal (Meus Diários)</option>
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  Organização: {org.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!activeNotebook}
            onClick={() => setExportModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-fg transition hover:bg-bg-hover disabled:opacity-40 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">ios_share</span>
            <span>Exportar</span>
          </button>

          <button
            type="button"
            onClick={openCreateNotebookModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent-primary px-3 py-1.5 text-xs font-bold text-on-accent-primary transition hover:bg-accent-primary-hover cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
            <span>{labels.newButton}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between border-b px-4 py-2 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-3 text-[11px] opacity-75 hover:opacity-100 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Layout Principal: Sidebar de Cadernos + Lista de Entradas + Visualização/Editor */}
      <div className="grid min-h-[420px] lg:min-h-[480px] flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Coluna 1: Lista lateral de Diários/Cadernos */}
        <aside className="border-b border-border-subtle bg-app/50 p-3 lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
              {labels.plural} ({notebooks.length})
            </span>
          </div>

          {loadingNotebooks ? (
            <div className="py-8 text-center text-xs text-fg-muted">Carregando...</div>
          ) : notebooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border-subtle p-4 text-center text-xs text-fg-muted">
              {labels.emptyNotebooks}
            </div>
          ) : (
            <div className="space-y-1.5">
              {notebooks.map((nb) => {
                const isActive = nb.id === activeNotebookId;
                return (
                  <div
                    key={nb.id}
                    className={`group flex items-center justify-between rounded-xl border px-2.5 py-2 transition ${
                      isActive
                        ? 'border-accent-primary bg-accent-primary/10 text-fg'
                        : 'border-transparent bg-surface/60 text-fg-secondary hover:border-border-subtle hover:bg-surface'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveNotebookId(nb.id);
                        setEditorMode('view');
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                    >
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
                        style={{ backgroundColor: nb.color || '#FFCC00', color: '#111827' }}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {nb.icon || 'menu_book'}
                        </span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-fg">{nb.title || 'Sem título'}</div>
                        {nb.description && (
                          <div className="truncate text-[10px] text-fg-muted">{nb.description}</div>
                        )}
                      </div>
                    </button>

                    <div className="ml-1 hidden items-center gap-0.5 group-hover:flex shrink-0">
                      <button
                        type="button"
                        title={`Editar ${labels.singular.toLowerCase()}`}
                        onClick={() => openEditNotebookModal(nb)}
                        className="rounded-lg p-1 text-fg-muted hover:bg-bg-hover hover:text-fg cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[14px]">edit</span>
                      </button>
                      {!nb.is_default && (
                        <button
                          type="button"
                          title={`Excluir ${labels.singular.toLowerCase()}`}
                          onClick={() => void handleDeleteNotebook(nb)}
                          className="rounded-lg p-1 text-fg-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[14px]">delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Coluna 2: Lista de Entradas + Filtros */}
        <section className="flex flex-col border-b border-border-subtle lg:col-span-4 lg:border-b-0 lg:border-r">
          <div className="space-y-2 border-b border-border-subtle p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <span className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[16px] text-fg-muted">
                  search
                </span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar por título ou texto..."
                  className="w-full rounded-xl border border-border-subtle bg-app py-1.5 pl-8 pr-3 text-xs text-fg placeholder:text-fg-muted focus:border-accent-primary focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => void startCreateEntry()}
                title={activeNotebookId ? `Criar ${labels.newEntry.toLowerCase()}` : `Criar/selecionar ${labels.singular.toLowerCase()} e adicionar anotação`}
                className={`inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent-primary px-2.5 py-1.5 text-xs font-bold text-on-accent-primary transition hover:bg-accent-primary-hover cursor-pointer ${!activeNotebookId ? 'opacity-80' : ''}`}
              >
                <span className="material-symbols-outlined text-[15px]">add</span>
                <span>{labels.newEntry}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filtrar por dimensão"
                value={filterDimensionId}
                onChange={(e) => setFilterDimensionId(e.target.value)}
                className="rounded-lg border border-border-subtle bg-app px-2 py-1 text-[11px] text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
              >
                <option value="">Todas as dimensões</option>
                {dimensionOptions.map((d) => (
                  <option key={d.id || d.value} value={d.id || d.value}>
                    {d.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por tag"
                value={filterTagId}
                onChange={(e) => setFilterTagId(e.target.value)}
                className="rounded-lg border border-border-subtle bg-app px-2 py-1 text-[11px] text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
              >
                <option value="">Todas as tags</option>
                {scopeTags.map((t) => (
                  <option key={t.id} value={t.id}>
                    #{t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 flex flex-col">
            {loadingEntries ? (
              <div className="flex-1 flex items-center justify-center py-10 text-center text-xs text-fg-muted">Carregando registros...</div>
            ) : displayedEntries.length === 0 ? (
              <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-border-subtle p-6 text-center text-xs text-fg-muted">
                {labels.emptyEntries}
              </div>
            ) : (
              displayedEntries.map((entry) => {
                const isSelected = entry.id === selectedEntryId && editorMode !== 'create';
                const tags = entryTagsMap[entry.id] || [];
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setSelectedEntryId(entry.id);
                      setEditorMode('view');
                    }}
                    className={`w-full rounded-xl border p-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'border-accent-primary bg-accent-primary/10'
                        : 'border-border-subtle bg-app/40 hover:bg-bg-hover'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-1 text-xs font-bold text-fg">{entry.title}</span>
                      {entry.is_pinned && (
                        <span
                          className="material-symbols-outlined shrink-0 text-[14px] text-accent-primary"
                          title="Fixado no topo"
                        >
                          push_pin
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-fg-muted">
                      <span>{formatEntryDate(entry.entry_date)}</span>
                      {entry.author_name && <span>• {entry.author_name}</span>}
                      {(entry.attachments?.length || 0) > 0 && (
                        <span>• {entry.attachments.length} anexo(s)</span>
                      )}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[11px] text-fg-secondary">
                      {entry.content || 'Sem conteúdo.'}
                    </p>
                    {tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {tags.slice(0, 4).map((tag) => (
                          <span
                            key={tag.id}
                            className="rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-medium"
                            style={{ color: tag.color }}
                          >
                            #{tag.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Coluna 3: Visualização ou Editor da Entrada */}
        <section className="flex flex-col p-4 lg:col-span-5 overflow-y-auto">
          {editorMode === 'create' || editorMode === 'edit' ? (
            <form onSubmit={handleSaveEntry} className="flex flex-1 flex-col space-y-4">
              <div className="flex items-center justify-between border-b border-border-subtle pb-3">
                <h3 className="text-sm font-bold text-fg">
                  {editorMode === 'create' ? labels.newEntry : 'Editar Registro'}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEntryPinned((p) => !p)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                      entryPinned
                        ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                        : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">push_pin</span>
                    <span>{entryPinned ? 'Fixado' : 'Fixar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode('view')}
                    className="rounded-lg border border-border-subtle px-2.5 py-1 text-xs text-fg-secondary hover:bg-bg-hover cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                    Título
                  </label>
                  <input
                    type="text"
                    required
                    value={entryTitle}
                    onChange={(e) => setEntryTitle(e.target.value)}
                    placeholder="Título do registro..."
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-xs text-fg focus:border-accent-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                    Data
                  </label>
                  <input
                    type="date"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-xs text-fg focus:border-accent-primary focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-fg-muted">
                  Conteúdo
                </label>
                <textarea
                  rows={8}
                  value={entryContent}
                  onChange={(e) => setEntryContent(e.target.value)}
                  placeholder="Escreva suas anotações, relatos ou observações..."
                  className="w-full rounded-xl border border-border-subtle bg-app p-3 text-xs leading-relaxed text-fg focus:border-accent-primary focus:outline-none"
                />
              </div>

              {/* Dimensões */}
              {dimensionOptions.length > 0 && (
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-fg-muted">
                    Dimensões
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {dimensionOptions.map((dim) => {
                      const dimKey = dim.id || dim.value;
                      const active = entryDimensionIds.includes(dimKey);
                      return (
                        <button
                          key={dimKey}
                          type="button"
                          onClick={() =>
                            setEntryDimensionIds((prev) =>
                              prev.includes(dimKey)
                                ? prev.filter((x) => x !== dimKey)
                                : [...prev, dimKey]
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                            active
                              ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                              : 'border-border-subtle bg-app text-fg-secondary hover:bg-bg-hover'
                          }`}
                        >
                          {dim.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Tags */}
              <div className="space-y-2 rounded-xl border border-border-subtle bg-app/50 p-3">
                <label className="block text-[11px] font-semibold text-fg-muted">Tags</label>
                <div className="flex flex-wrap gap-1.5">
                  {pendingTagIds.map((tid) => {
                    const tag = scopeTags.find((t) => t.id === tid);
                    if (!tag) return null;
                    return (
                      <span
                        key={tag.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-0.5 text-[11px] font-medium"
                        style={{ color: tag.color }}
                      >
                        #{tag.name}
                        <button
                          type="button"
                          onClick={() =>
                            void handleDetachTag(selectedEntry?.id || '', tag.id)
                          }
                          className="ml-0.5 opacity-75 hover:opacity-100 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) void handleAttachExistingTag(e.target.value);
                    }}
                    className="rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[11px] text-fg cursor-pointer"
                  >
                    <option value="">+ Tag existente...</option>
                    {scopeTags
                      .filter((t) => !pendingTagIds.includes(t.id))
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.name}
                        </option>
                      ))}
                  </select>

                  {editorMode === 'edit' && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        placeholder="Nova tag..."
                        className="w-28 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] text-fg focus:border-accent-primary focus:outline-none"
                      />
                      <input
                        type="color"
                        value={newTagColor}
                        onChange={(e) => setNewTagColor(e.target.value)}
                        aria-label="Cor da tag"
                        className="h-6 w-6 cursor-pointer rounded border border-border-subtle bg-transparent"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCreateAndAttachTag()}
                        className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-semibold text-fg hover:bg-bg-hover cursor-pointer"
                      >
                        Criar
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Anexos */}
              <div className="space-y-2 rounded-xl border border-border-subtle bg-app/50 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-fg-muted">Anexos</span>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1 text-[11px] font-semibold text-accent-primary hover:bg-accent-primary/20">
                    <span className="material-symbols-outlined text-[14px]">attach_file</span>
                    <span>{uploadingAttachment ? 'Enviando...' : 'Enviar arquivo'}</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      disabled={uploadingAttachment}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadAttachment(file);
                      }}
                    />
                  </label>
                </div>
                {entryAttachments.length > 0 && (
                  <div className="space-y-1">
                    {entryAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="truncate font-medium text-fg">
                          {att.name} {att.size ? `(${formatBytes(att.size)})` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEntryAttachments((prev) => prev.filter((x) => x.id !== att.id))
                          }
                          className="ml-2 text-rose-400 hover:underline cursor-pointer"
                        >
                          Remover
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingEntry || !entryTitle.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent-primary px-4 py-2 text-xs font-bold text-on-accent-primary transition hover:bg-accent-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">save</span>
                  <span>{savingEntry ? 'Salvando...' : 'Salvar Registro'}</span>
                </button>
              </div>
            </form>
          ) : selectedEntry ? (
            <div className="flex flex-1 flex-col space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {selectedEntry.is_pinned && (
                      <span className="material-symbols-outlined text-[16px] text-accent-primary">
                        push_pin
                      </span>
                    )}
                    <h3 className="text-base font-bold text-fg">{selectedEntry.title}</h3>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-fg-muted">
                    <span>{formatEntryDate(selectedEntry.entry_date)}</span>
                    {selectedEntry.author_name && <span>• {selectedEntry.author_name}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTogglePinEntry(selectedEntry)}
                    title={selectedEntry.is_pinned ? 'Desafixar' : 'Fixar no topo'}
                    className="rounded-lg border border-border-subtle p-1.5 text-fg-muted hover:bg-bg-hover hover:text-fg cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">push_pin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEditEntry(selectedEntry)}
                    title="Editar registro"
                    className="rounded-lg border border-border-subtle p-1.5 text-fg-muted hover:bg-bg-hover hover:text-fg cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteEntry(selectedEntry)}
                    title="Excluir registro"
                    className="rounded-lg border border-border-subtle p-1.5 text-fg-muted hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                </div>
              </div>

              {/* Dimensões e Tags */}
              {((selectedEntry.dimension_ids?.length || 0) > 0 ||
                (entryTagsMap[selectedEntry.id]?.length || 0) > 0) && (
                <div className="flex flex-wrap gap-1.5">
                  {(selectedEntry.dimension_ids || []).map((dimId) => {
                    const dim = dimensionOptions.find((d) => (d.id || d.value) === dimId);
                    return (
                      <span
                        key={dimId}
                        className="rounded-lg border border-border-subtle bg-app px-2 py-0.5 text-[11px] font-medium text-fg-secondary"
                      >
                        {dim?.label || dimId}
                      </span>
                    );
                  })}
                  {(entryTagsMap[selectedEntry.id] || []).map((tag) => (
                    <span
                      key={tag.id}
                      className="rounded-lg border border-border-subtle bg-app px-2 py-0.5 text-[11px] font-semibold"
                      style={{ color: tag.color }}
                    >
                      #{tag.name}
                    </span>
                  ))}
                </div>
              )}

              {/* Conteúdo */}
              <div className="flex-1 whitespace-pre-wrap rounded-xl border border-border-subtle bg-app/40 p-4 text-xs leading-relaxed text-fg">
                {selectedEntry.content || (
                  <span className="italic text-fg-muted">Sem conteúdo registrado.</span>
                )}
              </div>

              {/* Anexos */}
              {(selectedEntry.attachments?.length || 0) > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                    Anexos ({selectedEntry.attachments.length})
                  </span>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {selectedEntry.attachments.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => void handleDownloadAttachment(att)}
                        className="flex items-center justify-between rounded-xl border border-border-subtle bg-app px-3 py-2 text-left text-xs transition hover:border-accent-primary cursor-pointer"
                      >
                        <span className="truncate font-medium text-fg">{att.name}</span>
                        <span className="material-symbols-outlined ml-2 shrink-0 text-[16px] text-accent-primary">
                          download
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <span className="material-symbols-outlined mb-2 text-3xl text-fg-muted">
                edit_note
              </span>
              <p className="text-xs text-fg-muted">
                Selecione um registro ou clique em <strong>{labels.newEntry}</strong>.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Modal Criar/Editar Diário ou Caderno */}
      {notebookModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveNotebook}
            className="w-full max-w-md space-y-4 rounded-2xl border border-border-subtle bg-surface p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-fg">
                {editingNotebook ? `Editar ${labels.singular}` : labels.newButton}
              </h3>
              <button
                type="button"
                onClick={() => setNotebookModalOpen(false)}
                className="rounded-lg p-1 text-fg-muted hover:bg-bg-hover cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg-muted">Nome</label>
              <input
                type="text"
                required
                value={nbTitle}
                onChange={(e) => setNbTitle(e.target.value)}
                placeholder={`Ex: ${isOrgScope ? 'Ata de Reuniões' : 'Diário de Bordo'}`}
                className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-xs text-fg focus:border-accent-primary focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg-muted">Descrição</label>
              <textarea
                rows={2}
                value={nbDescription}
                onChange={(e) => setNbDescription(e.target.value)}
                placeholder="Breve descrição da finalidade..."
                className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-xs text-fg focus:border-accent-primary focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-fg-muted">Ícone</label>
              <div className="flex flex-wrap gap-1.5">
                {NOTEBOOK_ICONS.map((icon) => (
                  <button
                    key={icon}
                    type="button"
                    onClick={() => setNbIcon(icon)}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border transition cursor-pointer ${
                      nbIcon === icon
                        ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                        : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">{icon}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-fg-muted">Cor</label>
              <div className="flex flex-wrap gap-2">
                {NOTEBOOK_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNbColor(color)}
                    className={`h-7 w-7 rounded-full border-2 transition cursor-pointer ${
                      nbColor === color ? 'scale-110 border-white' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNotebookModalOpen(false)}
                className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-medium text-fg-secondary hover:bg-bg-hover cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingNotebook || !nbTitle.trim()}
                className="rounded-xl bg-accent-primary px-4 py-2 text-xs font-bold text-on-accent-primary hover:bg-accent-primary-hover disabled:opacity-50 cursor-pointer"
              >
                {savingNotebook ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Exportar Caderno */}
      <NotebookExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        payload={exportPayload}
        isOrganizationScope={isOrgScope}
      />
    </div>
  );
}

export default NotebooksWorkspace;
