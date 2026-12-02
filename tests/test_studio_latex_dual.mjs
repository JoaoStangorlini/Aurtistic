// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractLatexSectionOutline,
  indentSelectedLines,
  parseBibEntries,
} from '../packages/studio-core/src/lib/latex-bib-utils.ts';
import { markdownToCompilableTex } from '../packages/studio-core/src/lib/latex-formula-catalog.ts';

console.log('================================================================');
console.log('TESTES WAVE 1 (1B): LATEX DUAL (BIB, OUTLINE, TAB, KATEX LAZY)');
console.log('================================================================\n');

// 1. parseBibEntries
{
  const bib = `
@comment{ignorar}
@article{einstein1905,
  author = {Einstein, Albert},
  title = {{Zur Elektrodynamik} bewegter Körper},
  journal = {Annalen der Physik},
  year = {1905}
}

@book{halliday2018,
  author = "Halliday, David and Resnick, Robert",
  title = "Fundamentos de Física",
  year = 2018
}

@inproceedings{silva2024,
  author = {Silva, Maria},
  title = {Divulgação Científica no Ensino Médio},
  year = {2024}
}
`;
  const entries = parseBibEntries(bib);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].key, 'einstein1905');
  assert.equal(entries[0].entryType, 'article');
  assert.equal(entries[0].author, 'Einstein, Albert');
  assert.equal(entries[0].title, '{Zur Elektrodynamik} bewegter Körper');
  assert.equal(entries[0].year, '1905');

  assert.equal(entries[1].key, 'halliday2018');
  assert.equal(entries[1].entryType, 'book');
  assert.equal(entries[1].author, 'Halliday, David and Resnick, Robert');
  assert.equal(entries[1].year, '2018');

  assert.equal(entries[2].key, 'silva2024');
  assert.equal(entries[2].entryType, 'inproceedings');
  console.log('✔ parseBibEntries: extração de @article, @book, @inproceedings');
}

// 2. extractLatexSectionOutline (.tex e .md)
{
  const texSource = [
    '\\documentclass{article}',
    '\\begin{document}',
    '% \\section{Comentada}',
    '\\section{Introdução}',
    'Texto inicial.',
    '\\subsection{Motivação Física}',
    '\\subsubsection{Detalhes Experimentais}',
    '\\section*{Conclusão}',
    '\\end{document}',
  ].join('\n');

  const texOutline = extractLatexSectionOutline(texSource, 'latex');
  assert.equal(texOutline.length, 4);
  assert.deepEqual(
    texOutline.map((o) => ({ level: o.level, title: o.title, lineNumber: o.lineNumber })),
    [
      { level: 1, title: 'Introdução', lineNumber: 4 },
      { level: 2, title: 'Motivação Física', lineNumber: 6 },
      { level: 3, title: 'Detalhes Experimentais', lineNumber: 7 },
      { level: 1, title: 'Conclusão', lineNumber: 8 },
    ]
  );

  const mdSource = [
    '# Título Principal',
    '```bash',
    '# Comentário em bloco de código',
    '```',
    '## Metodologia',
    '### Coleta de Dados',
  ].join('\n');

  const mdOutline = extractLatexSectionOutline(mdSource, 'markdown');
  assert.equal(mdOutline.length, 3);
  assert.deepEqual(
    mdOutline.map((o) => ({ level: o.level, title: o.title, lineNumber: o.lineNumber })),
    [
      { level: 1, title: 'Título Principal', lineNumber: 1 },
      { level: 2, title: 'Metodologia', lineNumber: 5 },
      { level: 3, title: 'Coleta de Dados', lineNumber: 6 },
    ]
  );
  console.log('✔ extractLatexSectionOutline: .tex e .md com lineNumber exato');
}

// 3. indentSelectedLines (Tab / Shift+Tab)
{
  // Cursor colapsado: insere 2 espaços
  const single = indentSelectedLines('linha1\nlinha2', 0, 0, false);
  assert.equal(single.text, '  linha1\nlinha2');
  assert.equal(single.selStart, 2);
  assert.equal(single.selEnd, 2);

  // Seleção multi-linha: indenta todas as linhas selecionadas
  const multiIn = indentSelectedLines('alpha\nbeta\ngamma', 1, 9, false);
  assert.equal(multiIn.text, '  alpha\n  beta\ngamma');
  assert.equal(multiIn.selStart, 3);
  assert.equal(multiIn.selEnd, 13);

  // Shift+Tab: desindenta até 2 espaços
  const multiOut = indentSelectedLines('  alpha\n  beta\ngamma', 3, 13, true);
  assert.equal(multiOut.text, 'alpha\nbeta\ngamma');
  assert.equal(multiOut.selStart, 1);
  assert.equal(multiOut.selEnd, 9);

  // Shift+Tab em linha com apenas 1 espaço
  const oneSpaceOut = indentSelectedLines(' alpha', 2, 2, true);
  assert.equal(oneSpaceOut.text, 'alpha');
  assert.equal(oneSpaceOut.selStart, 1);
  console.log('✔ indentSelectedLines: Tab / Shift+Tab (2 espaços)');
}

// 4. markdownToCompilableTex
{
  const md = [
    '# Energia Mecânica',
    '',
    'A energia cinética é $K = \\frac{1}{2}mv^2$.',
    '',
    '$$',
    'E = K + U',
    '$$',
    '',
    '- Conservação de energia',
    '- Trabalho resultante',
  ].join('\n');

  const tex = markdownToCompilableTex(md, 'Física Básica', 'LabDiv');
  assert.ok(tex.includes('\\documentclass[12pt,a4paper]{article}'));
  assert.ok(tex.includes('\\section{Energia Mecânica}'));
  assert.ok(tex.includes('$K = \\frac{1}{2}mv^2$'));
  assert.ok(tex.includes('\\[\nE = K + U\n\\]'));
  assert.ok(tex.includes('\\begin{itemize}'));
  assert.ok(tex.includes('\\end{document}'));
  console.log('✔ markdownToCompilableTex: conversão Markdown -> .tex compilável');
}

// 5. Verificações estáticas em StudioLatexDocumentEditorInner.tsx
{
  const innerPath = path.resolve(
    process.cwd(),
    'packages/studio-core/src/components/StudioLatexDocumentEditorInner.tsx'
  );
  const src = fs.readFileSync(innerPath, 'utf8');
  const firstLine = src.split('\n')[0].trim();

  assert.equal(firstLine, '// Este programa é um software livre (Licença AGPLv3)');
  assert.ok(src.includes('data-studio-precision="true"'), 'Deve conter data-studio-precision="true"');
  assert.ok(!/import\s+katex\s+from\s+['"]katex['"]/.test(src), 'Zero import síncrono de katex');
  assert.ok(!src.includes('katex/dist/katex.min.css'), 'Zero import direto de katex.min.css');
  assert.ok(src.includes('StudioKaTeXSpan'), 'Deve usar StudioKaTeXSpan lazy');
  assert.ok(src.includes('StudioLatexFormulaBox'), 'Deve integrar StudioLatexFormulaBox');
  assert.ok(!/from\s+['"]@\//.test(src), 'Zero imports @/ em packages/studio-core/src');
  assert.ok(!/\b(alert|confirm|prompt)\s*\(/.test(src), 'Zero alert/confirm/prompt');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), 'Zero cores hex hardcoded');
  console.log('✔ Verificações estáticas: AGPLv3, data-studio-precision, KaTeX lazy, zero @/ e zero hex');
}

console.log('\nTodos os testes do Agente 1B (LaTeX Dual) passaram com sucesso!');
