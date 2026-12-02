// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useStudioHostAdapter } from '../host-adapter';
import {
  ORG_DRIVE_PATHS,
  buildStudioProjectDrivePath,
  isP7AProtectedDrivePath,
} from '../lib/org-drive-paths';
import type {
  OrgDriveBreadcrumb,
  OrgDriveFileItem,
  OrgDriveFolderItem,
} from '../lib/org-drive-tree';
import {
  computeVirtualWindowRange,
  drainStudioEdgeSyncQueue,
  enqueueStudioEdgeSyncJob,
  listStudioEdgeSyncJobs,
  type StudioEdgeSyncJob,
} from '../lib/studio-local-recovery';
import { useStudioMode } from './StudioModeContext';

interface DriveSyncJobPayload {
  kind: 'mkdir' | 'vault_save';
  organizationId: string;
  orgSlug?: string;
  parentPath?: string;
  folderName?: string;
  targetFolder?: string;
  fileName?: string;
  projectId?: string;
  rawContent?: string;
}

export interface StudioProjectDriveDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  scope?: 'personal' | 'org';
  organizationId: string;
  orgSlug: string;
  userId?: string;
  projectId?: string | null;
  projectTitle?: string | null;
  projectPhase?: string | null;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function StudioProjectDriveDrawer({
  isOpen,
  onClose,
  scope = 'org',
  organizationId,
  orgSlug,
  userId: userIdProp,
  projectId,
  projectTitle,
  projectPhase,
}: StudioProjectDriveDrawerProps) {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const isPersonalScope = scope === 'personal' || !organizationId;
  const [resolvedUserId, setResolvedUserId] = useState<string>(userIdProp || '');
  const [currentPath, setCurrentPath] = useState<string>('');
  const [resolvedPhysicalPath, setResolvedPhysicalPath] = useState<string>('');
  const [wasShortcut, setWasShortcut] = useState(false);
  const [requiresP7A, setRequiresP7A] = useState(false);
  const [edgeOffline, setEdgeOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [folders, setFolders] = useState<OrgDriveFolderItem[]>([]);
  const [files, setFiles] = useState<OrgDriveFileItem[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<OrgDriveBreadcrumb[]>([
    { label: 'Drive da Organização', path: '' },
  ]);
  const [pendingJobs, setPendingJobs] = useState<StudioEdgeSyncJob<DriveSyncJobPayload>[]>([]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const offlineAlertNotifiedRef = useRef(false);
  const driveScrollRef = useRef<HTMLDivElement | null>(null);
  const [driveScrollTop, setDriveScrollTop] = useState(0);
  const [driveViewportH, setDriveViewportH] = useState(360);

  useEffect(() => {
    if (userIdProp) {
      setResolvedUserId(userIdProp);
      return;
    }
    if (adapter.auth.currentUserId) {
      setResolvedUserId(adapter.auth.currentUserId);
      return;
    }
    adapter.auth
      .getCurrentUserId?.()
      .then((uid) => {
        if (uid) setResolvedUserId(uid);
      })
      .catch(() => {});
  }, [userIdProp, adapter]);

  const reportEdgeHealth = useCallback(async (context: string) => {
    await adapter.system.reportEdgeHealth({ context }).catch(() => {});
  }, [adapter]);

  const refreshQueue = useCallback(async () => {
    if (!resolvedUserId) return;
    try {
      const jobs = await listStudioEdgeSyncJobs<DriveSyncJobPayload>(resolvedUserId);
      setPendingJobs(
        jobs.filter(
          (j) =>
            j.payload?.organizationId === organizationId ||
            (projectId && j.projectId === projectId)
        )
      );
    } catch {
      setPendingJobs([]);
    }
  }, [resolvedUserId, organizationId, projectId]);

  const loadFolder = useCallback(
    async (targetPath: string) => {
      if (!organizationId) return;
      setLoading(true);
      setErrorMsg(null);
      const res = await adapter.vault.listDriveTree({
        organizationId,
        folderPath: targetPath,
      });
      setLoading(false);

      if (!res.ok) {
        setErrorMsg(res.error || 'Falha ao carregar pastas do Drive.');
        return;
      }

      setCurrentPath(res.currentPath);
      setResolvedPhysicalPath(res.resolvedPhysicalPath);
      setWasShortcut(res.wasVirtualShortcut);
      setRequiresP7A(res.requiresP7AApproval);
      setFolders(res.folders);
      setFiles(res.files);
      setBreadcrumbs(res.breadcrumbs);
      setEdgeOffline(res.edgeOffline);

      if (res.edgeOffline && !offlineAlertNotifiedRef.current) {
        offlineAlertNotifiedRef.current = true;
        void reportEdgeHealth(`Listagem do Drive (${res.currentPath || 'raiz'}) retornou 503`);
      } else if (!res.edgeOffline && offlineAlertNotifiedRef.current) {
        offlineAlertNotifiedRef.current = false;
        void reportEdgeHealth('Retorno online detectado no Drive');
      }
    },
    [organizationId, reportEdgeHealth]
  );

  const drainPendingQueue = useCallback(
    async (forceAll = false) => {
      if (!resolvedUserId || syncingQueue) return;
      setSyncingQueue(true);
      setErrorMsg(null);

      try {
        const result = await drainStudioEdgeSyncQueue<DriveSyncJobPayload>({
          userId: resolvedUserId,
          forceAll,
          filterJob: (j) =>
            j.payload?.organizationId === organizationId ||
            Boolean(projectId && j.projectId === projectId),
          executeJob: async (job) => {
            if (job.payload?.kind === 'mkdir' && job.payload.folderName) {
              const res = await adapter.vault.createDriveFolder({
                organizationId: job.payload.organizationId,
                parentPath: job.payload.parentPath,
                folderName: job.payload.folderName,
              });
              if (res.ok) return { ok: true };
              return {
                ok: false,
                retryable: Boolean(res.edgeOffline),
                error: res.error || 'Edge offline ao criar pasta.',
              };
            }
            if (job.payload?.kind === 'vault_save' && job.payload.targetFolder && job.payload.fileName) {
              try {
                const res = await adapter.vault.saveVaultFile({
                  targetFolder: job.payload.targetFolder,
                  fileName: job.payload.fileName,
                  orgSlug: job.payload.orgSlug || orgSlug,
                  scope: 'org',
                  projectId: job.payload.projectId,
                  queuedJobId: job.jobId,
                  payload: {
                    rawContent: job.payload.rawContent || '',
                    mimeType: 'text/markdown',
                  },
                });
                if (res.ok) return { ok: true };
                return {
                  ok: false,
                  retryable: Boolean(res.edgeOffline || (res.status && res.status >= 502)),
                  error: res.error || `HTTP ${res.status || 500}`,
                };
              } catch (err) {
                return {
                  ok: false,
                  retryable: true,
                  error: err instanceof Error ? err.message : 'Rede indisponível',
                };
              }
            }
            return { ok: true };
          },
        });

        await refreshQueue();
        if (result.syncedCount > 0) {
          setNotice(`${result.syncedCount} operação(ões) da fila offline sincronizada(s) com o Edge.`);
          void reportEdgeHealth(`Drenagem da fila offline concluída (${result.syncedCount} item(ns))`);
          await loadFolder(currentPath);
        } else if (result.hitRetryableError) {
          setEdgeOffline(true);
          setNotice(
            isSimple
              ? 'O servidor local continua fora do ar. Suas alterações seguem guardadas com segurança.'
              : 'Servidor Edge indisponível (403/503). Fila preservada com retry exponencial automático.'
          );
        }
      } finally {
        setSyncingQueue(false);
      }
    },
    [
      resolvedUserId,
      syncingQueue,
      organizationId,
      projectId,
      orgSlug,
      refreshQueue,
      reportEdgeHealth,
      loadFolder,
      currentPath,
      isSimple,
    ]
  );

  useEffect(() => {
    if (!isOpen || isPersonalScope) return;
    void loadFolder('');
    void refreshQueue();
  }, [isOpen, isPersonalScope, loadFolder, refreshQueue]);

  useEffect(() => {
    if (!isOpen || isPersonalScope || typeof window === 'undefined') return;
    const onOnline = () => {
      void drainPendingQueue(true);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [isOpen, isPersonalScope, drainPendingQueue]);

  // Dreno automático com backoff exponencial respeitando `nextRetryAt` de cada job
  useEffect(() => {
    if (!isOpen || isPersonalScope || pendingJobs.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const earliest = pendingJobs.reduce(
      (min, j) => (j.nextRetryAt < min ? j.nextRetryAt : min),
      pendingJobs[0].nextRetryAt
    );
    const waitMs = Math.max(1200, Math.min(60_000, earliest - Date.now()));
    const timer = setTimeout(() => {
      void drainPendingQueue(false);
    }, waitMs);
    return () => clearTimeout(timer);
  }, [isOpen, isPersonalScope, pendingJobs, drainPendingQueue]);

  const combinedEntries = useMemo(
    () => [
      ...folders.map((folder) => ({ kind: 'folder' as const, folder })),
      ...files.map((file) => ({ kind: 'file' as const, file })),
    ],
    [folders, files]
  );

  const shouldVirtualizeDrive = combinedEntries.length > 40;
  const virtualDriveWindow = useMemo(
    () =>
      shouldVirtualizeDrive
        ? computeVirtualWindowRange(combinedEntries.length, 56, driveScrollTop, driveViewportH, 6)
        : null,
    [shouldVirtualizeDrive, combinedEntries.length, driveScrollTop, driveViewportH]
  );
  const visibleDriveEntries = useMemo(
    () =>
      virtualDriveWindow
        ? combinedEntries.slice(virtualDriveWindow.startIndex, virtualDriveWindow.endIndex)
        : combinedEntries,
    [combinedEntries, virtualDriveWindow]
  );

  if (!isOpen || isPersonalScope) return null;

  const projectWipPath =
    projectId && projectTitle ? buildStudioProjectDrivePath(projectTitle, projectId) : null;

  const handleProvision = async () => {
    setProvisioning(true);
    setNotice(null);
    setErrorMsg(null);
    const res = await adapter.vault.provisionDrive({
      organizationId,
      projectId: projectId || undefined,
      projectTitle: projectTitle || undefined,
    });
    setProvisioning(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Não foi possível provisionar as pastas.');
      return;
    }

    if (res.edgeOffline) {
      setEdgeOffline(true);
      setNotice(
        isSimple
          ? 'Pastas organizadas no sistema. Como o servidor local está offline, as pastas físicas serão criadas quando reconectar.'
          : 'Estrutura indexada no banco. O servidor Edge está offline (503) — pastas físicas serão criadas quando voltar.'
      );
      void reportEdgeHealth('Provisionamento do Drive detectou Edge offline (503)');
    } else {
      setNotice(
        isSimple
          ? 'Pastas da organização e das equipes conferidas com sucesso.'
          : `Drive pré-montado verificado (${res.provisionedFolders?.length || 15} pastas canônicas e ${res.subteamsCount || 0} subequipes).`
      );
    }
    await loadFolder(currentPath);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newFolderName.trim();
    if (!cleanName) return;
    setCreatingFolder(true);
    setErrorMsg(null);
    setNotice(null);

    const res = await adapter.vault.createDriveFolder({
      organizationId,
      parentPath: currentPath,
      folderName: cleanName,
    });
    setCreatingFolder(false);

    if (res.ok) {
      setNewFolderName('');
      setNewFolderOpen(false);
      setNotice(`Pasta "${cleanName}" criada no Drive.`);
      await loadFolder(currentPath);
      return;
    }

    if (res.edgeOffline && resolvedUserId) {
      setEdgeOffline(true);
      await enqueueStudioEdgeSyncJob<DriveSyncJobPayload>({
        userId: resolvedUserId,
        projectId: projectId || organizationId,
        action: 'mkdir',
        payload: {
          kind: 'mkdir',
          organizationId,
          orgSlug,
          parentPath: currentPath,
          folderName: cleanName,
        },
      });
      setNewFolderName('');
      setNewFolderOpen(false);
      setNotice(
        isSimple
          ? `Sem conexão no momento: a pasta "${cleanName}" foi guardada e será criada assim que reconectar.`
          : `Edge offline (503): criação de "${cleanName}" salva na fila cifrada local para envio automático.`
      );
      void refreshQueue();
      if (!offlineAlertNotifiedRef.current) {
        offlineAlertNotifiedRef.current = true;
        void reportEdgeHealth(`Criação de pasta "${cleanName}" falhou por Edge offline (503)`);
      }
      return;
    }

    setErrorMsg(res.error || 'Não foi possível criar a pasta.');
  };

  const handleSaveWipCheckpoint = async () => {
    if (!projectId || !projectTitle) return;
    const targetFolder = currentPath || projectWipPath || ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS;
    const fileName = `resumo-projeto-${Date.now()}.md`;
    const rawContent = `# ${projectTitle}\n\n- Etapa atual: ${projectPhase || 'sugestao'}\n- Registro salvo via Drive do Studio em ${new Date().toISOString()}\n`;

    setNotice(null);
    setErrorMsg(null);
    try {
      const data = await adapter.vault.saveVaultFile({
        targetFolder,
        fileName,
        orgSlug,
        scope: 'org',
        projectId,
        payload: { rawContent, mimeType: 'text/markdown' },
      });
      if (data.ok) {
        setNotice(`Registro salvo em ${data.resolvedPath || targetFolder}.`);
        await loadFolder(currentPath);
        return;
      }

      if (((data.status && data.status >= 502) || data.edgeOffline) && resolvedUserId) {
        setEdgeOffline(true);
        await enqueueStudioEdgeSyncJob<DriveSyncJobPayload>({
          userId: resolvedUserId,
          projectId,
          action: 'vault_save',
          payload: {
            kind: 'vault_save',
            organizationId,
            orgSlug,
            targetFolder,
            fileName,
            projectId,
            rawContent,
          },
        });
        setNotice(
          isSimple
            ? 'Sem conexão no momento: o registro foi guardado com segurança para envio automático.'
            : 'Edge offline (503): checkpoint salvo na fila local cifrada.'
        );
        void refreshQueue();
        return;
      }

      setErrorMsg(data.error || `Bloqueio ao gravar (${data.status || 500}).`);
    } catch {
      if (resolvedUserId) {
        setEdgeOffline(true);
        await enqueueStudioEdgeSyncJob<DriveSyncJobPayload>({
          userId: resolvedUserId,
          projectId,
          action: 'vault_save',
          payload: {
            kind: 'vault_save',
            organizationId,
            orgSlug,
            targetFolder,
            fileName,
            projectId,
            rawContent,
          },
        });
        setNotice(
          isSimple
            ? 'Sem conexão no momento: o registro foi guardado com segurança para envio automático.'
            : 'Sem conexão com o Edge: checkpoint salvo na fila local cifrada.'
        );
        void refreshQueue();
      }
    }
  };

  const currentIsProtected = requiresP7A || isP7AProtectedDrivePath(resolvedPhysicalPath);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl bg-surface border-l border-border-subtle h-full p-5 flex flex-col gap-3 shadow-2xl text-fg overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-accent-primary shrink-0">
              folder_shared
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-black uppercase tracking-wider truncate">
                {isSimple ? 'Pastas da Organização' : 'Drive Pré-Montado da Organização'}
              </h3>
              <p className="text-[11px] text-fg-muted truncate">
                {isSimple
                  ? 'Pastas compartilhadas da equipe e arquivos do projeto'
                  : '3 Pilares + Equipes + Atalhos Virtuais • Nomes legíveis e trava P7-A'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Drive"
            className="p-1 text-fg-muted hover:text-fg cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Atalhos rápidos dos 3 Pilares + Equipes + Pasta WIP do projeto */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] border-b border-border-subtle pb-2.5">
          {[
            { label: 'Raiz', path: '' },
            { label: '1 - Equipe', path: ORG_DRIVE_PATHS.TEAM_ROOT },
            { label: '2 - Administração', path: ORG_DRIVE_PATHS.ADMIN_ROOT },
            { label: '3 - Comunicação', path: ORG_DRIVE_PATHS.COMM_ROOT },
            { label: 'Equipes', path: ORG_DRIVE_PATHS.SUBTEAMS_ROOT },
            {
              label: isSimple ? 'Vídeos brutos' : 'Vídeos/brutos (Livre)',
              path: ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
            },
            {
              label: isSimple ? 'Modelos' : 'studio/modelos (Livre)',
              path: ORG_DRIVE_PATHS.STUDIO_TEMPLATES,
            },
            {
              label: isSimple ? 'Arquivos prontos' : 'studio/prontos (P7-A)',
              path: ORG_DRIVE_PATHS.STUDIO_READY,
            },
          ].map((quick) => (
            <button
              key={quick.label}
              type="button"
              onClick={() => void loadFolder(quick.path)}
              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                currentPath === quick.path
                  ? 'border-accent-primary text-accent-primary bg-app'
                  : 'border-border-subtle text-fg-secondary hover:text-fg'
              }`}
            >
              {quick.label}
            </button>
          ))}
          {projectWipPath && (
            <button
              type="button"
              onClick={() => void loadFolder(projectWipPath)}
              className="px-2 py-1 rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer"
            >
              Pasta WIP do Projeto
            </button>
          )}
        </div>

        {/* Barra de ações + Breadcrumbs */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <nav aria-label="Navegação do Drive" className="flex items-center flex-wrap gap-1 min-w-0">
            {breadcrumbs.map((bc, idx) => (
              <React.Fragment key={`${bc.path}-${idx}`}>
                {idx > 0 && <span className="text-fg-muted">/</span>}
                <button
                  type="button"
                  onClick={() => void loadFolder(bc.path)}
                  className="font-semibold text-fg-secondary hover:text-fg hover:underline cursor-pointer truncate max-w-[180px]"
                >
                  {bc.label}
                </button>
              </React.Fragment>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleProvision()}
              disabled={provisioning}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-[11px] font-semibold text-fg hover:bg-surface-hover cursor-pointer disabled:opacity-50"
            >
              {provisioning ? 'Provisionando...' : 'Provisionar Pastas'}
            </button>
            <button
              type="button"
              onClick={() => setNewFolderOpen((v) => !v)}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-[11px] font-semibold text-fg hover:bg-surface-hover cursor-pointer"
            >
              + Nova Pasta
            </button>
            {projectId && (
              <button
                type="button"
                onClick={() => void handleSaveWipCheckpoint()}
                className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover text-[11px] font-bold cursor-pointer"
              >
                Salvar Nota Aqui
              </button>
            )}
          </div>
        </div>

        {/* Indicadores de Atalho Virtual / Trava P7-A / Edge Offline 503 */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {edgeOffline ? (
            <span className="px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold">
              {isSimple
                ? 'Modo offline • Exibindo arquivos salvos recentemente'
                : 'Edge Offline (503) • Exibindo índice cacheado (`user_files_index`)'}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold">
              {isSimple ? 'Conectado' : 'Edge Online'}
            </span>
          )}
          {currentIsProtected ? (
            <span className="px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold">
              {isSimple
                ? 'Pasta oficial protegida (libera após aprovação)'
                : 'Pasta Oficial Protegida (Trava P7-A: requer fase Aprovado)'}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded border border-border-subtle text-fg-muted">
              {isSimple
                ? 'Pasta livre para rascunhos e trabalho'
                : 'Área de Trabalho Livre (WIP / Brutos / Modelos)'}
            </span>
          )}
          {wasShortcut && (
            <span className="px-2 py-0.5 rounded border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold">
              {isSimple ? 'Atalho para outra pasta' : 'Atalho Virtual resolvido'}
            </span>
          )}
        </div>

        {newFolderOpen && (
          <form
            onSubmit={handleCreateFolder}
            className="flex items-center gap-2 py-2 border-y border-border-subtle text-xs"
          >
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nome da nova subpasta..."
              className="flex-1 px-3 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
            />
            <button
              type="submit"
              disabled={creatingFolder || !newFolderName.trim()}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
            >
              {creatingFolder ? 'Criando...' : 'Criar'}
            </button>
            <button
              type="button"
              onClick={() => setNewFolderOpen(false)}
              className="px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg-muted cursor-pointer"
            >
              Cancelar
            </button>
          </form>
        )}

        {notice && (
          <div className="px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs">
            {notice}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold"
          >
            {errorMsg}
          </div>
        )}

        {/* Listagem plana (virtualizada acima de 40 itens) de pastas e arquivos */}
        <div
          ref={driveScrollRef}
          onScroll={(e) => {
            setDriveScrollTop(e.currentTarget.scrollTop);
            if (e.currentTarget.clientHeight > 0) {
              setDriveViewportH(e.currentTarget.clientHeight);
            }
          }}
          className="flex-1 overflow-y-auto divide-y divide-border-subtle border-y border-border-subtle text-xs"
        >
          {loading ? (
            <div className="py-8 text-center text-fg-muted font-mono animate-pulse">
              Carregando estrutura do Drive...
            </div>
          ) : combinedEntries.length === 0 ? (
            <div className="py-8 text-center text-fg-muted">
              Pasta vazia. Use &quot;Provisionar Pastas&quot; ou &quot;+ Nova Pasta&quot; para iniciar.
            </div>
          ) : (
            <>
              {virtualDriveWindow && virtualDriveWindow.topPaddingPx > 0 && (
                <div style={{ height: virtualDriveWindow.topPaddingPx }} aria-hidden="true" />
              )}
              {visibleDriveEntries.map((entry) =>
                entry.kind === 'folder' ? (
                  <button
                    key={entry.folder.path}
                    type="button"
                    onClick={() => void loadFolder(entry.folder.path)}
                    className="w-full h-[56px] overflow-hidden text-left px-2 hover:bg-surface-hover flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="material-symbols-outlined text-[18px] text-amber-500 shrink-0">
                        {entry.folder.isVirtualShortcut ? 'drive_file_move' : 'folder'}
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-fg block truncate leading-tight">
                          {entry.folder.displayName}
                        </span>
                        {entry.folder.isVirtualShortcut &&
                          entry.folder.shortcutTargetDisplayName && (
                            <span className="text-[10px] text-sky-600 dark:text-sky-400 block truncate leading-tight">
                              {isSimple ? 'Atalho' : 'Atalho Virtual'} →{' '}
                              {entry.folder.shortcutTargetDisplayName}
                            </span>
                          )}
                        {entry.folder.shortcutError && (
                          <span className="text-[10px] text-rose-500 block truncate leading-tight">
                            {entry.folder.shortcutError}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                      {entry.folder.requiresP7AApproval && (
                        <span className="px-1.5 py-0.5 rounded border border-rose-500/40 text-rose-600 dark:text-rose-300 font-mono">
                          {isSimple ? 'Protegida' : 'P7-A'}
                        </span>
                      )}
                      {entry.folder.isSubteamFolder && (
                        <span className="px-1.5 py-0.5 rounded border border-border-subtle text-fg-muted">
                          {isSimple ? 'Equipe' : 'Subequipe'}
                        </span>
                      )}
                      {entry.folder.fromCache && (
                        <span className="px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-600 dark:text-amber-300">
                          {isSimple ? 'Offline' : 'Cache'}
                        </span>
                      )}
                    </div>
                  </button>
                ) : (
                  <div
                    key={entry.file.path}
                    className="h-[56px] overflow-hidden px-2 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="material-symbols-outlined text-[18px] text-fg-muted shrink-0">
                        {entry.file.kind === 'image'
                          ? 'image'
                          : entry.file.kind === 'video'
                            ? 'movie'
                            : 'description'}
                      </span>
                      <div className="min-w-0">
                        <span className="font-medium text-fg block truncate leading-tight">
                          {entry.file.displayName}
                        </span>
                        <span className="text-[10px] text-fg-muted block truncate leading-tight">
                          {formatBytes(entry.file.sizeBytes)}
                          {entry.file.fromCache ? ' • Cache offline' : ''}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {entry.file.streamUrl && (
                        <a
                          href={entry.file.streamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-1 rounded border border-border-subtle text-[11px] font-semibold text-fg hover:bg-surface-hover"
                        >
                          Abrir
                        </a>
                      )}
                    </div>
                  </div>
                )
              )}
              {virtualDriveWindow && virtualDriveWindow.bottomPaddingPx > 0 && (
                <div style={{ height: virtualDriveWindow.bottomPaddingPx }} aria-hidden="true" />
              )}
            </>
          )}
        </div>

        {/* Fila persistente `studio_edge_sync_queue` (V3-Q1) */}
        <div className="pt-1 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-fg-secondary">
              {isSimple
                ? `Alterações aguardando conexão: ${pendingJobs.length} pendente(s)`
                : `Fila Offline (\`studio_edge_sync_queue\`): ${pendingJobs.length} pendente(s)`}
            </span>
            {pendingJobs.length > 0 && (
              <button
                type="button"
                onClick={() => void drainPendingQueue(true)}
                disabled={syncingQueue}
                className="px-2.5 py-1 rounded-lg border border-accent-primary text-accent-primary font-semibold text-[11px] cursor-pointer disabled:opacity-50"
              >
                {syncingQueue ? 'Sincronizando...' : 'Sincronizar Agora'}
              </button>
            )}
          </div>
          {pendingJobs.length > 0 && (
            <div className="max-h-24 overflow-y-auto divide-y divide-border-subtle border border-border-subtle rounded-lg px-2">
              {pendingJobs.map((job) => (
                <div
                  key={job.jobId}
                  className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="truncate text-fg">
                    {job.action}: {job.payload?.folderName || job.payload?.fileName || job.jobId}
                  </span>
                  <span className="text-fg-muted shrink-0">
                    {new Date(job.createdAt).toLocaleTimeString('pt-BR')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
