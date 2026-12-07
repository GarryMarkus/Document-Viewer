const DANGEROUS_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'form',
  'noscript',
]);

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster']);

/**
 * Escapes plain text before interpolating into HTML strings.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates that a CSS color value is a safe hex color string.
 */
export function sanitizeHexColor(value: string | null | undefined, fallback = '#FFFFFF'): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : fallback;
}

function isUnsafeUrl(raw: string): boolean {
  const normalized = raw.replace(/[\s\u0000-\u001F]+/g, '').toLowerCase();
  return (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:text/html')
  );
}

/**
 * Strips scripts, active embed elements, inline event handlers, and unsafe URI
 * schemes from a parsed DOM subtree in-place.
 */
export function sanitizeDomSubtree(root: ParentNode): void {
  const toRemove: Element[] = [];
  const allElements = root.querySelectorAll('*');

  for (const el of allElements) {
    const tag = el.tagName.toLowerCase();
    if (DANGEROUS_TAGS.has(tag)) {
      toRemove.push(el);
      continue;
    }
    if (tag === 'meta' && el.hasAttribute('http-equiv')) {
      toRemove.push(el);
      continue;
    }
    if (tag === 'link') {
      const rel = (el.getAttribute('rel') || '').toLowerCase();
      const href = el.getAttribute('href') || '';
      if (rel !== 'stylesheet' || isUnsafeUrl(href)) {
        toRemove.push(el);
        continue;
      }
    }

    const attrNames = el.getAttributeNames();
    for (const attr of attrNames) {
      const lower = attr.toLowerCase();
      if (lower.startsWith('on')) {
        el.removeAttribute(attr);
        continue;
      }
      if (URL_ATTRS.has(lower)) {
        const val = el.getAttribute(attr) || '';
        if (isUnsafeUrl(val)) {
          el.removeAttribute(attr);
        }
      }
    }
  }

  for (const el of toRemove) {
    el.remove();
  }
}

/**
 * Sanitizes an HTML string by parsing it into a disconnected DOM and stripping
 * unsafe elements, event handlers, and active URI schemes.
 */
export function sanitizeHtmlString(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  sanitizeDomSubtree(doc);
  const headStyles = Array.from(doc.head?.querySelectorAll('style, link[rel="stylesheet"]') || [])
    .map((el) => el.outerHTML)
    .join('\n');
  const bodyHtml = doc.body?.innerHTML || '';
  return headStyles ? `${headStyles}\n${bodyHtml}` : bodyHtml;
}
