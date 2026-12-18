export interface DiffResult {
  path: string;
  oldContent: string;
  newContent: string;
  diff: string;
  additions: number;
  deletions: number;
}

type Op = { t: ' ' | '-' | '+'; line: string; oldNo: number; newNo: number };

function splitLines(s: string): string[] {
  const n = s.replace(/\r\n/g, '\n');
  if (n === '') return [];
  return n.replace(/\n$/, '').split('\n');
}

function lcsOps(a: string[], b: string[]): Op[] {
  const n = a.length, m = b.length;
  // 对超大文件退化为整块替换，避免 O(n*m) 内存爆炸
  if (n * m > 4_000_000) {
    const ops: Op[] = [];
    a.forEach((line, i) => ops.push({ t: '-', line, oldNo: i + 1, newNo: 0 }));
    b.forEach((line, j) => ops.push({ t: '+', line, oldNo: 0, newNo: j + 1 }));
    return ops;
  }
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: ' ', line: a[i], oldNo: i + 1, newNo: j + 1 });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ t: '-', line: a[i], oldNo: i + 1, newNo: 0 });
      i++;
    } else {
      ops.push({ t: '+', line: b[j], oldNo: 0, newNo: j + 1 });
      j++;
    }
  }
  while (i < n) { ops.push({ t: '-', line: a[i], oldNo: i + 1, newNo: 0 }); i++; }
  while (j < m) { ops.push({ t: '+', line: b[j], oldNo: 0, newNo: j + 1 }); j++; }
  return ops;
}

export function unifiedDiff(oldText: string, newText: string, oldLabel: string, newLabel: string, context = 3): string {
  if (oldText === newText) return '';
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ops = lcsOps(a, b);
  const changed = ops.map((o, idx) => (o.t !== ' ' ? idx : -1)).filter(x => x >= 0);
  if (!changed.length) return '';
  // 分组为 hunk
  const hunks: { start: number; end: number }[] = [];
  let hs = Math.max(0, changed[0] - context);
  let he = Math.min(ops.length - 1, changed[0] + context);
  for (const idx of changed.slice(1)) {
    if (idx - context <= he + 1) {
      he = Math.min(ops.length - 1, idx + context);
    } else {
      hunks.push({ start: hs, end: he });
      hs = Math.max(0, idx - context);
      he = Math.min(ops.length - 1, idx + context);
    }
  }
  hunks.push({ start: hs, end: he });

  const out: string[] = [`--- ${oldLabel}`, `+++ ${newLabel}`];
  for (const h of hunks) {
    const slice = ops.slice(h.start, h.end + 1);
    const oldStartOp = slice.find(o => o.oldNo > 0);
    const newStartOp = slice.find(o => o.newNo > 0);
    const oldCount = slice.filter(o => o.t !== '+').length;
    const newCount = slice.filter(o => o.t !== '-').length;
    const oldStart = oldStartOp?.oldNo ?? Math.max(1, (slice[0].oldNo || 1));
    const newStart = newStartOp?.newNo ?? Math.max(1, (slice[0].newNo || 1));
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const o of slice) out.push(`${o.t}${o.line}`);
  }
  return out.join('\n') + '\n';
}

export function diffStats(diff: string): { additions: number; deletions: number } {
  let additions = 0, deletions = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---') || l.startsWith('@@')) continue;
    if (l.startsWith('+')) additions++;
    else if (l.startsWith('-')) deletions++;
  }
  return { additions, deletions };
}
