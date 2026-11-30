import { expect, test } from '@playwright/test';

/**
 * D3 budget (ARCHITECTURE.md), at 5,000 pages: the whole-workspace read takes
 * under 400 ms, and typing never blocks the main thread for more than 150 ms
 * (each autosave runs the workspace query again). The pages are copies of one the app made itself, so the row
 * shape is exact, each with about 480 words of text. The timed read is what
 * `useWorkspace()` does: every notebook row and every page row, in one
 * read-only transaction (Dexie's `toArray()` is `getAll()`).
 */

const PAGES = 5_000;
const NOTEBOOKS = 50;
const READ_BUDGET_MS = 400;
const STALL_BUDGET_MS = 150;

test('5,000 pages: the workspace read and typing stay within budget', async ({ page }, testInfo) => {
  test.setTimeout(180_000);

  await page.goto('./');
  await page.getByRole('main').getByRole('button', { name: 'Create your first notebook' }).click();
  const dialog = page.getByRole('dialog', { name: 'New notebook' });
  await dialog.getByLabel('Name').fill('Seed');
  await dialog.getByRole('button', { name: 'Create notebook' }).click();
  await page.getByRole('main').getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Page text').click();
  await page.keyboard.type('Seed text.');
  await expect(page.getByText(/Saved on this device/)).toBeVisible();

  const timings = await page.evaluate(
    async ({ pages, notebooks, paras }) => {
      const open = () =>
        new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('typenote');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const done = (tx: IDBTransaction) =>
        new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      const getAll = <T>(store: IDBObjectStore) =>
        new Promise<T[]>((resolve, reject) => {
          const request = store.getAll();
          request.onsuccess = () => resolve(request.result as T[]);
          request.onerror = () => reject(request.error);
        });

      const db = await open();
      const read = db.transaction(['notebooks', 'pages'], 'readonly');
      const [notebook] = await getAll<Record<string, unknown>>(read.objectStore('notebooks'));
      const [model] = await getAll<Record<string, unknown>>(read.objectStore('pages'));
      if (!notebook || !model) throw new Error('No seed rows');

      const words = 'the quick brown fox jumps over a lazy dog while typewriter keys clatter softly across ivory paper'.split(' ');
      const paragraph = (seed: number) => Array.from({ length: 60 }, (_, i) => words[(seed * 7 + i * 3) % words.length]).join(' ');

      const write = db.transaction(['notebooks', 'pages'], 'readwrite');
      const notebookIds: string[] = [];
      for (let n = 0; n < notebooks; n += 1) {
        const id = `scale-notebook-${n}`;
        notebookIds.push(id);
        write.objectStore('notebooks').put({ ...notebook, id, name: `Notebook ${n}`, order: n + 1 });
      }
      for (let p = 0; p < pages; p += 1) {
        const texts = Array.from({ length: paras }, (_, i) => paragraph(p + i));
        write.objectStore('pages').put({
          ...model,
          id: `scale-page-${p}`,
          title: `Page ${p}`,
          notebookId: notebookIds[p % notebooks],
          order: p,
          content: { type: 'doc', content: texts.map((text, i) => ({ type: 'paragraph', attrs: { id: `b-${p}-${i}` }, content: [{ type: 'text', text }] })) },
          plainText: texts.join('\n'),
        });
      }
      await done(write);

      const runs: number[] = [];
      for (let run = 0; run < 7; run += 1) {
        const start = performance.now();
        const tx = db.transaction(['notebooks', 'pages'], 'readonly');
        const [nb, pg] = await Promise.all([getAll(tx.objectStore('notebooks')), getAll(tx.objectStore('pages'))]);
        runs.push(performance.now() - start);
        if (pg.length < pages || nb.length < notebooks) throw new Error('Short read');
      }
      db.close();
      return runs;
    },
    { pages: PAGES, notebooks: NOTEBOOKS, paras: 8 },
  );

  // The first run warms the cache; the median of the rest is the number.
  const sorted = timings.slice(1).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  testInfo.annotations.push({ type: 'workspace read', description: `${median.toFixed(1)} ms median (runs: ${timings.map((t) => t.toFixed(0)).join(', ')} ms)` });
  console.log(`Workspace read at ${PAGES} pages: ${median.toFixed(1)} ms median; runs ${timings.map((t) => t.toFixed(0)).join(', ')} ms`);

  // The home screen still opens with all of it.
  await page.goto('./');
  await expect(page.getByRole('main').getByText('Notebook 49')).toBeVisible({ timeout: 15_000 });

  // Typing in one page: each autosave writes a page row, and every live query on the pages table runs again.
  await page.goto('./#/page/scale-page-0');
  await page.getByLabel('Page text').click();
  await page.evaluate(() => {
    const w = window as unknown as { longTasks: number[] };
    w.longTasks = [];
    new PerformanceObserver((list) => list.getEntries().forEach((entry) => w.longTasks.push(entry.duration))).observe({ type: 'longtask' });
  });
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.type(' more words', { delay: 60 });
    await page.waitForTimeout(1500);
  }
  const longTasks = await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks);
  console.log(`Long tasks while typing: ${longTasks.length}, max ${Math.max(0, ...longTasks).toFixed(0)} ms, ${longTasks.map((t) => t.toFixed(0)).join(', ')}`);

  testInfo.annotations.push({ type: 'typing stalls', description: `${longTasks.length} long tasks, max ${Math.max(0, ...longTasks).toFixed(0)} ms` });

  expect(median).toBeLessThan(READ_BUDGET_MS);
  expect(Math.max(0, ...longTasks)).toBeLessThan(STALL_BUDGET_MS);
});
