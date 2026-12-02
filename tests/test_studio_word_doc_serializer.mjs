// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const moduleCache = new Map();

function loadTsModule(relPath) {
  const fullPath = new URL(`../${relPath}`, import.meta.url).pathname;
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath);

  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  moduleCache.set(fullPath, mod.exports);

  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const resolved = path.resolve(path.dirname(fullPath), specifier);
      const tsPath = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
      if (fs.existsSync(tsPath)) {
        const rel = path.relative(new URL('..', import.meta.url).pathname, tsPath);
        return loadTsModule(rel);
      }
    }
    if (specifier === 'katex') {
      return { render: () => {} };
    }
    throw new Error(`Unexpected require in serializer test: ${specifier}`);
  };

  const fn = new Function('exports', 'require', 'module', compiled);
  fn(mod.exports, localRequire, mod);
  return mod.exports;
}

const tokenizer = loadTsModule('packages/studio-core/src/lib/md-latex-tokenizer.ts');
const serializer = loadTsModule('packages/studio-core/src/lib/rich-doc-serializer.ts');

console.log('================================================================');
console.log('TESTES WAVE 1 (1A): TOKENIZER ANTI-MOEDA & RICH DOC SERIALIZER');
console.log('================================================================\n');

// 1. Imunidade estrita a falso positivo de moeda / cifrão
{
  const cases = [
    'O ingresso custa R$ 20 na bilheteria.',
    'Valor promocional R$20 hoje.',
    'Taxa internacional US$50 aplicada.',
    'Orçamento entre $10 e $20 por unidade.',
    'Custa $10 e $20 no total.',
  ];

  for (const text of cases) {
    const tokens = tokenizer.tokenizeMarkdownAndLatexLine(text);
    const hasLatex = tokens.some((t) => t.kind === 'latex' || t.kind === 'latex_block');
    assert.equal(hasLatex, false, `Falso positivo LaTeX detectado em: "${text}"`);
    const reconstructed = tokens.map((t) => t.text).join('');
    assert.equal(reconstructed, text, `Texto monetário alterado em: "${text}"`);
  }

  // \$ escapado deve virar $ literal
  const escapedTokens = tokenizer.tokenizeMarkdownAndLatexLine('Preço: \\$150 com \\$20 de desconto.');
  assert.equal(escapedTokens.some((t) => t.kind === 'latex'), false);
  assert.equal(escapedTokens.map((t) => t.text).join(''), 'Preço: $150 com $20 de desconto.');

  // $...$ válido continua funcionando (inclusive com * interno sem virar itálico)
  const validInline = tokenizer.tokenizeMarkdownAndLatexLine('Energia: $E = m * c^2$ em J.');
  const mathTok = validInline.find((t) => t.kind === 'latex');
  assert.ok(mathTok, 'Deveria reconhecer $E = m * c^2$ como latex inline');
  assert.equal(mathTok.text, 'E = m * c^2');
  assert.equal(validInline.some((t) => t.italic), false, 'Asterisco dentro de LaTeX não pode virar itálico');

  // $$...$$ multilinha
  const multiline = tokenizer.tokenizeMarkdownAndLatexLine('Antes\n$$\n\\int_0^1 x^2 dx = \\frac{1}{3}\n$$\nDepois');
  const blockTok = multiline.find((t) => t.kind === 'latex_block');
  assert.ok(blockTok, 'Deveria reconhecer $$...$$ multilinha');
  assert.equal(blockTok.text, '\\int_0^1 x^2 dx = \\frac{1}{3}');

  // ==marca-texto==
  const hlTokens = tokenizer.tokenizeMarkdownAndLatexLine('Texto ==destacado== aqui.');
  const hl = hlTokens.find((t) => t.highlight);
  assert.ok(hl, 'Deveria reconhecer ==destacado==');
  assert.equal(hl.text, 'destacado');

  // {align:...} e callouts
  const alignedHeading = tokenizer.parseMarkdownBlockLine('{align:center} ## Metodologia');
  assert.equal(alignedHeading.blockKind, 'h2');
  assert.equal(alignedHeading.align, 'center');
  assert.equal(alignedHeading.content, 'Metodologia');

  for (const kind of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
    const callout = tokenizer.parseMarkdownBlockLine(`> [!${kind}] Observação crítica`);
    assert.equal(callout.blockKind, 'callout');
    assert.equal(callout.calloutKind, kind);
    assert.equal(callout.content, 'Observação crítica');
  }
}

// 2. Round-trip idempotente Markdown GFM <-> HTML interno
{
  const doc = [
    '# Título Principal',
    '',
    '{align:center} ## Subtítulo Centralizado',
    '',
    'Texto com **negrito**, *itálico*, ~~tachado~~, ==marca-texto== e `código`.',
    '',
    'Equação inline $F = m a$ e moeda R$ 20 sem quebrar.',
    '',
    '$$',
    '\\Delta E = h \\nu',
    '$$',
    '',
    '| Grandeza | Expressão |',
    '| :--- | :---: |',
    '| Módulo | \\|x\\| + 1 |',
    '',
    '- [ ] Tarefa pendente',
    '- [x] Tarefa concluída',
    '',
    '> [!NOTE] Nota científica importante',
    '> Segunda linha da nota',
    '',
    '[Portal HUB](https://hub.labdiv.org)',
  ].join('\n');

  const html1 = serializer.markdownToRichHtml(doc);
  assert.ok(html1.includes('data-studio-math="F = m a"'), 'Deveria gerar chip matemático inline');
  assert.ok(html1.includes('data-display-mode="true"'), 'Deveria gerar chip matemático display');
  assert.ok(html1.includes('<mark>marca-texto</mark>'), 'Deveria gerar <mark>');
  assert.ok(html1.includes('data-callout="NOTE"'), 'Deveria gerar callout NOTE');
  assert.ok(html1.includes('data-checklist="true"'), 'Deveria gerar checklist');

  const md1 = serializer.richHtmlToMarkdown(html1);
  const html2 = serializer.markdownToRichHtml(md1);
  const md2 = serializer.richHtmlToMarkdown(html2);

  assert.equal(md2, md1, 'Round-trip deve ser estritamente idempotente');
  assert.ok(md1.includes('\\|x\\| + 1'), 'Escape de pipe \\| em tabela GFM deve ser preservado');
  assert.ok(md1.includes('- [ ] Tarefa pendente'));
  assert.ok(md1.includes('- [x] Tarefa concluída'));
  assert.ok(md1.includes('> [!NOTE] Nota científica importante'));
  assert.ok(md1.includes('{align:center} ## Subtítulo Centralizado'));
  assert.ok(md1.includes('[Portal HUB](https://hub.labdiv.org)'));
}

// 3. Bloqueio de URLs perigosas (javascript:/data:)
{
  const unsafeDoc = [
    '[Clique aqui](javascript:alert(1))',
    '[Img](data:text/html,<script>alert(1)</script>)',
    '[Mail](mailto:contato@labdiv.org)',
  ].join('\n\n');

  const html = serializer.markdownToRichHtml(unsafeDoc);
  assert.equal(html.includes('javascript:'), false, 'javascript: deve ser bloqueado');
  assert.equal(html.includes('data:text/html'), false, 'data: deve ser bloqueado');
  assert.ok(html.includes('href="mailto:contato@labdiv.org"'), 'mailto: deve ser permitido');
}

// 4. Hardening XSS na colagem (sanitizePastedHtmlToMarkdown)
{
  const maliciousPaste = `
    <b style="font-weight:normal;" id="docs-internal-guid-abcdef123456">
      <p onclick="alert('xss')">Parágrafo colado do <strong>Google Docs</strong></p>
      <script>window.pwned = true;</script>
      <style>body { display: none; }</style>
      <img src="x" onerror="fetch('https://evil.test')" />
      <a href="javascript:alert(2)" onmouseover="hack()">Link malicioso</a>
      <a href="https://usp.br">Link seguro</a>
    </b>
  `;

  const cleanMd = serializer.sanitizePastedHtmlToMarkdown(maliciousPaste);
  assert.equal(cleanMd.includes('docs-internal-guid'), false);
  assert.equal(cleanMd.includes('script'), false);
  assert.equal(cleanMd.includes('pwned'), false);
  assert.equal(cleanMd.includes('onerror'), false);
  assert.equal(cleanMd.includes('onclick'), false);
  assert.equal(cleanMd.includes('javascript:'), false);
  assert.ok(cleanMd.includes('Parágrafo colado do **Google Docs**'));
  assert.ok(cleanMd.includes('[Link seguro](https://usp.br)'));
  assert.equal(cleanMd.startsWith('**'), false, 'Wrapper b[font-weight:normal] do Google Docs não pode virar negrito');
}

// 5. extractRichDocOutline e countCleanWords
{
  const sample = [
    '# Introdução',
    '$$',
    '# Comentário dentro de bloco matemático',
    '$$',
    '```md',
    '## Heading dentro de code fence',
    '```',
    '{align:center} ## **Metodologia** ==Experimental==',
    '### Detalhes',
  ].join('\n');

  const outline = serializer.extractRichDocOutline(sample);
  assert.equal(outline.length, 3);
  assert.deepEqual(
    outline.map((o) => ({ level: o.level, text: o.text })),
    [
      { level: 1, text: 'Introdução' },
      { level: 2, text: 'Metodologia Experimental' },
      { level: 3, text: 'Detalhes' },
    ]
  );

  const wordsInput = [
    '{align:center} # Título Principal',
    '> [!NOTE] Nota importante',
    'Texto ==destacado== com $$E = mc^2$$ e dois termos.',
  ].join('\n');
  // Palavras limpas: Título(1) Principal(2) Nota(3) importante(4) Texto(5) destacado(6) com(7) E(8) =(9) mc^2(10) e(11) dois(12) termos.(13)
  const wc = serializer.countCleanWords(wordsInput);
  assert.ok(wc >= 10 && wc <= 15, `Contagem inesperada de palavras limpas: ${wc}`);
  // Garantir que {align:center}, [!NOTE], == e $$ não foram contados
  const onlyMarkup = '{align:center} > [!NOTE] == $$';
  assert.equal(serializer.countCleanWords(onlyMarkup), 0);
}

console.log('✅ Todos os testes de tokenizer e rich-doc-serializer passaram com sucesso!');
