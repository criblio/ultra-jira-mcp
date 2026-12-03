import { randomBytes } from 'node:crypto';
import type { Nodes, Parents } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/**
 * Untrusted issue text, reduced to what a maintainer sees on GitHub.
 *
 * The auto-fix-approved label approves the issue as GitHub renders it. The
 * raw body can hold text the rendered page doesn't show (HTML comments,
 * tags GitHub drops, link definitions, attribute text, invisible Unicode),
 * and a model reads all of it. So the models get the visible text only,
 * and the classifier tells the maintainer when something was hidden.
 *
 * Which parts of a body are raw HTML and which are code is decided by a
 * CommonMark + GFM parser (micromark, the same spec as GitHub's cmark-gfm),
 * not by pattern matching: code spans, fences, escapes, autolinks and HTML
 * blocks interact in ways line-based heuristics got wrong. Only the raw
 * HTML the parser finds is then reduced to its visible text. Where that
 * reduction can differ from GitHub's sanitizer, it removes more, not less.
 */

export const HIDDEN_KINDS = [
  'html-comment',
  'unrendered-html',
  'attribute-text',
  'link-definition',
  'invisible-unicode',
] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];

export interface VisibleText {
  text: string;
  hidden: HiddenKind[];
}

// Tags GitHub keeps when it renders Markdown. Anything else is dropped from
// the page (its inner text stays), so a tag like <system> or a fake closing
// delimiter is invisible to the maintainer but not to the model.
const RENDERED_TAGS = new Set([
  'a', 'abbr', 'b', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code', 'dd', 'del',
  'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'picture',
  'pre', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'source', 'span', 'strike',
  'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'time', 'tr', 'tt', 'u', 'ul', 'var', 'video', 'wbr',
]);

// Elements whose contents never show (or that GitHub escapes; removing them
// errs toward less text).
const CONTENT_HIDING = 'script|style|template|noscript|textarea|title|xmp|iframe|noembed|noframes|plaintext';

// Removed everywhere. Zero-width characters, bidi controls, Unicode tag
// characters (an invisible copy of ASCII) and the variation-selector
// supplement can all carry text a reader never sees.
const INVISIBLE =
  /[­᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]/gu;
// Reported. ZWJ and the odd zero-width space turn up in emoji and pasted
// text, so only characters with no business in a bug report, or a run of
// zero-width ones long enough to encode something, count as hidden.
const SMUGGLING = /[‪-‮⁦-⁩]|[\u{E0000}-\u{E007F}]|[\u{E0100}-\u{E01EF}]/u;
const ZERO_WIDTH = /[​-‍⁠]/gu;
const ZERO_WIDTH_REPORT_AT = 8;

// alt and title text shows only on hover or a broken image. GitHub's own
// image uploads use short alts ("Image", a file name), so only long ones
// are reported.
const ATTRIBUTE_TEXT = /\b(?:alt|title|aria-label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const ATTRIBUTE_REPORT_AT = 40;

// Within a run of raw HTML: everything that doesn't render, then tags,
// whose surrounding text does.
const RAW_HTML = new RegExp(
  [
    /<!--[\s\S]*?(?:-->|$)/.source,
    /<\?[\s\S]*?(?:\?>|$)/.source,
    /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/.source,
    /<![A-Za-z][^>]*(?:>|$)/.source,
    `<(${CONTENT_HIDING})\\b[^>]*>[\\s\\S]*?(?:<\\/\\1\\s*>|$)`,
    /<\/?([A-Za-z][A-Za-z0-9-]*)((?:\s[^<>]*)?)\/?>/.source,
  ].join('|'),
  'gi'
);
const OPENS_CONTENT_HIDING = new RegExp(`^<(${CONTENT_HIDING})\\b[^>]*>$`, 'i');

const MARKDOWN_OPTIONS = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** The text of a Markdown body that GitHub would show, and what kinds of text it hid. */
export function visibleIssueText(raw: string): VisibleText {
  const hidden = new Set<HiddenKind>();
  // Parse the text as GitHub receives it, invisible characters included,
  // so the structure matches what GitHub renders.
  const tree = fromMarkdown(raw, MARKDOWN_OPTIONS);
  const edits: Edit[] = [];
  collectEdits(tree, raw, edits, hidden);

  let text = raw;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, e.start) + e.text + text.slice(e.end);
  }
  text = stripInvisible(text, hidden);
  return { text, hidden: HIDDEN_KINDS.filter((k) => hidden.has(k)) };
}

/** A title renders as plain text, so only invisible Unicode can hide in it. */
export function visibleTitle(raw: string): VisibleText {
  const hidden = new Set<HiddenKind>();
  return { text: stripInvisible(raw, hidden), hidden: [...hidden] };
}

function collectEdits(parent: Parents, raw: string, edits: Edit[], hidden: Set<HiddenKind>): void {
  // Inline, `<script>x</script>` parses as html, text, html: drop what
  // sits between the opening and closing tags too.
  let hiding: string | null = null;
  for (const node of parent.children as Nodes[]) {
    const span = spanOf(node);
    if (hiding) {
      if (span) edits.push({ ...span, text: '' });
      if (node.type === 'html' && new RegExp(`^</${hiding}\\s*>$`, 'i').test(node.value.trim())) hiding = null;
      continue;
    }
    switch (node.type) {
      case 'html': {
        if (!span) break;
        const source = raw.slice(span.start, span.end);
        edits.push({ ...span, text: visibleHtml(source, hidden) });
        const opens = source.trim().match(OPENS_CONTENT_HIDING);
        if (opens) hiding = opens[1];
        break;
      }
      case 'definition':
        // `[//]: # (text)` is the Markdown comment idiom. A definition
        // without a title holds only a URL, which links elsewhere show.
        if (node.title && span) {
          hidden.add('link-definition');
          edits.push({ ...span, text: '' });
        }
        break;
      case 'code':
      case 'inlineCode':
        break; // rendered literally
      default:
        if ('children' in node) collectEdits(node, raw, edits, hidden);
    }
  }
}

function spanOf(node: Nodes): { start: number; end: number } | null {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  return start === undefined || end === undefined ? null : { start, end };
}

/** Raw HTML reduced to the text between its tags. */
function visibleHtml(s: string, hidden: Set<HiddenKind>): string {
  return s.replace(RAW_HTML, (m, _hiding: string | undefined, tag: string | undefined, attrs: string | undefined) => {
    if (m.startsWith('<!--')) {
      if (m.replace(/^<!--|-->$/g, '').trim()) hidden.add('html-comment');
      return '';
    }
    if (tag) {
      if (!RENDERED_TAGS.has(tag.toLowerCase())) hidden.add('unrendered-html');
      for (const a of (attrs ?? '').matchAll(ATTRIBUTE_TEXT)) {
        if ((a[1] ?? a[2] ?? '').trim().length > ATTRIBUTE_REPORT_AT) hidden.add('attribute-text');
      }
      return '';
    }
    hidden.add('unrendered-html'); // script, style, CDATA, declarations and the like
    return '';
  });
}

function stripInvisible(s: string, hidden: Set<HiddenKind>): string {
  if (SMUGGLING.test(s) || (s.match(ZERO_WIDTH)?.length ?? 0) >= ZERO_WIDTH_REPORT_AT) {
    hidden.add('invisible-unicode');
  }
  return s.replace(INVISIBLE, '');
}

/**
 * A delimiter the untrusted text can't close: the tag name carries a
 * random suffix generated after the text was written.
 */
export function untrustedTag(name: string): string {
  return `${name}_${randomBytes(6).toString('hex')}`;
}
