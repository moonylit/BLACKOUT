// Small builders for Atlassian Document Format nodes: Jira ticket bodies and proposal checks are
// built with them, and tests use them to write pages and incidents.

export interface Node {
  type: string;
  text?: string;
  /** Required on the root `doc` node; Jira rejects a document without it. */
  version?: number;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: Node[];
}

export const doc = (...content: Node[]): Node => ({ type: 'doc', version: 1, content });
export const text = (value: string): Node => ({ type: 'text', text: value });
export const code = (value: string): Node => ({ type: 'text', text: value, marks: [{ type: 'code' }] });
export const link = (value: string, href: string): Node => ({
  type: 'text',
  text: value,
  marks: [{ type: 'link', attrs: { href } }],
});
export const strike = (value: string): Node => ({ type: 'text', text: value, marks: [{ type: 'strike' }] });
export const p = (...parts: (string | Node)[]): Node => ({
  type: 'paragraph',
  content: parts.map((x) => (typeof x === 'string' ? text(x) : x)),
});
export const h = (level: number, value: string): Node => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});
export const li = (...content: (string | Node)[]): Node => ({
  type: 'listItem',
  content: content.map((x) => (typeof x === 'string' ? p(x) : x)),
});
export const ol = (...items: Node[]): Node => ({ type: 'orderedList', attrs: { order: 1 }, content: items });
export const ul = (...items: Node[]): Node => ({ type: 'bulletList', content: items });
export const codeBlock = (value: string, language?: string): Node => ({
  type: 'codeBlock',
  ...(language ? { attrs: { language } } : {}),
  content: [text(value)],
});
export const panel = (panelType: string, ...content: Node[]): Node => ({
  type: 'panel',
  attrs: { panelType },
  content,
});
export const quote = (...content: Node[]): Node => ({ type: 'blockquote', content });
export const expand = (title: string, ...content: Node[]): Node => ({
  type: 'expand',
  attrs: { title },
  content,
});
export const table = (...rows: string[][]): Node => ({
  type: 'table',
  content: rows.map((cells) => ({
    type: 'tableRow',
    content: cells.map((c) => ({ type: 'tableCell', content: [p(c)] })),
  })),
});
export const status = (value: string): Node => ({ type: 'status', attrs: { text: value, color: 'red' } });
export const include = (): Node => ({
  type: 'extension',
  attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'include' },
});
