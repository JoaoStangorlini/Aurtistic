// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useStudio } from './StudioContext';
import type { StudioDraft, StudioEditorType, StudioVersionSummary } from './types';
import { exportSlideToPngDataUrl } from '../lib/studio-exporter';
import { preloadSlideAssets } from '../lib/canvas-renderer';
import { useStudioHostAdapter } from '../host-adapter';
import { listVersionsFromIdb, saveVersionToIdb, type StoredStudioVersion } from '../lib/studio-idb';
import { buildCompositeStudioKey, buildDefaultDraftTitle } from '../lib/studio-session-keys';

export interface StudioDraftVersionsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  projectId?: string;
  editorType?: StudioEditorType;
  onRequestPromote?: (draft: StudioDraft) => void;
}

export function StudioDraftVersionsDrawer({
  isOpen,
  onClose,
  projectId: propProjectId,
  editorType: propEditorType,
  onRequestPromote,
}: StudioDraftVersionsDrawerProps) {
  const adapter = useStudioHostAdapter();
  const {
    loadDraft,
    activeSlide,
    aspectRatio,
    slides,
    activeDraftSlot,
    activeDraftId,
    activeProjectId,
    activeEditorType,
    draftTitle,
    isCustomTitle,
    draftStatus,
    scope,
    orgSlug,
    organizationId,
    userId,
  } = useStudio();

  const effectiveEditorType: StudioEditorType = propEditorType || activeEditorType || 'imagem';
  const effectiveProjectId =
    propProjectId || activeProjectId || activeDraftId || `slot-${activeDraftSlot || 1}`;
  const scopeKey =
    scope === 'personal'
      ? userId
        ? `personal:${userId}`
        : 'personal'
      : organizationId
        ? `org:${organizationId}`
        : orgSlug
          ? `org:${orgSlug}`
          : 'org:default';
  const compositeKey = buildCompositeStudioKey({
    scopeId: scopeKey,
    editorType: effectiveEditorType,
    projectId: effectiveProjectId,
  });

  const [versions, setVersions] = useState<StudioVersionSummary[]>([]);
  const [localVersionsMap, setLocalVersionsMap] = useState<Map<string, StoredStudioVersion>>(new Map());
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [comparingDraft, setComparingDraft] = useState<StudioDraft | null>(null);
  const [snapshotName, setSnapshotName] = useState('');
  const [currentPreview, setCurrentPreview] = useState<string>('');
  const [comparePreview, setComparePreview] = useState<string>('');

  const fetchVersionsOnDemand = useCallback(async () => {
    if (!isOpen) return;
    setLoadingVersions(true);
    setVersionsError(null);
    try {
      const [localList, remoteRes] = await Promise.all([
        listVersionsFromIdb(compositeKey, userId).catch(() => []),
        adapter.versions
          ? adapter.versions.list({
              scope: scope === 'personal' ? 'personal' : 'org',
              orgSlug: orgSlug || undefined,
              projectId: effectiveProjectId,
              editorType: effectiveEditorType,
              limit: 25,
              offset: 0,
            })
          : Promise.resolve({ ok: true, versions: [] as StudioVersionSummary[] }),
      ]);

      const localMap = new Map<string, StoredStudioVersion>();
      for (const lv of localList) {
        if (lv.projectId === effectiveProjectId && lv.editorType === effectiveEditorType) {
          localMap.set(lv.id, lv);
        }
      }
      setLocalVersionsMap(localMap);

      const mergedMap = new Map<string, StudioVersionSummary>();
      for (const lv of localList) {
        if (lv.projectId === effectiveProjectId && lv.editorType === effectiveEditorType) {
          mergedMap.set(lv.id, lv);
        }
      }
      if (remoteRes.ok && Array.isArray(remoteRes.versions)) {
        for (const rv of remoteRes.versions) {
          if (rv.projectId === effectiveProjectId && rv.editorType === effectiveEditorType) {
            mergedMap.set(rv.id, rv);
          }
        }
      }

      const sorted = Array.from(mergedMap.values()).sort(
        (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      );
      setVersions(sorted);
    } catch {
      setVersionsError('Não foi possível carregar o histórico de versões.');
    } finally {
      setLoadingVersions(false);
    }
  }, [isOpen, compositeKey, userId, adapter.versions, scope, orgSlug, effectiveProjectId, effectiveEditorType]);

  // Busca sob demanda apenas ao abrir o drawer de Versões (zero custo na abertura do editor)
  useEffect(() => {
    if (!isOpen) {
      setComparingDraft(null);
      return;
    }
    void fetchVersionsOnDemand();
  }, [isOpen, fetchVersionsOnDemand]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !comparingDraft) {
      setCurrentPreview('');
      setComparePreview('');
      return;
    }
    let active = true;
    (async () => {
      try {
        await preloadSlideAssets(activeSlide);
        const curUrl = exportSlideToPngDataUrl(activeSlide, aspectRatio, 0.25);
        if (active) setCurrentPreview(curUrl);
        if (comparingDraft.slides[0]) {
          await preloadSlideAssets(comparingDraft.slides[0]);
          const cmpUrl = exportSlideToPngDataUrl(
            comparingDraft.slides[0],
            comparingDraft.aspectRatio,
            0.25
          );
          if (active) setComparePreview(cmpUrl);
        }
      } catch {
        // Ignora erro de renderização de preview
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen, comparingDraft, activeSlide, aspectRatio]);

  if (!isOpen) return null;

  const buildCurrentSnapshotDraft = (label?: string): StudioDraft => ({
    id: effectiveProjectId,
    draftId: effectiveProjectId,
    slotIndex: (activeDraftSlot || 1) as 1 | 2 | 3,
    editorType: effectiveEditorType,
    scope: scope === 'personal' ? 'personal' : 'org',
    scopeKey,
    title: label || draftTitle || buildDefaultDraftTitle(effectiveEditorType),
    isCustomTitle,
    draftStatus,
    aspectRatio,
    updatedAt: new Date().toISOString(),
    slides,
  });

  const handleSaveNamedSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = snapshotName.trim();
    if (!cleanLabel || savingVersion) return;
    setSavingVersion(true);
    setVersionsError(null);

    const snapshotDraft = buildCurrentSnapshotDraft(cleanLabel);
    const localId = `ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();

    try {
      let savedSummary: StudioVersionSummary = {
        id: localId,
        projectId: effectiveProjectId,
        editorType: effectiveEditorType,
        scopeKey,
        title: cleanLabel,
        aspectRatio,
        slidesCount: slides.length,
        createdAt: nowIso,
        label: cleanLabel,
        source: 'manual',
      };

      if (adapter.versions) {
        const res = await adapter.versions.save({
          scope: scope === 'personal' ? 'personal' : 'org',
          orgSlug: orgSlug || undefined,
          projectId: effectiveProjectId,
          editorType: effectiveEditorType,
          label: cleanLabel,
          source: 'manual',
          draft: snapshotDraft,
        });
        if (res.ok && res.version) {
          savedSummary = res.version;
        }
      }

      const localEntry: StoredStudioVersion = {
        ...savedSummary,
        compositeProjectKey: compositeKey,
        userId: userId || undefined,
        draft: snapshotDraft,
      };
      await saveVersionToIdb(localEntry);

      setLocalVersionsMap((prev) => {
        const next = new Map(prev);
        next.set(localEntry.id, localEntry);
        return next;
      });
      setVersions((prev) => [savedSummary, ...prev.filter((v) => v.id !== savedSummary.id)]);
      setSnapshotName('');
    } catch {
      setVersionsError('Erro ao salvar snapshot de versão.');
    } finally {
      setSavingVersion(false);
    }
  };

  const resolveVersionDraft = async (version: StudioVersionSummary): Promise<StudioDraft | null> => {
    if (version.projectId !== effectiveProjectId || version.editorType !== effectiveEditorType) {
      setVersionsError('Bloqueado: versão pertence a outro projeto ou editor.');
      return null;
    }
    const localMatch = localVersionsMap.get(version.id);
    if (localMatch?.draft) {
      return localMatch.draft;
    }
    if (adapter.versions) {
      const res = await adapter.versions.get({
        scope: scope === 'personal' ? 'personal' : 'org',
        orgSlug: orgSlug || undefined,
        projectId: effectiveProjectId,
        editorType: effectiveEditorType,
        versionId: version.id,
      });
      if (res.ok && res.version?.draft) {
        if (
          res.version.projectId !== effectiveProjectId ||
          res.version.editorType !== effectiveEditorType
        ) {
          setVersionsError('Bloqueado: resposta não corresponde ao projeto ativo.');
          return null;
        }
        return res.version.draft;
      }
    }
    return null;
  };

  const handleRestoreVersion = async (version: StudioVersionSummary) => {
    setRestoringId(version.id);
    setVersionsError(null);
    try {
      const draft = await resolveVersionDraft(version);
      if (!draft) {
        setVersionsError('Não foi possível carregar os dados desta versão.');
        return;
      }
      loadDraft({
        ...draft,
        draftId: effectiveProjectId,
        editorType: effectiveEditorType,
      });
      onClose();
    } finally {
      setRestoringId(null);
    }
  };

  const handleCompareVersion = async (version: StudioVersionSummary) => {
    if (comparingDraft?.id === version.id) {
      setComparingDraft(null);
      return;
    }
    const draft = await resolveVersionDraft(version);
    if (draft) {
      setComparingDraft({ ...draft, id: version.id });
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs animate-in fade-in"
    >
      <div className="w-full max-w-md bg-surface border-l border-border-subtle h-full p-5 flex flex-col gap-4 shadow-2xl text-fg">
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-amber-500 dark:text-[#FFCC00]">
                history
              </span>
              <h3 className="text-sm font-bold text-fg uppercase tracking-wider truncate">
                Versões deste Projeto
              </h3>
            </div>
            <p className="text-[10px] font-mono text-fg-muted truncate mt-0.5">
              {draftTitle} · {effectiveEditorType.toUpperCase()} · {effectiveProjectId.slice(0, 18)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-fg-muted hover:text-fg rounded-lg cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Salvar Snapshot Nomeado */}
        <form
          onSubmit={handleSaveNamedSnapshot}
          className="p-3 rounded-2xl bg-surface-hover/50 border border-border-subtle space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] text-fg-secondary">
            <span className="font-bold flex items-center gap-1">
              <span className="material-symbols-outlined text-[14px] text-amber-500 dark:text-[#FFCC00]">
                bookmark
              </span>
              <span>Criar Ponto de Versão</span>
            </span>
            <span className="text-[10px] font-mono text-fg-muted">Isolado neste projeto</span>
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              placeholder="Ex: Layout base, Versão final..."
              value={snapshotName}
              onChange={(e) => setSnapshotName(e.target.value)}
              className="flex-1 px-2.5 py-1.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg placeholder:text-fg-muted focus:outline-hidden focus:border-amber-400"
            />
            <button
              type="submit"
              disabled={!snapshotName.trim() || savingVersion}
              className="px-3 py-1.5 rounded-xl bg-[#FFCC00] text-black font-bold text-xs hover:bg-[#FFD633] transition-all disabled:opacity-40 cursor-pointer shadow-xs"
            >
              {savingVersion ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>

        {versionsError && (
          <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-400">
            {versionsError}
          </div>
        )}

        {/* Lista de Versões do Projeto Atual */}
        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 scrollbar-thin">
          {loadingVersions ? (
            <div className="py-8 text-center text-xs text-fg-muted animate-pulse">
              Carregando histórico de versões...
            </div>
          ) : versions.length === 0 ? (
            <div className="p-5 rounded-2xl border border-dashed border-border-subtle text-center text-xs text-fg-muted space-y-1">
              <p className="font-bold text-fg">Nenhuma versão salva ainda para este projeto.</p>
              <p>Crie um ponto de versão acima para salvar um snapshot isolado.</p>
            </div>
          ) : (
            versions.map((ver) => (
              <div
                key={ver.id}
                className="p-3.5 rounded-2xl border border-border-subtle bg-surface-hover/40 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-amber-400/20 text-amber-600 dark:text-amber-300 font-mono text-[10px] font-bold">
                    {ver.editorType.toUpperCase()} · {ver.aspectRatio}
                  </span>
                  <span className="text-[10px] text-fg-muted font-mono">
                    {new Date(ver.createdAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-fg truncate">{ver.title}</h4>
                  <span className="text-[10px] text-fg-muted">
                    {ver.slidesCount} tela(s) · {ver.source === 'manual' ? 'Snapshot manual' : 'Auto-save'}
                  </span>
                </div>

                <div className="flex items-center gap-2 pt-1 border-t border-border-subtle">
                  <button
                    type="button"
                    disabled={restoringId === ver.id}
                    onClick={() => void handleRestoreVersion(ver)}
                    className="flex-1 py-1.5 rounded-xl bg-[#FFCC00] text-black font-bold text-xs hover:bg-[#FFD633] transition-all cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {restoringId === ver.id ? 'Restaurando...' : 'Restaurar'}
                  </button>
                  {scope !== 'personal' && onRequestPromote && (
                    <button
                      type="button"
                      onClick={async () => {
                        const d = await resolveVersionDraft(ver);
                        if (d) {
                          onClose();
                          onRequestPromote(d);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-accent-primary text-white font-bold text-xs cursor-pointer"
                    >
                      Enviar p/ Org
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCompareVersion(ver)}
                    className="px-3 py-1.5 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg text-xs font-semibold cursor-pointer"
                  >
                    {comparingDraft?.id === ver.id ? 'Fechar' : 'Comparar'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Painel de Comparação Lado a Lado Visual */}
        {comparingDraft && (
          <div className="p-3 rounded-2xl bg-surface border border-amber-400/40 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1">
                <span className="material-symbols-outlined text-[15px]">compare</span>
                <span>Comparação Visual (Lado a Lado)</span>
              </span>
              <button
                type="button"
                onClick={() => setComparingDraft(null)}
                className="text-fg-muted hover:text-fg cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[10px]">
              <div className="p-2 rounded-xl bg-surface-hover border border-border-subtle flex flex-col items-center gap-1.5">
                <span className="text-fg-secondary font-bold block text-center">CANVAS ATUAL</span>
                {currentPreview ? (
                  <img
                    src={currentPreview}
                    alt="Canvas Atual"
                    className="w-full h-24 object-contain rounded-lg border border-border-subtle bg-surface"
                  />
                ) : (
                  <div className="w-full h-24 bg-surface rounded-lg flex items-center justify-center text-fg-muted">
                    Sem preview
                  </div>
                )}
                <span className="text-fg truncate block max-w-full">{activeSlide.title}</span>
              </div>
              <div className="p-2 rounded-xl bg-amber-400/10 border border-amber-400/30 flex flex-col items-center gap-1.5">
                <span className="text-amber-600 dark:text-amber-300 font-bold block text-center">
                  VERSÃO SELECIONADA
                </span>
                {comparePreview ? (
                  <img
                    src={comparePreview}
                    alt="Versão Salva"
                    className="w-full h-24 object-contain rounded-lg border border-border-subtle bg-surface"
                  />
                ) : (
                  <div className="w-full h-24 bg-surface rounded-lg flex items-center justify-center text-fg-muted">
                    Sem preview
                  </div>
                )}
                <span className="text-fg truncate block max-w-full">{comparingDraft.title}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
