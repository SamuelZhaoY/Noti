import path from 'node:path';
import {
  test as base, chromium, expect, type BrowserContext, type Frame, type Page, type Worker,
} from '@playwright/test';
import { startServer } from './server';

const DIST = path.resolve('dist');

interface Fixtures {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  panel: Page;
}

/** Each test gets a fresh browser profile with the built extension loaded. */
export const test = base.extend<Fixtures, { port: number }>({
  port: [
    async ({}, use) => {
      const { server, port } = await startServer();
      await use(port);
      server.closeAllConnections();
      server.close();
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ port }, use) => use(`http://localhost:${port}`),
  context: async ({ baseURL }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      baseURL,
      viewport: { width: 1000, height: 800 },
      acceptDownloads: true,
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // The tests are written against the Chinese texts, whatever language the browser uses.
    await worker.evaluate(() => chrome.storage.sync.set({ locale: 'zh' }));
    await use(worker);
  },
  extensionId: async ({ worker }, use) => use(new URL(worker.url()).host),
  page: async ({ context, worker: _worker }, use) => use(await context.newPage()),
  panel: async ({ context, extensionId, worker: _worker }, use) => {
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/panel.html`);
    await use(panel);
  },
});

export { expect };

// ---- The overlay (inside a closed shadow root, so it needs CDP) ----

interface CdpNode {
  nodeId: number;
  nodeName: string;
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
}

/** Center of an overlay element, or null if it is absent or hidden. */
export async function locateInOverlay(page: Page, selector: string) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as {
      root: CdpNode;
    };
    const find = (node: CdpNode): CdpNode | undefined =>
      node.nodeName === 'GZ-HIGHLIGHTER' ? node : node.children?.map(find).find(Boolean);
    const shadow = find(root)?.shadowRoots?.[0];
    if (!shadow) return null;
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: shadow.nodeId, selector });
    if (!nodeId) return null;
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const [left, top, right, , , bottom] = model.border;
    return { x: (left + right) / 2, y: (top + bottom) / 2, left, top, right, bottom };
  } catch {
    return null; // getBoxModel fails for elements that are not displayed.
  } finally {
    await cdp.detach().catch(() => {});
  }
}

export async function clickInOverlay(page: Page, selector: string): Promise<void> {
  await expect.poll(() => locateInOverlay(page, selector)).not.toBeNull();
  const { x, y } = (await locateInOverlay(page, selector))!;
  await page.mouse.click(x, y);
}

// ---- User actions ----

/** Drags the mouse across `text`, which must sit on one line of `selector`'s first text node. */
export async function dragOver(page: Page, selector: string, text: string) {
  const box = await page.locator(selector).evaluate((element, wanted) => {
    const node = element.firstChild as Text;
    const start = node.data.indexOf(wanted);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + wanted.length);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  }, text);
  await page.mouse.move(box.left + 1, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right, box.y, { steps: 8 });
  await page.mouse.up();
  return box;
}

export async function highlightText(page: Page, selector: string, text: string) {
  const before = (await painted(page)).length;
  const box = await dragOver(page, selector, text);
  await clickInOverlay(page, '.pen');
  await expect.poll(async () => (await painted(page)).length).toBe(before + 1);
  return { x: (box.left + box.right) / 2, y: box.y };
}

export async function openEditor(page: Page, point: { x: number; y: number }): Promise<Frame> {
  await page.bringToFront(); // Only the active tab can have focus.
  await page.mouse.click(point.x, point.y);
  const find = () => page.frames().filter((f) => f.url().includes('/editor.html')).at(-1);
  await expect.poll(() => Boolean(find())).toBe(true);
  const frame = find()!;
  await expect(frame.locator('.tiptap')).toBeFocused();
  return frame;
}

/** Closes the open note, and waits until its editor has been removed. */
export async function closeEditor(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect.poll(() => page.frames().some((f) => f.url().includes('/editor.html'))).toBe(false);
}

export async function paste(frame: Frame, data: Record<string, string>): Promise<void> {
  await frame.locator('.tiptap').evaluate((element, entries) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) clipboardData.setData(type, value);
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);
}

// ---- State ----

/** The text painted on the page, as [color, text] pairs. */
export function painted(page: Page): Promise<[string, string][]> {
  return page.evaluate(() =>
    [...CSS.highlights].flatMap(([name, highlight]) =>
      name.endsWith('-flash')
        ? []
        : [...highlight].map((range): [string, string] => [
            name.replace('gz-highlighter-', ''),
            String(range),
          ]),
    ),
  );
}

/** Reads a table directly from the extension's IndexedDB. */
export function readTable(worker: Worker, table: string): Promise<any[]> {
  return worker.evaluate(
    (name) =>
      new Promise<any[]>((resolve, reject) => {
        const open = indexedDB.open('gz-web-highlighter');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(name)) {
            db.close();
            resolve([]);
            return;
          }
          const all = db.transaction(name).objectStore(name).getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
        };
      }),
    table,
  );
}
