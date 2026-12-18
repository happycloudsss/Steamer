// 轻量 YAML 子集解析器（支持 frontmatter / 结构化块；不引第三方依赖）

export interface FrontmatterResult {
  data: Record<string, any>;
  body: string;
}

export function splitFrontmatter(raw: string): FrontmatterResult {
  const s = raw.replace(/^\uFEFF/, '');
  const m = s.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (!m) return { data: {}, body: s };
  return { data: parseYaml(m[1]) as Record<string, any>, body: s.slice(m[0].length) };
}

function stripComment(line: string): string {
  let inS = false, inD = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inD) inS = !inS;
    else if (ch === '"' && !inS) inD = !inD;
    else if (ch === '#' && !inS && !inD && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function parseScalar(text: string): any {
  const t = text.trim();
  if (t === '') return '';
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return [];
    return splitInline(inner).map(parseScalar);
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const out: Record<string, any> = {};
    for (const part of splitInline(t.slice(1, -1))) {
      const idx = part.indexOf(':');
      if (idx > 0) out[unq(part.slice(0, idx).trim())] = parseScalar(part.slice(idx + 1));
    }
    return out;
  }
  return t;
}

function unq(s: string): string {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

function splitInline(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '', inS = false, inD = false;
  for (const ch of s) {
    if (ch === "'" && !inD) inS = !inS;
    else if (ch === '"' && !inS) inD = !inD;
    if (!inS && !inD) {
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) {
        out.push(cur);
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

interface Line {
  indent: number;
  text: string;
}

export function parseYaml(src: string): any {
  const lines: Line[] = [];
  for (const rawLine of src.replace(/\r\n/g, '\n').split('\n')) {
    const line = stripComment(rawLine).replace(/\s+$/, '');
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)![0].length;
    lines.push({ indent, text: line.trim() });
  }
  let idx = 0;

  function parseBlock(minIndent: number): any {
    if (idx >= lines.length) return null;
    const first = lines[idx];
    if (first.indent < minIndent) return null;
    return first.text.startsWith('- ') || first.text === '-' ? parseList(first.indent) : parseMap(first.indent);
  }

  function parseList(indent: number): any[] {
    const arr: any[] = [];
    while (idx < lines.length) {
      const l = lines[idx];
      if (l.indent < indent || !(l.text.startsWith('- ') || l.text === '-')) break;
      if (l.indent > indent) break;
      const rest = l.text === '-' ? '' : l.text.slice(2).trim();
      const itemIndent = indent;
      idx++;
      if (rest === '') {
        arr.push(parseBlock(indent + 1));
      } else if (/^((?:"[^"]+")|(?:'[^']+')|[A-Za-z0-9_.\-]+)\s*:\s*/.test(rest) && !rest.startsWith('- ')) {
        // inline map item: - key: value，后随同项键缩进进同一对象
        const obj: Record<string, any> = {};
        const nextIndent = idx < lines.length && lines[idx].indent > itemIndent ? lines[idx].indent : itemIndent + 2;
        assignPair(obj, rest, nextIndent);
        while (idx < lines.length && lines[idx].indent > itemIndent) {
          const l2 = lines[idx];
          idx++;
          assignPair(obj, l2.text, l2.indent + 1);
        }
        arr.push(obj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseMap(indent: number): Record<string, any> {
    const obj: Record<string, any> = {};
    while (idx < lines.length) {
      const l = lines[idx];
      if (l.indent < indent) break;
      if (l.indent > indent) break;
      if (l.text.startsWith('- ')) break;
      idx++;
      assignPair(obj, l.text, indent + 1);
    }
    return obj;
  }

  function assignPair(obj: Record<string, any>, text: string, childIndent: number) {
    const m = text.match(/^((?:"[^"]+")|(?:'[^']+')|[^:]+?)\s*:\s*(.*)$/);
    if (!m) return;
    const key = unq(m[1].trim());
    const rest = m[2].trim();
    if (rest === '') {
      if (idx < lines.length && lines[idx].indent > childIndent - 1 && lines[idx].indent >= childIndent) {
        obj[key] = parseBlock(lines[idx].indent);
      } else if (idx < lines.length && lines[idx].indent === childIndent && lines[idx].text.startsWith('- ')) {
        obj[key] = parseBlock(childIndent);
      } else {
        obj[key] = null;
      }
    } else if (rest === '|' || rest === '>') {
      // 多行文本块
      const parts: string[] = [];
      const blockIndent = idx < lines.length ? lines[idx].indent : childIndent;
      while (idx < lines.length && lines[idx].indent >= blockIndent) {
        parts.push(lines[idx].text);
        idx++;
      }
      obj[key] = parts.join(rest === '|' ? '\n' : ' ');
    } else {
      obj[key] = parseScalar(rest);
    }
  }

  if (!lines.length) return {};
  return parseBlock(lines[0].indent);
}

/** 从正文中提取 ```yaml 代码块并解析 */
export function extractYamlBlocks(body: string): { lang: string; content: string }[] {
  const out: { lang: string; content: string }[] = [];
  const re = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out.push({ lang: m[1].toLowerCase(), content: m[2] });
  return out;
}
