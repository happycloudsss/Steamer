import { createDiscreteApi } from 'naive-ui';

const { message, dialog } = createDiscreteApi(['message', 'dialog']);

/** 统一确认对话框：返回用户是否点击确认（取消/关闭/遮罩均视为否） */
export function confirmDialog(opts: {
  title: string;
  content: string;
  positiveText?: string;
  negativeText?: string;
}): Promise<boolean> {
  return new Promise(resolve => {
    let settled = false;
    const done = (v: boolean) => {
      if (settled) return;
      settled = true;
      resolve(v);
    };
    dialog.warning({
      title: opts.title,
      content: opts.content,
      positiveText: opts.positiveText ?? '确认',
      negativeText: opts.negativeText ?? '取消',
      onPositiveClick: () => done(true),
      onNegativeClick: () => done(false),
      onClose: () => done(false),
    });
  });
}

export { message, dialog };
