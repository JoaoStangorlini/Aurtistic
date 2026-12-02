// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import {
  getHubBlockCatalogEntry,
  type HubBlockType,
  type HubContentBlock,
} from '../lib/hub-methodology-kit';
import { uploadHubMediaDualWrite } from '../lib/hub-media-uploader';
import { useStudioHostAdapter } from '../host-adapter';

export interface StudioHubBlockEditorProps {
  block: HubContentBlock;
  index: number;
  total: number;
  orgSlug: string;
  projectId?: string | null;
  locked?: boolean;
  onChange: (nextContent: Record<string, unknown>) => void;
  onMove: (direction: 'up' | 'down') => void;
  onRemove: () => void;
}

const TEXT_AREA_META: Partial<Record<HubBlockType, { placeholder: string; rows: number }>> = {
  text: {
    placeholder: 'Escreva o texto principal em Markdown ou LaTeX ($E = mc^2$)...',
    rows: 4,
  },
  notes: {
    placeholder: 'Anotações de bancada, bastidores ou observações da autoria...',
    rows: 3,
  },
  reference: {
    placeholder: '- Autor (Ano). Título da fonte ou artigo científico. https://...',
    rows: 3,
  },
  context_history: {
    placeholder: 'Conte a origem histórica, descobertas anteriores e personagens...',
    rows: 3,
  },
  context_social: {
    placeholder: 'Como esse tema aparece no cotidiano e impacta a sociedade?',
    rows: 3,
  },
  context_political: {
    placeholder: 'Quais políticas públicas, ética ou financiamento envolvem esse tema?',
    rows: 3,
  },
  context_world_object: {
    placeholder: 'Como o ambiente e o mundo real moldam ou restringem esse objeto/fenômeno?',
    rows: 3,
  },
  context_object_world: {
    placeholder: 'Como descobertas sobre esse objeto transformam tecnologias e paradigmas?',
    rows: 3,
  },
};

const MEDIA_ACCEPT_MAP: Partial<Record<HubBlockType, { accept: string; resourceType: 'image' | 'video' | 'raw' | 'auto'; hint: string }>> = {
  image: { accept: 'image/*', resourceType: 'image', hint: 'PNG, JPG, WebP ou GIF' },
  carousel: { accept: 'image/*', resourceType: 'image', hint: 'Selecione múltiplas imagens' },
  video: { accept: 'video/*', resourceType: 'video', hint: 'MP4, WebM ou MOV (até 250 MB via upload direto)' },
  audio: { accept: 'audio/*', resourceType: 'video', hint: 'MP3, WAV, OGG ou M4A' },
  '3d_object': { accept: '.glb,.gltf,model/gltf-binary,model/gltf+json', resourceType: 'raw', hint: 'Arquivo .glb ou .gltf' },
  pdf: { accept: 'application/pdf,.pdf', resourceType: 'raw', hint: 'Documento .pdf' },
};

export function StudioHubBlockEditor({
  block,
  index,
  total,
  orgSlug,
  projectId,
  locked = false,
  onChange,
  onMove,
  onRemove,
}: StudioHubBlockEditorProps) {
  const adapter = useStudioHostAdapter();
  const entry = getHubBlockCatalogEntry(block.type);
  const [uploadState, setUploadState] = useState<{
    progress: number;
    phase: string;
    error: string | null;
    mirrorNote: string | null;
  }>({ progress: 0, phase: '', error: null, mirrorNote: null });

  const c = block.content || {};

  const handleSingleFileUpload = async (file: File) => {
    const mediaSpec = MEDIA_ACCEPT_MAP[block.type];
    setUploadState({ progress: 2, phase: 'Preparando...', error: null, mirrorNote: null });
    try {
      const res = await uploadHubMediaDualWrite({
        file,
        orgSlug,
        projectId,
        resourceType: mediaSpec?.resourceType || 'auto',
        getMediaSignature: adapter.hubBridge.getMediaSignature,
        uploadChunked: adapter.platform.uploadTenantFileChunked,
        onProgress: (progress, phase) =>
          setUploadState((prev) => ({ ...prev, progress, phase })),
      });
      onChange({ ...c, url: res.primaryUrl });
      setUploadState({
        progress: 0,
        phase: '',
        error: null,
        mirrorNote:
          res.mirrorStatus === 'synced'
            ? 'Dual-Write Cloudinary + Edge sincronizado.'
            : 'Salvo no Cloudinary (espelho Edge pendente).',
      });
    } catch (err) {
      setUploadState({
        progress: 0,
        phase: '',
        error: err instanceof Error ? err.message : 'Falha no upload.',
        mirrorNote: null,
      });
    }
  };

  const handleCarouselFilesUpload = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const existingUrls = Array.isArray(c.urls) ? (c.urls as string[]).filter(Boolean) : [];
    const uploadedUrls: string[] = [];

    for (let i = 0; i < list.length; i++) {
      const file = list[i];
      setUploadState({
        progress: Math.round(((i + 0.1) / list.length) * 100),
        phase: `Enviando slide ${i + 1}/${list.length}...`,
        error: null,
        mirrorNote: null,
      });
      try {
        const res = await uploadHubMediaDualWrite({
          file,
          orgSlug,
          projectId,
          resourceType: 'image',
        });
        uploadedUrls.push(res.primaryUrl);
      } catch (err) {
        setUploadState({
          progress: 0,
          phase: '',
          error: err instanceof Error ? err.message : `Erro no slide ${i + 1}`,
          mirrorNote: null,
        });
        break;
      }
    }

    if (uploadedUrls.length > 0) {
      onChange({ ...c, urls: [...existingUrls, ...uploadedUrls] });
      setUploadState({
        progress: 0,
        phase: '',
        error: null,
        mirrorNote: `${uploadedUrls.length} imagem(ns) enviada(s) via Dual-Write.`,
      });
    }
  };

  const renderBody = () => {
    const textMeta = TEXT_AREA_META[block.type];
    if (textMeta) {
      return (
        <textarea
          rows={textMeta.rows}
          disabled={locked}
          value={String(c.text || '')}
          onChange={(e) => onChange({ ...c, text: e.target.value })}
          placeholder={textMeta.placeholder}
          className="w-full p-2.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary resize-y"
        />
      );
    }

    if (
      block.type === 'image' ||
      block.type === 'video' ||
      block.type === 'audio' ||
      block.type === '3d_object' ||
      block.type === 'pdf'
    ) {
      const mediaSpec = MEDIA_ACCEPT_MAP[block.type];
      const currentUrl = String(c.url || '');
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`px-3 py-1.5 rounded-lg border border-border-subtle bg-surface hover:bg-surface-hover text-[11px] font-bold text-fg inline-flex items-center gap-1.5 ${
                locked ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">cloud_upload</span>
              <span>Upload Direto (Cloudinary + Edge)</span>
              <input
                type="file"
                accept={mediaSpec?.accept}
                disabled={locked}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSingleFileUpload(file);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            <span className="text-[10px] text-fg-muted">{mediaSpec?.hint}</span>
          </div>

          {uploadState.phase && (
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] text-fg-muted font-mono">
                <span>{uploadState.phase}</span>
                <span>{uploadState.progress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-surface overflow-hidden">
                <div
                  className="h-full bg-accent-primary transition-all"
                  style={{ width: `${uploadState.progress}%` }}
                />
              </div>
            </div>
          )}

          {uploadState.error && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
              {uploadState.error}
            </p>
          )}
          {uploadState.mirrorNote && (
            <p className="text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
              {uploadState.mirrorNote}
            </p>
          )}

          <input
            type="url"
            disabled={locked}
            value={currentUrl}
            onChange={(e) => onChange({ ...c, url: e.target.value })}
            placeholder="https://res.cloudinary.com/... ou URL pública da mídia"
            className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
          />

          {currentUrl && block.type === 'image' && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={currentUrl}
              alt={String(c.altText || 'Prévia')}
              className="max-h-44 rounded-lg border border-border-subtle object-contain bg-black/20"
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              disabled={locked}
              value={String(c.caption || '')}
              onChange={(e) => onChange({ ...c, caption: e.target.value })}
              placeholder="Legenda opcional..."
              className="px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-[11px] text-fg focus:outline-none"
            />
            <input
              type="text"
              disabled={locked}
              value={String(c.altText || '')}
              onChange={(e) => onChange({ ...c, altText: e.target.value })}
              placeholder="Texto alternativo acessível (Alt)..."
              className="px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-[11px] text-fg focus:outline-none"
            />
          </div>
        </div>
      );
    }

    if (block.type === 'carousel') {
      const urls = Array.isArray(c.urls) ? (c.urls as string[]) : [];
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`px-3 py-1.5 rounded-lg border border-border-subtle bg-surface hover:bg-surface-hover text-[11px] font-bold text-fg inline-flex items-center gap-1.5 ${
                locked ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">add_photo_alternate</span>
              <span>Adicionar Imagens (Dual-Write)</span>
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={locked}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleCarouselFilesUpload(e.target.files);
                  e.currentTarget.value = '';
                }}
              />
            </label>
            <button
              type="button"
              disabled={locked}
              onClick={() => onChange({ ...c, urls: [...urls, ''] })}
              className="px-2.5 py-1.5 rounded-lg border border-border-subtle text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer"
            >
              + URL manual
            </button>
          </div>

          {uploadState.phase && (
            <p className="text-[10px] text-fg-muted font-mono">{uploadState.phase}</p>
          )}
          {uploadState.error && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{uploadState.error}</p>
          )}
          {uploadState.mirrorNote && (
            <p className="text-[10px] text-emerald-700 dark:text-emerald-300">{uploadState.mirrorNote}</p>
          )}

          {urls.map((u, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-fg-muted w-6">#{idx + 1}</span>
              <input
                type="url"
                disabled={locked}
                value={u}
                onChange={(e) => {
                  const next = [...urls];
                  next[idx] = e.target.value;
                  onChange({ ...c, urls: next });
                }}
                placeholder="https://..."
                className="flex-1 px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
              />
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  const next = urls.filter((_, i) => i !== idx);
                  onChange({ ...c, urls: next });
                }}
                className="p-1 text-fg-muted hover:text-rose-500 cursor-pointer"
                aria-label="Remover slide"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
              </button>
            </div>
          ))}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              disabled={locked}
              value={String(c.caption || '')}
              onChange={(e) => onChange({ ...c, caption: e.target.value })}
              placeholder="Legenda do carrossel..."
              className="px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-[11px] text-fg focus:outline-none"
            />
            <input
              type="text"
              disabled={locked}
              value={String(c.altText || '')}
              onChange={(e) => onChange({ ...c, altText: e.target.value })}
              placeholder="Alt-text acessível..."
              className="px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-[11px] text-fg focus:outline-none"
            />
          </div>
        </div>
      );
    }

    if (block.type === 'web_game' || block.type === 'web_page') {
      return (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input
              type="url"
              disabled={locked}
              value={String(c.url || '')}
              onChange={(e) => onChange({ ...c, url: e.target.value })}
              placeholder="https://phet.colorado.edu/... ou URL da simulação/página"
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
            />
            <input
              type="number"
              min={200}
              max={1000}
              disabled={locked}
              value={Number(c.height || 400)}
              onChange={(e) =>
                onChange({ ...c, height: Math.max(200, Number(e.target.value) || 400) })
              }
              className="w-24 px-2 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
              title="Altura do embed (px)"
            />
          </div>
          <input
            type="text"
            disabled={locked}
            value={String(c.caption || '')}
            onChange={(e) => onChange({ ...c, caption: e.target.value })}
            placeholder="Instrução rápida para o leitor explorar..."
            className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-[11px] text-fg focus:outline-none"
          />
        </div>
      );
    }

    if (block.type === 'drive') {
      return (
        <input
          type="url"
          disabled={locked}
          value={String(c.url || '')}
          onChange={(e) => onChange({ ...c, url: e.target.value })}
          placeholder="https://drive.google.com/drive/folders/..."
          className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
        />
      );
    }

    if (block.type === 'link') {
      const buttons = Array.isArray(c.buttons)
        ? (c.buttons as Array<{ label?: string; url?: string }>)
        : [{ label: '', url: '' }];
      return (
        <div className="space-y-2">
          {buttons.map((btn, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <input
                type="text"
                disabled={locked}
                value={String(btn.label || '')}
                onChange={(e) => {
                  const next = buttons.map((b, i) =>
                    i === idx ? { ...b, label: e.target.value } : b
                  );
                  onChange({ ...c, buttons: next });
                }}
                placeholder="Rótulo do botão"
                className="sm:col-span-5 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
              />
              <input
                type="url"
                disabled={locked}
                value={String(btn.url || '')}
                onChange={(e) => {
                  const next = buttons.map((b, i) =>
                    i === idx ? { ...b, url: e.target.value } : b
                  );
                  onChange({ ...c, buttons: next });
                }}
                placeholder="https://..."
                className="sm:col-span-6 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
              />
              <button
                type="button"
                disabled={locked || buttons.length <= 1}
                onClick={() =>
                  onChange({ ...c, buttons: buttons.filter((_, i) => i !== idx) })
                }
                className="sm:col-span-1 p-1 text-fg-muted hover:text-rose-500 disabled:opacity-40 cursor-pointer"
                aria-label="Remover botão"
              >
                <span className="material-symbols-outlined text-[15px]">delete</span>
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              onChange({ ...c, buttons: [...buttons, { label: '', url: '' }] })
            }
            className="text-[11px] font-bold text-accent-primary hover:underline cursor-pointer"
          >
            + Adicionar link
          </button>
        </div>
      );
    }

    if (block.type === 'reflection') {
      const qType = c.questionType === 'multiple_choice' ? 'multiple_choice' : 'discursive';
      const options = Array.isArray(c.options) ? (c.options as string[]) : [];
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              disabled={locked}
              onClick={() => onChange({ ...c, questionType: 'discursive' })}
              className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                qType === 'discursive'
                  ? 'bg-accent-primary text-on-accent-primary'
                  : 'border border-border-subtle text-fg-secondary'
              }`}
            >
              Discursiva
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                onChange({
                  ...c,
                  questionType: 'multiple_choice',
                  options: options.length >= 2 ? options : ['', ''],
                })
              }
              className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                qType === 'multiple_choice'
                  ? 'bg-accent-primary text-on-accent-primary'
                  : 'border border-border-subtle text-fg-secondary'
              }`}
            >
              Múltipla Escolha
            </button>
          </div>
          <textarea
            rows={2}
            disabled={locked}
            value={String(c.question || '')}
            onChange={(e) => onChange({ ...c, question: e.target.value })}
            placeholder="Pergunta provocadora para o leitor refletir..."
            className="w-full p-2.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
          />
          {qType === 'multiple_choice' && (
            <div className="space-y-1.5">
              {options.map((opt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    disabled={locked}
                    value={opt}
                    onChange={(e) => {
                      const next = [...options];
                      next[idx] = e.target.value;
                      onChange({ ...c, options: next });
                    }}
                    placeholder={`Opção ${idx + 1}`}
                    className="flex-1 px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      onChange({ ...c, options: options.filter((_, i) => i !== idx) })
                    }
                    className="p-1 text-fg-muted hover:text-rose-500 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">close</span>
                  </button>
                </div>
              ))}
              <button
                type="button"
                disabled={locked}
                onClick={() => onChange({ ...c, options: [...options, ''] })}
                className="text-[11px] font-bold text-accent-primary hover:underline cursor-pointer"
              >
                + Adicionar opção
              </button>
            </div>
          )}
        </div>
      );
    }

    if (block.type === 'quiz') {
      const options = Array.isArray(c.options) && c.options.length >= 2 ? (c.options as string[]) : ['', ''];
      const correctAnswer = typeof c.correctAnswer === 'number' ? c.correctAnswer : 0;
      return (
        <div className="space-y-2">
          <input
            type="text"
            disabled={locked}
            value={String(c.question || '')}
            onChange={(e) => onChange({ ...c, questionType: 'multiple_choice', question: e.target.value })}
            placeholder="Pergunta do Quiz..."
            className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs font-semibold text-fg focus:outline-none"
          />
          <div className="space-y-1.5">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`quiz-correct-${block.id}`}
                  checked={correctAnswer === idx}
                  disabled={locked}
                  onChange={() => onChange({ ...c, correctAnswer: idx })}
                  title="Marcar como resposta correta"
                />
                <input
                  type="text"
                  disabled={locked}
                  value={opt}
                  onChange={(e) => {
                    const next = [...options];
                    next[idx] = e.target.value;
                    onChange({ ...c, questionType: 'multiple_choice', options: next });
                  }}
                  placeholder={`Alternativa ${idx + 1}`}
                  className="flex-1 px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      const next = options.filter((_, i) => i !== idx);
                      const nextCorrect = correctAnswer >= next.length ? 0 : correctAnswer;
                      onChange({ ...c, options: next, correctAnswer: nextCorrect });
                    }}
                    className="p-1 text-fg-muted hover:text-rose-500 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">close</span>
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              disabled={locked}
              onClick={() => onChange({ ...c, options: [...options, ''] })}
              className="text-[11px] font-bold text-accent-primary hover:underline cursor-pointer"
            >
              + Adicionar alternativa
            </button>
          </div>
        </div>
      );
    }

    if (block.type === 'glossary') {
      const terms = Array.isArray(c.terms)
        ? (c.terms as Array<{ term?: string; definition?: string }>)
        : [];
      return (
        <div className="space-y-2">
          {terms.length === 0 && (
            <p className="text-[11px] text-fg-muted">
              Adicione termos técnicos e explicações curtas em linguagem acessível.
            </p>
          )}
          {terms.map((item, idx) => (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <input
                type="text"
                disabled={locked}
                value={String(item.term || '')}
                onChange={(e) => {
                  const next = terms.map((t, i) =>
                    i === idx ? { ...t, term: e.target.value } : t
                  );
                  onChange({ ...c, terms: next });
                }}
                placeholder="Termo científico"
                className="sm:col-span-4 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs font-semibold text-fg focus:outline-none"
              />
              <input
                type="text"
                disabled={locked}
                value={String(item.definition || '')}
                onChange={(e) => {
                  const next = terms.map((t, i) =>
                    i === idx ? { ...t, definition: e.target.value } : t
                  );
                  onChange({ ...c, terms: next });
                }}
                placeholder="Definição em 1 frase clara..."
                className="sm:col-span-7 px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:outline-none"
              />
              <button
                type="button"
                disabled={locked}
                onClick={() =>
                  onChange({ ...c, terms: terms.filter((_, i) => i !== idx) })
                }
                className="sm:col-span-1 p-1 text-fg-muted hover:text-rose-500 cursor-pointer"
                aria-label="Remover termo"
              >
                <span className="material-symbols-outlined text-[15px]">delete</span>
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={locked}
            onClick={() =>
              onChange({ ...c, terms: [...terms, { term: '', definition: '' }] })
            }
            className="text-[11px] font-bold text-accent-primary hover:underline cursor-pointer"
          >
            + Adicionar termo ao glossário
          </button>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="p-3 rounded-xl border border-border-subtle bg-elevated/60 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-mono text-fg-muted font-bold">#{index + 1}</span>
          <span className="material-symbols-outlined text-[16px] text-accent-primary">
            {entry?.icon || 'widgets'}
          </span>
          <span className="text-xs font-bold text-fg truncate">
            {entry?.label || block.type}
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
              entry?.group === 'pedagogical'
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
            }`}
          >
            {entry?.group === 'pedagogical' ? 'Pedagógico' : 'Mídia'}
          </span>
          {block.sourceDimensionKey && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-semibold">
              Metodologia: {block.sourceDimensionKey}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={locked || index === 0}
            onClick={() => onMove('up')}
            className="p-1 rounded hover:bg-surface-hover text-fg-muted hover:text-fg disabled:opacity-30 cursor-pointer"
            title="Mover para cima"
          >
            <span className="material-symbols-outlined text-[15px]">arrow_upward</span>
          </button>
          <button
            type="button"
            disabled={locked || index === total - 1}
            onClick={() => onMove('down')}
            className="p-1 rounded hover:bg-surface-hover text-fg-muted hover:text-fg disabled:opacity-30 cursor-pointer"
            title="Mover para baixo"
          >
            <span className="material-symbols-outlined text-[15px]">arrow_downward</span>
          </button>
          <button
            type="button"
            disabled={locked}
            onClick={onRemove}
            className="p-1 rounded hover:bg-rose-500/15 text-fg-muted hover:text-rose-500 disabled:opacity-30 cursor-pointer"
            title="Remover bloco"
          >
            <span className="material-symbols-outlined text-[15px]">delete</span>
          </button>
        </div>
      </div>

      {entry?.pedagogicalTip && (
        <p className="text-[11px] text-fg-muted leading-snug">{entry.pedagogicalTip}</p>
      )}

      {renderBody()}
    </div>
  );
}
