// 轻量安全 Markdown → HTML（只读展示；先转义 HTML，再解析常见语法）
// 链接仅放行 http/https/mailto 与相对路径，拒绝 javascript:/data:/file: 等危险 scheme。

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  // 去掉空白/控制字符后再判断 scheme，防止 `java\nscript:` 之类绕过
  const probe = u.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!probe) return null;
  if (probe.startsWith('//')) return null; // 协议相对 URL 视作外链，拒绝
  const m = probe.match(/^([a-z][a-z0-9+.-]*):/i);
  if (m && !/^(https?|mailto)$/i.test(m[1])) return null;
  return u;
}

function inline(escaped: string): string {
  const codeSpans: string[] = [];
  let s = escaped.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+(?:\s+[^)]*)?)\)/g, (_m, text: string, rawUrl: string) => {
    // 允许 `url "title"` 写法：只取第一个 token 作为 URL
    const url = rawUrl.trim().split(/\s+/)[0] ?? '';
    const safe = safeUrl(url);
    if (!safe) return text;
    // escaped 文本里的引号已转义为实体，可直接作为属性值
    const href = safe;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  });
  s = s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)] ?? '');
  return s;
}

function isListLine(line: string): boolean {
  return /^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line);
}

function isBlockStart(line: string): boolean {
  const t = line.trim();
  return /^#{1,6}\s+/.test(t) || t.startsWith('```') || isListLine(line) || /^\s*---+\s*$/.test(line) || t.startsWith('|');
}

function renderTable(lines: string[], start: number): { html: string; next: number } | null {
  const first = lines[start];
  if (!first.trim().startsWith('|') || start + 1 >= lines.length) return null;
  if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(lines[start + 1])) return null;
  const splitRow = (row: string): string[] => {
    const cells = row.split('|').map(x => x.trim());
    if (cells.length && cells[0] === '') cells.shift();
    if (cells.length && cells[cells.length - 1] === '') cells.pop();
    return cells;
  };
  const header = splitRow(first);
  let i = start + 2;
  const rows: string[][] = [];
  while (i < lines.length && lines[i].trim().startsWith('|')) {
    rows.push(splitRow(lines[i]));
    i++;
  }
  const html = '<table class="md-table"><thead><tr>' +
    header.map(h => `<th>${inline(esc(h))}</th>`).join('') +
    '</tr></thead><tbody>' +
    rows.map(r => '<tr>' + r.map(c => `<td>${inline(esc(c))}</td>`).join('') + '</tr>').join('') +
    '</tbody></table>';
  return { html, next: i };
}

export function renderMarkdown(md: string): string {
  let text = String(md ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  // 去掉可能存在的 frontmatter
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    if (end > 0) {
      const after = text.indexOf('\n', end + 4);
      text = after >= 0 ? text.slice(after + 1) : '';
    }
  }
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(`<pre class="md-code" data-lang="${esc(lang)}"><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const lv = h[1].length;
      out.push(`<h${lv}>${inline(esc(h[2]))}</h${lv}>`);
      i++;
      continue;
    }
    if (line.trim().startsWith('|')) {
      const tbl = renderTable(lines, i);
      if (tbl) {
        out.push(tbl.html);
        i = tbl.next;
        continue;
      }
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${inline(esc(lines[i].replace(/^\s*[-*+]\s+/, '')))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(`<li>${inline(esc(lines[i].replace(/^\s*\d+[.)]\s+/, '')))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    if (/^\s*---+?\s*$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const buf: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      buf.push(lines[i]);
      i++;
    }
    out.push(`<p>${buf.map(l => inline(esc(l))).join('<br>')}</p>`);
  }
  return out.join('\n');
}
