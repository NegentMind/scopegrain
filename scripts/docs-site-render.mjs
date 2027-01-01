// SPDX-License-Identifier: Apache-2.0
// Deterministic, dependency-free Markdown renderer used by the static
// documentation site. It covers the subset of GitHub-flavoured Markdown the
// repository docs actually use (headings, fenced code, tables, nested lists,
// blockquotes, inline code, links, images, emphasis, strikethrough and
// checkboxes) and intentionally stays small: no raw HTML passthrough, no
// syntax highlighting, no network calls.

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, '&#39;');
}

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function stripFrontMatter(text) {
  const normalized = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return normalized.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

function countRun(text, index, ch) {
  let end = index;
  while (end < text.length && text[end] === ch) end += 1;
  return end - index;
}

function findClosingRun(text, from, ch, length) {
  let i = from;
  while (i < text.length) {
    if (text[i] === ch) {
      const run = countRun(text, i, ch);
      if (run === length) return i;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

function isWordChar(ch) {
  return Boolean(ch) && /[\p{L}\p{N}_]/u.test(ch);
}

// Balanced bracket scan for link labels; skips escapes and code spans.
function findLabelEnd(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '`') {
      const run = countRun(text, i, '`');
      const close = findClosingRun(text, i + run, '`', run);
      i = close === -1 ? i + run : close + run;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function findDestEnd(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function parseDestination(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>');
    if (end === -1) return null;
    return {
      dest: trimmed.slice(1, end),
      title: trimmed.slice(end + 1).trim() || null,
    };
  }
  const match = /^(\S+)(?:\s+(["'])([\s\S]*)\2)?$/.exec(trimmed);
  if (match) {
    return { dest: match[1], title: match[3] ?? null };
  }
  return null;
}

function renderInline(text, ctx, rewriteUrl) {
  let out = '';
  let plain = '';
  const flushPlain = () => {
    if (plain) { out += escapeHtml(plain); plain = ''; }
  };
  let i = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < len && /[\\`*_{}[\]()#+\-.!~|<>]/.test(text[i + 1])) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const run = countRun(text, i, '`');
      const close = findClosingRun(text, i + run, '`', run);
      if (close !== -1) {
        flushPlain();
        const code = text.slice(i + run, close).replace(/\n/g, ' ');
        out += `<code>${escapeHtml(code)}</code>`;
        i = close + run;
        continue;
      }
      plain += text.slice(i, i + run);
      i += run;
      continue;
    }
    if (ch === '!' && text[i + 1] === '[') {
      const labelEnd = findLabelEnd(text, i + 1);
      if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
        const destEnd = findDestEnd(text, labelEnd + 1);
        if (destEnd !== -1) {
          const parsed = parseDestination(text.slice(labelEnd + 2, destEnd));
          if (parsed) {
            flushPlain();
            const alt = plainFromInline(text.slice(i + 2, labelEnd));
            const href = rewriteUrl(parsed.dest);
            const title = parsed.title ? ` title="${escapeAttr(parsed.title)}"` : '';
            out += `<img src="${escapeAttr(href)}" alt="${escapeAttr(alt)}"${title} loading="lazy">`;
            i = destEnd + 1;
            continue;
          }
        }
      }
      plain += ch;
      i += 1;
      continue;
    }
    if (ch === '[') {
      const labelEnd = findLabelEnd(text, i);
      if (labelEnd !== -1 && text[labelEnd + 1] === '(') {
        const destEnd = findDestEnd(text, labelEnd + 1);
        if (destEnd !== -1) {
          const parsed = parseDestination(text.slice(labelEnd + 2, destEnd));
          if (parsed) {
            flushPlain();
            const label = renderInline(text.slice(i + 1, labelEnd), ctx, rewriteUrl);
            const href = rewriteUrl(parsed.dest);
            const title = parsed.title ? ` title="${escapeAttr(parsed.title)}"` : '';
            ctx.links.push(parsed.dest);
            out += `<a href="${escapeAttr(href)}"${title}>${label}</a>`;
            i = destEnd + 1;
            continue;
          }
        }
      }
      plain += ch;
      i += 1;
      continue;
    }
    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        const close = text.indexOf('-->', i + 4);
        if (close !== -1) { i = close + 3; continue; }
      }
      const match = /^<((?:https?:\/\/|mailto:)[^>\s]+|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>/.exec(text.slice(i));
      if (match) {
        flushPlain();
        const target = match[1];
        const href = /^https?:\/\//.test(target) ? target : `mailto:${target}`;
        out += `<a href="${escapeAttr(rewriteUrl(href))}">${escapeHtml(target)}</a>`;
        i += match[0].length;
        continue;
      }
      plain += ch;
      i += 1;
      continue;
    }
    if (ch === '~' && text[i + 1] === '~') {
      const close = text.indexOf('~~', i + 2);
      if (close !== -1 && close > i + 2) {
        flushPlain();
        out += `<del>${renderInline(text.slice(i + 2, close), ctx, rewriteUrl)}</del>`;
        i = close + 2;
        continue;
      }
    }
    if (ch === '*' || ch === '_') {
      const double = text[i + 1] === ch;
      const marker = double ? ch + ch : ch;
      const intraword = ch === '_' && isWordChar(text[i - 1]);
      if (!intraword) {
        const close = findEmphasisClose(text, i + marker.length, ch, double);
        if (close !== -1) {
          const inner = text.slice(i + marker.length, close);
          if (inner.trim().length > 0) {
            flushPlain();
            const tag = double ? 'strong' : 'em';
            out += `<${tag}>${renderInline(inner, ctx, rewriteUrl)}</${tag}>`;
            i = close + marker.length;
            continue;
          }
        }
      }
    }
    if (ch === '\n') {
      flushPlain();
      const before = text.slice(0, i);
      const lastLine = before.slice(before.lastIndexOf('\n') + 1);
      out += lastLine.endsWith('  ') ? '<br>\n' : '\n';
      i += 1;
      continue;
    }
    plain += ch;
    i += 1;
  }
  flushPlain();
  return out;
}

function findEmphasisClose(text, from, ch, double) {
  let i = from;
  while (i < text.length) {
    if (text[i] === '\\') { i += 2; continue; }
    if (text[i] === '`') {
      const run = countRun(text, i, '`');
      const close = findClosingRun(text, i + run, '`', run);
      i = close === -1 ? i + run : close + run;
      continue;
    }
    if (text[i] === ch) {
      const run = countRun(text, i, ch);
      const okLength = double ? run >= 2 : run === 1;
      const prev = text[i - 1];
      const next = text[i + (double ? 2 : 1)];
      const boundary = ch !== '_' || (!isWordChar(prev) && !isWordChar(next));
      if (okLength && boundary && i > from) return i;
      i += run;
      continue;
    }
    i += 1;
  }
  return -1;
}

export function plainFromInline(text) {
  return String(text ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/\\(.)/g, '$1')
    .trim();
}

// --- block parsing -------------------------------------------------------

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const LIST_RE = /^( {0,})([-*+]|\d+[.)])( +)(.*)$/;
const QUOTE_RE = /^ {0,3}> ?(.*)$/;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/;

function isTableSeparator(line) {
  const cells = splitTableRow(line);
  if (cells.length === 0) return false;
  return cells.every((cell) => TABLE_SEP_CELL_RE.test(cell.replace(/\s+/g, '')));
}

function isTableStart(lines, i) {
  if (i + 1 >= lines.length) return false;
  if (!lines[i].includes('|')) return false;
  if (!isTableSeparator(lines[i + 1])) return false;
  return splitTableRow(lines[i]).length === splitTableRow(lines[i + 1]).length;
}

function splitTableRow(line) {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  const cells = [];
  let current = '';
  let inCode = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && text[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      const run = countRun(text, i, '`');
      const close = findClosingRun(text, i + run, '`', run);
      if (close !== -1) {
        current += text.slice(i, close + run);
        i = close + run - 1;
        continue;
      }
      inCode = inCode ? 0 : 1;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function alignmentsFor(separatorLine) {
  return splitTableRow(separatorLine).map((cell) => {
    const bare = cell.replace(/\s+/g, '');
    const left = bare.startsWith(':');
    const right = bare.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

function isBlockStart(lines, i) {
  const line = lines[i];
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (LIST_RE.test(line)) return true;
  if (isTableStart(lines, i)) return true;
  return false;
}

function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 4;
    else break;
  }
  return width;
}

function dedentLines(lines, amount) {
  return lines.map((line) => {
    let removed = 0;
    let idx = 0;
    while (idx < line.length && removed < amount) {
      if (line[idx] === ' ') { removed += 1; idx += 1; }
      else if (line[idx] === '\t') { removed += 4; idx += 1; }
      else break;
    }
    return line.slice(idx);
  });
}

function renderCodeBlock(lines, info) {
  const lang = info.trim().split(/\s+/)[0] || '';
  const className = lang ? ` class="language-${escapeAttr(lang)}"` : '';
  const body = escapeHtml(lines.join('\n'));
  return `<pre><code${className}>${body}</code></pre>`;
}

function renderList(lines, start, ctx, rewriteUrl) {
  const first = LIST_RE.exec(lines[start]);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let i = start;
  while (i < lines.length) {
    const match = LIST_RE.exec(lines[i]);
    if (!match || match[1].length !== baseIndent) break;
    if (/\d/.test(match[2]) !== ordered) break;
    let itemLines = [match[4]];
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        let next = i + 1;
        while (next < lines.length && lines[next].trim() === '') next += 1;
        if (next >= lines.length) break;
        const nextMatch = LIST_RE.exec(lines[next]);
        if (nextMatch && nextMatch[1].length === baseIndent) {
          i = next;
          break;
        }
        if (indentWidth(lines[next]) > baseIndent) {
          itemLines.push('');
          i += 1;
          continue;
        }
        break;
      }
      const nextMatch = LIST_RE.exec(line);
      if (nextMatch && nextMatch[1].length === baseIndent) break;
      if (nextMatch && nextMatch[1].length < baseIndent) break;
      const indent = indentWidth(line);
      if (indent > baseIndent) {
        itemLines.push(line);
        i += 1;
        continue;
      }
      if (isBlockStart(lines, i) && !nextMatch) break;
      // Lazy continuation of the item's paragraph.
      itemLines.push(line);
      i += 1;
    }
    // Drop trailing blank lines inside the item.
    while (itemLines.length > 1 && itemLines[itemLines.length - 1].trim() === '') {
      itemLines.pop();
    }
    const continuation = itemLines.slice(1).filter((line) => line.trim() !== '');
    const minIndent = continuation.length > 0
      ? Math.min(...continuation.map(indentWidth))
      : 0;
    const normalized = [
      itemLines[0],
      ...dedentLines(itemLines.slice(1), minIndent),
    ];
    let checkbox = null;
    const checkboxMatch = /^\[([ xX])\]\s+([\s\S]*)$/.exec(normalized[0]);
    if (checkboxMatch) {
      checkbox = checkboxMatch[1].toLowerCase() === 'x';
      normalized[0] = checkboxMatch[2];
    }
    const inner = renderBlocks(normalized, ctx, rewriteUrl);
    const box = checkbox === null
      ? ''
      : `<input type="checkbox" disabled${checkbox ? ' checked' : ''}> `;
    items.push(`<li>${box}${inner}</li>`);
  }
  const tag = ordered ? 'ol' : 'ul';
  return { html: `<${tag}>\n${items.join('\n')}\n</${tag}>`, next: i };
}

function renderBlocks(lines, ctx, rewriteUrl) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') { i += 1; continue; }
    if (/^ {0,3}<!--/.test(line)) {
      let end = i;
      while (end < lines.length && !lines[end].includes('-->')) end += 1;
      i = Math.min(end + 1, lines.length);
      continue;
    }
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const length = fence[1].length;
      const closing = new RegExp(`^ {0,3}${marker === '`' ? '`' : '~'}{${length},}\\s*$`);
      const body = [];
      i += 1;
      while (i < lines.length && !closing.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(renderCodeBlock(body, fence[2]));
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      const raw = heading[2];
      const baseSlug = slugify(plainFromInline(raw)) || 'section';
      const count = ctx.slugs.get(baseSlug) || 0;
      ctx.slugs.set(baseSlug, count + 1);
      const id = count === 0 ? baseSlug : `${baseSlug}-${count}`;
      const inner = renderInline(raw, ctx, rewriteUrl);
      ctx.headings.push({ level, id, text: plainFromInline(raw) });
      if (level === 1 && ctx.title === null) ctx.title = plainFromInline(raw);
      out.push(`<h${level} id="${escapeAttr(id)}">${inner}</h${level}>`);
      i += 1;
      continue;
    }
    if (HR_RE.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }
    if (QUOTE_RE.test(line)) {
      const innerLines = [];
      while (i < lines.length) {
        const q = QUOTE_RE.exec(lines[i]);
        if (q) { innerLines.push(q[1]); i += 1; continue; }
        if (lines[i].trim() !== '' && innerLines.length > 0
          && innerLines[innerLines.length - 1].trim() !== ''
          && !isBlockStart(lines, i)) {
          innerLines.push(lines[i]);
          i += 1;
          continue;
        }
        break;
      }
      out.push(`<blockquote>\n${renderBlocks(innerLines, ctx, rewriteUrl)}\n</blockquote>`);
      continue;
    }
    if (isTableStart(lines, i)) {
      const header = splitTableRow(lines[i]);
      const align = alignmentsFor(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')
        && !FENCE_RE.test(lines[i]) && !HEADING_RE.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const cell = (tag, content, index) => {
        const alignment = align[index];
        const style = alignment ? ` style="text-align:${alignment}"` : '';
        return `<${tag}${style}>${renderInline(content, ctx, rewriteUrl)}</${tag}>`;
      };
      const head = header.map((c, index) => cell('th', c, index)).join('');
      const body = rows.map((row) => {
        const padded = [...row];
        while (padded.length < header.length) padded.push('');
        return `<tr>${padded.slice(0, header.length).map((c, index) => cell('td', c, index)).join('')}</tr>`;
      }).join('\n');
      out.push(`<div class="table-wrap"><table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table></div>`);
      continue;
    }
    if (LIST_RE.test(line)) {
      const rendered = renderList(lines, i, ctx, rewriteUrl);
      out.push(rendered.html);
      i = rendered.next;
      continue;
    }
    // Paragraph.
    const para = [];
    while (i < lines.length && lines[i].trim() !== '') {
      if (para.length > 0 && isBlockStart(lines, i)) break;
      const setext = /^(=+|-+)\s*$/.exec(lines[i]);
      if (setext && para.length > 0) {
        const level = setext[1][0] === '=' ? 1 : 2;
        const raw = para.join(' ');
        const baseSlug = slugify(plainFromInline(raw)) || 'section';
        const count = ctx.slugs.get(baseSlug) || 0;
        ctx.slugs.set(baseSlug, count + 1);
        const id = count === 0 ? baseSlug : `${baseSlug}-${count}`;
        ctx.headings.push({ level, id, text: plainFromInline(raw) });
        if (level === 1 && ctx.title === null) ctx.title = plainFromInline(raw);
        out.push(`<h${level} id="${escapeAttr(id)}">${renderInline(raw, ctx, rewriteUrl)}</h${level}>`);
        i += 1;
        para.length = 0;
        break;
      }
      para.push(lines[i]);
      i += 1;
    }
    if (para.length > 0) {
      out.push(`<p>${renderInline(para.join('\n'), ctx, rewriteUrl)}</p>`);
    }
  }
  return out.join('\n');
}

export function renderMarkdown(source, { rewriteUrl = (url) => url } = {}) {
  const body = stripFrontMatter(source);
  const ctx = {
    title: null,
    headings: [],
    links: [],
    slugs: new Map(),
  };
  const html = renderBlocks(body.split('\n'), ctx, rewriteUrl);
  return {
    html,
    title: ctx.title,
    headings: ctx.headings,
    links: ctx.links,
  };
}

export function extractMarkdownLinkTargets(source) {
  const targets = [];
  const text = stripFrontMatter(source);
  const lines = text.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const fence = FENCE_RE.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1][0];
        fenceLen = fence[1].length;
      } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen
        && fence[2].trim() === '') {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
    let match = re.exec(line);
    while (match) {
      targets.push(match[1]);
      match = re.exec(line);
    }
  }
  return targets;
}
