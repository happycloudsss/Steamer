// 会写入/修改项目文件的意图：发起前须经确认对话框
export const WRITE_INTENTS = [
  'gen-impl',
  'replay-entity',
  'gen-preview',
  'revise-detail',
  'lint-fix',
  'gen-pseudo',
  'gen-ddl',
] as const;

export function isWriteIntent(intent: string): boolean {
  return (WRITE_INTENTS as readonly string[]).includes(intent);
}
