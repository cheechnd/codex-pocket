import { expect, test, type Page, type Route } from '@playwright/test';

const loaded = { id: 'loaded-1', name: 'Loaded chat', preview: 'Already here', cwd: '/scratch/loaded', updatedAt: 10, recencyAt: 10, status: { type: 'idle', activeFlags: [] } };
const saved = (id: string, name: string, loadedFlag = false) => ({ id, name, preview: `${name} preview`, cwd: `/scratch/${id}`, updatedAt: 10, recencyAt: 10, status: { type: 'idle', activeFlags: [] }, loaded: loadedFlag });

async function setup(page: Page, browse = true) {
  await page.route('**/api/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ connection: 'connected', canBrowseHistory: browse }) }));
  await page.route('**/api/threads', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify([loaded]) }));
  await page.route('**/api/threads/*/events', route => route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: ready\ndata: {}\n\n' }));
  await page.route('**/api/threads/*/history*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ thread: loaded, blocked: false, data: [], nextCursor: null }) }));
  await page.goto('/');
  const code = await (await page.request.get('http://127.0.0.1:44319/code')).text();
  await page.getByLabel('Pairing code').fill(code);
  await page.getByRole('button', { name: 'Pair this device', exact: true }).click();
  await expect(page.getByRole('button', { name: /Loaded chat/ })).toBeVisible();
}

test('message search finds a literal in saved code and user text only within the selected project', async ({ page, request }) => {
  const control = 'http://127.0.0.1:44319';
  await request.get(`${control}/message-search-fixture`);
  try {
    const options = { headers: { Origin: 'http://127.0.0.1:44318', 'X-Pocket-Request': '1' }, data: { query: 'parseerror', project: '/scratch/charting' } };
    expect((await request.post('http://127.0.0.1:44318/api/message-search', options)).status()).toBe(401);
    await setup(page);
    await page.unroute('**/api/threads/*/history*');
    await page.unroute('**/api/threads/*/events');
    await page.getByLabel('Filter by title or project').fill('parseerror: fit(x[0]) failed!');
    await page.getByRole('button', { name: 'Search in messages…' }).click();
    await expect(page.getByLabel('Message text')).toBeHidden();
    await expect(page.locator('#project-heading')).toContainText('parseerror: fit(x[0]) failed!');
    await page.getByRole('button', { name: /charting .*charting/ }).click();
    await expect(page.getByLabel('Message text')).not.toBeFocused();
    const hit = page.getByRole('button', { name: /Compare chart colors/ });
    await expect(hit.locator('mark')).toHaveText('ParseError: fit(x[0]) failed!');
    await expect(page.getByRole('button', { name: /Check the legend/ }).locator('mark')).toHaveText('ParseError: fit(x[0]) failed!');
    await expect(page.getByRole('button', { name: /Tool-only fixture|Another project fixture/ })).toHaveCount(0);
    await hit.click();
    const message = page.locator('[data-search-hit]');
    await expect(message).toHaveAttribute('data-key', 'matching-turn/matching-message');
    await expect(message.locator('code')).toHaveText('ParseError: fit(x[0]) failed!\n');
    await expect(message).toBeInViewport();
    await page.getByRole('button', { name: 'Go to latest message' }).click();
    await expect(page.getByText('Recent answer 59', { exact: true })).toBeInViewport();
    await page.getByRole('button', { name: '← Conversations', exact: true }).click();
    await expect(hit).toBeVisible();
    await page.getByRole('button', { name: /charting Change/ }).click();
    await page.getByRole('button', { name: /weather .*weather/ }).click();
    await expect(page.getByRole('button', { name: /Another project fixture/ }).locator('mark')).toHaveText('ParseError: fit(x[0]) failed!');
    await expect(hit).toHaveCount(0);
    await page.locator('#search-back').click();
    await expect(page.getByLabel('Filter by title or project')).toHaveValue('parseerror: fit(x[0]) failed!');
  } finally {
    await request.get(`${control}/restore-message-search-fixture`);
  }
});

test.describe('Touch message search', () => {
  test.use({ hasTouch: true });
  test('choose a project first and submit Astra once with the keyboard', async ({ page }) => {
    await setup(page);
    const searches: unknown[] = [];
    await page.route('**/api/saved-threads*', route => route.fulfill({ json: { data: [loaded], nextCursor: null } }));
    await page.route('**/api/message-search', route => {
      searches.push(route.request().postDataJSON());
      return route.fulfill({ json: { data: [{ thread: loaded, snippet: 'Try Astra', snippetMatchRange: { start: 4, end: 9 } }], nextCursor: 'older' } });
    });
    await page.locator('#filter').tap();
    await page.getByRole('button', { name: 'Search in messages…' }).tap();
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await page.locator('#project-list button').tap();
    const input = page.getByLabel('Message text');
    await expect(input).toBeFocused();
    await page.keyboard.type('Astra');
    await page.keyboard.press('Enter');
    await expect(input).not.toBeFocused();
    await expect(page.locator('#threads mark')).toHaveText('Astra');
    await input.tap();
    await page.keyboard.press('Enter');
    await page.locator('#message-project').tap();
    await expect(page.getByRole('searchbox')).toHaveCount(0);
    await expect(page.locator('#project-heading')).toContainText('Astra');
    expect(searches).toEqual([{ project: loaded.cwd, query: 'Astra', cursor: null }]);
  });
});

test('Message search lets you retry and browse older projects before typing', async ({ page }) => {
  await setup(page);
  let failed = false;
  await page.route('**/api/saved-threads*', route => {
    if (!failed) { failed = true; return route.abort(); }
    const older = new URL(route.request().url()).searchParams.has('cursor');
    return route.fulfill({ json: { data: [loaded, ...(older ? [saved('older', 'Earlier')] : [])], nextCursor: older ? null : 'next' } });
  });
  await page.locator('#filter').focus();
  await page.getByRole('button', { name: 'Search in messages…' }).click();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByRole('button', { name: 'Show more projects' }).click();
  await expect(page.locator('#project-list button')).toHaveCount(2);
  await page.getByRole('button', { name: /older .*older/ }).click();
  await expect(page.getByPlaceholder('Search messages')).toBeFocused();
  await page.locator('#search-back').click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByPlaceholder('Search conversations')).toBeVisible();
});

test('All paginates, appends without duplicate IDs, and searching resets the cursor', async ({ page }) => {
  const requests: string[] = [];
  await setup(page);
  await page.route('**/api/saved-threads*', async route => {
    const url = new URL(route.request().url()); requests.push(url.search);
    const cursor = url.searchParams.get('cursor');
    const body = url.searchParams.has('search')
      ? cursor === 'older'
        ? { data: [{ ...saved('three', 'Chart fix'), cwd: '/plugins/needle' }], nextCursor: null }
        : { data: [], nextCursor: 'older' }
      : cursor === 'next'
        ? { data: [saved('two', 'Second'), saved('one', 'Duplicate first')], nextCursor: null }
        : { data: [saved('one', 'First')], nextCursor: 'next' };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByRole('button', { name: /First/ })).toBeVisible();
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await expect(page.getByRole('button', { name: /Second/ })).toBeVisible();
  expect(await page.locator('[data-thread-id="one"]').count()).toBe(1);
  await page.getByLabel('Search conversations in All').fill('needle');
  await expect.poll(() => requests.at(-1)).toBe('?search=needle');
  expect(requests).toEqual(['', '?cursor=next', '?search=needle']);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect.poll(() => requests.length).toBe(4);
  expect(requests.at(-1)).toBe('?search=needle');
  await expect(page.getByText('No results', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Search older conversations', exact: true }).click();
  await expect(page.getByRole('button', { name: /Chart fix/ })).toBeVisible();
  expect(requests.at(-1)).toBe('?search=needle&cursor=older');
  await expect(page.locator('.list-header, #refresh')).toHaveCount(0);
});

test('stale All-search responses cannot replace the newest query', async ({ page }) => {
  await setup(page);
  const pending = new Map<string, Route>();
  await page.route('**/api/saved-threads*', async route => {
    const query = new URL(route.request().url()).searchParams.get('search') ?? '';
    if (!query) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [saved('initial', 'Initial')], nextCursor: null }) });
    pending.set(query, route);
  });
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByRole('button', { name: /Initial/ })).toBeVisible();
  await page.getByLabel('Search conversations in All').fill('old');
  await expect.poll(() => pending.has('old')).toBe(true);
  await page.getByLabel('Search conversations in All').fill('new');
  await expect.poll(() => pending.has('new')).toBe(true);
  await pending.get('new')!.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [saved('new-id', 'New result')], nextCursor: null }) });
  await expect(page.getByRole('button', { name: /New result/ })).toBeVisible();
  await pending.get('old')!.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [saved('old-id', 'Old result')], nextCursor: null }) });
  await expect(page.getByRole('button', { name: /Old result/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /New result/ })).toBeVisible();
});

test('browsing never opens an unloaded row, explicit open is once-only, and failure preserves the picker', async ({ page }) => {
  await setup(page);
  let opens = 0;
  await page.route('**/api/saved-threads*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [saved('unloaded', 'Historical chat')], nextCursor: null }) }));
  await page.route('**/api/threads/unloaded/open', async route => { opens++; await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Open failed' }) }); });
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByRole('button', { name: /Historical chat/ })).toBeVisible();
  expect(opens).toBe(0);
  await page.getByRole('button', { name: /Historical chat/ }).dblclick();
  await expect(page.getByRole('alert')).toHaveText('Open failed');
  expect(opens).toBe(1);
  await expect(page.getByRole('button', { name: /Historical chat/ })).toBeVisible();
  await page.getByRole('button', { name: 'Loaded', exact: true }).click();
  await page.getByRole('button', { name: 'Loaded chat' }).click();
  await expect(page.locator('#conversation')).toBeVisible();
});

test('capability absence hides history UI, while chat drafts stay with their thread', async ({ page }) => {
  await setup(page, false);
  await expect(page.getByRole('button', { name: 'All', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Loaded chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill('draft for loaded');
  await page.getByRole('button', { name: '← Conversations', exact: true }).click();
  await page.getByRole('button', { name: 'Loaded chat' }).click();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('draft for loaded');
});

test('a delayed open cannot replace a newer selection', async ({ page }) => {
  await setup(page);
  await page.route('**/api/saved-threads*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [saved('delayed', 'Delayed historical chat')], nextCursor: null }) }));
  let pending: Route | undefined;
  await page.route('**/api/threads/delayed/open', route => { pending = route; });
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.locator('[data-thread-id="delayed"]').click();
  await expect.poll(() => !!pending).toBe(true);
  await page.getByRole('button', { name: 'Loaded', exact: true }).click();
  await page.locator('[data-thread-id="loaded-1"]').click();
  await page.locator('#draft').fill('keep this draft');
  await pending!.fulfill({ contentType: 'application/json', body: JSON.stringify(saved('delayed', 'Delayed historical chat', true)) });
  await expect(page.locator('#title')).toHaveText('Loaded chat');
  await expect(page.locator('#draft')).toHaveValue('keep this draft');
});

test('mobile All list keeps long titles, timestamps and header inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.route('**/api/saved-threads*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: Array.from({ length: 50 }, (_, i) => saved(`long-${i}`, `Pocket saved test ${'long-unbroken-title-'.repeat(15)}${i}`)), nextCursor: 'next' }) }));
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.locator('.thread')).toHaveCount(50);
  const bounds = await page.evaluate(() => ['.shell', '.appbar', '.workspace', '#picker', '#threads', '.thread', '.thread time', '#scope', '.search', '#more-threads'].map(selector => {
    const rect = document.querySelector(selector)!.getBoundingClientRect();
    return { selector, left: rect.left, right: rect.right, width: rect.width };
  }));
  for (const rect of bounds) { expect(rect.left, JSON.stringify(rect)).toBeGreaterThanOrEqual(0); expect(rect.right, JSON.stringify(rect)).toBeLessThanOrEqual(390); }
  await page.screenshot({ path: '.local/history-width.png' });
});
