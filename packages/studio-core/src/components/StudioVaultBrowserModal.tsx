// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  useStudioHostAdapter,
  type VaultFolderEntry,
  type VaultFileEntry,
  type VaultListErrorCode,
} from '../host-adapter';

import type { StudioVaultRef } from './types';
import {
  DEFAULT_VAULT_SORT,
  loadVaultSortPreference,
  saveVaultSortPreference,
  sortVaultFolders,
  sortVaultFiles,
  type VaultSortPreference,
} from '../lib/vault-sorting';
import { VaultSortControl } from './VaultSortControl';

// ─────────────────────────────────────────────────────────────────────────────
// Tipos
// ─────────────────────────────────────────────────────────────────────────────

type ScopeMode = 'upload' | 'org' | 'personal';

export interface VaultBrowserSelectedItem {
  name: string;
  relativePath: string;
  streamUrl: string;
  thumbUrl?: string | null;
  vaultRef?: StudioVaultRef;
}

interface StudioVaultBrowserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (item: VaultBrowserSelectedItem) => void;
  onUploadClick: () => void;
  scope?: 'personal' | 'org';
  orgSlug?: string;
  organizationId?: string;
  orgDisplayName?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-componente: Browser de Pastas
// ─────────────────────────────────────────────────────────────────────────────

function FolderBrowser({
  scopeType,
  orgSlug,
  organizationId,
  orgDisplayName,
  onSelect,
  onUploadFallback,
}: {
  scopeType: 'org' | 'user';
  orgSlug?: string;
  organizationId?: string;
  orgDisplayName?: string;
  onSelect: (item: VaultBrowserSelectedItem) => void;
  onUploadFallback: () => void;
}) {
  const adapter = useStudioHostAdapter();
  const [currentPath, setCurrentPath] = useState('');
  const [folders, setFolders] = useState<VaultFolderEntry[]>([]);
  const [files, setFiles] = useState<VaultFileEntry[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<{ name: string; path: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<VaultListErrorCode | null>(null);
  const [sortPref, setSortPref] = useState<VaultSortPreference>(DEFAULT_VAULT_SORT);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSortPref(loadVaultSortPreference());
  }, []);

  const handleSortChange = (next: VaultSortPreference) => {
    setSortPref(next);
    saveVaultSortPreference(next);
  };

  const loadFolder = useCallback(
    async (path: string) => {
      setLoading(true);
      setError(null);
      setErrorCode(null);
      setCurrentPath(path);
      try {
        const res = await adapter.vault.listFolder({
          folder: path,
          scopeType: scopeType,
          orgSlug,
          organizationId,
        });
        if (!res.ok) {
          setError(res.error || 'Erro ao listar pasta.');
          setErrorCode(res.errorCode || 'unknown');
          setFolders([]);
          setFiles([]);
          if (res.breadcrumbs && res.breadcrumbs.length > 0) {
            setBreadcrumbs(res.breadcrumbs);
          } else {
            const rootLabel = scopeType === 'org' ? (orgDisplayName || 'Cofre da Organização') : 'Cofre Pessoal';
            const clean = path.replace(/^\/+|\/+$/g, '');
            setBreadcrumbs([
              { name: rootLabel, path: '' },
              ...(clean
                ? clean.split('/').map((seg, i, arr) => ({
                  name: seg,
                  path: arr.slice(0, i + 1).join('/'),
                }))
                : []),
            ]);
          }
        } else {
          setFolders(Array.isArray(res.folders) ? res.folders : []);
          setFiles(Array.isArray(res.files) ? res.files : []);
          setBreadcrumbs(Array.isArray(res.breadcrumbs) ? res.breadcrumbs : []);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Erro inesperado ao acessar o cofre.';
        setError(message);
        setErrorCode(
          /fetch|network|offline|timeout|503|econnrefused/i.test(message) ? 'offline' : 'unknown'
        );
      } finally {
        setLoading(false);
      }
    },
    [scopeType, orgSlug, organizationId, orgDisplayName]
  );

  // Carrega a raiz ao montar ou ao trocar o scopeType
  useEffect(() => {
    loadFolder('');
    return () => {
      abortRef.current?.abort();
    };
  }, [loadFolder]);

  const sortedFolders = sortVaultFolders(folders, sortPref);
  const imageFiles = sortVaultFiles(
    files.filter(
      (f) =>
        f.kind === 'image' ||
        /\.(jpe?g|png|webp|avif|gif|bmp|tiff?)$/i.test(f.name)
    ),
    sortPref
  );

  return (
    <div
      className="flex flex-col gap-3 flex-1 min-h-0 h-full overflow-hidden"
      style={{ flex: '1 1 0%', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      {/* Breadcrumb + Voltar + Ordenação (sempre visíveis no topo) */}
      <div className="flex items-center justify-between gap-2 min-h-[28px] shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {currentPath && (
            <button
              type="button"
              onClick={() => {
                const parent = currentPath.includes('/')
                  ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                  : '';
                loadFolder(parent);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-hover border border-border-subtle text-[11px] font-bold text-fg hover:border-accent-primary cursor-pointer shrink-0 mr-1"
              title="Voltar para a pasta anterior"
            >
              <span className="material-symbols-outlined text-[14px]">arrow_back</span>
              <span>Voltar</span>
            </button>
          )}
          {breadcrumbs.map((bc, i) => (
            <React.Fragment key={bc.path}>
              {i > 0 && (
                <span className="material-symbols-outlined text-[13px] text-fg-muted">
                  chevron_right
                </span>
              )}
              <button
                type="button"
                onClick={() => loadFolder(bc.path)}
                className={`text-[11px] font-bold truncate max-w-[140px] transition-colors cursor-pointer ${i === breadcrumbs.length - 1
                  ? 'text-[var(--accent-secondary-text)]'
                  : 'text-fg-muted hover:text-fg'
                  }`}
                title={bc.name}
              >
                {bc.name || (scopeType === 'org' ? (orgDisplayName || 'Org') : 'Pessoal')}
              </button>
            </React.Fragment>
          ))}
          {loading && (
            <span className="material-symbols-outlined text-[13px] text-fg-muted animate-spin ml-1">
              progress_activity
            </span>
          )}
        </div>
        <VaultSortControl value={sortPref} onChange={handleSortChange} compact />
      </div>

      {error && (
        <div
          role="alert"
          data-vault-error-code={errorCode || 'unknown'}
          className={`flex flex-col items-center justify-center flex-1 text-center gap-3 rounded-2xl border p-6 ${
            errorCode === 'offline'
              ? 'bg-elevated/60 border-border-strong text-fg'
              : 'bg-red-500/10 border-red-500/30 text-fg'
          }`}
        >
          <span
            className={`material-symbols-outlined text-[36px] ${
              errorCode === 'offline'
                ? 'text-[var(--accent-secondary-text)]'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {errorCode === 'forbidden' || errorCode === 'unauthorized'
              ? 'lock'
              : errorCode === 'offline'
                ? 'cloud_off'
                : errorCode === 'not_found'
                  ? 'folder_off'
                  : 'error_outline'}
          </span>
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-bold text-fg">
              {errorCode === 'forbidden'
                ? 'Acesso negado ao cofre'
                : errorCode === 'unauthorized'
                  ? 'Sessão necessária para abrir o cofre'
                  : errorCode === 'offline'
                    ? 'Servidor de arquivos indisponível'
                    : errorCode === 'not_found'
                      ? 'Pasta não encontrada'
                      : 'Não foi possível carregar esta pasta'}
            </p>
            <p className="text-xs text-fg-secondary leading-relaxed">{error}</p>
            {errorCode === 'offline' && (
              <p className="text-[11px] text-fg-muted">
                Enquanto o servidor volta a ficar online, você pode continuar usando o Upload Local.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {currentPath && (
              <button
                type="button"
                onClick={() => {
                  const parent = currentPath.includes('/')
                    ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                    : '';
                  loadFolder(parent);
                }}
                className="px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-hover border border-border-subtle text-fg font-bold text-xs cursor-pointer transition-colors"
              >
                Voltar
              </button>
            )}
            <button
              type="button"
              onClick={() => loadFolder(currentPath)}
              className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold text-xs cursor-pointer transition-colors"
            >
              Tentar novamente
            </button>
            {(errorCode === 'offline' || errorCode === 'forbidden') && (
              <button
                type="button"
                onClick={onUploadFallback}
                className="px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-hover border border-border-subtle text-fg font-bold text-xs cursor-pointer transition-colors"
              >
                Usar Upload Local
              </button>
            )}
          </div>
        </div>
      )}

      {/* Pastas */}
      {!error && folders.length > 0 && (
        <div className="flex flex-col gap-1.5 shrink-0">
          <span className="text-[10px] font-bold uppercase tracking-widest text-fg-muted">
            Pastas ({folders.length})
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-[160px] overflow-y-auto pr-1 scrollbar-thin">
            {sortedFolders.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => loadFolder(f.path)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-xl border border-border-subtle bg-surface-hover/50 hover:bg-surface-hover hover:border-accent-primary/60 text-left transition-all cursor-pointer group"
              >
                <span
                  className="material-symbols-outlined text-[18px] shrink-0 text-[var(--accent-secondary-text)]"
                  style={f.color ? { color: f.color } : undefined}
                >
                  {f.isShortcut ? 'folder_shared' : (f.icon || 'folder')}
                </span>
                <div className="min-w-0 flex-1">
                  <span className="text-[11px] font-bold text-fg truncate leading-tight block">
                    {f.name}
                  </span>
                  {f.isShortcut && (
                    <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--accent-primary-text)]">
                      Atalho{f.shortcutOwner ? ` • ${f.shortcutOwner}` : ''}
                    </span>
                  )}
                </div>
                <span className="material-symbols-outlined text-[12px] text-fg-muted group-hover:text-fg ml-auto shrink-0">
                  chevron_right
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Arquivos de imagem */}
      {!loading && !error && (
        <div
          className="flex flex-col gap-2 flex-1 min-h-0 overflow-hidden"
          style={{ flex: '1 1 0%', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <div className="flex items-center justify-between shrink-0">
            <span className="text-[10px] font-bold uppercase tracking-widest text-fg-muted">
              Imagens ({imageFiles.length})
            </span>
          </div>
          {imageFiles.length === 0 && folders.length === 0 && (
            <div
              data-vault-empty-state="folder-empty"
              className="flex flex-col items-center justify-center flex-1 text-center text-xs text-fg-muted gap-2.5 bg-elevated/40 rounded-2xl border border-dashed border-border-subtle p-6"
            >
              <span className="material-symbols-outlined text-[36px] text-fg-muted/70">
                folder_open
              </span>
              <p className="text-sm font-bold text-fg">Esta pasta está vazia</p>
              <p className="text-xs text-fg-secondary max-w-sm">
                Nenhuma imagem ou subpasta encontrada aqui. Navegue para outra pasta ou envie uma imagem do seu dispositivo.
              </p>
              <button
                type="button"
                onClick={onUploadFallback}
                className="mt-1 px-3 py-1.5 rounded-xl bg-surface hover:bg-surface-hover border border-border-subtle text-fg font-bold text-xs cursor-pointer transition-colors"
              >
                Usar Upload Local
              </button>
            </div>
          )}
          {imageFiles.length === 0 && folders.length > 0 && (
            <div
              data-vault-empty-state="no-direct-images"
              className="flex flex-col items-center justify-center flex-1 text-center text-xs text-fg-muted gap-1.5 bg-elevated/30 rounded-2xl border border-dashed border-border-subtle p-5"
            >
              <span className="material-symbols-outlined text-[28px] text-fg-muted/70">
                photo_library
              </span>
              <span className="font-semibold text-fg-secondary">
                Nenhuma imagem solta nesta pasta
              </span>
              <span className="text-[11px] text-fg-muted">
                Abra uma das pastas acima para escolher uma foto ou clique em Upload Local.
              </span>
            </div>
          )}
          {imageFiles.length > 0 && (
            <div
              className="overflow-y-auto pr-1 flex-1 min-h-0 scrollbar-thin"
              style={{ flex: '1 1 0%', minHeight: 0, overflowY: 'auto' }}
            >
              <div style={{ columnWidth: '175px', columnGap: '12px' }}>
                {imageFiles.map((file, idx) => (
                  <button
                    key={`${file.path}-${idx}`}
                    type="button"
                    onClick={() =>
                      onSelect({
                        name: file.name,
                        relativePath: file.path,
                        streamUrl: file.streamUrl,
                        thumbUrl: file.thumbUrl,
                        vaultRef: {
                          scopeType,
                          orgSlug: scopeType === 'org' ? orgSlug : undefined,
                          organizationId: scopeType === 'org' ? organizationId : undefined,
                          relativePath: file.path,
                        },
                      })
                    }
                    style={{
                      display: 'inline-block',
                      width: '100%',
                      marginBottom: '12px',
                      breakInside: 'avoid',
                    }}
                    className="group relative rounded-2xl overflow-hidden border border-border-subtle hover:border-accent-primary bg-surface/80 text-left transition-all cursor-pointer shadow-sm hover:shadow-md align-top"
                  >
                    {file.thumbUrl ? (
                      <div className="w-full bg-elevated overflow-hidden">
                        <img
                          src={file.thumbUrl}
                          alt={file.name}
                          crossOrigin="anonymous"
                          style={{ width: '100%', height: 'auto', display: 'block' }}
                          className="group-hover:scale-105 transition-transform duration-200"
                          loading="lazy"
                        />
                      </div>
                    ) : (
                      <div
                        className="w-full flex items-center justify-center bg-surface-hover"
                        style={{ aspectRatio: '4 / 3' }}
                      >
                        <span className="material-symbols-outlined text-[28px] text-fg-muted">
                          image
                        </span>
                      </div>
                    )}
                    <div className="px-2.5 py-2 bg-surface/95 border-t border-border-subtle flex items-center justify-between gap-1.5">
                      <p className="text-[11px] font-bold text-fg truncate">{file.name}</p>
                      <span className="material-symbols-outlined text-[15px] text-[var(--accent-secondary-text)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                        add_circle
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Modal Principal
// ─────────────────────────────────────────────────────────────────────────────

export function StudioVaultBrowserModal({
  isOpen,
  onClose,
  onSelect,
  onUploadClick,
  scope,
  orgSlug,
  organizationId,
  orgDisplayName,
}: StudioVaultBrowserModalProps) {
  const isPersonalLocked =
    scope === 'personal' || orgSlug === 'personal' || (!organizationId && !orgSlug);
  const [mode, setMode] = useState<ScopeMode>(isPersonalLocked ? 'personal' : 'org');
  const activeMode: ScopeMode = isPersonalLocked ? 'personal' : mode;

  useEffect(() => {
    if (isPersonalLocked) {
      setMode('personal');
    }
  }, [isPersonalLocked]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const tabs: { id: ScopeMode; label: string; icon: string; disabled?: boolean }[] = [
    {
      id: 'org',
      label: 'Cofre da Organização',
      icon: 'folder_shared',
      disabled: !orgSlug,
    },
    { id: 'personal', label: 'Cofre Pessoal', icon: 'person' },
    { id: 'upload', label: 'Upload Local', icon: 'upload_file' },
  ];
  const visibleTabs = isPersonalLocked ? tabs.filter((t) => t.id !== 'org') : tabs;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-in fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Selecionar imagem do Cofre"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="bg-surface border border-border-subtle rounded-3xl p-4 sm:p-6 w-full max-w-5xl shadow-2xl flex flex-col gap-4 text-fg overflow-hidden"
        style={{ height: '86vh', maxHeight: '86dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle pb-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[22px] text-[var(--accent-secondary-text)]">
              photo_library
            </span>
            <div>
              <h3 className="text-sm font-black text-fg uppercase tracking-wider leading-tight">
                Selecionar Imagem do Cofre
              </h3>
              <p className="text-[11px] text-fg-muted">
                Navegue pelas pastas e clique em uma foto para inserir no palco
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal do cofre"
            className="p-1.5 rounded-xl bg-surface-hover/60 text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Tabs de Modo */}
        <div className="flex gap-2 shrink-0">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              disabled={tab.disabled}
              onClick={() => {
                if (tab.id === 'upload') {
                  onUploadClick();
                  onClose();
                } else {
                  setMode(tab.id);
                }
              }}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${activeMode === tab.id && tab.id !== 'upload'
                ? 'bg-accent-secondary text-on-accent-secondary shadow-md'
                : tab.id === 'upload'
                  ? 'border border-border-subtle bg-surface-hover/70 text-fg hover:bg-surface-hover'
                  : 'border border-border-subtle bg-surface-hover/40 text-fg-secondary hover:bg-surface-hover hover:text-fg'
                }`}
            >
              <span className="material-symbols-outlined text-[16px]">{tab.icon}</span>
              <span className="truncate">{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Conteúdo */}
        <div
          className="flex-1 min-h-0 overflow-hidden"
          style={{ flex: '1 1 0%', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          {!isPersonalLocked && activeMode === 'org' && (
            <FolderBrowser
              key={`org-${orgSlug}`}
              scopeType="org"
              orgSlug={orgSlug}
              organizationId={organizationId}
              orgDisplayName={orgDisplayName}
              onSelect={(item) => {
                onSelect(item);
                onClose();
              }}
              onUploadFallback={() => {
                onUploadClick();
                onClose();
              }}
            />
          )}
          {activeMode === 'personal' && (
            <FolderBrowser
              key="personal"
              scopeType="user"
              orgDisplayName="Pessoal"
              onSelect={(item) => {
                onSelect(item);
                onClose();
              }}
              onUploadFallback={() => {
                onUploadClick();
                onClose();
              }}
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
