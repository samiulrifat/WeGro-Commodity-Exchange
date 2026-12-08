import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { en } from '../src/i18n/en';

/**
 * The checks the sweeps run on every page, shared with the stories, which
 * run them on the dialogs and pages the sweeps cannot open by themselves.
 */

/** WCAG 2.1 AA: names, labels, contrast, landmarks, focusable controls. */
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/**
 * Waits for fades and slides under way to end (a button turning enabled
 * fades from half opacity), so colours are measured as they come to rest.
 * Endless ones, such as loading spinners, are not waited for.
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** axe's findings on the page as it stands, one line per element. */
export async function findings(page: Page): Promise<string[]> {
  await settled(page);
  const { violations } = await new AxeBuilder({ page })
    .withTags(RULES)
    .analyze();
  return violations.flatMap((v) =>
    v.nodes.map(
      (n) =>
        `${v.id} (${v.impact}): ${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1]?.trim() ?? v.help}`,
    ),
  );
}

/**
 * Controls smaller than 44 px either way. Not counted: links inside running
 * text, the skip link (shown on keyboard focus only), inputs drawn as the
 * cards around them, and links stretched over their whole card (::after).
 */
export async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const controls = document.querySelectorAll<HTMLElement>(
      'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=checkbox], [role=switch], [role=radio], [role=combobox]',
    );
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      if (el.matches('a[href="#main"]')) continue;
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline')
        continue;
      if (getComputedStyle(el, '::after').position === 'absolute') continue;
      if (r.width < 44 || r.height < 44) {
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '')
          .trim()
          .slice(0, 40);
        out.push(
          `target-size: ${el.tagName.toLowerCase()} "${name}" is ${Math.round(r.width)}×${Math.round(r.height)} px`,
        );
      }
    }
    return out;
  });
}

/** Whether the page scrolls sideways. */
const scrollsSideways = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );

/**
 * Everything accessibility finds wrong on the page as it stands, each line
 * starting with `where`: axe always; on the phone also small controls and
 * sideways scrolling.
 */
export async function a11yOn(
  page: Page,
  where: string,
  phone: boolean,
): Promise<string[]> {
  const out = await findings(page);
  if (phone) {
    out.push(...(await smallTargets(page)));
    if (await scrollsSideways(page)) out.push('scrolls sideways');
  }
  return out.map((f) => `${where}: ${f}`);
}

/** Every English string the app has, as written (with no values to fill). */
function englishStrings(tree: object, out = new Set<string>()): Set<string> {
  for (const v of Object.values(tree)) {
    if (typeof v === 'string') {
      if (!v.includes('{{') && /[a-z]{3,}/i.test(v)) out.add(v.trim());
    } else englishStrings(v as object, out);
  }
  return out;
}
const ENGLISH = englishStrings(en);
// Words of English sentences; names rarely hold two of them.
const STOPWORDS =
  /\b(the|your|you|is|are|was|be|to|of|and|for|this|that|with|from|not|no|has|have|will|can|on|in|it|by)\b/gi;
// Names that stay in English everywhere.
const ALLOWED = /^(WeGro|CSV|JSON|PDF|JPEG|PNG|WebP|SMS|QR|A4)$/;

/**
 * What on the page now (at `path`) reads as English, or scrolls sideways.
 * People's and products' own names are theirs and stay (`translate="no"`).
 */
export async function englishOn(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  const texts = await page.locator('body').evaluate((body) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement;
      // translate="no": names and raw values kept as written on purpose.
      if (
        !el ||
        el.closest(
          'script, style, code, [aria-hidden="true"], [translate="no"]',
        )
      )
        continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const text = n.textContent?.trim();
      if (text && /[A-Za-z]{3,}/.test(text)) out.push(text);
    }
    return out;
  });
  for (const text of new Set(texts)) {
    if (ALLOWED.test(text)) continue;
    const english =
      ENGLISH.has(text) || (text.match(STOPWORDS)?.length ?? 0) >= 2;
    if (english) problems.push(`${path}: ${text.slice(0, 120)}`);
  }
  if (await scrollsSideways(page)) problems.push(`${path}: scrolls sideways`);
  return problems;
}
