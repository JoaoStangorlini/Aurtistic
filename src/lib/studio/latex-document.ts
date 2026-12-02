// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/latex-document.ts
// Motor puro para documentos LaTeX estilo Overleaf (M5):
// - Catálogo de snippets guiados para iniciantes
// - Template compilável `main.tex`
// - Parser estruturado (preâmbulo, seções, ambientes matemáticos, listas, figuras, tabelas)
// - Empacotamento `.zip` compilável via `fflate` com proteção anti-traversal

import { strToU8, zipSync } from 'fflate';

export type LatexSnippetCategory = 'equacoes' | 'estrutura' | 'elementos';

export interface LatexBeginnerSnippet {
  id: string;
  category: LatexSnippetCategory;
  label: string;
  description: string;
  snippet: string;
}

export const LATEX_BEGINNER_SNIPPETS: LatexBeginnerSnippet[] = [
  {
    id: 'eq-display',
    category: 'equacoes',
    label: 'Equação centralizada',
    description: 'Bloco matemático destacado em linha própria',
    snippet: '\n\\begin{equation}\n  E = m c^2\n\\end{equation}\n',
  },
  {
    id: 'eq-frac',
    category: 'equacoes',
    label: 'Fração (a/b)',
    description: 'Numerador sobre denominador',
    snippet: '$\\frac{a}{b}$',
  },
  {
    id: 'eq-sqrt',
    category: 'equacoes',
    label: 'Raiz quadrada',
    description: 'Radiciação simples ou n-ésima',
    snippet: '$\\sqrt{x^2 + y^2}$',
  },
  {
    id: 'eq-sum',
    category: 'equacoes',
    label: 'Somatório',
    description: 'Soma indexada de n termos',
    snippet: '$$\\sum_{i=1}^{n} x_i$$',
  },
  {
    id: 'eq-integral',
    category: 'equacoes',
    label: 'Integral definida',
    description: 'Integral entre limites a e b',
    snippet: '$$\\int_{a}^{b} f(x)\\,dx$$',
  },
  {
    id: 'eq-vector-deriv',
    category: 'equacoes',
    label: 'Derivada e vetor',
    description: 'Segunda lei em forma diferencial',
    snippet: '$$\\vec{F} = \\frac{d\\vec{p}}{dt}$$',
  },
  {
    id: 'eq-align',
    category: 'equacoes',
    label: 'Passos alinhados',
    description: 'Dedução com igualdades alinhadas',
    snippet: '\n\\begin{align}\n  a^2 + b^2 &= c^2 \\\\\n  c &= \\sqrt{a^2 + b^2}\n\\end{align}\n',
  },
  {
    id: 'sec-section',
    category: 'estrutura',
    label: 'Nova seção',
    description: 'Título numerado principal',
    snippet: '\n\\section{Título da Seção}\nEscreva o texto desta seção aqui.\n',
  },
  {
    id: 'sec-subsection',
    category: 'estrutura',
    label: 'Subseção',
    description: 'Subtítulo dentro de uma seção',
    snippet: '\n\\subsection{Subtítulo}\nDetalhe o ponto específico aqui.\n',
  },
  {
    id: 'sec-abstract',
    category: 'estrutura',
    label: 'Resumo (Abstract)',
    description: 'Bloco de resumo científico inicial',
    snippet: '\n\\begin{abstract}\nApresente o objetivo, método e resultado principal do trabalho.\n\\end{abstract}\n',
  },
  {
    id: 'sec-itemize',
    category: 'estrutura',
    label: 'Lista com marcadores',
    description: 'Tópicos não numerados',
    snippet: '\n\\begin{itemize}\n  \\item Primeiro ponto\n  \\item Segundo ponto\n\\end{itemize}\n',
  },
  {
    id: 'sec-enumerate',
    category: 'estrutura',
    label: 'Lista numerada',
    description: 'Etapas em ordem numérica',
    snippet: '\n\\begin{enumerate}\n  \\item Primeira etapa\n  \\item Segunda etapa\n\\end{enumerate}\n',
  },
  {
    id: 'el-figure',
    category: 'elementos',
    label: 'Figura com legenda',
    description: 'Imagem referenciada da pasta figures/',
    snippet:
      '\n\\begin{figure}[h]\n  \\centering\n  \\includegraphics[width=0.75\\linewidth]{figures/figura-exemplo.png}\n  \\caption{Legenda explicativa da figura.}\n  \\label{fig:exemplo}\n\\end{figure}\n',
  },
  {
    id: 'el-table',
    category: 'elementos',
    label: 'Tabela simples 2×2',
    description: 'Quadro comparativo com cabeçalho',
    snippet:
      '\n\\begin{table}[h]\n  \\centering\n  \\begin{tabular}{ll}\n    \\hline\n    Grandeza & Unidade \\\\\n    \\hline\n    Energia & Joule (J) \\\\\n    Potência & Watt (W) \\\\\n    \\hline\n  \\end{tabular}\n  \\caption{Grandezas e unidades no SI.}\n\\end{table}\n',
  },
  {
    id: 'el-cite',
    category: 'elementos',
    label: 'Citação bibliográfica',
    description: 'Referência a entrada do arquivo .bib',
    snippet: 'Conforme apresentado na literatura~\\cite{referencia2025}.',
  },
];

export function buildDefaultLatexTemplate(title: string, authorName?: string): string {
  const safeTitle = String(title || 'Material Científico').replace(/[{}]/g, '').trim();
  const safeAuthor = String(authorName || 'Equipe de Divulgação Científica')
    .replace(/[{}]/g, '')
    .trim();

  return [
    '\\documentclass[12pt,a4paper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[brazil]{babel}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{graphicx}',
    '',
    `\\title{${safeTitle}}`,
    `\\author{${safeAuthor}}`,
    '\\date{\\today}',
    '',
    '\\begin{document}',
    '',
    '\\maketitle',
    '',
    '\\begin{abstract}',
    'Resumo breve explicando o fenômeno científico, o público-alvo e o experimento ou argumento principal.',
    '\\end{abstract}',
    '',
    '\\section{Introdução}',
    'Escreva a contextualização inicial do tema. Você pode usar expressões matemáticas no meio da frase, como $E = mc^2$, ou em bloco destacado:',
    '',
    '\\begin{equation}',
    '  \\Delta K = W_{\\text{total}} = \\int_{x_0}^{x_1} F(x)\\,dx',
    '\\end{equation}',
    '',
    '\\section{Desenvolvimento e Metodologia}',
    '\\begin{itemize}',
    '  \\item Explique os conceitos físicos com linguagem acessível.',
    '  \\item Adicione imagens na aba Arquivos para incluí-las com \\texttt{\\textbackslash{}includegraphics}.',
    '\\end{itemize}',
    '',
    '\\end{document}',
    '',
  ].join('\n');
}

export type LatexInlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'inline_math'; tex: string }
  | { kind: 'bold'; text: string }
  | { kind: 'italic'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'cite'; key: string }
  | { kind: 'ref'; key: string };

export type LatexDocumentBlock =
  | { kind: 'title_block'; title: string; author?: string; date?: string }
  | { kind: 'abstract'; content: string }
  | { kind: 'section'; level: 1 | 2 | 3; numberLabel: string; title: string }
  | { kind: 'math_display'; tex: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'figure'; src: string; caption: string; label?: string }
  | { kind: 'table'; rows: string[][]; caption: string }
  | { kind: 'quote'; content: string }
  | { kind: 'paragraph'; content: string };

export interface ParsedLatexDocument {
  title?: string;
  author?: string;
  date?: string;
  blocks: LatexDocumentBlock[];
}

function stripLatexComments(source: string): string {
  return String(source || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      let escaped = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === '%') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function extractBracedArg(source: string, commandName: string): string | undefined {
  const re = new RegExp(`\\\\${commandName}\\s*\\{([^{}]*(?:\\{[^{}]*\\}[^{}]*)*)\\}`);
  const match = re.exec(source);
  return match?.[1]?.trim();
}

export function tokenizeLatexInline(text: string): LatexInlineToken[] {
  const tokens: LatexInlineToken[] = [];
  const cleanInput = String(text || '').replace(/~/g, ' ');
  const re =
    /(\$(?!\$)([^$\n]+?)\$)|(\\\(([\s\S]*?)\\\))|(\\textbf\{([^{}]*)\})|(\\emph\{([^{}]*)\})|(\\textit\{([^{}]*)\})|(\\texttt\{([^{}]*)\})|(\\cite\{([^{}]*)\})|(\\ref\{([^{}]*)\})|(\\textbackslash\{\}|\\textbackslash\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleanInput)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', text: cleanInput.slice(lastIndex, match.index) });
    }
    if (match[1]) {
      tokens.push({ kind: 'inline_math', tex: match[2].trim() });
    } else if (match[3]) {
      tokens.push({ kind: 'inline_math', tex: match[4].trim() });
    } else if (match[5]) {
      tokens.push({ kind: 'bold', text: match[6] });
    } else if (match[7]) {
      tokens.push({ kind: 'italic', text: match[8] });
    } else if (match[9]) {
      tokens.push({ kind: 'italic', text: match[10] });
    } else if (match[11]) {
      tokens.push({ kind: 'code', text: match[12] });
    } else if (match[13]) {
      tokens.push({ kind: 'cite', key: match[14] });
    } else if (match[15]) {
      tokens.push({ kind: 'ref', key: match[16] });
    } else if (match[17]) {
      tokens.push({ kind: 'text', text: '\\' });
    }
    lastIndex = re.lastIndex;
  }

  if (lastIndex < cleanInput.length) {
    tokens.push({ kind: 'text', text: cleanInput.slice(lastIndex) });
  }
  return tokens;
}

function splitLatexLinesClean(raw: string): string[] {
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function parseTabularRows(tableBody: string): string[][] {
  const tabMatch = /\\begin\{tabular\}\{[^}]*\}([\s\S]*?)\\end\{tabular\}/.exec(tableBody);
  const inner = tabMatch ? tabMatch[1] : tableBody;
  return inner
    .replace(/\\hline/g, '')
    .split(/\\\\/)
    .map((row) =>
      row
        .split('&')
        .map((cell) => cell.trim())
        .filter((cell, _idx, arr) => arr.length > 1 || cell.length > 0)
    )
    .filter((row) => row.length > 0 && row.some((c) => c.length > 0));
}

export function parseLatexDocumentToBlocks(texSource: string): ParsedLatexDocument {
  const withoutComments = stripLatexComments(texSource);
  const docMatch = /\\begin\{document\}([\s\S]*?)\\end\{document\}/.exec(withoutComments);
  const preamble = docMatch ? withoutComments.slice(0, docMatch.index) : withoutComments;
  const body = docMatch ? docMatch[1] : withoutComments;

  const title = extractBracedArg(withoutComments, 'title');
  const author = extractBracedArg(withoutComments, 'author');
  const dateRaw = extractBracedArg(withoutComments, 'date');
  const date =
    dateRaw === '\\today'
      ? new Date().toLocaleDateString('pt-BR')
      : dateRaw;

  const blocks: LatexDocumentBlock[] = [];
  let sec1 = 0;
  let sec2 = 0;
  let sec3 = 0;

  const blockPattern =
    /(\\maketitle)|(\\begin\{abstract\}([\s\S]*?)\\end\{abstract\})|(\\begin\{(equation\*?|align\*?|gather\*?)\}([\s\S]*?)\\end\{\5\})|(\$\$([\s\S]*?)\$\$)|(\\\[([\s\S]*?)\\\])|(\\begin\{(itemize|enumerate)\}([\s\S]*?)\\end\{\12\})|(\\begin\{figure\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{figure\})|(\\begin\{table\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{table\})|(\\begin\{quote\}([\s\S]*?)\\end\{quote\})|(\\(?:sub)*section\*?\{([^{}]*)\})/g;

  const pushParagraphChunk = (chunk: string) => {
    const cleaned = chunk
      .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\usepackage(?:\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\(title|author|date)\{[^{}]*\}/g, '')
      .trim();
    if (!cleaned) return;
    const paragraphs = cleaned.split(/\n\s*\n/);
    for (const p of paragraphs) {
      const joined = splitLatexLinesClean(p).join(' ').trim();
      if (joined) {
        blocks.push({ kind: 'paragraph', content: joined });
      }
    }
  };

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = blockPattern.exec(body)) !== null) {
    if (match.index > lastIndex) {
      pushParagraphChunk(body.slice(lastIndex, match.index));
    }

    if (match[1]) {
      blocks.push({
        kind: 'title_block',
        title: title || 'Documento Científico',
        author,
        date,
      });
    } else if (match[2]) {
      blocks.push({ kind: 'abstract', content: splitLatexLinesClean(match[3]).join(' ') });
    } else if (match[4]) {
      const envName = match[5];
      const texInner = match[6].trim();
      const wrapped =
        envName.startsWith('align') || envName.startsWith('gather')
          ? `\\begin{aligned}\n${texInner}\n\\end{aligned}`
          : texInner;
      blocks.push({ kind: 'math_display', tex: wrapped });
    } else if (match[7]) {
      blocks.push({ kind: 'math_display', tex: match[8].trim() });
    } else if (match[9]) {
      blocks.push({ kind: 'math_display', tex: match[10].trim() });
    } else if (match[11]) {
      const ordered = match[12] === 'enumerate';
      const items = match[13]
        .split(/\\item\b/)
        .map((s) => splitLatexLinesClean(s).join(' ').trim())
        .filter(Boolean);
      blocks.push({ kind: 'list', ordered, items });
    } else if (match[14]) {
      const figBody = match[15];
      const imgMatch = /\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}/.exec(figBody);
      const caption = extractBracedArg(figBody, 'caption') || 'Figura sem legenda';
      const label = extractBracedArg(figBody, 'label');
      blocks.push({
        kind: 'figure',
        src: imgMatch?.[1]?.trim() || 'figures/imagem.png',
        caption,
        label,
      });
    } else if (match[16]) {
      const tblBody = match[17];
      const rows = parseTabularRows(tblBody);
      const caption = extractBracedArg(tblBody, 'caption') || '';
      blocks.push({ kind: 'table', rows, caption });
    } else if (match[18]) {
      blocks.push({ kind: 'quote', content: splitLatexLinesClean(match[19]).join(' ') });
    } else if (match[20]) {
      const fullCmd = match[20];
      const headingText = match[21].trim();
      const unnumbered = fullCmd.includes('*{');
      if (fullCmd.startsWith('\\subsubsection')) {
        if (!unnumbered) sec3 += 1;
        blocks.push({
          kind: 'section',
          level: 3,
          numberLabel: unnumbered ? '' : `${sec1}.${sec2}.${sec3}`,
          title: headingText,
        });
      } else if (fullCmd.startsWith('\\subsection')) {
        if (!unnumbered) {
          sec2 += 1;
          sec3 = 0;
        }
        blocks.push({
          kind: 'section',
          level: 2,
          numberLabel: unnumbered ? '' : `${sec1}.${sec2}`,
          title: headingText,
        });
      } else {
        if (!unnumbered) {
          sec1 += 1;
          sec2 = 0;
          sec3 = 0;
        }
        blocks.push({
          kind: 'section',
          level: 1,
          numberLabel: unnumbered ? '' : `${sec1}`,
          title: headingText,
        });
      }
    }

    lastIndex = blockPattern.lastIndex;
  }

  if (lastIndex < body.length) {
    pushParagraphChunk(body.slice(lastIndex));
  }

  // Se não havia \maketitle mas havia \title no preâmbulo
  if (title && !blocks.some((b) => b.kind === 'title_block') && preamble.includes('\\title')) {
    blocks.unshift({ kind: 'title_block', title, author, date });
  }

  return { title, author, date, blocks };
}

export function sanitizeArchiveRelativePath(rawPath: string): string {
  const clean = String(rawPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '-'))
    .join('/');
  return clean || 'documento.tex';
}

export function buildOverleafZipBytes(input: {
  files: Array<{ path: string; content: string }>;
  figures?: Array<{ filename: string; bytes: Uint8Array }>;
  activeContentFallback?: string;
  projectTitle?: string;
}): Uint8Array {
  const archiveEntries: Record<string, Uint8Array> = {};
  let hasMainTex = false;
  let firstTexContent: string | null = null;

  for (const file of input.files) {
    const safePath = sanitizeArchiveRelativePath(file.path);
    const baseName = safePath.split('/').pop()?.toLowerCase() || '';
    if (safePath.toLowerCase() === 'main.tex' || baseName === 'main.tex') {
      hasMainTex = true;
      archiveEntries['main.tex'] = strToU8(file.content || '');
      continue;
    }
    if (
      safePath.toLowerCase().endsWith('.tex') ||
      safePath.toLowerCase().endsWith('.bib') ||
      safePath.toLowerCase().endsWith('.cls') ||
      safePath.toLowerCase().endsWith('.sty') ||
      safePath.toLowerCase().endsWith('.md')
    ) {
      if (safePath.toLowerCase().endsWith('.tex') && firstTexContent === null) {
        firstTexContent = file.content;
      }
      archiveEntries[safePath] = strToU8(file.content || '');
    }
  }

  if (!hasMainTex) {
    const rawFallback =
      firstTexContent ??
      input.activeContentFallback ??
      buildDefaultLatexTemplate(input.projectTitle || 'Material Científico');
    const wrapped = rawFallback.includes('\\documentclass')
      ? rawFallback
      : buildDefaultLatexTemplate(input.projectTitle || 'Material Científico').replace(
          '\\section{Introdução}',
          `\\section{Introdução}\n${rawFallback}`
        );
    archiveEntries['main.tex'] = strToU8(wrapped);
  }

  for (const fig of input.figures || []) {
    const safeName = sanitizeArchiveRelativePath(fig.filename).split('/').pop() || 'figura.png';
    archiveEntries[`figures/${safeName}`] = fig.bytes;
  }

  return zipSync(archiveEntries, { level: 6 });
}
