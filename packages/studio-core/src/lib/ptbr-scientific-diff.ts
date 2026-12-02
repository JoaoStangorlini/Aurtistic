// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/ptbr-scientific-diff.ts
// Comparador fuzzy PT-BR científico ancorado no roteiro (`roteiro.md`) e no glossário (`methodology_json`),
// com normalização fonética/ortográfica PT-BR e correção inline em 1 clique.

import type { StudioMethodologyDocument, StudioMethodologyGlossaryTerm } from './methodology-schema';
import type { TranscriptCue } from './video-transcription-worker';

export type ScientificAnchorSource = 'glossary' | 'roteiro' | 'baseline';

export interface ScientificAnchorTerm {
  term: string;
  normalized: string;
  phonetic: string;
  source: ScientificAnchorSource;
  definition?: string;
}

export interface ScientificDiffSuggestion {
  id: string;
  cueId: string;
  startSec: number;
  endSec: number;
  startOffset: number;
  endOffset: number;
  foundText: string;
  suggestedText: string;
  source: ScientificAnchorSource;
  similarity: number;
  reason: string;
  definition?: string;
}

export interface ScientificDiffReport {
  suggestions: ScientificDiffSuggestion[];
  anchorsCount: number;
  scriptCoveragePercent: number;
  matchedAnchorTerms: string[];
  missingAnchorTerms: string[];
}

const PTBR_STOPWORDS = new Set([
  'para', 'como', 'mais', 'muito', 'muita', 'muitos', 'muitas', 'sobre', 'entre', 'desde', 'apos',
  'antes', 'depois', 'ainda', 'onde', 'quando', 'porque', 'porquê', 'qual', 'quais', 'quem', 'esse',
  'essa', 'esses', 'essas', 'este', 'esta', 'estes', 'estas', 'isso', 'isto', 'aqui', 'aquele',
  'aquela', 'aquilo', 'todo', 'toda', 'todos', 'todas', 'cada', 'outro', 'outra', 'outros', 'outras',
  'mesmo', 'mesma', 'mesmos', 'mesmas', 'entao', 'então', 'assim', 'tambem', 'também', 'apenas',
  'pode', 'podem', 'podemos', 'fazer', 'feito', 'feita', 'sendo', 'foram', 'seria', 'estao', 'estão',
  'estava', 'tinha', 'tenho', 'temos', 'cena', 'abertura', 'visual', 'fala', 'texto', 'roteiro',
  'video', 'vídeo', 'slide', 'legenda', 'material', 'projeto', 'parte', 'passo', 'exemplo',
]);

export const PTBR_SCIENTIFIC_BASELINE_TERMS: readonly string[] = [
  'física',
  'quântica',
  'termodinâmica',
  'entropia',
  'fotossíntese',
  'eletromagnetismo',
  'espectroscopia',
  'difração',
  'interferência',
  'refração',
  'gravitação',
  'relatividade',
  'fóton',
  'fótons',
  'elétron',
  'elétrons',
  'próton',
  'prótons',
  'nêutron',
  'nêutrons',
  'partícula',
  'partículas',
  'comprimento de onda',
  'aceleração',
  'velocidade',
  'momento angular',
  'supercondutividade',
  'oscilador',
  'ressonância',
  'radiação',
  'isotropia',
  'catalisador',
  'molécula',
  'moléculas',
  'enzima',
  'mitocôndria',
  'cromossomo',
  'derivada',
  'integral',
  'logaritmo',
  'algoritmo',
  'energia cinética',
  'energia potencial',
  'campo magnético',
  'campo elétrico',
  'mecânica clássica',
  'dualidade onda-partícula',
  'efeito fotoelétrico',
  'constante de Planck',
];

export function stripPtBrAccents(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normalização fonética simplificada para PT-BR voltada a erros recorrentes de ASR (Whisper-tiny):
 * acentuação ausente, ç/ss/sc/s/z, ch/x, qu/k, ge/je, gi/ji e consoantes dobradas.
 */
export function normalizePtBrPhonetic(raw: string): string {
  let s = stripPtBrAccents(String(raw || '').toLowerCase())
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';

  // Remove h inicial mudo em cada palavra
  s = s.replace(/\bh([aeiou])/g, '$1');
  // Trocas fonéticas comuns em PT-BR
  s = s
    .replace(/ph/g, 'f')
    .replace(/ch/g, 'x')
    .replace(/sc(?=[ei])/g, 's')
    .replace(/ss/g, 's')
    .replace(/ç/g, 's')
    .replace(/c(?=[ei])/g, 's')
    .replace(/z\b/g, 's')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/qu(?=[ao])/g, 'ku')
    .replace(/g(?=[ei])/g, 'j')
    .replace(/rr/g, 'r')
    .replace(/nn/g, 'n')
    .replace(/mm/g, 'm')
    .replace(/ll/g, 'l')
    .replace(/y/g, 'i')
    .replace(/w/g, 'v');

  return s.replace(/\s+/g, ' ').trim();
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Similaridade combinada ortográfica (sem acentos) + fonética PT-BR ∈ [0, 1].
 */
export function computePtBrFuzzySimilarity(candidate: string, anchor: string): number {
  const cleanA = stripPtBrAccents(candidate.toLowerCase()).replace(/\s+/g, ' ').trim();
  const cleanB = stripPtBrAccents(anchor.toLowerCase()).replace(/\s+/g, ' ').trim();
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 1;

  const maxOrthLen = Math.max(cleanA.length, cleanB.length);
  const orthSim = 1 - levenshteinDistance(cleanA, cleanB) / maxOrthLen;

  const phonA = normalizePtBrPhonetic(candidate);
  const phonB = normalizePtBrPhonetic(anchor);
  const maxPhonLen = Math.max(phonA.length, phonB.length);
  const phonSim = maxPhonLen > 0 ? 1 - levenshteinDistance(phonA, phonB) / maxPhonLen : 0;

  // Compara também versão sem espaços para capturar separações indevidas do ASR ("foto sintese" vs "fotossíntese")
  const compactA = phonA.replace(/\s+/g, '');
  const compactB = phonB.replace(/\s+/g, '');
  const maxCompLen = Math.max(compactA.length, compactB.length);
  const compactSim =
    maxCompLen > 0 ? 1 - levenshteinDistance(compactA, compactB) / maxCompLen : 0;

  return Math.round(Math.max(orthSim * 0.45 + phonSim * 0.55, compactSim * 0.96) * 1000) / 1000;
}

/**
 * Extrai termos de glossário diretamente de `methodology_json` (quando disponível).
 */
export function extractGlossaryTermsFromMethodology(
  methodologyJson: Record<string, unknown> | StudioMethodologyDocument | null | undefined
): StudioMethodologyGlossaryTerm[] {
  if (!methodologyJson || typeof methodologyJson !== 'object') return [];
  const objectives = Array.isArray((methodologyJson as { objectives?: unknown }).objectives)
    ? ((methodologyJson as { objectives: Array<{ glossaryTerms?: unknown }> }).objectives)
    : [];
  const seen = new Set<string>();
  const out: StudioMethodologyGlossaryTerm[] = [];

  for (const obj of objectives) {
    if (!obj || !Array.isArray(obj.glossaryTerms)) continue;
    for (const item of obj.glossaryTerms) {
      if (!item || typeof item !== 'object') continue;
      const term = String((item as { term?: unknown }).term || '').trim();
      const definition = String((item as { definition?: unknown }).definition || '').trim();
      if (!term) continue;
      const key = stripPtBrAccents(term.toLowerCase());
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ term, definition });
    }
  }
  return out;
}

/**
 * Constrói o dicionário ancorado para o projeto:
 * 1) Glossário explícito (`glossaryTerms`)
 * 2) Termos relevantes do `roteiro.md` (negrito, títulos, vocabulário técnico ≥ 4 letras, bigramas)
 * 3) Vocabulário científico PT-BR de base.
 */
export function extractScientificAnchorTerms(
  roteiroMarkdown: string,
  glossaryTerms: readonly StudioMethodologyGlossaryTerm[] = [],
  includeBaseline = true
): ScientificAnchorTerm[] {
  const map = new Map<string, ScientificAnchorTerm>();

  const register = (rawTerm: string, source: ScientificAnchorSource, definition?: string) => {
    const term = rawTerm.replace(/^[*_`"#]+|[*_`",.;:!?)]+$/g, '').trim();
    if (term.length < 4) return;
    const lower = term.toLowerCase();
    const norm = stripPtBrAccents(lower);
    if (PTBR_STOPWORDS.has(norm) || PTBR_STOPWORDS.has(lower)) return;
    if (/^\d+$/.test(norm)) return;

    const existing = map.get(norm);
    // Prioridade: glossary > roteiro > baseline
    const rank = { glossary: 3, roteiro: 2, baseline: 1 } as const;
    if (!existing || rank[source] > rank[existing.source]) {
      map.set(norm, {
        term,
        normalized: norm,
        phonetic: normalizePtBrPhonetic(term),
        source,
        definition: definition || existing?.definition,
      });
    }
  };

  for (const g of glossaryTerms) {
    register(g.term, 'glossary', g.definition);
  }

  const cleanScript = String(roteiroMarkdown || '')
    .replace(/\[(?:VISUAL|FALA|AUDIO|ÁUDIO|LEGENDA)\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ');

  // Captura expressões marcadas em negrito/código no roteiro.md
  const highlightedMatches = cleanScript.matchAll(/\*\*([^*]{3,60})\*\*|`([^`]{3,60})`/g);
  for (const m of highlightedMatches) {
    const phrase = (m[1] || m[2] || '').trim();
    if (phrase && phrase.split(/\s+/).length <= 4) {
      register(phrase, 'roteiro');
    }
  }

  // Captura palavras individuais relevantes do roteiro.md
  const wordMatches = cleanScript.match(/[\p{L}\p{N}-]{4,}/gu) || [];
  for (const w of wordMatches) {
    register(w, 'roteiro');
  }

  if (includeBaseline) {
    for (const baseTerm of PTBR_SCIENTIFIC_BASELINE_TERMS) {
      register(baseTerm, 'baseline');
    }
  }

  return Array.from(map.values());
}

interface TokenSpan {
  text: string;
  startOffset: number;
  endOffset: number;
}

function tokenizeWithOffsets(text: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  const re = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    tokens.push({
      text: match[0],
      startOffset: match.index,
      endOffset: match.index + match[0].length,
    });
  }
  return tokens;
}

function matchOriginalCasing(found: string, suggested: string): string {
  if (!found || !suggested) return suggested;
  const firstFound = found[0];
  const isFoundFirstUpper =
    firstFound === firstFound.toUpperCase() && firstFound !== firstFound.toLowerCase();
  const isSuggestedAcronym =
    suggested.length >= 2 &&
    suggested === suggested.toUpperCase() &&
    suggested !== suggested.toLowerCase();

  if (isFoundFirstUpper && suggested[0] === suggested[0].toLowerCase()) {
    return suggested[0].toUpperCase() + suggested.slice(1);
  }
  if (!isFoundFirstUpper && !isSuggestedAcronym && suggested[0] !== suggested[0].toLowerCase()) {
    return suggested[0].toLowerCase() + suggested.slice(1);
  }
  return suggested;
}

/**
 * Compara os segmentos da transcrição com o `roteiro.md` e `glossary`,
 * retornando divergências com score fuzzy e texto sugerido para correção em 1 clique.
 */
export function compareTranscriptWithScript(
  cues: readonly TranscriptCue[],
  roteiroMarkdown: string,
  glossaryTerms: readonly StudioMethodologyGlossaryTerm[] = [],
  options: { minSimilarity?: number; includeBaseline?: boolean } = {}
): ScientificDiffReport {
  const minSimilarity = options.minSimilarity ?? 0.74;
  const anchors = extractScientificAnchorTerms(
    roteiroMarkdown,
    glossaryTerms,
    options.includeBaseline ?? true
  );

  const scriptAndGlossaryAnchors = anchors.filter((a) => a.source !== 'baseline');
  const fullTranscriptLower = cues.map((c) => stripPtBrAccents(c.text.toLowerCase())).join(' ');
  const matchedAnchorTerms: string[] = [];
  const missingAnchorTerms: string[] = [];

  for (const anchor of scriptAndGlossaryAnchors) {
    const escaped = anchor.normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const present = new RegExp(`(^|\\W)${escaped}(\\W|$)`, 'i').test(fullTranscriptLower);
    if (present) matchedAnchorTerms.push(anchor.term);
    else missingAnchorTerms.push(anchor.term);
  }

  const suggestions: ScientificDiffSuggestion[] = [];
  const singleWordAnchors = anchors.filter((a) => !a.term.includes(' '));
  const multiWordAnchors = anchors.filter((a) => a.term.includes(' '));

  for (const cue of cues) {
    const tokens = tokenizeWithOffsets(cue.text);
    const consumedRanges: Array<[number, number]> = [];

    const overlapsConsumed = (start: number, end: number) =>
      consumedRanges.some(([s, e]) => start < e && end > s);

    // 1. Checa janelas de 2 ou 3 palavras (ex.: "foto sintese" -> "fotossíntese", "energia cinetica" -> "energia cinética")
    for (let windowSize = 3; windowSize >= 2; windowSize -= 1) {
      for (let i = 0; i <= tokens.length - windowSize; i += 1) {
        const firstNorm = stripPtBrAccents(tokens[i].text.toLowerCase());
        const lastNorm = stripPtBrAccents(tokens[i + windowSize - 1].text.toLowerCase());
        // Nunca engolir preposições/artigos na borda da janela (ex.: "na espectroscopia", "Na fisica quantica")
        if (
          firstNorm.length <= 2 ||
          lastNorm.length <= 2 ||
          PTBR_STOPWORDS.has(firstNorm) ||
          PTBR_STOPWORDS.has(lastNorm)
        ) {
          continue;
        }

        const startOffset = tokens[i].startOffset;
        const endOffset = tokens[i + windowSize - 1].endOffset;
        if (overlapsConsumed(startOffset, endOffset)) continue;

        const slice = cue.text.slice(startOffset, endOffset);
        const pool = windowSize === 2 ? [...multiWordAnchors, ...singleWordAnchors] : multiWordAnchors;

        let bestAnchor: ScientificAnchorTerm | null = null;
        let bestScore = 0;
        for (const anchor of pool) {
          const anchorWordCount = anchor.term.trim().split(/\s+/).length;
          // Se a âncora é de 1 palavra (ex.: "fotossíntese"), exige alta similaridade compacta sem espaços
          if (anchorWordCount === 1 && windowSize === 2) {
            const compactSlice = normalizePtBrPhonetic(slice).replace(/\s+/g, '');
            const compactAnchor = anchor.phonetic.replace(/\s+/g, '');
            const maxLen = Math.max(compactSlice.length, compactAnchor.length);
            const compactScore = maxLen > 0 ? 1 - levenshteinDistance(compactSlice, compactAnchor) / maxLen : 0;
            if (compactScore < 0.85) continue;
          } else if (anchorWordCount !== windowSize) {
            continue;
          }

          if (Math.abs(slice.length - anchor.term.length) > Math.max(4, Math.ceil(anchor.term.length * 0.45))) {
            continue;
          }
          const score = computePtBrFuzzySimilarity(slice, anchor.term);
          if (score >= Math.max(0.78, minSimilarity) && score > bestScore) {
            bestScore = score;
            bestAnchor = anchor;
          }
        }

        if (bestAnchor && slice.toLowerCase() !== bestAnchor.term.toLowerCase()) {
          const suggestedText = matchOriginalCasing(slice, bestAnchor.term);
          if (suggestedText !== slice) {
            consumedRanges.push([startOffset, endOffset]);
            suggestions.push({
              id: `${cue.id}:${startOffset}:${endOffset}`,
              cueId: cue.id,
              startSec: cue.startSec,
              endSec: cue.endSec,
              startOffset,
              endOffset,
              foundText: slice,
              suggestedText,
              source: bestAnchor.source,
              similarity: bestScore,
              reason:
                bestAnchor.source === 'glossary'
                  ? 'Termo do glossário científico'
                  : bestAnchor.source === 'roteiro'
                    ? 'Alinhado ao roteiro.md'
                    : 'Grafia/separação científica PT-BR',
              definition: bestAnchor.definition,
            });
          }
        }
      }
    }

    // 2. Checa tokens individuais
    for (const tok of tokens) {
      if (tok.text.length < 4 || overlapsConsumed(tok.startOffset, tok.endOffset)) continue;
      const lowerTok = tok.text.toLowerCase();
      const normTok = stripPtBrAccents(lowerTok);
      if (PTBR_STOPWORDS.has(normTok)) continue;

      let bestAnchor: ScientificAnchorTerm | null = null;
      let bestScore = 0;

      for (const anchor of singleWordAnchors) {
        if (Math.abs(tok.text.length - anchor.term.length) > Math.max(2, Math.ceil(anchor.term.length * 0.35))) {
          continue;
        }
        // Evita falsos positivos se a palavra já existir exatamente igual (apenas case diferente)
        if (lowerTok === anchor.term.toLowerCase()) {
          bestAnchor = null;
          break;
        }
        const score = computePtBrFuzzySimilarity(tok.text, anchor.term);
        if (score >= minSimilarity && score > bestScore) {
          bestScore = score;
          bestAnchor = anchor;
        }
      }

      if (bestAnchor) {
        const suggestedText = matchOriginalCasing(tok.text, bestAnchor.term);
        if (suggestedText !== tok.text) {
          consumedRanges.push([tok.startOffset, tok.endOffset]);
          suggestions.push({
            id: `${cue.id}:${tok.startOffset}:${tok.endOffset}`,
            cueId: cue.id,
            startSec: cue.startSec,
            endSec: cue.endSec,
            startOffset: tok.startOffset,
            endOffset: tok.endOffset,
            foundText: tok.text,
            suggestedText,
            source: bestAnchor.source,
            similarity: bestScore,
            reason:
              normTok === bestAnchor.normalized
                ? 'Acentuação PT-BR científica'
                : bestAnchor.source === 'glossary'
                  ? 'Termo do glossário científico'
                  : bestAnchor.source === 'roteiro'
                    ? 'Alinhado ao roteiro.md'
                    : 'Correção fonética PT-BR científica',
            definition: bestAnchor.definition,
          });
        }
      }
    }
  }

  const scriptCoveragePercent =
    scriptAndGlossaryAnchors.length > 0
      ? Math.round((matchedAnchorTerms.length / scriptAndGlossaryAnchors.length) * 100)
      : 100;

  return {
    suggestions,
    anchorsCount: anchors.length,
    scriptCoveragePercent,
    matchedAnchorTerms,
    missingAnchorTerms,
  };
}

/**
 * Aplica 1 correção inline no cue correspondente sem mutar o array original.
 */
export function applySingleScientificCorrection(
  cues: readonly TranscriptCue[],
  suggestion: ScientificDiffSuggestion
): TranscriptCue[] {
  return cues.map((cue) => {
    if (cue.id !== suggestion.cueId) return cue;
    const slice = cue.text.slice(suggestion.startOffset, suggestion.endOffset);
    if (slice !== suggestion.foundText) {
      // Fallback caso o cue já tenha sofrido edição anterior
      const idx = cue.text.indexOf(suggestion.foundText);
      if (idx < 0) return cue;
      return {
        ...cue,
        text:
          cue.text.slice(0, idx) +
          suggestion.suggestedText +
          cue.text.slice(idx + suggestion.foundText.length),
      };
    }
    return {
      ...cue,
      text:
        cue.text.slice(0, suggestion.startOffset) +
        suggestion.suggestedText +
        cue.text.slice(suggestion.endOffset),
    };
  });
}

/**
 * Aplica todas as sugestões fornecidas em ordem reversa de offset por cue para preservar índices.
 */
export function applyAllScientificCorrections(
  cues: readonly TranscriptCue[],
  suggestions: readonly ScientificDiffSuggestion[]
): TranscriptCue[] {
  const byCue = new Map<string, ScientificDiffSuggestion[]>();
  for (const s of suggestions) {
    const list = byCue.get(s.cueId) || [];
    list.push(s);
    byCue.set(s.cueId, list);
  }

  return cues.map((cue) => {
    const list = byCue.get(cue.id);
    if (!list || list.length === 0) return cue;
    const sorted = [...list].sort((a, b) => b.startOffset - a.startOffset);
    let nextText = cue.text;
    for (const s of sorted) {
      const slice = nextText.slice(s.startOffset, s.endOffset);
      if (slice === s.foundText) {
        nextText =
          nextText.slice(0, s.startOffset) +
          s.suggestedText +
          nextText.slice(s.endOffset);
      }
    }
    return { ...cue, text: nextText };
  });
}
