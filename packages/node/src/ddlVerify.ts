import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PG_DDL_PREFIX } from '@steamer/core';

export interface PgVerifyResult {
  skipped: boolean;
  ok: boolean;
  reason?: string;
  tables: string[];
  stdout: string;
  stderr: string;
  error?: string;
}

export interface PgVerifyOptions {
  /** 目标数据库连接串；默认读取环境变量 STEAMER_PG_URL */
  pgUrl?: string;
  /** psql 可执行文件；默认环境变量 STEAMER_PSQL 或 PATH 中的 psql */
  psql?: string;
  timeoutMs?: number;
}

/**
 * 可选真实 PostgreSQL 验证（P1）：
 * 在单个事务中执行 db/ddl/postgresql/*.sql，回查 information_schema.tables 后 ROLLBACK，不留残留对象。
 * 未配置 STEAMER_PG_URL 时返回 skipped（不影响离线流程与单测）。
 */
export function verifyPostgresDdl(
  root: string,
  relFiles: string[],
  opts: PgVerifyOptions = {},
): Promise<PgVerifyResult> {
  const pgUrl = opts.pgUrl ?? process.env.STEAMER_PG_URL;
  if (!pgUrl) {
    return Promise.resolve({
      skipped: true, ok: false, reason: '未配置 STEAMER_PG_URL，跳过真实 PostgreSQL 验证',
      tables: [], stdout: '', stderr: '',
    });
  }
  const files = relFiles
    .map(f => f.replace(/\\/g, '/'))
    .filter(f => f.startsWith(PG_DDL_PREFIX) && f.toLowerCase().endsWith('.sql'))
    .sort();
  if (!files.length) {
    return Promise.resolve({
      skipped: true, ok: false, reason: '未找到 db/ddl/postgresql/*.sql',
      tables: [], stdout: '', stderr: '',
    });
  }
  let script = 'BEGIN;\n';
  for (const rel of files) {
    script += `-- ${rel}\n${readFileSync(`${root}/${rel}`, 'utf8').replace(/\r\n/g, '\n').trim()}\n`;
  }
  script += "SELECT 'STEAMER_TABLE:' || table_schema || '.' || table_name FROM information_schema.tables "
    + "WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1;\nROLLBACK;\n";

  const psql = opts.psql ?? process.env.STEAMER_PSQL ?? 'psql';
  return new Promise(resolve => {
    const child = execFile(
      psql,
      ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-', pgUrl],
      { cwd: root, timeout: opts.timeoutMs ?? 30000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = String(stdout ?? '');
        const errOut = String(stderr ?? '');
        const tables = out.split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => l.startsWith('STEAMER_TABLE:'))
          .map(l => l.slice('STEAMER_TABLE:'.length))
          .sort();
        if (err) {
          resolve({
            skipped: false, ok: false, tables, stdout: out, stderr: errOut,
            error: (err as any).code === 'ENOENT' ? `找不到 psql 可执行文件: ${psql}` : (errOut.trim() || err.message),
          });
          return;
        }
        resolve({ skipped: false, ok: true, tables, stdout: out, stderr: errOut });
      },
    );
    child.stdin?.end(script);
  });
}
