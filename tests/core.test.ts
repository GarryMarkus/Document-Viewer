import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';

import { escapeHtml, sanitizeHexColor } from '../src/utils/htmlSanitizer';
import { getPageDomTransform } from '../src/engine/domTransform';
import {
  detectFormat,
  formatBytes,
  addRecentFile,
  getRecentFiles,
  updateFilePosition,
  removeRecentFile,
} from '../src/utils/recentFiles';
import { tabStore, MAX_ALIVE_TABS } from '../src/store/tabStore';
import { XLSXRenderer } from '../src/engine/renderers/XLSXRenderer';

// Minimal localStorage and window shims for Node test execution
function setupGlobals() {
  const storage = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, String(v)); },
    removeItem: (k: string) => { storage.delete(k); },
    clear: () => { storage.clear(); },
  };
  (globalThis as any).window = {
    __TAURI_INTERNALS__: {
      invoke: async () => null,
    },
  };
  return storage;
}

test('escapeHtml and sanitizeHexColor neutralize unsafe input', () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script> & \'test\''),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
  );
  assert.equal(sanitizeHexColor('#1E293B'), '#1E293B');
  assert.equal(sanitizeHexColor('red; background:url(x)', '#FFFFFF'), '#FFFFFF');
});

test('getPageDomTransform computes rotated bounding transforms', () => {
  assert.equal(getPageDomTransform(800, 1000, 1.5, 0), 'scale(1.5)');
  assert.equal(getPageDomTransform(800, 1000, 2, 90), 'translate(2000px, 0px) rotate(90deg) scale(2)');
  assert.equal(getPageDomTransform(800, 1000, 1, 180), 'translate(800px, 1000px) rotate(180deg) scale(1)');
  assert.equal(getPageDomTransform(800, 1000, 1, 270), 'translate(0px, 800px) rotate(270deg) scale(1)');
});

test('recentFiles tracks format detection, formatting, and reading position', () => {
  const storage = setupGlobals();
  storage.clear();

  assert.equal(detectFormat('report.PDF'), 'pdf');
  assert.equal(detectFormat('sheet.csv'), 'xlsx');
  assert.equal(detectFormat('book.epub'), 'epub');
  assert.equal(detectFormat('notes.txt'), 'unknown');

  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');

  addRecentFile({
    path: 'C:\\docs\\sample.pdf',
    name: 'sample.pdf',
    format: 'pdf',
    lastOpened: 1000,
    lastPage: 1,
  });
  updateFilePosition('C:\\docs\\sample.pdf', 7, 420);
  const items = getRecentFiles();
  assert.equal(items.length, 1);
  assert.equal(items[0].lastPage, 7);
  assert.equal(items[0].lastScrollTop, 420);

  const afterRemove = removeRecentFile('C:\\docs\\sample.pdf');
  assert.equal(afterRemove.length, 0);
});

test('tabStore separates passive page tracking from explicit jumps and prunes immutably', () => {
  setupGlobals();

  for (const t of [...tabStore.getState().tabs]) {
    tabStore.closeTab(t.id);
  }

  tabStore.addTab({ id: 'tab-1', name: 'one.pdf', format: 'pdf' });
  const initialSeq = tabStore.getActiveTab()!.goToPageSeq;

  // Passive scroll update should not increment goToPageSeq
  tabStore.setTabCurrentPage('tab-1', 4);
  assert.equal(tabStore.getActiveTab()!.currentPage, 4);
  assert.equal(tabStore.getActiveTab()!.goToPageSeq, initialSeq);

  // Explicit jump should increment goToPageSeq and update goToPage
  tabStore.setTabPage('tab-1', 9);
  assert.equal(tabStore.getActiveTab()!.currentPage, 9);
  assert.equal(tabStore.getActiveTab()!.goToPage, 9);
  assert.equal(tabStore.getActiveTab()!.goToPageSeq, initialSeq + 1);

  // Attach mock renderers and verify LRU pruning beyond MAX_ALIVE_TABS
  let destroyedCount = 0;
  for (let i = 2; i <= MAX_ALIVE_TABS + 2; i++) {
    const id = `tab-${i}`;
    tabStore.addTab({ id, name: `${i}.pdf`, format: 'pdf' });
    tabStore.updateTab(id, {
      status: 'ready',
      renderer: {
        format: 'pdf',
        open: async () => ({}),
        getPageCount: () => 1,
        getPageSize: () => ({ width: 100, height: 100 }),
        renderPage: async () => {},
        search: async () => [],
        getOutline: async () => [],
        destroy: () => { destroyedCount++; },
      },
    });
  }
  // Open one more tab so MAX_ALIVE_TABS + 1 tabs with renderers exist before pruning
  tabStore.addTab({ id: 'tab-final', name: 'final.pdf', format: 'pdf' });

  assert.ok(destroyedCount >= 1);
  const prunedTab = tabStore.getState().tabs.find((t) => t.id === 'tab-2');
  assert.equal(prunedTab?.renderer, null);
  assert.equal(prunedTab?.status, 'idle');

  // Re-activating pruned tab transitions it back to loading
  tabStore.setActiveTab('tab-2');
  assert.equal(tabStore.getActiveTab()?.status, 'loading');
});

test('XLSXRenderer reads !cols widths and respects matchCase in search', async () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Item', 'Status'],
    ['Alpha', 'Ready'],
    ['alpha', 'Pending'],
  ]);
  ws['!cols'] = [{ wch: 20 }, { wpx: 160 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Summary');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const renderer = new XLSXRenderer();
  await renderer.open(buf, 'test.xlsx');

  const sheet = renderer.getActiveSheet()!;
  assert.ok(sheet.colWidths[0] > 110);
  assert.equal(sheet.colWidths[1], 160);

  const insensitive = await renderer.search('Alpha', { matchCase: false });
  assert.equal(insensitive.length, 2);

  const sensitive = await renderer.search('Alpha', { matchCase: true });
  assert.equal(sensitive.length, 1);
  assert.equal(sensitive[0].row, 1);

  renderer.destroy();
});
