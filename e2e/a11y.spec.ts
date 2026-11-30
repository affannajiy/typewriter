import { type Page, expect, test } from '@playwright/test';

/**
 * Accessibility pass (Milestone 8, UI-UX rulebook "Test on the constraint"):
 * reflow at 320 CSS px (WCAG 1.4.10), text at 200 % (1.4.4), and a visible
 * focus indicator on every Tab stop (2.4.7). Each screen is checked with real
 * content: one notebook with a page, and a page with text.
 */

async function seed(page: Page): Promise<Record<string, string>> {
  await page.goto('./');
  await page.getByRole('main').getByRole('button', { name: 'Create your first notebook' }).click();
  const dialog = page.getByRole('dialog', { name: 'New notebook' });
  await dialog.getByLabel('Name').fill('A rather long notebook name for narrow screens');
  await dialog.getByRole('button', { name: 'Create notebook' }).click();
  await expect(page).toHaveURL(/#\/notebook\//);
  const notebook = new URL(page.url()).hash;
  await page.getByRole('main').getByRole('button', { name: 'New page' }).click();
  await page.getByRole('textbox', { name: 'Page title' }).fill('over the gg jypq');
  await page.getByLabel('Page text').click();
  await page.keyboard.type('Some words to read.');
  await expect(page.getByText(/Saved on this device/)).toBeVisible();
  const pageHash = new URL(page.url()).hash;
  return { home: '#/', notebook, page: pageHash, typing: '#/typing', trash: '#/trash', settings: '#/settings' };
}

async function open(page: Page, hash: string) {
  await page.evaluate((h) => (location.hash = h), hash);
  await expect(page.getByRole('main')).toBeVisible();
  await page.waitForTimeout(300);
}

/** Elements wider than the window that are not inside a scroll area of their own. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const scrolls = (element: Element | null): boolean => {
      for (let node = element; node; node = node.parentElement) if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(node).overflowX)) return true;
      return false;
    };
    const wide = [...document.querySelectorAll('main *')].filter((element) => element.getBoundingClientRect().right > width + 1 && !scrolls(element.parentElement));
    return { scrollWidth: document.documentElement.scrollWidth, width, wide: wide.slice(0, 3).map((element) => `${element.tagName} ${element.className.toString().slice(0, 60)}`) };
  });

test('every screen reflows at 320 px and at 200 % text', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Sizes are set here; the phone project adds nothing.');
  test.setTimeout(120_000);
  const screens = await seed(page);
  const failures: string[] = [];

  await page.setViewportSize({ width: 320, height: 700 });
  for (const [name, hash] of Object.entries(screens)) {
    await open(page, hash);
    const result = await overflow(page);
    if (result.scrollWidth > result.width) failures.push(`320 px, ${name}: ${result.scrollWidth} px wide ${result.wide.join('; ')}`);
  }

  // 200 % text on a 640 px window (a 1280 px window at 200 % browser zoom).
  await page.setViewportSize({ width: 640, height: 800 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  for (const [name, hash] of Object.entries(screens)) {
    await open(page, hash);
    const result = await overflow(page);
    if (result.scrollWidth > result.width) failures.push(`200 % text, ${name}: ${result.scrollWidth} px wide ${result.wide.join('; ')}`);
  }

  expect(failures).toEqual([]);
});

test('every Tab stop shows where the focus is', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Phones have no Tab key.');
  test.setTimeout(120_000);
  const screens = await seed(page);
  const failures: string[] = [];

  for (const [name, hash] of Object.entries(screens)) {
    await open(page, hash);
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    const seen = new Set<string>();
    for (let step = 0; step < 80; step += 1) {
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        const ring = (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none';
        // Editors and inputs in a field show focus on their wrapper or caret.
        const wrapped = element.closest('[class*="focus-within"]') !== null || element.isContentEditable;
        const rect = element.getBoundingClientRect();
        const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
        const id = `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 30) ?? ''} ${Math.round(rect.left)},${Math.round(rect.top)}`;
        return { id, ok: (ring || wrapped) && visible };
      });
      if (!focus) continue;
      if (seen.has(focus.id)) break; // back to the start of the cycle
      seen.add(focus.id);
      if (!focus.ok) failures.push(`${name}: ${focus.id}`);
    }
  }

  expect(failures).toEqual([]);
});

test('every screen has one main heading and names the browser tab after it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The same on phones.');
  const screens = { ...(await seed(page)), missing: '#/page/no-such-page' };
  const expected: Record<string, RegExp> = {
    home: /^Notebooks · TypeNote$/,
    notebook: /^A rather long notebook name for narrow screens · TypeNote$/,
    page: /^over the gg jypq · TypeNote$/,
    typing: /^Typing test · TypeNote$/,
    trash: /^Trash · TypeNote$/,
    settings: /^Settings · TypeNote$/,
    missing: /^Nothing here · TypeNote$/,
  };
  for (const [name, hash] of Object.entries(screens)) {
    await open(page, hash);
    await expect(page, name).toHaveTitle(expected[name]!);
    await expect(page.getByRole('heading', { level: 1 }), name).toHaveCount(1);
  }
});
