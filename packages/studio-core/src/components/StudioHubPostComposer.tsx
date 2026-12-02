// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  HUB_BLOCK_CATALOG,
  HUB_CHANNELS,
  buildPedagogicalSuggestions,
  createHubBlock,
  mergeMethodologyIntoHubBlocks,
  stripStudioBlockMeta,
  type HubBlockType,
  type HubChannel,
  type HubContentBlock,
} from '../lib/hub-methodology-kit';
import { parseProjectMethodology } from '../lib/methodology-schema';
import { useStudioHostAdapter } from '../host-adapter';
import { StudioHubBlockEditor } from './StudioHubBlockEditor';
import type { StudioApprovalCapabilities, StudioProject } from '../types/studio-projects';

const HUB_CATEGORIES = [
  'Lab-Div',
  'Mentorados Lab-Div',
  'Laboratórios',
  'Pesquisadores',
  'Bastidores da Ciência',
  'Eventos',
  'Nossa História',
  'Uso Didático',
  'Convivência',
  'Central de Anotações',
  'Mural do Deu Ruim',
  'Outros',
  'Arte',
] as const;

const HUB_INSTITUTES = [
  { id: 'ifusp', name: 'IFUSP' },
  { id: 'ime', name: 'IME' },
  { id: 'iag', name: 'IAG' },
  { id: 'igc', name: 'IGC' },
  { id: 'io', name: 'IO' },
  { id: 'outro', name: 'Outro' },
] as const;

export interface StudioHubPostComposerProps {
  project?: StudioProject | null;
  orgSlug: string;
  capabilities?: StudioApprovalCapabilities | null;
  initialPreviewDataUrl?: string | null;
  onProjectUpdated?: (updated: StudioProject) => void;
  onOpenVisualCanvas?: () => void;
}

interface StoredHubMeta {
  title?: string;
  description?: string;
  category?: string;
  languageRegister?: 'nerd_geek' | 'artistica' | 'jovem' | 'academica';
  institute?: string;
  eventYear?: string;
  tags?: string[];
  docsLink?: string;
  driveLink?: string;
  contentBlocks?: HubContentBlock[];
  lastHubPostId?: string | null;
}

const RELEVANCE_BADGE: Record<'high' | 'medium' | 'optional', { label: string; cls: string }> = {
  high: {
    label: 'Recomendada',
    cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  },
  medium: {
    label: 'Complementar',
    cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  optional: {
    label: 'Opcional',
    cls: 'bg-elevated text-fg-muted',
  },
};

export function StudioHubPostComposer({
  project,
  orgSlug,
  capabilities,
  initialPreviewDataUrl,
  onProjectUpdated,
  onOpenVisualCanvas,
}: StudioHubPostComposerProps) {
  const adapter = useStudioHostAdapter();
  const isLocked = project?.phase === 'aprovado';
  const storedMeta = (project?.hub_post_metadata || {}) as StoredHubMeta;

  const methodologyDoc = useMemo(
    () =>
      project
        ? parseProjectMethodology({
            methodology_json: project.methodology_json,
            objectives_markdown: project.objectives_markdown,
            methodology_markdown: project.methodology_markdown,
            target_audience: project.target_audience,
            summary: project.summary,
          })
        : parseProjectMethodology({}),
    [project]
  );

  const initialChannel: HubChannel =
    project?.hub_channel === 'arte' || project?.hub_channel === 'logs'
      ? project.hub_channel
      : 'fluxo';

  const [hubChannel, setHubChannel] = useState<HubChannel>(initialChannel);
  const [title, setTitle] = useState<string>(
    () => storedMeta.title || project?.title || ''
  );
  const [description, setDescription] = useState<string>(
    () => storedMeta.description || project?.summary || methodologyDoc.summary || ''
  );
  const [category, setCategory] = useState<string>(() => {
    if (storedMeta.category) return storedMeta.category;
    return (
      HUB_CHANNELS.find((ch) => ch.id === initialChannel)?.suggestedHubCategory || 'Lab-Div'
    );
  });
  const [languageRegister, setLanguageRegister] = useState<
    'nerd_geek' | 'artistica' | 'jovem' | 'academica'
  >(
    storedMeta.languageRegister ||
      (methodologyDoc.languageRegister as 'nerd_geek' | 'artistica' | 'jovem' | 'academica') ||
      'academica'
  );
  const [institute, setInstitute] = useState<string>(storedMeta.institute || 'ifusp');
  const [eventYear, setEventYear] = useState<string>(
    storedMeta.eventYear || String(new Date().getFullYear())
  );
  const [tagsRaw, setTagsRaw] = useState<string>(() =>
    Array.isArray(storedMeta.tags)
      ? storedMeta.tags.join(', ')
      : Array.isArray(project?.tags)
        ? project.tags.join(', ')
        : ''
  );
  const [blocks, setBlocks] = useState<HubContentBlock[]>(() => {
    if (Array.isArray(storedMeta.contentBlocks) && storedMeta.contentBlocks.length > 0) {
      return storedMeta.contentBlocks;
    }
    return [createHubBlock('text')];
  });

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sendingMode, setSendingMode] = useState<'publish' | 'draft' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [openEnviarUrl, setOpenEnviarUrl] = useState<string | null>(null);
  const [overrideEnabled, setOverrideEnabled] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  const mediaBlocksCatalog = useMemo(
    () => HUB_BLOCK_CATALOG.filter((b) => b.group === 'media'),
    []
  );
  const pedagogicalBlocksCatalog = useMemo(
    () => HUB_BLOCK_CATALOG.filter((b) => b.group === 'pedagogical'),
    []
  );
  const suggestions = useMemo(
    () => buildPedagogicalSuggestions(methodologyDoc, blocks, hubChannel),
    [methodologyDoc, blocks, hubChannel]
  );

  const isProjectMode = Boolean(project?.id);
  const isApprovedProject = project?.phase === 'aprovado';
  const canOverride = Boolean(capabilities?.canOverridePublish);
  const overrideValid = canOverride && overrideEnabled && overrideReason.trim().length >= 5;
  const isPublishBlocked = isProjectMode && !isApprovedProject && !overrideValid;

  const handleSelectChannel = (nextChannel: HubChannel) => {
    setHubChannel(nextChannel);
    const prevDefault = HUB_CHANNELS.find((c) => c.id === hubChannel)?.suggestedHubCategory;
    const nextDefault =
      HUB_CHANNELS.find((c) => c.id === nextChannel)?.suggestedHubCategory || 'Lab-Div';
    if (!category || category === prevDefault || nextChannel === 'arte') {
      setCategory(nextDefault);
    }
    if (nextChannel === 'arte') {
      setLanguageRegister('artistica');
    }
  };

  const handleAddBlock = (type: HubBlockType) => {
    setBlocks((prev) => [...prev, createHubBlock(type)]);
    setAddMenuOpen(false);
  };

  const handlePullFromMethodology = () => {
    setErrorNotice(null);
    const merged = mergeMethodologyIntoHubBlocks(blocks, methodologyDoc, {
      channel: hubChannel,
      projectTitle: title || project?.title,
    });
    setBlocks(merged.blocks);
    const parts: string[] = [];
    if (merged.addedTypes.length > 0) {
      parts.push(`${merged.addedTypes.length} bloco(s) adicionado(s)`);
    }
    if (merged.filledEmptyTypes.length > 0) {
      parts.push(`${merged.filledEmptyTypes.length} bloco(s) vazio(s) preenchido(s)`);
    }
    if (merged.preservedExistingTypes.length > 0) {
      parts.push(`${merged.preservedExistingTypes.length} bloco(s) já editado(s) preservado(s)`);
    }
    setNotice(
      parts.length > 0
        ? `Metodologia aplicada (não destrutivo): ${parts.join(' • ')}.`
        : 'Nenhuma dimensão preenchida na Metodologia para mesclar ainda.'
    );
  };

  const handleSaveToProject = async () => {
    if (!project?.id) return;
    setSaving(true);
    setErrorNotice(null);
    const parsedTags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const res = await adapter.projects.saveHubPost({
      projectId: project.id,
      hubChannel,
      hubPostMetadata: {
        title: title.trim(),
        description: description.trim(),
        category,
        languageRegister,
        institute,
        eventYear,
        tags: parsedTags,
        contentBlocks: blocks,
        updatedAt: new Date().toISOString(),
      },
    });
    setSaving(false);
    if (!res.ok) {
      setErrorNotice(res.error || 'Erro ao salvar rascunho no projeto.');
      return;
    }
    if (res.project) onProjectUpdated?.(res.project);
    setNotice('Compositor HUB salvo no projeto!');
  };

  const handleDispatchToHub = async (mode: 'publish' | 'draft') => {
    setErrorNotice(null);
    setNotice(null);
    setOpenEnviarUrl(null);

    if (isPublishBlocked) {
      setErrorNotice('Envio ao HUB bloqueado antes da fase Aprovado (P7-A).');
      return;
    }
    if (!title.trim()) {
      setErrorNotice('Informe um título para a publicação do HUB.');
      return;
    }
    if (blocks.length === 0 && !initialPreviewDataUrl) {
      setErrorNotice('Adicione pelo menos um bloco antes de enviar ao HUB.');
      return;
    }

    setSendingMode(mode);
    const parsedTags = tagsRaw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const cleanBlocks = stripStudioBlockMeta(blocks);

    try {
      const isInsideIframe =
        typeof window !== 'undefined' && window.parent && window.parent !== window;

      if (isInsideIframe) {
        let publishToken: string | undefined;
        if (project?.id) {
          const authJson = await adapter.hubBridge.authorizePublish({
            projectId: project.id,
            orgSlug,
            hubChannel,
            targetMode: mode,
            isOverride: !isApprovedProject && overrideEnabled,
            overrideReason: overrideReason.trim() || undefined,
          });
          if (!authJson.publishToken && authJson.error) {
            setErrorNotice(authJson.error || 'Autorização P7-A negada.');
            setSendingMode(null);
            return;
          }
          publishToken = authJson.publishToken;
        }

        let targetOrigin = '*';
        if (document.referrer) {
          try {
            targetOrigin = new URL(document.referrer).origin;
          } catch {}
        }

        window.parent.postMessage(
          {
            type: 'AURTISTIC_STUDIO_PUBLISH_HUB',
            payload: {
              orgSlug,
              projectId: project?.id || undefined,
              hubChannel,
              mode,
              title: title.trim(),
              body: description.trim(),
              description: description.trim(),
              category,
              languageRegister,
              institute,
              eventYear,
              tags: parsedTags,
              contentBlocks: cleanBlocks,
              imageDataUrl: initialPreviewDataUrl || '',
              publishToken,
            },
          },
          targetOrigin
        );
        setNotice(
          mode === 'draft'
            ? 'Rascunho enviado para o frame do HUB LabDiv!'
            : 'Publicação enviada para confirmação no HUB LabDiv!'
        );
        setSendingMode(null);
        return;
      }

      const data = await adapter.hubBridge.publishToHub({
        orgSlug,
        projectId: project?.id || null,
        hubChannel,
        mode,
        draftId: storedMeta.lastHubPostId || null,
        title: title.trim(),
        description: description.trim(),
        category,
        languageRegister,
        institute,
        eventYear,
        tags: parsedTags,
        contentBlocks: cleanBlocks,
        imageDataUrl: initialPreviewDataUrl || undefined,
        isOverride: !isApprovedProject && overrideEnabled,
        overrideReason: overrideReason.trim() || undefined,
      });
      if (!data.ok) {
        setErrorNotice(data.error || 'Falha ao enviar para o HUB LabDiv.');
        setSendingMode(null);
        return;
      }

      setNotice(data.message || 'Enviado ao HUB LabDiv!');
      if (data.openEnviarUrl) {
        setOpenEnviarUrl(adapter.hubBridge.resolveEnviarHref(String(data.openEnviarUrl)));
      }
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Erro de rede ao enviar ao HUB.');
    } finally {
      setSendingMode(null);
    }
  };

  return (
    <div className="backdrop-card space-y-4 text-xs">
      {/* Cabeçalho & Seletor de Canal (Fluxo | Arte | Logs) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle">
        <div className="space-y-0.5">
          <h3 className="text-sm font-black text-fg flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[18px] text-accent-primary">
              hub
            </span>
            <span>Compositor HUB /enviar ({blocks.length} blocos)</span>
          </h3>
          <p className="text-[11px] text-fg-muted">
            Monte publicações com os 21 blocos reais do HUB LabDiv sem apagar edições ao puxar da Metodologia.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-elevated border border-border-subtle">
          {HUB_CHANNELS.map((ch) => {
            const active = hubChannel === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                disabled={isLocked}
                onClick={() => handleSelectChannel(ch.id)}
                title={ch.description}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-accent-primary text-on-accent-primary shadow-sm'
                    : 'text-fg-secondary hover:text-fg'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">{ch.icon}</span>
                <span>{ch.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Barra de Ações: Metodologia + Adicionar Bloco + Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLocked}
            onClick={handlePullFromMethodology}
            className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <span>⚡ Puxar da Metodologia</span>
          </button>

          <div className="relative" ref={addMenuRef}>
            <button
              type="button"
              disabled={isLocked}
              onClick={() => setAddMenuOpen((prev) => !prev)}
              className="px-3 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              <span>Adicionar Bloco</span>
            </button>

            {addMenuOpen && (
              <div className="absolute left-0 top-11 z-40 w-[min(92vw,620px)] p-4 rounded-2xl bg-surface border border-border-subtle shadow-2xl grid grid-cols-1 sm:grid-cols-2 gap-4 max-h-[65vh] overflow-y-auto">
                <div className="space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-wider text-sky-600 dark:text-sky-400">
                    Mídia &amp; Estrutura ({mediaBlocksCatalog.length})
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {mediaBlocksCatalog.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => handleAddBlock(item.type)}
                        className="p-2 rounded-lg border border-border-subtle hover:bg-surface-hover text-left flex items-center gap-1.5 cursor-pointer"
                        title={item.description}
                      >
                        <span className="material-symbols-outlined text-[16px] text-sky-500 shrink-0">
                          {item.icon}
                        </span>
                        <span className="text-[11px] font-semibold text-fg truncate">
                          {item.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-wider text-rose-600 dark:text-rose-400">
                    Pedagógico &amp; HSEC ({pedagogicalBlocksCatalog.length})
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {pedagogicalBlocksCatalog.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() => handleAddBlock(item.type)}
                        className="p-2 rounded-lg border border-border-subtle hover:bg-surface-hover text-left flex items-center gap-2 cursor-pointer"
                        title={item.description}
                      >
                        <span className="material-symbols-outlined text-[16px] text-rose-500 shrink-0">
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-fg truncate">
                            {item.label}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {onOpenVisualCanvas && (
            <button
              type="button"
              onClick={onOpenVisualCanvas}
              className="px-3 py-2 rounded-xl border border-border-subtle hover:bg-surface-hover font-semibold text-fg-secondary hover:text-fg flex items-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">palette</span>
              <span>Editor Visual (Canvas)</span>
            </button>
          )}
        </div>

        {project?.id && !isLocked && (
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveToProject}
            className="px-3 py-2 rounded-xl border border-border-subtle bg-elevated hover:bg-surface-hover font-bold text-fg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[16px]">save</span>
            <span>{saving ? 'Salvando...' : 'Salvar Rascunho no Projeto'}</span>
          </button>
        )}
      </div>

      {notice && (
        <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 font-semibold flex flex-wrap items-center justify-between gap-2">
          <span>{notice}</span>
          {openEnviarUrl && (
            <a
              href={openEnviarUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 inline-flex items-center gap-1"
            >
              <span>Abrir em /enviar</span>
              <span className="material-symbols-outlined text-[14px]">open_in_new</span>
            </a>
          )}
        </div>
      )}

      {errorNotice && (
        <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-800 dark:text-rose-200 font-semibold">
          {errorNotice}
        </div>
      )}

      {/* Metadados da Submissão */}
      <div className="p-3.5 rounded-xl border border-border-subtle bg-elevated/40 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Título no HUB (máx. 60 caracteres)
            </label>
            <input
              type="text"
              maxLength={60}
              disabled={isLocked}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Título da publicação científica..."
              className="w-full px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs font-bold text-fg focus:outline-none focus:border-accent-primary"
            />
          </div>
          <div className="md:col-span-3 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Categoria
            </label>
            <select
              disabled={isLocked}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            >
              {HUB_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Linguagem
            </label>
            <select
              disabled={isLocked}
              value={languageRegister}
              onChange={(e) =>
                setLanguageRegister(
                  e.target.value as 'nerd_geek' | 'artistica' | 'jovem' | 'academica'
                )
              }
              className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            >
              <option value="jovem">Jovem</option>
              <option value="nerd_geek">Nerd / Geek</option>
              <option value="artistica">Artística</option>
              <option value="academica">Acadêmica</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Resumo / Descrição
            </label>
            <input
              type="text"
              maxLength={234}
              disabled={isLocked}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Breve descrição exibida no card do feed..."
              className="w-full px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Instituto
            </label>
            <select
              disabled={isLocked}
              value={institute}
              onChange={(e) => setInstitute(e.target.value)}
              className="w-full px-2 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            >
              {HUB_INSTITUTES.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Ano
            </label>
            <input
              type="text"
              maxLength={4}
              disabled={isLocked}
              value={eventYear}
              onChange={(e) => setEventYear(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
              Tags
            </label>
            <input
              type="text"
              disabled={isLocked}
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="física, óptica..."
              className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Lista de Blocos Editáveis (21 tipos reais) */}
      <div className="space-y-2.5">
        {blocks.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-border-subtle text-center text-fg-muted space-y-2">
            <p>Nenhum bloco no compositor ainda.</p>
            <p className="text-[11px]">
              Use <strong>+ Adicionar Bloco</strong> ou <strong>⚡ Puxar da Metodologia</strong> acima.
            </p>
          </div>
        ) : (
          blocks.map((block, index) => (
            <StudioHubBlockEditor
              key={block.id}
              block={block}
              index={index}
              total={blocks.length}
              orgSlug={orgSlug}
              projectId={project?.id || null}
              locked={isLocked}
              onChange={(nextContent) =>
                setBlocks((prev) =>
                  prev.map((b) => (b.id === block.id ? { ...b, content: nextContent } : b))
                )
              }
              onMove={(dir) =>
                setBlocks((prev) => {
                  const swapIdx = dir === 'up' ? index - 1 : index + 1;
                  if (swapIdx < 0 || swapIdx >= prev.length) return prev;
                  const copy = [...prev];
                  [copy[index], copy[swapIdx]] = [copy[swapIdx], copy[index]];
                  return copy;
                })
              }
              onRemove={() =>
                setBlocks((prev) => prev.filter((b) => b.id !== block.id))
              }
            />
          ))
        )}
      </div>

      {/* Gaveta "Sugestões pedagógicas" espelhada no /enviar (V3-Q5) */}
      <div className="rounded-xl border border-border-subtle bg-elevated/40 p-3 space-y-2.5">
        <button
          type="button"
          onClick={() => setSuggestionsOpen((prev) => !prev)}
          className="w-full flex items-center justify-between text-left font-bold text-fg cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[17px] text-amber-500">
              tips_and_updates
            </span>
            <span>Sugestões pedagógicas ({suggestions.length} disponíveis)</span>
          </span>
          <span className="material-symbols-outlined text-[17px] text-fg-muted">
            {suggestionsOpen ? 'expand_less' : 'expand_more'}
          </span>
        </button>

        {suggestionsOpen && (
          suggestions.length === 0 ? (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
              Excelente! Todos os eixos pedagógicos principais já estão cobertos nesta publicação.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {suggestions.map((sug) => {
                const badge = RELEVANCE_BADGE[sug.channelRelevance];
                return (
                  <div
                    key={sug.blockType}
                    className="p-2.5 rounded-lg border border-border-subtle backdrop-card-inner flex items-start justify-between gap-2"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="material-symbols-outlined text-[15px] text-accent-primary">
                          {sug.icon}
                        </span>
                        <span className="font-bold text-fg">{sug.title}</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-fg-secondary">{sug.promptQuestion}</p>
                      <p className="text-[10px] text-fg-muted">{sug.whyItMatters}</p>
                    </div>
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() =>
                        setBlocks((prev) => [...prev, sug.createStarterBlock()])
                      }
                      className="px-2 py-1 rounded-lg border border-border-subtle hover:bg-surface-hover text-[11px] font-bold text-fg shrink-0 cursor-pointer disabled:opacity-45"
                    >
                      + Adicionar
                    </button>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>

      {/* Governança P7-A & 2 Escolhas Finais (V3-Q3) */}
      <div className="p-3.5 rounded-xl border border-border-subtle bg-elevated/50 space-y-3">
        {isProjectMode && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-fg">
              <span className="material-symbols-outlined text-[16px] text-amber-500">
                {isApprovedProject ? 'verified' : 'lock'}
              </span>
              <span>
                {isApprovedProject
                  ? 'Projeto Aprovado — Envio ao HUB LabDiv liberado'
                  : `Governança P7-A: projeto na fase "${project?.phase}" (aprove antes ou use Override)`}
              </span>
            </div>
            {!isApprovedProject && canOverride && (
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-2 text-[11px] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideEnabled}
                    onChange={(e) => setOverrideEnabled(e.target.checked)}
                  />
                  <span>Ativar Override Auditado de Publicação (Owner/Admin)</span>
                </label>
                {overrideEnabled && (
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Justificativa obrigatória do override (mín. 5 caracteres)..."
                    className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-amber-500/40 text-xs text-fg focus:outline-none"
                  />
                )}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isPublishBlocked || sendingMode !== null}
            onClick={() => void handleDispatchToHub('publish')}
            className="py-2.5 px-3 rounded-xl bg-[#FFCC00] hover:bg-[#FFD633] text-black font-black text-xs flex items-center justify-center gap-1.5 shadow cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined text-[17px]">send</span>
            <span>
              {sendingMode === 'publish'
                ? 'Enviando ao HUB...'
                : 'Enviar direto para moderação / feed'}
            </span>
          </button>

          <button
            type="button"
            disabled={isPublishBlocked || sendingMode !== null}
            onClick={() => void handleDispatchToHub('draft')}
            className="py-2.5 px-3 rounded-xl border border-border-subtle backdrop-card-inner hover:bg-surface-hover text-fg font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <span className="material-symbols-outlined text-[17px]">edit_document</span>
            <span>
              {sendingMode === 'draft'
                ? 'Salvando rascunho...'
                : 'Salvar rascunho em /enviar na minha conta'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
