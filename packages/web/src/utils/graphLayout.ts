import ELK from 'elkjs/lib/elk.bundled.js';

export interface LayoutNode { id: string; width?: number; height?: number; [k: string]: any }
export interface LayoutEdge { id: string; source: string; target: string; [k: string]: any }

/** elkjs 自动布局；失败时退化为网格布局 */
export async function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  opts: { direction?: 'RIGHT' | 'DOWN'; spacing?: number; layerSpacing?: number; algorithm?: 'layered' | 'stress'; edgeLength?: number } = {},
): Promise<Record<string, { x: number; y: number }>> {
  try {
    const elk = new (ELK as any)();
    const algorithm = opts.algorithm ?? 'layered';
    const layoutOptions: Record<string, string> =
      algorithm === 'stress'
        ? {
            'elk.algorithm': 'stress',
            'elk.stress.desiredEdgeLength': String(opts.edgeLength ?? 240),
            'elk.spacing.nodeNode': String(opts.spacing ?? 90),
            'elk.padding': '[top=40,left=40,bottom=40,right=40]',
          }
        : {
            'elk.algorithm': 'layered',
            'elk.direction': opts.direction ?? 'RIGHT',
            'elk.spacing.nodeNode': String(opts.spacing ?? 46),
            'elk.layered.spacing.nodeNodeBetweenLayers': String(opts.layerSpacing ?? opts.spacing ?? 70),
            'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
            'elk.padding': '[top=24,left=24,bottom=24,right=24]',
          };
    const graph = {
      id: 'root',
      layoutOptions,
      children: nodes.map(n => ({ id: n.id, width: n.width ?? 160, height: n.height ?? 56 })),
      edges: edges.map(e => ({ id: e.id, sources: [e.source], targets: [e.target] })),
    };
    const res = await elk.layout(graph);
    const pos: Record<string, { x: number; y: number }> = {};
    for (const c of res.children ?? []) {
      pos[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
    }
    return pos;
  } catch {
    const pos: Record<string, { x: number; y: number }> = {};
    nodes.forEach((n, i) => {
      pos[n.id] = { x: (i % 3) * 220, y: Math.floor(i / 3) * 120 };
    });
    return pos;
  }
}
