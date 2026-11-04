import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { createSampleEpub3 } from './create-sample-epub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.join(__dirname, '..');

// Helper to assert conditions
function assert(condition, message) {
  if (!condition) {
    console.error(`❌ ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`  ✓ ${message}`);
}

async function verifyEpubStructure() {
  console.log('\n=== RUNNING EPUB OFFLINE ARCHITECTURE VERIFICATION ===\n');

  const samplePath = path.join(rootDir, 'sample-epub3.epub');
  if (!fs.existsSync(samplePath)) {
    await createSampleEpub3(samplePath);
  }

  const fileBytes = fs.readFileSync(samplePath);
  assert(fileBytes.length > 0, `Read sample EPUB archive (${fileBytes.length} bytes)`);

  const zip = await JSZip.loadAsync(fileBytes);

  // 1. Verify OCF container compliance
  const containerXml = await zip.file('META-INF/container.xml')?.async('text');
  assert(containerXml !== undefined, 'META-INF/container.xml exists in archive');
  assert(containerXml.includes('full-path="OEBPS/content.opf"'), 'Rootfile path points to OEBPS/content.opf');

  // 2. Verify OPF package document
  const opfXml = await zip.file('OEBPS/content.opf')?.async('text');
  assert(opfXml !== undefined, 'OEBPS/content.opf package file exists');
  assert(opfXml.includes('<dc:title>Docs Reader EPUB Test Suite</dc:title>'), 'Package metadata contains title');
  assert(opfXml.includes('<dc:creator>GarryMarkus</dc:creator>'), 'Package metadata contains author');
  assert(opfXml.includes('<itemref idref="ch1"/>'), 'Spine contains itemref to ch1');
  assert(opfXml.includes('<itemref idref="ch2"/>'), 'Spine contains itemref to ch2');
  assert(opfXml.includes('<itemref idref="ch3"/>'), 'Spine contains itemref to ch3');

  // 3. Verify EPUB 3 Navigation Document
  const navXhtml = await zip.file('OEBPS/nav.xhtml')?.async('text');
  assert(navXhtml !== undefined, 'OEBPS/nav.xhtml EPUB 3 navigation document exists');
  assert(navXhtml.includes('epub:type="toc"'), 'Navigation document declares toc nav');

  // 4. Verify EPUB 2 NCX Document
  const tocNcx = await zip.file('OEBPS/toc.ncx')?.async('text');
  assert(tocNcx !== undefined, 'OEBPS/toc.ncx EPUB 2 fallback document exists');
  assert(tocNcx.includes('<navMap>'), 'NCX document contains navMap');

  // 5. Verify chapter files and asset references
  const ch1 = await zip.file('OEBPS/chapter1.xhtml')?.async('text');
  assert(ch1 !== undefined && ch1.includes('cover.png'), 'Chapter 1 references internal cover.png asset');
  const ch2 = await zip.file('OEBPS/chapter2.xhtml')?.async('text');
  assert(ch2 !== undefined && ch2.includes('Cumulative Layout Shift'), 'Chapter 2 contains benchmark text');

  // 6. Verify image asset integrity
  const coverPng = await zip.file('OEBPS/cover.png')?.async('uint8array');
  assert(coverPng !== undefined && coverPng.length > 0, 'Internal cover.png asset is non-empty');

  console.log('\n=== ALL EPUB ARCHIVAL & CONTAINER CHECKS PASSED ===\n');
}

verifyEpubStructure().catch(err => {
  console.error('Test run failed:', err);
  process.exit(1);
});
