// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/methodology-schema.ts
// Contrato canônico de Metodologia Científica do Studio 2.0 (3 Essenciais + 6 Recomendadas + Customizadas),
// parser retrocompatível com projetos da Migration 20 e gerador unificado de `proposta.md`.

export type StudioMethodologyDimensionTier = 'essential' | 'recommended' | 'custom';

export type HubLanguageRegister = 'jovem' | 'academica' | 'artistica' | 'nerd_geek';

export type EssentialDimensionKey = 'como' | 'formato' | 'recursos';

export type RecommendedDimensionKey =
  | 'contexto_historico'
  | 'contexto_social'
  | 'contexto_politico'
  | 'mundo_objeto'
  | 'objeto_mundo'
  | 'reflexao_engajamento';

export type BuiltinMethodologyDimensionKey = EssentialDimensionKey | RecommendedDimensionKey;

export interface StudioMethodologyDimensionDefinition {
  dimensionKey: string;
  label: string;
  shortLabel: string;
  description: string;
  promptQuestion: string;
  placeholder: string;
  tier: StudioMethodologyDimensionTier;
  displayOrder: number;
  /** Bloco correspondente no `/enviar` do HUB LabDiv, quando aplicável. */
  hubBlockType?:
    | 'text'
    | 'reference'
    | 'reflection'
    | 'quiz'
    | 'context_history'
    | 'context_social'
    | 'context_political'
    | 'context_world_object'
    | 'context_object_world'
    | 'glossary';
}

export interface StudioMethodologyGlossaryTerm {
  term: string;
  definition: string;
}

export interface StudioMethodologyQuizPrompt {
  question: string;
  options: string[];
  correctAnswer: number;
}

export interface StudioMethodologyObjective {
  id: string;
  title: string;
  /** Mapa dimension_key -> conteúdo em texto/markdown */
  dimensions: Record<string, string>;
  glossaryTerms?: StudioMethodologyGlossaryTerm[];
  quizPrompt?: StudioMethodologyQuizPrompt | null;
}

export interface StudioMethodologyDocument {
  schemaVersion: 2;
  targetAudience: string;
  languageRegister: HubLanguageRegister;
  summary: string;
  objectives: StudioMethodologyObjective[];
  references: string[];
  customDimensions: StudioMethodologyDimensionDefinition[];
  migratedFromLegacy?: boolean;
}

export interface LegacyProjectMethodologyInput {
  methodology_json?: unknown;
  objectives_markdown?: string | null;
  methodology_markdown?: string | null;
  target_audience?: string | null;
  summary?: string | null;
}

export interface ObjectiveCompletenessReport {
  objectiveId: string;
  objectiveTitle: string;
  essentialsFilled: number;
  essentialsTotal: number;
  missingEssentials: EssentialDimensionKey[];
  recommendedFilled: number;
  recommendedTotal: number;
  missingRecommended: RecommendedDimensionKey[];
  customFilled: number;
  isEssentialComplete: boolean;
}

export interface MethodologyCompletenessReport {
  totalObjectives: number;
  completedObjectivesCount: number;
  essentialsFilledTotal: number;
  essentialsExpectedTotal: number;
  essentialCoveragePercent: number;
  recommendedFilledUnique: number;
  recommendedTarget: number;
  recommendedCoveragePercent: number;
  missingRecommendedUnique: RecommendedDimensionKey[];
  perObjective: ObjectiveCompletenessReport[];
  /** Aviso suave Q7: true quando falta algum essencial ou não há objetivos cadastrados. */
  hasSoftWarningQ7: boolean;
  softWarningMessage: string | null;
}

export interface PublicProposalContext {
  title: string;
  projectType?: string | null;
  hubChannel?: 'fluxo' | 'arte' | 'logs' | null;
  organizationName?: string | null;
  subteamName?: string | null;
  methodologyVersion?: number | null;
  extraDimensionCatalog?: readonly StudioMethodologyDimensionDefinition[];
}

/**
 * Regex idêntica ao CHECK da Migration 21 (`studio_methodology_dimensions.dimension_key`).
 */
export const METHODOLOGY_DIMENSION_KEY_REGEX = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export const ESSENTIAL_DIMENSION_KEYS: readonly EssentialDimensionKey[] = [
  'como',
  'formato',
  'recursos',
] as const;

export const RECOMMENDED_DIMENSION_KEYS: readonly RecommendedDimensionKey[] = [
  'contexto_historico',
  'contexto_social',
  'contexto_politico',
  'mundo_objeto',
  'objeto_mundo',
  'reflexao_engajamento',
] as const;

/**
 * As 3 Dimensões Essenciais (obrigatórias como meta base / aviso suave Q7).
 */
export const ESSENTIAL_METHODOLOGY_DIMENSIONS: readonly StudioMethodologyDimensionDefinition[] = [
  {
    dimensionKey: 'como',
    label: 'Como vamos explicar (Estratégia)',
    shortLabel: 'Como',
    description:
      'Descreva o caminho didático: analogias, demonstração prática, passos da explicação e foco científico.',
    promptQuestion: 'Como você vai explicar ou demonstrar este objetivo de forma clara e rigorosa?',
    placeholder:
      'Ex.: Abrir com uma pergunta cotidiana, mostrar o experimento na bancada em 20s e fechar com a explicação física.',
    tier: 'essential',
    displayOrder: 10,
    hubBlockType: 'text',
  },
  {
    dimensionKey: 'formato',
    label: 'Formato & Linguagem',
    shortLabel: 'Formato',
    description:
      'Defina o formato da peça (carrossel, vídeo curto, pôster, texto) e o tom de voz adequado ao público.',
    promptQuestion: 'Qual formato e estilo de linguagem funcionam melhor para o público escolhido?',
    placeholder:
      'Ex.: Carrossel de 5 slides (4:5) com linguagem jovem, vocabulário acessível e sem equações densas na capa.',
    tier: 'essential',
    displayOrder: 20,
  },
  {
    dimensionKey: 'recursos',
    label: 'Recursos & Materiais',
    shortLabel: 'Recursos',
    description:
      'Liste equipamentos, imagens do Drive, referências ou apoio de outra subequipe necessários para executar.',
    promptQuestion: 'Quais materiais físicos, mídias do Drive ou referências você precisa para produzir?',
    placeholder:
      'Ex.: Prisma óptico do acervo, 2 fotos em alta resolução do Drive e artigo base do IFUSP.',
    tier: 'essential',
    displayOrder: 30,
    hubBlockType: 'reference',
  },
] as const;

/**
 * As 6 Dimensões Recomendadas (alinhadas diretamente aos eixos pedagógicos do `/enviar` do HUB).
 */
export const RECOMMENDED_METHODOLOGY_DIMENSIONS: readonly StudioMethodologyDimensionDefinition[] = [
  {
    dimensionKey: 'contexto_historico',
    label: 'Contexto Histórico',
    shortLabel: 'Histórico',
    description:
      'Conecte o tema a descobertas, personagens ou marcos históricos. A ciência sempre tem passado.',
    promptQuestion: 'Que evento, descoberta ou personagem histórico ajuda a situar este tema?',
    placeholder: 'Ex.: Relacionar com os experimentos de espectroscopia do século XIX e o papel das pesquisadoras.',
    tier: 'recommended',
    displayOrder: 40,
    hubBlockType: 'context_history',
  },
  {
    dimensionKey: 'contexto_social',
    label: 'Contexto Social',
    shortLabel: 'Social',
    description:
      'Mostre como o tema aparece na vida real das pessoas e impacta diferentes grupos da sociedade.',
    promptQuestion: 'Onde este fenômeno ou conhecimento impacta o cotidiano e a sociedade hoje?',
    placeholder: 'Ex.: Como diagnósticos por imagem ou sensores ópticos estão presentes em hospitais e celulares.',
    tier: 'recommended',
    displayOrder: 50,
    hubBlockType: 'context_social',
  },
  {
    dimensionKey: 'contexto_politico',
    label: 'Contexto Político',
    shortLabel: 'Político',
    description:
      'Explore políticas públicas, financiamento científico, regulamentações ou debates éticos envolvidos.',
    promptQuestion: 'Há decisões públicas, financiamento, acessibilidade ou debates éticos ligados a este tema?',
    placeholder: 'Ex.: Importância do financiamento público de universidades e ciência aberta no Brasil.',
    tier: 'recommended',
    displayOrder: 60,
    hubBlockType: 'context_political',
  },
  {
    dimensionKey: 'mundo_objeto',
    label: 'Mundo → Objeto',
    shortLabel: 'Mundo → Objeto',
    description:
      'Explique como o ambiente, restrições técnicas ou necessidades humanas moldam este objeto ou teoria.',
    promptQuestion: 'Como o mundo ao redor influencia, restringe ou molda este objeto/fenômeno?',
    placeholder: 'Ex.: A atmosfera terrestre filtra faixas do espectro, exigindo telescópios espaciais.',
    tier: 'recommended',
    displayOrder: 70,
    hubBlockType: 'context_world_object',
  },
  {
    dimensionKey: 'objeto_mundo',
    label: 'Objeto → Mundo',
    shortLabel: 'Objeto → Mundo',
    description:
      'Mostre como o conhecimento sobre este objeto transforma o mundo, cria tecnologias ou muda paradigmas.',
    promptQuestion: 'Como entender este objeto transforma tecnologias, práticas ou nossa visão de mundo?',
    placeholder: 'Ex.: O domínio de semicondutores e lasers permitiu fibra óptica, GPS e computação moderna.',
    tier: 'recommended',
    displayOrder: 80,
    hubBlockType: 'context_object_world',
  },
  {
    dimensionKey: 'reflexao_engajamento',
    label: 'Reflexão & Pergunta-Chave',
    shortLabel: 'Reflexão',
    description:
      'Formule uma provocação, pergunta retórica ou desafio curto que faça o público pensar ativamente.',
    promptQuestion: 'Que pergunta provocativa você quer deixar para o público refletir ou responder?',
    placeholder: 'Ex.: Se você pudesse enxergar no infravermelho por um dia, o que mudaria na sua sala?',
    tier: 'recommended',
    displayOrder: 90,
    hubBlockType: 'reflection',
  },
] as const;

export const ALL_BUILTIN_METHODOLOGY_DIMENSIONS: readonly StudioMethodologyDimensionDefinition[] = [
  ...ESSENTIAL_METHODOLOGY_DIMENSIONS,
  ...RECOMMENDED_METHODOLOGY_DIMENSIONS,
] as const;

/**
 * Dimensão padrão dedicada a fontes e referências científicas (mapeada ao bloco `reference` do `/enviar`),
 * mantida separada do array de 6 Recomendadas para preservar 100% da retrocompatibilidade.
 */
export const REFERENCE_METHODOLOGY_DIMENSION: StudioMethodologyDimensionDefinition = {
  dimensionKey: 'fontes_referencias',
  label: 'Fontes & Referências Científicas',
  shortLabel: 'Fontes / Referências',
  description:
    'Liste artigos científicos, livros, notas técnicas ou links confiáveis que fundamentam a explicação.',
  promptQuestion: 'Quais fontes científicas confiáveis sustentam os conceitos apresentados aqui?',
  placeholder:
    'Ex.: Halliday & Resnick (Fundamentos de Física); artigo IFUSP sobre espectroscopia estelar.',
  tier: 'recommended',
  displayOrder: 95,
  hubBlockType: 'reference',
};

export const STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS: readonly StudioMethodologyDimensionDefinition[] = [
  ...RECOMMENDED_METHODOLOGY_DIMENSIONS,
  REFERENCE_METHODOLOGY_DIMENSION,
] as const;

const BUILTIN_DIMENSION_MAP: ReadonlyMap<string, StudioMethodologyDimensionDefinition> = new Map([
  ...ALL_BUILTIN_METHODOLOGY_DIMENSIONS.map((d) => [d.dimensionKey, d] as const),
  [REFERENCE_METHODOLOGY_DIMENSION.dimensionKey, REFERENCE_METHODOLOGY_DIMENSION],
]);

const VALID_LANGUAGE_REGISTERS: ReadonlySet<string> = new Set([
  'jovem',
  'academica',
  'artistica',
  'nerd_geek',
]);

export function validateMethodologyDimensionKey(key: string): boolean {
  return METHODOLOGY_DIMENSION_KEY_REGEX.test(String(key || '').trim());
}

/**
 * Converte um rótulo humano em uma `dimension_key` compatível com o CHECK da Migration 21.
 */
export function slugifyMethodologyDimensionKey(label: string): string {
  const slug = String(label || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

  if (slug.length >= 2 && METHODOLOGY_DIMENSION_KEY_REGEX.test(slug)) {
    return slug;
  }
  return `dim_${slug || 'custom'}`.slice(0, 64);
}

export function createEmptyMethodologyObjective(
  title = '',
  id?: string
): StudioMethodologyObjective {
  const safeId =
    id ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `obj_${crypto.randomUUID().slice(0, 8)}`
      : `obj_${Math.random().toString(36).slice(2, 10)}`);

  return {
    id: safeId,
    title: String(title || '').trim(),
    dimensions: {},
  };
}

export function createEmptyMethodologyDocument(
  overrides: Partial<StudioMethodologyDocument> = {}
): StudioMethodologyDocument {
  const register =
    overrides.languageRegister && VALID_LANGUAGE_REGISTERS.has(overrides.languageRegister)
      ? overrides.languageRegister
      : 'jovem';

  return {
    schemaVersion: 2,
    targetAudience: String(overrides.targetAudience || '').trim(),
    languageRegister: register,
    summary: String(overrides.summary || '').trim(),
    objectives: Array.isArray(overrides.objectives) ? overrides.objectives : [],
    references: Array.isArray(overrides.references) ? overrides.references : [],
    customDimensions: Array.isArray(overrides.customDimensions) ? overrides.customDimensions : [],
    ...(overrides.migratedFromLegacy ? { migratedFromLegacy: true } : {}),
  };
}

/**
 * Faz parse da lista legada `objectives_markdown` (Migration 20).
 */
export function parseLegacyObjectivesMarkdown(md: string | null | undefined): string[] {
  return String(md || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
}

/**
 * Faz parse do campo legado `methodology_markdown` (Migration 20), suportando:
 * 1. Seções `### Objetivo N` (padrão `StudioProjectIdeaPanel.tsx` V1)
 * 2. Listas com marcadores / numeradas
 * 3. Texto corrido livre (atribuído sem perda ao primeiro objetivo)
 */
export function parseLegacyMethodologyMarkdown(
  md: string | null | undefined,
  objectivesCount: number
): string[] {
  const count = Math.max(objectivesCount, 0);
  const result = new Array<string>(count).fill('');
  const raw = String(md || '').trim();
  if (!raw || count === 0) return result;

  const sectionRegex = /###\s*Objetivo\s+(\d+)[^\n]*\n([\s\S]*?)(?=\n###\s*Objetivo\s+\d+|$)/gi;
  let matched = false;
  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(raw)) !== null) {
    matched = true;
    const idx = Number(match[1]) - 1;
    if (idx >= 0 && idx < count) {
      result[idx] = match[2].trim();
    }
  }
  if (matched) return result;

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const looksLikeList =
    lines.length > 1 && lines.every((l) => /^(?:[-*•]|\d+[.)])\s+/.test(l));

  if (looksLikeList) {
    const cleanItems = lines.map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim());
    for (let i = 0; i < Math.min(count, cleanItems.length); i++) {
      result[i] = cleanItems[i];
    }
    if (cleanItems.length > count) {
      const extra = cleanItems.slice(count).join('\n');
      result[count - 1] = result[count - 1] ? `${result[count - 1]}\n${extra}` : extra;
    }
    return result;
  }

  result[0] = raw;
  return result;
}

function sanitizeRecordStrings(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = String(k || '').trim().toLowerCase();
    if (!cleanKey) continue;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed) out[cleanKey] = trimmed;
    }
  }
  return out;
}

function sanitizeGlossaryTerms(raw: unknown): StudioMethodologyGlossaryTerm[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const terms: StudioMethodologyGlossaryTerm[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const term = String(rec.term || '').trim();
    const definition = String(rec.definition || '').trim();
    if (term) {
      terms.push({ term, definition });
    }
  }
  return terms.length > 0 ? terms : undefined;
}

function sanitizeQuizPrompt(raw: unknown): StudioMethodologyQuizPrompt | null | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const question = String(rec.question || '').trim();
  if (!question) return null;
  const options = Array.isArray(rec.options)
    ? rec.options.map((o) => String(o ?? '').trim()).filter(Boolean)
    : [];
  const safeOptions = options.length >= 2 ? options : [...options, '', ''].slice(0, 2);
  const rawIdx = typeof rec.correctAnswer === 'number' && Number.isInteger(rec.correctAnswer)
    ? rec.correctAnswer
    : 0;
  const correctAnswer = Math.min(Math.max(rawIdx, 0), Math.max(safeOptions.length - 1, 0));
  return { question, options: safeOptions, correctAnswer };
}

function sanitizeCustomDimensions(raw: unknown): StudioMethodologyDimensionDefinition[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: StudioMethodologyDimensionDefinition[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawKey = String(rec.dimensionKey || rec.dimension_key || '').trim().toLowerCase();
    const label = String(rec.label || '').trim();
    if (!label) continue;
    const dimensionKey = validateMethodologyDimensionKey(rawKey)
      ? rawKey
      : slugifyMethodologyDimensionKey(label);
    if (seen.has(dimensionKey) || BUILTIN_DIMENSION_MAP.has(dimensionKey)) continue;
    seen.add(dimensionKey);
    out.push({
      dimensionKey,
      label,
      shortLabel: String(rec.shortLabel || label).trim(),
      description: String(rec.description || '').trim(),
      promptQuestion: String(rec.promptQuestion || rec.prompt_question || '').trim(),
      placeholder: String(rec.placeholder || '').trim(),
      tier: 'custom',
      displayOrder:
        typeof rec.displayOrder === 'number'
          ? rec.displayOrder
          : typeof rec.display_order === 'number'
            ? rec.display_order
            : 100 + out.length,
    });
  }
  return out;
}

/**
 * Parser principal retrocompatível (Migration 20 + Migration 21):
 * - Lê `methodology_json` estruturado quando presente;
 * - Faz fallback automático e sem perda de dados para `objectives_markdown`, `methodology_markdown`
 *   e `target_audience` em projetos antigos da Migration 20 cujo `methodology_json` é `{}` ou `null`.
 */
export function parseProjectMethodology(
  input: LegacyProjectMethodologyInput | null | undefined
): StudioMethodologyDocument {
  const safeInput = input || {};
  const rawJson = safeInput.methodology_json;

  const isPopulatedJson =
    rawJson &&
    typeof rawJson === 'object' &&
    !Array.isArray(rawJson) &&
    Object.keys(rawJson as Record<string, unknown>).length > 0;

  if (isPopulatedJson) {
    const rec = rawJson as Record<string, unknown>;
    const rawObjectives = Array.isArray(rec.objectives) ? rec.objectives : [];
    const objectives: StudioMethodologyObjective[] = [];

    for (let i = 0; i < rawObjectives.length; i++) {
      const item = rawObjectives[i];
      if (!item || typeof item !== 'object') continue;
      const objRec = item as Record<string, unknown>;
      const title = String(objRec.title || '').trim();
      const dimensions = sanitizeRecordStrings(objRec.dimensions);
      const glossaryTerms = sanitizeGlossaryTerms(objRec.glossaryTerms);
      const quizPrompt = sanitizeQuizPrompt(objRec.quizPrompt);
      if (!title && Object.keys(dimensions).length === 0 && !glossaryTerms && !quizPrompt) {
        continue;
      }
      objectives.push({
        id: String(objRec.id || `obj_${i + 1}`).trim() || `obj_${i + 1}`,
        title: title || `Objetivo ${i + 1}`,
        dimensions,
        ...(glossaryTerms ? { glossaryTerms } : {}),
        ...(quizPrompt ? { quizPrompt } : {}),
      });
    }

    const references = Array.isArray(rec.references)
      ? rec.references.map((r) => String(r ?? '').trim()).filter(Boolean)
      : [];

    const languageRegister = VALID_LANGUAGE_REGISTERS.has(String(rec.languageRegister || ''))
      ? (rec.languageRegister as HubLanguageRegister)
      : 'jovem';

    const targetAudience = String(
      rec.targetAudience ?? safeInput.target_audience ?? ''
    ).trim();

    const summary = String(rec.summary ?? safeInput.summary ?? '').trim();

    // Se o JSON tinha schemaVersion mas objectives veio vazio enquanto o legado ainda tinha texto,
    // preserva o legado em vez de descartá-lo.
    if (
      objectives.length === 0 &&
      (String(safeInput.objectives_markdown || '').trim() ||
        String(safeInput.methodology_markdown || '').trim())
    ) {
      const fallback = parseLegacyOnly(safeInput);
      return {
        ...fallback,
        languageRegister,
        targetAudience: targetAudience || fallback.targetAudience,
        summary: summary || fallback.summary,
        references,
        customDimensions: sanitizeCustomDimensions(rec.customDimensions),
      };
    }

    return {
      schemaVersion: 2,
      targetAudience,
      languageRegister,
      summary,
      objectives,
      references,
      customDimensions: sanitizeCustomDimensions(rec.customDimensions),
      ...(rec.migratedFromLegacy === true ? { migratedFromLegacy: true } : {}),
    };
  }

  return parseLegacyOnly(safeInput);
}

function parseLegacyOnly(input: LegacyProjectMethodologyInput): StudioMethodologyDocument {
  const legacyObjectives = parseLegacyObjectivesMarkdown(input.objectives_markdown);
  const rawMethodology = String(input.methodology_markdown || '').trim();
  const targetAudience = String(input.target_audience || '').trim();
  const summary = String(input.summary || '').trim();

  if (legacyObjectives.length === 0 && !rawMethodology) {
    return createEmptyMethodologyDocument({
      targetAudience,
      summary,
    });
  }

  const effectiveTitles =
    legacyObjectives.length > 0
      ? legacyObjectives
      : ['Objetivo principal (importado do formato anterior)'];

  const perObjMethodology = parseLegacyMethodologyMarkdown(rawMethodology, effectiveTitles.length);

  const objectives: StudioMethodologyObjective[] = effectiveTitles.map((title, idx) => {
    const dimensions: Record<string, string> = {};
    if (perObjMethodology[idx]) {
      dimensions.como = perObjMethodology[idx];
    }
    return {
      id: `legacy_obj_${idx + 1}`,
      title,
      dimensions,
    };
  });

  return {
    schemaVersion: 2,
    targetAudience,
    languageRegister: 'jovem',
    summary,
    objectives,
    references: [],
    customDimensions: [],
    migratedFromLegacy: true,
  };
}

/**
 * Serializa de volta os campos legados da Migration 20 (`objectives_markdown`, `methodology_markdown`,
 * `target_audience`) para manter compatibilidade com telas/consultas que ainda leem as colunas V1.
 */
export function serializeLegacyMethodologyFields(doc: StudioMethodologyDocument): {
  objectives_markdown: string;
  methodology_markdown: string;
  target_audience: string;
} {
  const cleanObjectives = doc.objectives.filter((o) => o.title.trim().length > 0);
  const objectives_markdown = cleanObjectives.map((o) => `- ${o.title.trim()}`).join('\n');

  const methodology_markdown = cleanObjectives
    .map((obj, idx) => {
      const parts: string[] = [];
      for (const dim of ALL_BUILTIN_METHODOLOGY_DIMENSIONS) {
        const val = (obj.dimensions[dim.dimensionKey] || '').trim();
        if (val) {
          parts.push(`- **${dim.shortLabel}:** ${val}`);
        }
      }
      for (const custom of doc.customDimensions) {
        const val = (obj.dimensions[custom.dimensionKey] || '').trim();
        if (val) {
          parts.push(`- **${custom.label}:** ${val}`);
        }
      }
      const body = parts.length > 0 ? parts.join('\n') : '_Metodologia ainda não detalhada._';
      return `### Objetivo ${idx + 1}: ${obj.title.trim()}\n${body}`;
    })
    .join('\n\n');

  return {
    objectives_markdown,
    methodology_markdown,
    target_audience: doc.targetAudience.trim(),
  };
}

/**
 * Calcula cobertura das 3 Essenciais + meta das 6 Recomendadas e o aviso suave Q7.
 */
export function computeMethodologyCompleteness(
  doc: StudioMethodologyDocument
): MethodologyCompletenessReport {
  const objectives = doc.objectives || [];
  const totalObjectives = objectives.length;
  const filledRecommendedSet = new Set<RecommendedDimensionKey>();

  let completedObjectivesCount = 0;
  let essentialsFilledTotal = 0;

  const perObjective: ObjectiveCompletenessReport[] = objectives.map((obj) => {
    const missingEssentials: EssentialDimensionKey[] = [];
    for (const key of ESSENTIAL_DIMENSION_KEYS) {
      if ((obj.dimensions[key] || '').trim().length > 0) {
        essentialsFilledTotal += 1;
      } else {
        missingEssentials.push(key);
      }
    }

    const missingRecommended: RecommendedDimensionKey[] = [];
    let recommendedFilled = 0;
    for (const key of RECOMMENDED_DIMENSION_KEYS) {
      if ((obj.dimensions[key] || '').trim().length > 0) {
        recommendedFilled += 1;
        filledRecommendedSet.add(key);
      } else {
        missingRecommended.push(key);
      }
    }

    let customFilled = 0;
    for (const [k, v] of Object.entries(obj.dimensions || {})) {
      if (!BUILTIN_DIMENSION_MAP.has(k) && String(v || '').trim().length > 0) {
        customFilled += 1;
      }
    }

    const essentialsFilled = ESSENTIAL_DIMENSION_KEYS.length - missingEssentials.length;
    const isEssentialComplete = missingEssentials.length === 0;
    if (isEssentialComplete) {
      completedObjectivesCount += 1;
    }

    return {
      objectiveId: obj.id,
      objectiveTitle: obj.title,
      essentialsFilled,
      essentialsTotal: ESSENTIAL_DIMENSION_KEYS.length,
      missingEssentials,
      recommendedFilled,
      recommendedTotal: RECOMMENDED_DIMENSION_KEYS.length,
      missingRecommended,
      customFilled,
      isEssentialComplete,
    };
  });

  const essentialsExpectedTotal = totalObjectives * ESSENTIAL_DIMENSION_KEYS.length;
  const essentialCoveragePercent =
    essentialsExpectedTotal > 0
      ? Math.round((essentialsFilledTotal / essentialsExpectedTotal) * 100)
      : 0;

  const recommendedFilledUnique = filledRecommendedSet.size;
  const recommendedTarget = RECOMMENDED_DIMENSION_KEYS.length;
  const recommendedCoveragePercent = Math.round(
    (recommendedFilledUnique / recommendedTarget) * 100
  );
  const missingRecommendedUnique = RECOMMENDED_DIMENSION_KEYS.filter(
    (k) => !filledRecommendedSet.has(k)
  );

  let hasSoftWarningQ7 = false;
  let softWarningMessage: string | null = null;

  if (totalObjectives === 0) {
    hasSoftWarningQ7 = true;
    softWarningMessage =
      'Adicione ao menos 1 objetivo pedagógico para estruturar a metodologia antes de avançar.';
  } else if (completedObjectivesCount < totalObjectives) {
    hasSoftWarningQ7 = true;
    const incompleteCount = totalObjectives - completedObjectivesCount;
    softWarningMessage =
      incompleteCount === 1
        ? 'Faltam dimensões essenciais (Como, Formato ou Recursos) em 1 objetivo. Você pode avançar, mas recomendável completar.'
        : `Faltam dimensões essenciais (Como, Formato ou Recursos) em ${incompleteCount} objetivos. Você pode avançar, mas recomendável completar.`;
  }

  return {
    totalObjectives,
    completedObjectivesCount,
    essentialsFilledTotal,
    essentialsExpectedTotal,
    essentialCoveragePercent,
    recommendedFilledUnique,
    recommendedTarget,
    recommendedCoveragePercent,
    missingRecommendedUnique,
    perObjective,
    hasSoftWarningQ7,
    softWarningMessage,
  };
}

const LANGUAGE_REGISTER_LABELS: Record<HubLanguageRegister, string> = {
  jovem: 'Jovem / Acessível',
  academica: 'Acadêmica / Formal',
  artistica: 'Artística / Poética',
  nerd_geek: 'Nerd / Geek',
};

const HUB_CHANNEL_LABELS: Record<'fluxo' | 'arte' | 'logs', string> = {
  fluxo: 'Fluxo (Divulgação Científica)',
  arte: 'Arte (Galeria & Expressão)',
  logs: 'Logs (Vivências & Bastidores)',
};

/**
 * Gerador unificado e determinístico de `proposta.md` (Fase 2 / M5).
 * Inclui apenas dimensões efetivamente preenchidas, mantendo diff limpo no StudioScriptWorkbench.
 */
export function generatePublicProposalMarkdown(
  context: PublicProposalContext,
  doc: StudioMethodologyDocument
): string {
  const title = String(context.title || 'Projeto sem título').trim();
  const lines: string[] = [`# ${title}`];

  // Cabeçalho de metadados limpo
  const metaBullets: string[] = [];
  if (context.organizationName) {
    metaBullets.push(`- **Organização:** ${context.organizationName.trim()}`);
  }
  if (context.subteamName) {
    metaBullets.push(`- **Equipe:** ${context.subteamName.trim()}`);
  }
  if (context.projectType) {
    metaBullets.push(`- **Formato do projeto:** ${context.projectType.trim()}`);
  }
  if (context.hubChannel && HUB_CHANNEL_LABELS[context.hubChannel]) {
    metaBullets.push(`- **Canal HUB:** ${HUB_CHANNEL_LABELS[context.hubChannel]}`);
  }
  if (doc.targetAudience.trim()) {
    metaBullets.push(`- **Público-alvo:** ${doc.targetAudience.trim()}`);
  }
  if (doc.languageRegister && LANGUAGE_REGISTER_LABELS[doc.languageRegister]) {
    metaBullets.push(`- **Linguagem:** ${LANGUAGE_REGISTER_LABELS[doc.languageRegister]}`);
  }
  if (typeof context.methodologyVersion === 'number' && context.methodologyVersion >= 1) {
    metaBullets.push(`- **Versão da metodologia:** v${context.methodologyVersion}`);
  }

  if (metaBullets.length > 0) {
    lines.push('', ...metaBullets);
  }

  if (doc.summary.trim()) {
    lines.push('', '## Resumo da Proposta', '', doc.summary.trim());
  }

  // Catálogo unificado de rótulos para dimensões customizadas
  const customLabelMap = new Map<string, string>();
  for (const dim of context.extraDimensionCatalog || []) {
    customLabelMap.set(dim.dimensionKey, dim.label);
  }
  for (const dim of doc.customDimensions || []) {
    customLabelMap.set(dim.dimensionKey, dim.label);
  }

  lines.push('', '## Objetivos & Metodologia Científica');

  if (!doc.objectives || doc.objectives.length === 0) {
    lines.push('', '_Nenhum objetivo pedagógico cadastrado ainda._');
  } else {
    doc.objectives.forEach((obj, idx) => {
      const headingTitle = obj.title.trim() || `Objetivo ${idx + 1}`;
      lines.push('', `### Objetivo ${idx + 1}: ${headingTitle}`);

      const dimLines: string[] = [];

      // 1. 3 Essenciais
      for (const dim of ESSENTIAL_METHODOLOGY_DIMENSIONS) {
        const val = (obj.dimensions[dim.dimensionKey] || '').trim();
        if (val) {
          dimLines.push(`- **${dim.label}:** ${val}`);
        }
      }

      // 2. 6 Recomendadas + Fontes & Referências Científicas
      for (const dim of STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS) {
        const val = (obj.dimensions[dim.dimensionKey] || '').trim();
        if (val) {
          dimLines.push(`- **${dim.label}:** ${val}`);
        }
      }

      // 3. Dimensões personalizadas (ordem determinística por chave)
      const customKeys = Object.keys(obj.dimensions || {})
        .filter((k) => !BUILTIN_DIMENSION_MAP.has(k) && (obj.dimensions[k] || '').trim().length > 0)
        .sort();
      for (const key of customKeys) {
        const label = customLabelMap.get(key) || key;
        dimLines.push(`- **${label}:** ${obj.dimensions[key].trim()}`);
      }

      if (dimLines.length > 0) {
        lines.push('', ...dimLines);
      } else {
        lines.push('', '_Dimensões metodológicas ainda em elaboração._');
      }

      if (obj.glossaryTerms && obj.glossaryTerms.length > 0) {
        lines.push('', '**Termos-chave (Glossário):**');
        for (const item of obj.glossaryTerms) {
          const def = item.definition ? ` — ${item.definition}` : '';
          lines.push(`- \`${item.term}\`${def}`);
        }
      }

      if (obj.quizPrompt && obj.quizPrompt.question.trim()) {
        lines.push('', `**Verificação (Quiz):** ${obj.quizPrompt.question.trim()}`);
        obj.quizPrompt.options.forEach((opt, optIdx) => {
          if (opt.trim()) {
            const marker = optIdx === obj.quizPrompt?.correctAnswer ? ' *(correta)*' : '';
            lines.push(`- ${opt.trim()}${marker}`);
          }
        });
      }
    });
  }

  const cleanRefs = (doc.references || []).map((r) => r.trim()).filter(Boolean);
  if (cleanRefs.length > 0) {
    lines.push('', '## Referências', '');
    for (const ref of cleanRefs) {
      lines.push(`- ${ref}`);
    }
  }

  return `${lines.join('\n').trim()}\n`;
}

export function hasMeaningfulMethodology(doc: StudioMethodologyDocument): boolean {
  return Boolean(
    doc.objectives.length > 0 ||
      doc.summary.trim() ||
      doc.targetAudience.trim() ||
      doc.references.length > 0
  );
}

/**
 * Gera a base de `roteiro.md` diretamente a partir dos objetivos e dimensões preenchidas na Etapa 1.
 */
export function generateScriptMarkdownFromMethodology(
  context: PublicProposalContext,
  doc: StudioMethodologyDocument
): string {
  const title = String(context.title || 'Projeto sem título').trim();
  const lines: string[] = [`# Roteiro — ${title}`];

  const metaNotes: string[] = [];
  if (doc.summary.trim()) metaNotes.push(`> **Ideia central:** ${doc.summary.trim()}`);
  if (doc.targetAudience.trim()) metaNotes.push(`> **Público-alvo:** ${doc.targetAudience.trim()}`);
  if (doc.languageRegister && LANGUAGE_REGISTER_LABELS[doc.languageRegister]) {
    metaNotes.push(`> **Linguagem:** ${LANGUAGE_REGISTER_LABELS[doc.languageRegister]}`);
  }
  if (context.hubChannel && HUB_CHANNEL_LABELS[context.hubChannel]) {
    metaNotes.push(`> **Canal HUB:** ${HUB_CHANNEL_LABELS[context.hubChannel]}`);
  }
  if (metaNotes.length > 0) {
    lines.push('', ...metaNotes);
  }

  if (!doc.objectives || doc.objectives.length === 0) {
    lines.push(
      '',
      '## Cena 1 — Abertura',
      '[VISUAL] Cena inicial alinhada ao tema.',
      `[FALA] ${doc.summary.trim() || `Apresentação inicial de ${title}.`}`
    );
    return `${lines.join('\n').trim()}\n`;
  }

  doc.objectives.forEach((obj, idx) => {
    const objTitle = obj.title.trim() || `Objetivo ${idx + 1}`;
    const como = (obj.dimensions.como || '').trim();
    const formato = (obj.dimensions.formato || '').trim();
    const recursos = (obj.dimensions.recursos || '').trim();

    lines.push('', `## Cena ${idx + 1} — ${objTitle}`);
    lines.push(`[OBJETIVO] ${objTitle}`);
    lines.push(
      `[VISUAL] ${formato || recursos ? [formato, recursos].filter(Boolean).join(' • ') : 'Definir enquadramento e recursos visuais desta cena.'}`
    );
    lines.push(`[FALA] ${como || `Desenvolver de forma clara: ${objTitle}.`}`);

    for (const dim of STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS) {
      const extraVal = (obj.dimensions[dim.dimensionKey] || '').trim();
      if (extraVal) {
        lines.push(`[${dim.shortLabel.toUpperCase()}] ${extraVal}`);
      }
    }

    if (obj.glossaryTerms && obj.glossaryTerms.length > 0) {
      const termos = obj.glossaryTerms
        .map((t) => (t.definition ? `${t.term} (${t.definition})` : t.term))
        .filter(Boolean)
        .join('; ');
      if (termos) lines.push(`[GLOSSÁRIO] ${termos}`);
    }

    if (obj.quizPrompt?.question?.trim()) {
      lines.push(`[INTERAÇÃO / QUIZ] ${obj.quizPrompt.question.trim()}`);
    }
  });

  const cleanRefs = (doc.references || []).map((r) => r.trim()).filter(Boolean);
  if (cleanRefs.length > 0) {
    lines.push('', '## Referências na fala / descrição', ...cleanRefs.map((r) => `- ${r}`));
  }

  return `${lines.join('\n').trim()}\n`;
}

/**
 * Gera a base de `legenda.md` a partir do resumo, objetivos e canal definidos na Etapa 1.
 */
export function generateCaptionMarkdownFromMethodology(
  context: PublicProposalContext,
  doc: StudioMethodologyDocument
): string {
  const title = String(context.title || 'Projeto sem título').trim();
  const paragraphs: string[] = [];

  if (doc.summary.trim()) {
    paragraphs.push(`${title} — ${doc.summary.trim()}`);
  } else {
    paragraphs.push(title);
  }

  if (doc.objectives && doc.objectives.length > 0) {
    const bulletLines = doc.objectives.map((obj, idx) => {
      const t = obj.title.trim() || `Ponto ${idx + 1}`;
      const como = (obj.dimensions.como || '').trim();
      return como ? `• ${t}: ${como}` : `• ${t}`;
    });
    paragraphs.push(bulletLines.join('\n'));
  }

  if (doc.targetAudience.trim()) {
    paragraphs.push(`Para: ${doc.targetAudience.trim()}`);
  }

  const tags = ['#DivulgacaoCientifica'];
  if (context.organizationName) {
    const cleanOrg = context.organizationName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]/g, '');
    if (cleanOrg) tags.push(`#${cleanOrg}`);
  }
  if (context.hubChannel) {
    tags.push(`#HUB${context.hubChannel.charAt(0).toUpperCase()}${context.hubChannel.slice(1)}`);
  }

  paragraphs.push(Array.from(new Set(tags)).join(' '));
  return `${paragraphs.join('\n\n').trim()}\n`;
}
