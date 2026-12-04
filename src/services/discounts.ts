export interface ActivePromoConfig {
  enabled: boolean;
  code: string;
  percentOff: number;
  autoApply?: boolean;
  badge?: string;
  bannerMarkdown: string;
  footnoteMarkdown: string;
}

interface DiscountsManifest {
  activePromo?: ActivePromoConfig | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHref(rawHref: string): boolean {
  const lower = rawHref.trim().toLowerCase();
  return (
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    lower.startsWith('mailto:')
  );
}

/**
 * Renders a small, XSS-safe subset of Markdown (links, **bold**, `code`) to HTML.
 */
export function renderSafeInlineMarkdown(markdown: string): string {
  const linkRegex = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let result = '';
  let lastIndex = 0;

  const formatPlain = (segment: string): string => {
    let html = escapeHtml(segment);
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    return html;
  };

  for (const match of markdown.matchAll(linkRegex)) {
    const idx = match.index ?? 0;
    result += formatPlain(markdown.slice(lastIndex, idx));
    const label = match[1];
    const href = match[2];
    if (isSafeHref(href)) {
      const externalAttrs = href.trim().toLowerCase().startsWith('mailto:')
        ? ''
        : ' target="_blank" rel="noopener noreferrer"';
      result += `<a href="${escapeHtml(href)}"${externalAttrs}>${formatPlain(label)}</a>`;
    } else {
      result += formatPlain(match[0]);
    }
    lastIndex = idx + match[0].length;
  }

  result += formatPlain(markdown.slice(lastIndex));
  return result.replace(/\n/g, '<br />');
}

/**
 * Computes a discounted formatted price string from a localized price (e.g. "$7" -> "$3.50",
 * "€6,49" -> "€3,25", "CZK 165.00" -> "CZK 82.50") while preserving currency symbols & separators.
 */
export function computeDiscountedPriceDisplay(
  formattedPrice: string,
  percentOff: number
): string | null {
  if (!(percentOff > 0 && percentOff < 100)) return null;

  const numMatch = formattedPrice.match(/(\d[\d\s.,]*\d|\d)/);
  if (!numMatch || numMatch.index === undefined) return null;

  const rawNum = numMatch[0];
  const prefix = formattedPrice.slice(0, numMatch.index);
  const suffix = formattedPrice.slice(numMatch.index + rawNum.length);

  // Detect decimal separator (last comma or dot with 1-2 digits after it)
  let decimalSep = '.';
  let normalized = rawNum.replace(/\s+/g, '');
  const lastComma = normalized.lastIndexOf(',');
  const lastDot = normalized.lastIndexOf('.');

  if (lastComma > lastDot && normalized.length - lastComma - 1 <= 2) {
    decimalSep = ',';
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && normalized.length - lastDot - 1 <= 2) {
    decimalSep = '.';
    normalized = normalized.replace(/,/g, '');
  } else {
    normalized = normalized.replace(/[.,]/g, '');
  }

  const numericValue = Number.parseFloat(normalized);
  if (!Number.isFinite(numericValue) || numericValue <= 0) return null;

  const discounted = numericValue * (1 - percentOff / 100);
  const hasZeroDecimalsCurrency = !rawNum.includes('.') && !rawNum.includes(',') && numericValue >= 100;
  const formattedDiscounted = hasZeroDecimalsCurrency
    ? Math.round(discounted).toString()
    : discounted.toFixed(2).replace('.', decimalSep);

  return `${prefix}${formattedDiscounted}${suffix}`;
}

export async function loadActivePromo(): Promise<ActivePromoConfig | null> {
  try {
    const res = await fetch('/discounts.json', { cache: 'no-cache' });
    if (!res.ok) return null;
    const data = (await res.json()) as DiscountsManifest;
    const promo = data?.activePromo;
    if (
      !promo ||
      promo.enabled !== true ||
      typeof promo.code !== 'string' ||
      !promo.code.trim() ||
      typeof promo.percentOff !== 'number' ||
      !(promo.percentOff > 0 && promo.percentOff < 100)
    ) {
      return null;
    }
    return {
      ...promo,
      code: promo.code.trim().toUpperCase()
    };
  } catch {
    return null;
  }
}
