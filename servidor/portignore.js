// Este programa é um software livre (Licença AGPLv3)
'use strict';

const fs = require('fs');
const path = require('path');

function normalizeRelPosix(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function escapeRegex(str) {
  return str.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

function globToRegex(pattern) {
  let out = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += escapeRegex(ch);
    }
  }
  out += '$';
  return new RegExp(out, 'i');
}

function parsePortignoreRules(content) {
  const lines = String(content || '').split(/\r?\n/);
  const rules = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    let isNegated = false;
    let body = trimmed;
    if (body.startsWith('!')) {
      isNegated = true;
      body = body.slice(1).trim();
    }
    if (!body) continue;

    const dirOnly = body.endsWith('/');
    if (dirOnly) body = body.replace(/\/+$/, '');
    const anchored = body.startsWith('/');
    if (anchored) body = body.replace(/^\/+/, '');
    if (!body) continue;

    const hasSlash = body.includes('/');
    rules.push({
      raw: rawLine,
      pattern: body,
      isNegated,
      dirOnly,
      anchored: anchored || hasSlash,
      regex: globToRegex(body),
    });
  }
  return rules;
}

function matchSingleRule(relFromIgnoreDir, isDir, rule) {
  const cleanRel = normalizeRelPosix(relFromIgnoreDir);
  if (!cleanRel) return false;

  const segments = cleanRel.split('/');

  if (rule.dirOnly) {
    if (rule.anchored) {
      // Matches the directory itself or any descendant inside it
      if (isDir && rule.regex.test(cleanRel)) return true;
      for (let i = 1; i < segments.length; i += 1) {
        const prefix = segments.slice(0, i).join('/');
        if (rule.regex.test(prefix)) return true;
      }
      return false;
    }
    // Unanchored dirOnly (e.g. `raw/`): matches any ancestor dir segment, or current dir if isDir
    const limit = isDir ? segments.length : segments.length - 1;
    for (let i = 0; i < limit; i += 1) {
      if (rule.regex.test(segments[i])) return true;
    }
    return false;
  }

  if (rule.anchored) {
    if (rule.regex.test(cleanRel)) return true;
    for (let i = 1; i < segments.length; i += 1) {
      const prefix = segments.slice(0, i).join('/');
      if (rule.regex.test(prefix)) return true;
    }
    return false;
  }

  // Unanchored file/dir rule (e.g. `*.cr2`, `backup`, `thumbs.db`)
  for (let i = 0; i < segments.length; i += 1) {
    if (rule.regex.test(segments[i])) return true;
  }
  return false;
}

/**
 * Avalia se `relPath` (relativo a `portfolioRootDir`) deve ser ignorado,
 * subindo/percorrendo todos os diretórios ancestrais desde `portfolioRootDir`
 * até o diretório pai do item.
 * O próprio arquivo `.portignore` é sempre ignorado.
 */
function isPathIgnoredByPortignoreChain(portfolioRootDir, relPath, isDir = false, readFileFn = null) {
  const cleanRel = normalizeRelPosix(relPath);
  if (!cleanRel) return false;

  const segments = cleanRel.split('/');
  if (segments.some((s) => s.toLowerCase() === '.portignore')) {
    return true;
  }

  const reader = readFileFn || ((filePath) => {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath, 'utf8');
      }
    } catch { }
    return null;
  });

  let ignored = false;
  // Ancestrais: índice 0 = raiz do portfólio (''), depois 'seg0', 'seg0/seg1', ...
  // Para um arquivo `a/b/c.jpg`, ancestrais são: '', 'a', 'a/b'
  // Para uma pasta `a/b`, ancestrais são: '', 'a' (e se ela própria tiver .portignore não a oculta de si mesma, apenas regras do pai)
  const ancestorCount = segments.length; // exclui o último segmento (o próprio item)

  for (let depth = 0; depth < ancestorCount; depth += 1) {
    const ancestorRel = segments.slice(0, depth).join('/');
    const ignoreFilePath = ancestorRel
      ? path.join(portfolioRootDir, ancestorRel, '.portignore')
      : path.join(portfolioRootDir, '.portignore');

    const content = reader(ignoreFilePath);
    if (!content) continue;

    const relFromAncestor = segments.slice(depth).join('/');
    const rules = parsePortignoreRules(content);
    for (const rule of rules) {
      if (matchSingleRule(relFromAncestor, isDir, rule)) {
        ignored = !rule.isNegated;
      }
    }
  }

  return ignored;
}

function toggleEntryInPortignoreContent(existingContent, entryName, shouldIgnore) {
  const cleanName = normalizeRelPosix(entryName).replace(/\/+$/, '');
  if (!cleanName) return String(existingContent || '');

  const lines = String(existingContent || '').split(/\r?\n/);
  const targetRule = `${cleanName}/`;
  const targetLower = targetRule.toLowerCase();
  const bareLower = cleanName.toLowerCase();

  const filteredLines = [];
  let alreadyPresent = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const trimmedLower = trimmed.toLowerCase();
    const isMatch =
      trimmedLower === targetLower ||
      trimmedLower === bareLower ||
      trimmedLower === `/${targetLower}` ||
      trimmedLower === `/${bareLower}`;

    if (shouldIgnore) {
      if (isMatch) {
        if (!alreadyPresent) {
          filteredLines.push(targetRule);
          alreadyPresent = true;
        }
      } else {
        filteredLines.push(line);
      }
    } else {
      if (!isMatch) {
        filteredLines.push(line);
      }
    }
  }

  if (shouldIgnore && !alreadyPresent) {
    while (filteredLines.length > 0 && filteredLines[filteredLines.length - 1].trim() === '') {
      filteredLines.pop();
    }
    filteredLines.push(targetRule);
  }

  return filteredLines.join('\n').replace(/\n*$/, '\n');
}

module.exports = {
  normalizeRelPosix,
  parsePortignoreRules,
  matchSingleRule,
  isPathIgnoredByPortignoreChain,
  toggleEntryInPortignoreContent,
};
