import { marked } from 'marked';

/** Render authored Markdown without executing HTML, scripts, images or unsafe URLs. */
export function safeMarkdown(source: string): string {
  const html = marked.parse(source, { async: false, gfm: true }) as string;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const allowed = new Set(['P','BR','HR','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','PRE','CODE',
    'STRONG','EM','DEL','TABLE','THEAD','TBODY','TR','TH','TD','A']);
  for (const el of Array.from(doc.body.querySelectorAll('*')).reverse()) {
    if (!allowed.has(el.tagName)) {
      if (['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH'].includes(el.tagName)) el.remove();
      else el.replaceWith(...Array.from(el.childNodes));
      continue;
    }
    const href = el.getAttribute('href');
    for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
    if (el.tagName === 'A' && href?.toLowerCase().startsWith('https://')) {
      el.setAttribute('href', href);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  }
  return doc.body.innerHTML;
}
