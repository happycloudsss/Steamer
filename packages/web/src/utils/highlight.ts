let highlighterPromise: Promise<any> | null = null;

async function getHighlighter() {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const { createHighlighter } = await import('shiki');
      return createHighlighter({
        themes: ['github-light'],
        langs: ['markdown', 'yaml', 'json', 'python', 'typescript', 'javascript', 'vue'],
      });
    })();
  }
  return highlighterPromise;
}

export async function highlightCode(code: string, lang = 'markdown'): Promise<string> {
  try {
    const h = await getHighlighter();
    const safeLang = ['markdown', 'yaml', 'json', 'python', 'typescript', 'javascript', 'vue'].includes(lang) ? lang : 'markdown';
    return h.codeToHtml(code, { lang: safeLang, theme: 'github-light' });
  } catch {
    const esc = code.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return `<pre>${esc}</pre>`;
  }
}
