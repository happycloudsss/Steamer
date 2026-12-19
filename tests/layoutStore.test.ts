import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  relationsLayoutPath, emptyRelationsLayout,
  readRelationsLayout, writeRelationsLayout, clearRelationsLayout,
} from '@steamer/node';

const root = resolve(__dirname, `../.tmp/layout-${Date.now()}`);

beforeAll(() => {
  mkdirSync(resolve(root, '.steamer'), { recursive: true });
});

afterAll(() => {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('关系图布局独立存储（layoutStore）', () => {
  test('文件不存在时返回空布局', () => {
    const layout = readRelationsLayout(root);
    expect(layout).toEqual(emptyRelationsLayout());
    expect(layout.nodes).toEqual({});
    expect(layout.edges).toEqual({});
  });

  test('写入并读取节点布局', () => {
    const saved = writeRelationsLayout(root, {
      nodes: { Lot: { x: 120, y: 80 }, WorkOrder: { x: 120, y: 280 } },
    });
    expect(saved.nodes.Lot).toEqual({ x: 120, y: 80 });
    expect(existsSync(relationsLayoutPath(root))).toBe(true);

    const raw = JSON.parse(readFileSync(relationsLayoutPath(root), 'utf8'));
    expect(raw.version).toBe(1);
    expect(raw.scope).toBe('relations');

    const loaded = readRelationsLayout(root);
    expect(loaded.nodes.WorkOrder).toEqual({ x: 120, y: 280 });
  });

  test('增量合并：只提交当前筛选子集不覆盖其他节点', () => {
    writeRelationsLayout(root, { nodes: { Lot: { x: 200, y: 90 } } });
    const loaded = readRelationsLayout(root);
    expect(loaded.nodes.Lot).toEqual({ x: 200, y: 90 });
    expect(loaded.nodes.WorkOrder).toEqual({ x: 120, y: 280 });
  });

  test('过滤非法坐标、危险 key 与非法边数据', () => {
    const payload: any = {
      nodes: {
        Good: { x: 10, y: 20 },
        BadNaN: { x: Number.NaN, y: 1 },
        BadType: { x: '1', y: 2 },
        Huge: { x: 9e9, y: 0 },
        ['__proto__']: { x: 1, y: 1 },
      },
      edges: {
        'a|b|logical-fk|x': { labelOffset: 12 },
        'bad-vertices': { vertices: [{ x: 0, y: 0 }, { x: '1', y: 0 }] },
      },
    };
    const saved = writeRelationsLayout(root, payload);
    expect(saved.nodes.Good).toEqual({ x: 10, y: 20 });
    expect(saved.nodes.BadNaN).toBeUndefined();
    expect(saved.nodes.BadType).toBeUndefined();
    expect(saved.nodes.Huge).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(saved.nodes, '__proto__')).toBe(false);
    expect(({} as any).x).toBeUndefined();
    expect(saved.edges['a|b|logical-fk|x'].labelOffset).toBe(12);
    expect(saved.edges['bad-vertices']).toBeUndefined();
  });

  test('损坏或版本不匹配的文件返回空布局（触发前端回退自动计算）', () => {
    const p = relationsLayoutPath(root);
    writeFileSync(p, '{not-json', 'utf8');
    expect(readRelationsLayout(root).nodes).toEqual({});

    writeFileSync(p, JSON.stringify({ version: 2, scope: 'relations', nodes: { Lot: { x: 1, y: 1 } } }), 'utf8');
    expect(readRelationsLayout(root).nodes).toEqual({});

    writeFileSync(p, JSON.stringify({ version: 1, scope: 'other', nodes: { Lot: { x: 1, y: 1 } } }), 'utf8');
    expect(readRelationsLayout(root).nodes).toEqual({});
  });

  test('清空布局后回到空状态', () => {
    writeRelationsLayout(root, { nodes: { Lot: { x: 1, y: 2 } } });
    clearRelationsLayout(root);
    expect(existsSync(relationsLayoutPath(root))).toBe(false);
    expect(readRelationsLayout(root).nodes).toEqual({});
  });
});
