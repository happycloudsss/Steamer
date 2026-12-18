/** 有向图环检测（R-ARCH-01 与 refresh 共用） */
export function findCycles(g: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const color = new Map<string, number>();
  const stack: string[] = [];
  const dfs = (n: string) => {
    color.set(n, 1);
    stack.push(n);
    for (const nb of g.get(n) ?? []) {
      if (color.get(nb) === 1) {
        const c = [...stack.slice(stack.indexOf(nb)), nb];
        cycles.push(c);
      } else if (!color.get(nb)) {
        dfs(nb);
      }
    }
    stack.pop();
    color.set(n, 2);
  };
  for (const n of g.keys()) if (!color.get(n)) dfs(n);
  return cycles;
}
