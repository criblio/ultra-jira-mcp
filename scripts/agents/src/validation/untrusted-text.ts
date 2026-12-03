import { randomBytes } from 'node:crypto';

/**
 * Untrusted issue text, reduced to what a maintainer sees on GitHub.
 *
 * The auto-fix-approved label approves the issue as GitHub renders it. The
 * raw body can hold text the rendered page doesn't show (HTML comments,
 * tags GitHub drops, link definitions, attribute text, invisible Unicode),
 * and a model reads all of it. So the models get the visible text only,
 * and the classifier tells the maintainer when something was hidden.
 *
 * This approximates GitHub's renderer rather than reimplementing it, and
 * where the two can disagree it errs toward removing text: a maintainer
 * losing a visible snippet costs less than a model reading a hidden one.
 * Fenced code renders literally, so only invisible Unicode is removed there.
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

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// HTML blocks: a comment runs to `-->`, any other tag at the start of a
// line runs to a blank line. Inside one, a ``` line is not a fence, so a
// comment can hide text that looks fenced.
const COMMENT_BLOCK = /^ {0,3}<!--/;
const HTML_BLOCK = /^ {0,3}<\/?[A-Za-z]/;

// One left-to-right pass, so that whichever construct starts first wins, as
// in Markdown: a comment that contains a code span hides it, and a code
// span that contains a tag shows it.
const INLINE = new RegExp(
  [
    /<!--[\s\S]*?(?:-->|$)/.source,
    /<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/.source,
    // Group 2 is this span's opening run of backticks (group 1 is the
    // script tag name above), so \2 closes it with the same run.
    '(`+)[\\s\\S]*?[^`]\\2(?!`)',
    /<\/?([A-Za-z][A-Za-z0-9_:.-]*)((?:\s[^<>]*)?)\/?>/.source,
  ].join('|'),
  'gi'
);
// A link reference definition never renders. With a title it is the
// Markdown comment idiom, `[//]: # (text)`.
const LINK_DEFINITION =
  /^ {0,3}\[[^\]\n]+\]:[ \t]*\S+[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\))[ \t]*$/gm;

/** The text of a Markdown body that GitHub would show, and what kinds of text it hid. */
export function visibleIssueText(raw: string): VisibleText {
  const hidden = new Set<HiddenKind>();
  const lines = stripInvisible(raw, hidden).split('\n');
  const out: string[] = [];
  let prose: string[] = [];
  const flushProse = () => {
    if (prose.length) out.push(visibleMarkup(prose.join('\n'), hidden));
    prose = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (COMMENT_BLOCK.test(line)) {
      for (; i < lines.length; i++) {
        prose.push(lines[i]);
        if (lines[i].includes('-->')) break;
      }
      continue;
    }
    if (HTML_BLOCK.test(line)) {
      for (; i < lines.length && lines[i].trim() !== ''; i++) prose.push(lines[i]);
      i--;
      continue;
    }
    const open = line.match(FENCE);
    if (!open) {
      prose.push(line);
      continue;
    }
    flushProse();
    // A fence closes on a line of the same character, at least as long, or
    // at the end of the text.
    const marker = open[1];
    const block = [line];
    for (i++; i < lines.length; i++) {
      block.push(lines[i]);
      const close = lines[i].match(FENCE);
      if (close && close[1][0] === marker[0] && close[1].length >= marker.length && lines[i].trim() === close[1]) {
        break;
      }
    }
    out.push(block.join('\n'));
  }
  flushProse();
  return { text: out.join('\n'), hidden: HIDDEN_KINDS.filter((k) => hidden.has(k)) };
}

/** A title renders as plain text, so only invisible Unicode can hide in it. */
export function visibleTitle(raw: string): VisibleText {
  const hidden = new Set<HiddenKind>();
  return { text: stripInvisible(raw, hidden), hidden: [...hidden] };
}

function stripInvisible(s: string, hidden: Set<HiddenKind>): string {
  if (SMUGGLING.test(s) || (s.match(ZERO_WIDTH)?.length ?? 0) >= ZERO_WIDTH_REPORT_AT) {
    hidden.add('invisible-unicode');
  }
  return s.replace(INVISIBLE, '');
}

function visibleMarkup(s: string, hidden: Set<HiddenKind>): string {
  const withoutDefinitions = s.replace(LINK_DEFINITION, () => {
    hidden.add('link-definition');
    return '';
  });
  return withoutDefinitions.replace(
    INLINE,
    (m, _script: string, ticks: string, tag: string, attrs: string) => {
      if (m.startsWith('<!--')) {
        if (m.replace(/^<!--|-->$/g, '').trim()) hidden.add('html-comment');
        return '';
      }
      if (ticks) return m; // a code span shows its content literally
      if (tag) {
        if (!RENDERED_TAGS.has(tag.toLowerCase())) hidden.add('unrendered-html');
        for (const a of (attrs ?? '').matchAll(ATTRIBUTE_TEXT)) {
          if ((a[1] ?? a[2] ?? '').trim().length > ATTRIBUTE_REPORT_AT) hidden.add('attribute-text');
        }
        return ''; // the text between tags stays, since GitHub shows it
      }
      hidden.add('unrendered-html'); // script, style and the like, contents too
      return '';
    }
  );
}

/**
 * A delimiter the untrusted text can't close: the tag name carries a
 * random suffix generated after the text was written.
 */
export function untrustedTag(name: string): string {
  return `${name}_${randomBytes(6).toString('hex')}`;
}
