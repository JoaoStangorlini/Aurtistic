// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/hub-methodology-kit.ts
// Kit compartilhado entre o Studio (Aurtistic) e o `/enviar` (HUB LabDiv):
// - Catálogo canônico dos 22 blocos reais (14 Mídia + 8 Pedagógico) e canais `fluxo | arte | logs`
// - Mapeamento automático SOMENTE de dimensões preenchidas
// - Merge 100% não destrutivo (`V3-Q5`) preservando blocos já editados
// - Gaveta "Sugestões pedagógicas" para blocos/perguntas restantes

import type {
  StudioMethodologyDocument,
  StudioMethodologyGlossaryTerm,
} from './methodology-schema';

export type HubChannel = 'fluxo' | 'arte' | 'logs';

export type HubMediaBlockType =
  | 'text'
  | 'image'
  | 'carousel'
  | 'audio'
  | '3d_object'
  | 'video'
  | 'web_game'
  | 'web_page'
  | 'pdf'
  | 'notes'
  | 'reference'
  | 'drive'
  | 'link'
  | 'file_viewer';

export type HubPedagogicalBlockType =
  | 'quiz'
  | 'reflection'
  | 'context_history'
  | 'context_social'
  | 'context_political'
  | 'context_world_object'
  | 'context_object_world'
  | 'glossary';

export type HubBlockType = HubMediaBlockType | HubPedagogicalBlockType;

export type HubBlockGroup = 'media' | 'pedagogical';

export interface HubChannelDefinition {
  id: HubChannel;
  label: string;
  shortLabel: string;
  description: string;
  icon: string;
  suggestedHubCategory: string;
}

export interface HubBlockCatalogEntry {
  type: HubBlockType;
  group: HubBlockGroup;
  label: string;
  description: string;
  pedagogicalTip: string;
  icon: string;
  mappedDimensionKey?: string;
}

export interface HubContentBlock {
  id: string;
  type: HubBlockType;
  content: Record<string, unknown>;
  /** Metadado opcional de rastreio dentro do Studio (removido via `stripStudioBlockMeta` ao publicar no HUB). */
  sourceDimensionKey?: string;
}

export interface HubMethodologyBuildOptions {
  channel?: HubChannel;
  projectTitle?: string;
  includeIntroText?: boolean;
  /** Gerador de ID opcional (útil em testes determinísticos). */
  idFactory?: () => string;
}

export interface HubMethodologyMergeResult {
  blocks: HubContentBlock[];
  addedTypes: HubBlockType[];
  filledEmptyTypes: HubBlockType[];
  preservedExistingTypes: HubBlockType[];
  skippedExistingNonEmpty: Array<{
    type: HubBlockType;
    suggestedContent: Record<string, unknown>;
  }>;
}

export interface PedagogicalSuggestionItem {
  blockType: HubBlockType;
  dimensionKey: string | null;
  title: string;
  promptQuestion: string;
  whyItMatters: string;
  icon: string;
  channelRelevance: 'high' | 'medium' | 'optional';
  createStarterBlock: () => HubContentBlock;
}

/**
 * Canais oficiais do HUB LabDiv (alinhados ao `CHECK (hub_channel IN ('fluxo', 'arte', 'logs'))` da Migration 21).
 */
export const HUB_CHANNELS: readonly HubChannelDefinition[] = [
  {
    id: 'fluxo',
    label: 'Fluxo Científico',
    shortLabel: 'Fluxo',
    description: 'Divulgação científica estruturada, experimentos, curiosidades e conteúdos didáticos.',
    icon: 'science',
    suggestedHubCategory: 'Lab-Div',
  },
  {
    id: 'arte',
    label: 'Galeria de Arte',
    shortLabel: 'Arte',
    description: 'Ilustrações científicas, fotografias autorais, poemas, quadrinhos e expressões visuais.',
    icon: 'palette',
    suggestedHubCategory: 'Arte',
  },
  {
    id: 'logs',
    label: 'Logs & Bastidores',
    shortLabel: 'Logs',
    description: 'Humanização da ciência: relatos do dia a dia, aprendizados, desafios e bastidores reais.',
    icon: 'forum',
    suggestedHubCategory: 'Bastidores da Ciência',
  },
] as const;

/**
 * 14 blocos de Mídia (espelho exato de `HUB LabDiv/src/app/enviar/schema.ts`).
 */
export const HUB_MEDIA_BLOCK_TYPES: readonly HubMediaBlockType[] = [
  'text',
  'image',
  'carousel',
  'audio',
  '3d_object',
  'video',
  'web_game',
  'web_page',
  'pdf',
  'notes',
  'reference',
  'drive',
  'link',
  'file_viewer',
] as const;

/**
 * 8 blocos Pedagógicos (espelho exato de `HUB LabDiv/src/app/enviar/schema.ts`).
 */
export const HUB_PEDAGOGICAL_BLOCK_TYPES: readonly HubPedagogicalBlockType[] = [
  'quiz',
  'reflection',
  'context_history',
  'context_social',
  'context_political',
  'context_world_object',
  'context_object_world',
  'glossary',
] as const;

/**
 * Todos os 22 blocos reais do `/enviar` (14 Mídia + 8 Pedagógico).
 */
export const HUB_ALL_BLOCK_TYPES: readonly HubBlockType[] = [
  ...HUB_MEDIA_BLOCK_TYPES,
  ...HUB_PEDAGOGICAL_BLOCK_TYPES,
] as const;

export const HUB_BLOCK_CATALOG: readonly HubBlockCatalogEntry[] = [
  // --- 14 Blocos de Mídia ---
  {
    type: 'text',
    group: 'media',
    label: 'Texto',
    description: 'Parágrafo formatado com suporte a Markdown e equações LaTeX.',
    pedagogicalTip: 'Comece com uma abertura clara que prenda a curiosidade antes de aprofundar conceitos.',
    icon: 'article',
    mappedDimensionKey: 'como',
  },
  {
    type: 'image',
    group: 'media',
    label: 'Imagem',
    description: 'Foto ou arte única com legenda e texto alternativo acessível.',
    pedagogicalTip: 'Sempre preencha o texto alternativo (alt) descrevendo o que é cientificamente relevante na imagem.',
    icon: 'image',
  },
  {
    type: 'carousel',
    group: 'media',
    label: 'Carrossel',
    description: 'Sequência visual de múltiplos slides ou fotos comentadas.',
    pedagogicalTip: 'Cada slide deve carregar 1 ideia principal para facilitar a leitura em celulares.',
    icon: 'view_carousel',
  },
  {
    type: 'audio',
    group: 'media',
    label: 'Áudio',
    description: 'Narração, podcast curto ou som de fenômeno físico.',
    pedagogicalTip: 'Ótimo para acessibilidade e para demonstrar fenômenos acústicos reais.',
    icon: 'mic',
  },
  {
    type: '3d_object',
    group: 'media',
    label: 'Objeto 3D',
    description: 'Modelo tridimensional interativo (.glb/.gltf).',
    pedagogicalTip: 'Indique ao leitor qual ângulo ou detalhe observar ao girar o modelo 3D.',
    icon: 'view_in_ar',
  },
  {
    type: 'video',
    group: 'media',
    label: 'Vídeo',
    description: 'Demonstração experimental, Reels ou vídeo educativo.',
    pedagogicalTip: 'Vídeos curtos com legenda e resumo textual aumentam drasticamente a retenção.',
    icon: 'smart_display',
  },
  {
    type: 'web_game',
    group: 'media',
    label: 'Jogo Web',
    description: 'Simulação interativa ou jogo educativo embutido.',
    pedagogicalTip: 'Dê uma missão rápida ao leitor antes de abrir a simulação (ex.: testar dois valores extremos).',
    icon: 'sports_esports',
  },
  {
    type: 'web_page',
    group: 'media',
    label: 'Página Web',
    description: 'Embed seguro de página ou simulador interativo externo.',
    pedagogicalTip: 'Explique em uma frase o que o leitor deve explorar na página embutida.',
    icon: 'language',
  },
  {
    type: 'pdf',
    group: 'media',
    label: 'PDF',
    description: 'Pôster, panfleto, roteiro ou guia completo para leitura/download.',
    pedagogicalTip: 'Ideal para disponibilizar o pôster ou resumo em alta resolução para impressão.',
    icon: 'picture_as_pdf',
  },
  {
    type: 'notes',
    group: 'media',
    label: 'Anotações',
    description: 'Notas de aula, caderno de bancada ou observações rápidas.',
    pedagogicalTip: 'Mostra o raciocínio em construção e aproxima estudantes da prática científica.',
    icon: 'edit_note',
  },
  {
    type: 'reference',
    group: 'media',
    label: 'Referências',
    description: 'Fontes científicas, artigos, livros e links consultados.',
    pedagogicalTip: 'Citar fontes confiáveis fortalece a credibilidade e convida leitores a aprofundar o estudo.',
    icon: 'menu_book',
    mappedDimensionKey: 'fontes_referencias',
  },
  {
    type: 'drive',
    group: 'media',
    label: 'Drive / Arquivos',
    description: 'Pasta ou arquivo complementar compartilhado no Drive.',
    pedagogicalTip: 'Útil para disponibilizar planilhas de dados, códigos ou materiais extras de apoio.',
    icon: 'folder_open',
  },
  {
    type: 'link',
    group: 'media',
    label: 'Botões / Links',
    description: 'Lista de links externos ou chamadas para ação.',
    pedagogicalTip: 'Use rótulos claros que digam exatamente o que a pessoa encontrará ao clicar.',
    icon: 'link',
  },
  {
    type: 'file_viewer',
    group: 'media',
    label: 'Visualizador de Arquivo',
    description: 'Documento ou pacote do Cofre (.docx, .pptx, .zip, .tex) com prévia segura.',
    pedagogicalTip: 'Ideal para disponibilizar roteiros, apresentações ou datasets complementares.',
    icon: 'description',
  },

  // --- 8 Blocos Pedagógicos ---
  {
    type: 'quiz',
    group: 'pedagogical',
    label: 'Quiz',
    description: 'Pergunta de múltipla escolha com verificação imediata.',
    pedagogicalTip:
      'Quizzes ajudam a fixar o conhecimento. Formule perguntas que façam o leitor raciocinar, não apenas memorizar.',
    icon: 'quiz',
  },
  {
    type: 'reflection',
    group: 'pedagogical',
    label: 'Balão de Reflexão',
    description: 'Provocação ou pergunta aberta que conecta o conteúdo à vida do leitor.',
    pedagogicalTip:
      'Use para fazer provocações ou perguntas retóricas que conectem o conteúdo à vida do leitor.',
    icon: 'psychology',
    mappedDimensionKey: 'reflexao_engajamento',
  },
  {
    type: 'context_history',
    group: 'pedagogical',
    label: 'Contexto Histórico',
    description: 'Linha do tempo, descobertas anteriores e personagens históricos do tema.',
    pedagogicalTip: 'Conecte o tema a eventos históricos. A ciência não ocorre no vácuo, ela tem um passado.',
    icon: 'history_edu',
    mappedDimensionKey: 'contexto_historico',
  },
  {
    type: 'context_social',
    group: 'pedagogical',
    label: 'Contexto Social',
    description: 'Repercussões na sociedade, cotidiano e diferentes comunidades.',
    pedagogicalTip: 'Mostre o impacto do tema na sociedade atual e como ele afeta diferentes grupos de pessoas.',
    icon: 'groups',
    mappedDimensionKey: 'contexto_social',
  },
  {
    type: 'context_political',
    group: 'pedagogical',
    label: 'Contexto Político',
    description: 'Políticas públicas, regulamentações, ética e financiamento científico.',
    pedagogicalTip:
      'Explore as decisões políticas e regulamentações que permeiam ou foram afetadas por esta ciência.',
    icon: 'gavel',
    mappedDimensionKey: 'contexto_politico',
  },
  {
    type: 'context_world_object',
    group: 'pedagogical',
    label: 'Mundo → Objeto',
    description: 'Como o mundo e o ambiente moldam ou restringem este objeto/teoria.',
    pedagogicalTip:
      'Explique como o mundo ao redor influencia, restringe ou molda as características deste objeto/teoria.',
    icon: 'travel_explore',
    mappedDimensionKey: 'mundo_objeto',
  },
  {
    type: 'context_object_world',
    group: 'pedagogical',
    label: 'Objeto → Mundo',
    description: 'Como descobertas sobre este objeto transformam tecnologias e paradigmas.',
    pedagogicalTip:
      'Mostre como as descobertas sobre este objeto alteram o mundo, criam novas tecnologias ou mudam paradigmas.',
    icon: 'public',
    mappedDimensionKey: 'objeto_mundo',
  },
  {
    type: 'glossary',
    group: 'pedagogical',
    label: 'Glossário',
    description: 'Definições curtas para termos técnicos usados na publicação.',
    pedagogicalTip: 'Traduzir jargões científicos em 1 frase torna o post acessível sem perder rigor.',
    icon: 'dictionary',
  },
] as const;

const BLOCK_CATALOG_MAP: ReadonlyMap<HubBlockType, HubBlockCatalogEntry> = new Map(
  HUB_BLOCK_CATALOG.map((entry) => [entry.type, entry])
);

export function getHubBlockCatalogEntry(type: HubBlockType): HubBlockCatalogEntry | undefined {
  return BLOCK_CATALOG_MAP.get(type);
}

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Retorna o `content` default 100% compatível com os componentes de `/enviar` do HUB LabDiv.
 */
export function createDefaultHubBlockContent(type: HubBlockType): Record<string, unknown> {
  switch (type) {
    case 'text':
    case 'notes':
    case 'reference':
    case 'context_history':
    case 'context_social':
    case 'context_political':
    case 'context_world_object':
    case 'context_object_world':
      return { text: '' };
    case 'image':
    case 'audio':
    case '3d_object':
    case 'video':
    case 'pdf':
      return { url: '', caption: '', altText: '' };
    case 'carousel':
      return { urls: [], caption: '', altText: '' };
    case 'web_game':
    case 'web_page':
      return { url: '', height: 400, caption: '', altText: '' };
    case 'drive':
      return { url: '' };
    case 'link':
      return { buttons: [{ label: '', url: '' }] };
    case 'file_viewer':
      return { url: '', fileName: '', mimeType: '', sizeBytes: 0, caption: '' };
    case 'reflection':
      return { question: '', questionType: 'discursive', options: [] };
    case 'quiz':
      return { question: '', questionType: 'multiple_choice', options: ['', ''], correctAnswer: 0 };
    case 'glossary':
      return { terms: [] };
  }
}

export function createHubBlock(
  type: HubBlockType,
  content?: Record<string, unknown>,
  options: { id?: string; sourceDimensionKey?: string } = {}
): HubContentBlock {
  return {
    id: options.id || generateUuidV4(),
    type,
    content: {
      ...createDefaultHubBlockContent(type),
      ...(content || {}),
    },
    ...(options.sourceDimensionKey ? { sourceDimensionKey: options.sourceDimensionKey } : {}),
  };
}

/**
 * Detecta se um bloco do `/enviar` está efetivamente vazio (para merge não destrutivo).
 */
export function isHubBlockContentEmpty(block: HubContentBlock | null | undefined): boolean {
  if (!block || !block.content || typeof block.content !== 'object') return true;
  const c = block.content;

  switch (block.type) {
    case 'text':
    case 'notes':
    case 'reference':
    case 'context_history':
    case 'context_social':
    case 'context_political':
    case 'context_world_object':
    case 'context_object_world':
      return String(c.text || '').trim().length === 0;
    case 'image':
    case 'audio':
    case '3d_object':
    case 'video':
    case 'pdf':
    case 'web_game':
    case 'web_page':
    case 'drive':
    case 'file_viewer':
      return String(c.url || '').trim().length === 0;
    case 'carousel':
      return !Array.isArray(c.urls) || c.urls.filter((u) => String(u || '').trim()).length === 0;
    case 'link': {
      if (Array.isArray(c.buttons)) {
        return !c.buttons.some(
          (btn) =>
            btn &&
            typeof btn === 'object' &&
            (String((btn as Record<string, unknown>).url || '').trim().length > 0 ||
              String((btn as Record<string, unknown>).label || '').trim().length > 0)
        );
      }
      return String(c.url || '').trim().length === 0;
    }
    case 'reflection':
    case 'quiz':
      return String(c.question || '').trim().length === 0;
    case 'glossary':
      return (
        !Array.isArray(c.terms) ||
        c.terms.filter(
          (t) =>
            t &&
            typeof t === 'object' &&
            String((t as Record<string, unknown>).term || '').trim().length > 0
        ).length === 0
      );
  }
}

function collectDimensionEntries(
  doc: StudioMethodologyDocument,
  dimensionKey: string
): Array<{ objectiveTitle: string; value: string }> {
  const out: Array<{ objectiveTitle: string; value: string }> = [];
  for (const obj of doc.objectives || []) {
    const val = String(obj.dimensions?.[dimensionKey] || '').trim();
    if (val) {
      out.push({ objectiveTitle: obj.title.trim(), value: val });
    }
  }
  return out;
}

function joinDimensionEntries(entries: Array<{ objectiveTitle: string; value: string }>): string {
  if (entries.length === 0) return '';
  if (entries.length === 1) return entries[0].value;
  return entries
    .map((e) => (e.objectiveTitle ? `**${e.objectiveTitle}:** ${e.value}` : e.value))
    .join('\n\n');
}

/**
 * Gera automaticamente APENAS os blocos do `/enviar` cujas dimensões na metodologia
 * estão efetivamente preenchidas (`V3-Q5`). Dimensões vazias NUNCA viram blocos vazios.
 */
export function buildHubBlocksFromMethodology(
  doc: StudioMethodologyDocument,
  options: HubMethodologyBuildOptions = {}
): HubContentBlock[] {
  const nextId = options.idFactory || generateUuidV4;
  const blocks: HubContentBlock[] = [];

  // 1. Texto principal (somente se houver resumo ou dimensão "como" preenchida)
  if (options.includeIntroText !== false) {
    const howEntries = collectDimensionEntries(doc, 'como');
    const textParts: string[] = [];
    if (doc.summary.trim()) {
      textParts.push(doc.summary.trim());
    }
    if (howEntries.length > 0) {
      textParts.push(joinDimensionEntries(howEntries));
    }
    const combinedText = textParts.join('\n\n').trim();
    if (combinedText) {
      blocks.push(
        createHubBlock('text', { text: combinedText }, { id: nextId(), sourceDimensionKey: 'como' })
      );
    }
  }

  // 2. Os 5 eixos de contexto (somente os preenchidos)
  const contextMappings: Array<{
    dimensionKey: string;
    blockType:
      | 'context_history'
      | 'context_social'
      | 'context_political'
      | 'context_world_object'
      | 'context_object_world';
  }> = [
    { dimensionKey: 'contexto_historico', blockType: 'context_history' },
    { dimensionKey: 'contexto_social', blockType: 'context_social' },
    { dimensionKey: 'contexto_politico', blockType: 'context_political' },
    { dimensionKey: 'mundo_objeto', blockType: 'context_world_object' },
    { dimensionKey: 'objeto_mundo', blockType: 'context_object_world' },
  ];

  for (const mapping of contextMappings) {
    const entries = collectDimensionEntries(doc, mapping.dimensionKey);
    const text = joinDimensionEntries(entries);
    if (text) {
      blocks.push(
        createHubBlock(
          mapping.blockType,
          { text },
          { id: nextId(), sourceDimensionKey: mapping.dimensionKey }
        )
      );
    }
  }

  // 3. Reflexão (somente se `reflexao_engajamento` estiver preenchida)
  const reflectionEntries = collectDimensionEntries(doc, 'reflexao_engajamento');
  if (reflectionEntries.length > 0) {
    const question =
      reflectionEntries.length === 1
        ? reflectionEntries[0].value
        : reflectionEntries.map((e) => e.value).join('\n');
    blocks.push(
      createHubBlock(
        'reflection',
        { question, questionType: 'discursive', options: [] },
        { id: nextId(), sourceDimensionKey: 'reflexao_engajamento' }
      )
    );
  }

  // 4. Quiz (somente se algum objetivo tiver quizPrompt preenchido)
  const firstQuiz = (doc.objectives || []).find(
    (obj) => obj.quizPrompt && obj.quizPrompt.question.trim().length > 0
  )?.quizPrompt;
  if (firstQuiz) {
    blocks.push(
      createHubBlock(
        'quiz',
        {
          question: firstQuiz.question.trim(),
          questionType: 'multiple_choice',
          options: firstQuiz.options,
          correctAnswer: firstQuiz.correctAnswer,
        },
        { id: nextId(), sourceDimensionKey: 'quiz' }
      )
    );
  }

  // 5. Glossário (somente se houver termos preenchidos)
  const glossaryMap = new Map<string, StudioMethodologyGlossaryTerm>();
  for (const obj of doc.objectives || []) {
    for (const item of obj.glossaryTerms || []) {
      const cleanTerm = item.term.trim();
      if (cleanTerm && !glossaryMap.has(cleanTerm.toLowerCase())) {
        glossaryMap.set(cleanTerm.toLowerCase(), {
          term: cleanTerm,
          definition: item.definition.trim(),
        });
      }
    }
  }
  if (glossaryMap.size > 0) {
    blocks.push(
      createHubBlock(
        'glossary',
        { terms: Array.from(glossaryMap.values()) },
        { id: nextId(), sourceDimensionKey: 'glossary' }
      )
    );
  }

  // 6. Referências (combina `doc.references` e dimensão dedicada `fontes_referencias`)
  const cleanRefs = (doc.references || []).map((r) => r.trim()).filter(Boolean);
  const refDimEntries = collectDimensionEntries(doc, 'fontes_referencias');
  const refParts: string[] = [];
  if (cleanRefs.length > 0) {
    refParts.push(cleanRefs.map((r) => `- ${r}`).join('\n'));
  }
  if (refDimEntries.length > 0) {
    refParts.push(joinDimensionEntries(refDimEntries));
  }
  if (refParts.length > 0) {
    blocks.push(
      createHubBlock(
        'reference',
        { text: refParts.join('\n\n') },
        { id: nextId(), sourceDimensionKey: refDimEntries.length > 0 ? 'fontes_referencias' : 'references' }
      )
    );
  }

  return blocks;
}

/**
 * Mescla blocos derivados da Metodologia em uma lista existente de blocos do `/enviar`
 * de forma 100% NÃO DESTRUTIVA (`V3-Q5`):
 * - Nunca remove, reordena ou sobrescreve blocos já editados pelo usuário.
 * - Preenche blocos existentes do mesmo tipo apenas se estiverem completamente vazios.
 * - Anexa novos blocos preenchidos que ainda não existem.
 */
export function mergeMethodologyIntoHubBlocks(
  existingBlocks: readonly HubContentBlock[],
  doc: StudioMethodologyDocument,
  options: HubMethodologyBuildOptions = {}
): HubMethodologyMergeResult {
  const generated = buildHubBlocksFromMethodology(doc, options);
  const resultBlocks: HubContentBlock[] = existingBlocks.map((b) => ({
    ...b,
    content: { ...(b.content || {}) },
  }));

  const addedTypes: HubBlockType[] = [];
  const filledEmptyTypes: HubBlockType[] = [];
  const preservedExistingTypes: HubBlockType[] = [];
  const skippedExistingNonEmpty: Array<{
    type: HubBlockType;
    suggestedContent: Record<string, unknown>;
  }> = [];

  for (const candidate of generated) {
    const existingIdx = resultBlocks.findIndex((b) => b.type === candidate.type);
    if (existingIdx === -1) {
      resultBlocks.push(candidate);
      addedTypes.push(candidate.type);
    } else if (isHubBlockContentEmpty(resultBlocks[existingIdx])) {
      resultBlocks[existingIdx] = {
        ...resultBlocks[existingIdx],
        content: { ...candidate.content },
        ...(candidate.sourceDimensionKey
          ? { sourceDimensionKey: candidate.sourceDimensionKey }
          : {}),
      };
      filledEmptyTypes.push(candidate.type);
    } else {
      preservedExistingTypes.push(candidate.type);
      skippedExistingNonEmpty.push({
        type: candidate.type,
        suggestedContent: { ...candidate.content },
      });
    }
  }

  return {
    blocks: resultBlocks,
    addedTypes,
    filledEmptyTypes,
    preservedExistingTypes,
    skippedExistingNonEmpty,
  };
}

interface PedagogicalSuggestionBlueprint {
  blockType: HubBlockType;
  dimensionKey: string | null;
  title: string;
  promptQuestion: string;
  whyItMatters: string;
  icon: string;
  relevanceByChannel: Record<HubChannel, 'high' | 'medium' | 'optional'>;
}

const PEDAGOGICAL_SUGGESTION_BLUEPRINTS: readonly PedagogicalSuggestionBlueprint[] = [
  {
    blockType: 'reflection',
    dimensionKey: 'reflexao_engajamento',
    title: 'Balão de Reflexão',
    promptQuestion: 'Que pergunta aberta faz o leitor conectar o tema com a própria vida?',
    whyItMatters: 'Convida o público a participar ativamente em vez de apenas ler passivamente.',
    icon: 'psychology',
    relevanceByChannel: { fluxo: 'high', arte: 'high', logs: 'high' },
  },
  {
    blockType: 'context_social',
    dimensionKey: 'contexto_social',
    title: 'Contexto Social',
    promptQuestion: 'Como este tema aparece no cotidiano e impacta pessoas reais hoje?',
    whyItMatters: 'Mostra relevância concreta e aproxima ciência e sociedade.',
    icon: 'groups',
    relevanceByChannel: { fluxo: 'high', arte: 'high', logs: 'medium' },
  },
  {
    blockType: 'context_history',
    dimensionKey: 'contexto_historico',
    title: 'Contexto Histórico',
    promptQuestion: 'Que descoberta, época ou cientista ajuda a contar a origem deste tema?',
    whyItMatters: 'Desmistifica a ciência como algo pronto e mostra sua construção humana.',
    icon: 'history_edu',
    relevanceByChannel: { fluxo: 'high', arte: 'medium', logs: 'optional' },
  },
  {
    blockType: 'context_object_world',
    dimensionKey: 'objeto_mundo',
    title: 'Objeto → Mundo',
    promptQuestion: 'Como descobertas sobre este tema transformam tecnologias ou nossa visão de mundo?',
    whyItMatters: 'Ajuda o leitor a perceber o alcance prático e conceitual da descoberta.',
    icon: 'public',
    relevanceByChannel: { fluxo: 'high', arte: 'medium', logs: 'optional' },
  },
  {
    blockType: 'context_world_object',
    dimensionKey: 'mundo_objeto',
    title: 'Mundo → Objeto',
    promptQuestion: 'Como o ambiente ou restrições reais moldam este fenômeno ou experimento?',
    whyItMatters: 'Explica por que o fenômeno funciona assim no mundo real, fora do caso idealizado.',
    icon: 'travel_explore',
    relevanceByChannel: { fluxo: 'medium', arte: 'optional', logs: 'medium' },
  },
  {
    blockType: 'context_political',
    dimensionKey: 'contexto_politico',
    title: 'Contexto Político',
    promptQuestion: 'Há políticas públicas, ética ou financiamento científico ligados a este assunto?',
    whyItMatters: 'Estimula pensamento crítico sobre o papel público da ciência.',
    icon: 'gavel',
    relevanceByChannel: { fluxo: 'medium', arte: 'medium', logs: 'medium' },
  },
  {
    blockType: 'quiz',
    dimensionKey: null,
    title: 'Quiz Rápido',
    promptQuestion: 'Consegue criar 1 pergunta de múltipla escolha para testar a intuição do leitor?',
    whyItMatters: 'Aumenta o engajamento e consolida o conceito principal em segundos.',
    icon: 'quiz',
    relevanceByChannel: { fluxo: 'high', arte: 'optional', logs: 'optional' },
  },
  {
    blockType: 'glossary',
    dimensionKey: null,
    title: 'Glossário de Termos',
    promptQuestion: 'Existe algum termo técnico que valha explicar em 1 frase simples?',
    whyItMatters: 'Remove barreiras de vocabulário para leitores leigos sem perder precisão.',
    icon: 'dictionary',
    relevanceByChannel: { fluxo: 'medium', arte: 'optional', logs: 'optional' },
  },
  {
    blockType: 'reference',
    dimensionKey: 'fontes_referencias',
    title: 'Referências Científicas',
    promptQuestion: 'Quais artigos, livros ou links confiáveis sustentam esta publicação?',
    whyItMatters: 'Garante verificabilidade e oferece caminhos de aprofundamento.',
    icon: 'menu_book',
    relevanceByChannel: { fluxo: 'high', arte: 'optional', logs: 'optional' },
  },
] as const;

const RELEVANCE_RANK: Record<'high' | 'medium' | 'optional', number> = {
  high: 0,
  medium: 1,
  optional: 2,
};

/**
 * Monta a gaveta "Sugestões pedagógicas" compartilhada entre Studio e `/enviar` (`V3-Q5`),
 * retornando apenas os blocos/eixos ainda não preenchidos na metodologia ou no rascunho atual.
 */
export function buildPedagogicalSuggestions(
  doc: StudioMethodologyDocument,
  existingBlocks: readonly HubContentBlock[] = [],
  channel: HubChannel = 'fluxo'
): PedagogicalSuggestionItem[] {
  const presentNonEmptyTypes = new Set<HubBlockType>();
  for (const block of existingBlocks) {
    if (!isHubBlockContentEmpty(block)) {
      presentNonEmptyTypes.add(block.type);
    }
  }

  // Também considera preenchido se já existir na metodologia (mesmo antes de clicar "Puxar da Metodologia")
  const hasDimensionValue = (dimKey: string): boolean =>
    (doc.objectives || []).some((obj) => String(obj.dimensions?.[dimKey] || '').trim().length > 0);

  const hasQuizInDoc = (doc.objectives || []).some(
    (obj) => obj.quizPrompt && obj.quizPrompt.question.trim().length > 0
  );
  const hasGlossaryInDoc = (doc.objectives || []).some(
    (obj) => Array.isArray(obj.glossaryTerms) && obj.glossaryTerms.length > 0
  );
  const hasRefsInDoc = (doc.references || []).some((r) => r.trim().length > 0);

  const suggestions: PedagogicalSuggestionItem[] = [];

  for (const bp of PEDAGOGICAL_SUGGESTION_BLUEPRINTS) {
    if (presentNonEmptyTypes.has(bp.blockType)) continue;
    if (bp.blockType === 'quiz' && hasQuizInDoc) continue;
    if (bp.blockType === 'glossary' && hasGlossaryInDoc) continue;
    if (bp.blockType === 'reference' && (hasRefsInDoc || hasDimensionValue('fontes_referencias'))) {
      continue;
    }
    if (
      bp.dimensionKey &&
      bp.blockType !== 'reference' &&
      hasDimensionValue(bp.dimensionKey)
    ) {
      continue;
    }

    suggestions.push({
      blockType: bp.blockType,
      dimensionKey: bp.dimensionKey,
      title: bp.title,
      promptQuestion: bp.promptQuestion,
      whyItMatters: bp.whyItMatters,
      icon: bp.icon,
      channelRelevance: bp.relevanceByChannel[channel],
      createStarterBlock: () =>
        createHubBlock(bp.blockType, undefined, {
          sourceDimensionKey: bp.dimensionKey || undefined,
        }),
    });
  }

  return suggestions.sort(
    (a, b) => RELEVANCE_RANK[a.channelRelevance] - RELEVANCE_RANK[b.channelRelevance]
  );
}

/**
 * Remove metadados internos do Studio antes de enviar `content_blocks` ao `blockSchema` do `/enviar`.
 */
export function stripStudioBlockMeta(
  blocks: readonly HubContentBlock[]
): Array<{ id: string; type: HubBlockType; content: Record<string, unknown> }> {
  return blocks.map((b) => ({
    id: b.id,
    type: b.type,
    content: b.content,
  }));
}
