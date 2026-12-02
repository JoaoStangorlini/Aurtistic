// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useRef, useState } from 'react';
import { useStudioMode } from './StudioModeContext';
import type { StudioMethodologyGlossaryTerm } from '../lib/methodology-schema';
import {
  formatCompactTimestamp,
  parseSrtOrVtt,
  runWhisperTinyTranscription,
  serializeCuesToSrt,
  serializeCuesToVtt,
  WHISPER_TINY_CONSENT_SUMMARY,
  WHISPER_TINY_ESTIMATED_MB,
  type TranscriptCue,
  type WhisperProgressEvent,
} from '../lib/video-transcription-worker';
import {
  applyAllScientificCorrections,
  applySingleScientificCorrection,
  compareTranscriptWithScript,
  type ScientificDiffSuggestion,
} from '../lib/ptbr-scientific-diff';

export interface StudioVideoTranscriptionPanelProps {
  initialCues?: TranscriptCue[];
  roteiroMarkdown: string;
  glossaryTerms?: readonly StudioMethodologyGlossaryTerm[];
  mediaBlob?: Blob | null;
  readOnly?: boolean;
  onCuesChange?: (cues: TranscriptCue[]) => void;
  onSeekTimestamp?: (sec: number) => void;
  onCreateTimestampComment?: (sec: number, suggestedBody?: string) => Promise<void> | void;
}

export function StudioVideoTranscriptionPanel({
  initialCues = [],
  roteiroMarkdown,
  glossaryTerms = [],
  mediaBlob = null,
  readOnly = false,
  onCuesChange,
  onSeekTimestamp,
  onCreateTimestampComment,
}: StudioVideoTranscriptionPanelProps) {
  const { isSimple } = useStudioMode();
  const [cues, setCues] = useState<TranscriptCue[]>(initialCues);
  const [prevInitialCues, setPrevInitialCues] = useState<TranscriptCue[]>(initialCues);
  const [rawTranscriptDraft, setRawTranscriptDraft] = useState<string>(() =>
    initialCues.length > 0 ? serializeCuesToSrt(initialCues) : ''
  );

  if (initialCues !== prevInitialCues) {
    setPrevInitialCues(initialCues);
    setCues(initialCues);
    if (initialCues.length > 0) {
      setRawTranscriptDraft(serializeCuesToSrt(initialCues));
    }
  }
  const [showManualEditor, setShowManualEditor] = useState(initialCues.length === 0);
  const [consentPromptOpen, setConsentPromptOpen] = useState(false);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [progress, setProgress] = useState<WhisperProgressEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [lastAppliedCount, setLastAppliedCount] = useState(0);

  const abortControllerRef = useRef<AbortController | null>(null);
  const subtitleFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  const commitCues = (nextCues: TranscriptCue[], syncDraft = true) => {
    setCues(nextCues);
    if (syncDraft) {
      setRawTranscriptDraft(nextCues.length > 0 ? serializeCuesToSrt(nextCues) : '');
    }
    onCuesChange?.(nextCues);
  };

  const diffReport = useMemo(
    () => compareTranscriptWithScript(cues, roteiroMarkdown, glossaryTerms),
    [cues, roteiroMarkdown, glossaryTerms]
  );

  const handleImportSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const text = await file.text();
      const parsed = parseSrtOrVtt(text);
      if (parsed.length === 0) {
        setErrorMsg('Nenhum trecho válido foi reconhecido neste arquivo .srt/.vtt/.txt.');
        return;
      }
      commitCues(parsed, true);
      setShowManualEditor(false);
      setNoticeMsg(`${parsed.length} segmento(s) importado(s) de "${file.name}".`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao ler arquivo de legenda.');
    }
  };

  const handleApplyManualDraft = () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    const parsed = parseSrtOrVtt(rawTranscriptDraft);
    if (parsed.length === 0) {
      setErrorMsg('Cole ou digite uma transcrição (.srt, .vtt, [MM:SS] ou texto contínuo).');
      return;
    }
    commitCues(parsed, false);
    setShowManualEditor(false);
    setNoticeMsg(`${parsed.length} segmento(s) carregado(s) para conferência científica.`);
  };

  const handleStartWhisper = async () => {
    const sourceBlob = mediaBlob || selectedAudioFile;
    if (!sourceBlob) {
      setErrorMsg('Selecione um arquivo de vídeo/áudio ou use o importador .srt/.vtt abaixo.');
      return;
    }
    if (!consentConfirmed) {
      setConsentPromptOpen(true);
      return;
    }

    setErrorMsg(null);
    setNoticeMsg(null);
    setIsTranscribing(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await runWhisperTinyTranscription(sourceBlob, {
        consentConfirmed: true,
        language: 'portuguese',
        signal: controller.signal,
        onProgress: (ev) => setProgress(ev),
      });

      if (!result.ok) {
        setErrorMsg(
          result.fallbackSuggestion
            ? `${result.error} ${result.fallbackSuggestion}`
            : result.error || 'Falha na transcrição local.'
        );
      } else if (result.cues.length === 0) {
        setErrorMsg('Nenhuma fala detectada no áudio. Você pode colar ou importar .srt/.vtt.');
      } else {
        commitCues(result.cues, true);
        setShowManualEditor(false);
        setConsentPromptOpen(false);
        setNoticeMsg(`Whisper-tiny concluiu ${result.cues.length} segmento(s) em PT-BR.`);
      }
    } finally {
      setIsTranscribing(false);
      abortControllerRef.current = null;
    }
  };

  const handleCancelWhisper = () => {
    abortControllerRef.current?.abort();
    setIsTranscribing(false);
    setProgress(null);
  };

  const handleApplyOne = (suggestion: ScientificDiffSuggestion) => {
    if (readOnly) return;
    const updated = applySingleScientificCorrection(cues, suggestion);
    commitCues(updated, true);
    setLastAppliedCount((c) => c + 1);
  };

  const handleApplyAll = () => {
    if (readOnly || diffReport.suggestions.length === 0) return;
    const count = diffReport.suggestions.length;
    const updated = applyAllScientificCorrections(cues, diffReport.suggestions);
    commitCues(updated, true);
    setLastAppliedCount((c) => c + count);
    setNoticeMsg(`${count} correção(ões) científica(s) aplicada(s) em 1 clique.`);
  };

  const handleDownloadSubtitle = (format: 'srt' | 'vtt') => {
    if (cues.length === 0 || typeof document === 'undefined') return;
    const content = format === 'srt' ? serializeCuesToSrt(cues) : serializeCuesToVtt(cues);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transcricao-ptbr.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3 text-xs border-t border-border-subtle pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs sm:text-sm font-bold text-fg">
            Transcrição PT-BR Científica &amp; Conferência com Roteiro
          </h4>
          <p className="text-[11px] text-fg-muted">
            {isSimple
              ? `Gere legendas automáticas neste aparelho (~${WHISPER_TINY_ESTIMATED_MB} MB) ou importe seu texto para conferir termos científicos com o roteiro.`
              : `Whisper-tiny local (~${WHISPER_TINY_ESTIMATED_MB} MB sob demanda) ou .srt/.vtt/manual + comparador fuzzy ancorado no roteiro e glossário.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!readOnly && (
            <>
              <button
                type="button"
                disabled={isTranscribing}
                onClick={() => {
                  setErrorMsg(null);
                  setConsentPromptOpen((v) => !v);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50"
              >
                {isTranscribing
                  ? 'Transcrevendo...'
                  : isSimple
                    ? 'Gerar legendas da fala'
                    : 'Transcrever fala (Whisper-tiny)'}
              </button>

              <input
                ref={subtitleFileInputRef}
                type="file"
                accept=".srt,.vtt,.txt"
                onChange={handleImportSubtitleFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => subtitleFileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-border-subtle hover:bg-surface-hover text-fg font-semibold cursor-pointer"
              >
                Importar .srt / .vtt
              </button>

              <button
                type="button"
                onClick={() => setShowManualEditor((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg border border-border-subtle hover:bg-surface-hover text-fg-secondary hover:text-fg font-semibold cursor-pointer"
              >
                {showManualEditor ? 'Ocultar editor manual' : 'Editar texto / .srt'}
              </button>
            </>
          )}

          {cues.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => handleDownloadSubtitle('srt')}
                className="px-2 py-1.5 rounded-lg border border-border-subtle hover:bg-surface-hover text-fg-secondary hover:text-fg font-mono text-[11px] cursor-pointer"
              >
                ↓ .srt
              </button>
              <button
                type="button"
                onClick={() => handleDownloadSubtitle('vtt')}
                className="px-2 py-1.5 rounded-lg border border-border-subtle hover:bg-surface-hover text-fg-secondary hover:text-fg font-mono text-[11px] cursor-pointer"
              >
                ↓ .vtt
              </button>
            </>
          )}
        </div>
      </div>

      {/* Aviso transparente do modelo ~55 MB + seleção opcional de arquivo */}
      {consentPromptOpen && !readOnly && (
        <div className="p-3 rounded-xl bg-app border border-amber-500/40 space-y-2.5">
          <p className="text-[11px] text-fg leading-relaxed">
            {isSimple
              ? `Para gerar legendas automaticamente sem enviar seu áudio para fora, o navegador precisa baixar uma única vez o pacote de voz (~${WHISPER_TINY_ESTIMATED_MB} MB).`
              : WHISPER_TINY_CONSENT_SUMMARY}
          </p>
          {!mediaBlob && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={audioFileInputRef}
                type="file"
                accept="video/*,audio/*"
                onChange={(e) => setSelectedAudioFile(e.target.files?.[0] || null)}
                className="text-[11px] text-fg-secondary"
              />
              {selectedAudioFile && (
                <span className="text-[11px] font-mono text-fg-muted">
                  ({selectedAudioFile.name})
                </span>
              )}
            </div>
          )}
          <label className="flex items-center gap-2 text-[11px] font-semibold text-fg cursor-pointer">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
            />
            <span>Autorizo o download único (~{WHISPER_TINY_ESTIMATED_MB} MB) em cache local do navegador</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!consentConfirmed || isTranscribing || (!mediaBlob && !selectedAudioFile)}
              onClick={handleStartWhisper}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
            >
              Iniciar transcrição local
            </button>
            {isTranscribing && (
              <button
                type="button"
                onClick={handleCancelWhisper}
                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
            )}
            <button
              type="button"
              onClick={() => setConsentPromptOpen(false)}
              className="px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
            >
              Fechar
            </button>
          </div>
          {progress && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-fg-secondary">
                <span>{progress.message}</span>
                <span className="font-mono">{progress.progressPercent}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-border-subtle overflow-hidden">
                <div
                  className="h-full bg-accent-primary transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, progress.progressPercent))}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 rounded-lg bg-app border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[11px] font-semibold"
        >
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div
          role="status"
          className="p-2.5 rounded-lg bg-app border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"
        >
          {noticeMsg}
        </div>
      )}

      {/* Editor manual / .srt / .vtt */}
      {showManualEditor && !readOnly && (
        <div className="space-y-2 py-2 border-y border-border-subtle">
          <textarea
            rows={4}
            value={rawTranscriptDraft}
            onChange={(e) => setRawTranscriptDraft(e.target.value)}
            placeholder={'Cole um arquivo .srt / .vtt ou linhas com timestamp:\n[00:05] Hoje vamos observar a difração da luz e os fótons.'}
            className="w-full p-2.5 rounded-lg bg-app border border-border-subtle text-fg font-mono text-[11px]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleApplyManualDraft}
              className="px-3 py-1.5 rounded-lg bg-accent-secondary text-on-accent-secondary font-bold cursor-pointer"
            >
              Analisar transcrição e termos científicos
            </button>
          </div>
        </div>
      )}

      {/* Resumo & Sugestões do Comparador Fuzzy PT-BR */}
      {cues.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-border-subtle">
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <span className="text-fg-secondary">
                Cobertura roteiro/glossário:{' '}
                <strong className="text-fg">{diffReport.scriptCoveragePercent}%</strong>
              </span>
              <span className="text-fg-secondary">
                Divergências científicas:{' '}
                <strong
                  className={
                    diffReport.suggestions.length > 0
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                  }
                >
                  {diffReport.suggestions.length}
                </strong>
              </span>
              {lastAppliedCount > 0 && (
                <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                  ✓ {lastAppliedCount} aplicada(s)
                </span>
              )}
            </div>
            {!readOnly && diffReport.suggestions.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px] cursor-pointer hover:opacity-90"
              >
                Corrigir todas ({diffReport.suggestions.length})
              </button>
            )}
          </div>

          {diffReport.suggestions.length > 0 && (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {diffReport.suggestions.map((sug) => (
                <div
                  key={sug.id}
                  className="p-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-border-subtle text-fg-muted">
                        {formatCompactTimestamp(sug.startSec)}
                      </span>
                      <span className="line-through text-rose-700 dark:text-rose-300 font-mono">
                        {sug.foundText}
                      </span>
                      <span className="text-fg-muted">→</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-300 font-mono">
                        {sug.suggestedText}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded border border-border-subtle text-fg-secondary">
                        {sug.reason} ({Math.round(sug.similarity * 100)}%)
                      </span>
                    </div>
                    {sug.definition && (
                      <p className="text-[10px] text-fg-muted truncate">
                        Glossário: {sug.definition}
                      </p>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => handleApplyOne(sug)}
                      className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold text-[11px] cursor-pointer shrink-0"
                    >
                      Corrigir (1 clique)
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {diffReport.missingAnchorTerms.length > 0 && (
            <p className="text-[11px] text-fg-muted">
              Termos do roteiro/glossário ainda ausentes na fala:{' '}
              <span className="text-fg-secondary font-medium">
                {diffReport.missingAnchorTerms.slice(0, 8).join(', ')}
                {diffReport.missingAnchorTerms.length > 8 ? '…' : ''}
              </span>
            </p>
          )}

          {/* Lista de segmentos com timestamp */}
          <div className="divide-y divide-border-subtle border-t border-border-subtle max-h-56 overflow-y-auto">
            {cues.map((cue) => (
              <div key={cue.id} className="py-2 flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onSeekTimestamp?.(cue.startSec)}
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-border-subtle text-[var(--accent-primary-text)] hover:bg-surface-hover cursor-pointer shrink-0"
                    title="Ir para este timestamp"
                  >
                    {formatCompactTimestamp(cue.startSec)}
                  </button>
                  <span className="text-fg leading-snug">{cue.text}</span>
                </div>
                {onCreateTimestampComment && (
                  <button
                    type="button"
                    onClick={() => onCreateTimestampComment(cue.startSec, `Ajuste em ${formatCompactTimestamp(cue.startSec)}: `)}
                    className="text-[10px] font-semibold text-fg-muted hover:text-fg shrink-0 cursor-pointer"
                  >
                    + Comentar ts
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
