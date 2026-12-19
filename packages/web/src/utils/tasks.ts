/**
 * 判断任务是否真的续聊（--resume）。
 * 后端历史字段 isNewSession 对 chat 恒为 false，因此需要结合日志/显式字段判断，
 * 避免把没有 --resume 的新 chat 任务显示成“续聊”。
 */
export function isResumedTask(task: any, logs?: string[]): boolean {
  if (!task) return false;
  if (task.resumed === true || task.resumeId) return true;
  const lines = Array.isArray(logs) ? logs : (Array.isArray(task.logs) ? task.logs : []);
  if (lines.some((l: any) => String(l ?? '').includes('续聊会话'))) return true;
  if (task.isNewSession === true) return false;
  if (task.isNewSession === false) {
    // 非 chat 任务若显式标记 false，说明确实续聊；chat 的 false 是历史默认值，不可信
    return task.intent !== 'chat';
  }
  return false;
}
