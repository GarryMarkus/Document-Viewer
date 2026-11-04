import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.join(__dirname, '..');

// 1x1 transparent PNG data
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export async function createSampleEpub3(outputPath = path.join(rootDir, 'sample-epub3.epub')) {
  const zip = new JSZip();

  // 1. mimetype (first entry, uncompressed)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  // 3. OEBPS/content.opf
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">urn:uuid:12345678-1234-5678-1234-567812345678</dc:identifier>
    <dc:title>Docs Reader EPUB Test Suite</dc:title>
    <dc:creator>GarryMarkus</dc:creator>
    <dc:publisher>Antigravity Publishing</dc:publisher>
    <dc:language>en</dc:language>
    <dc:rights>Copyright (c) 2026 GarryMarkus. All rights reserved.</dc:rights>
    <dc:date>2026-11-05</dc:date>
    <dc:description>A comprehensive offline EPUB test document verifying typography, image remapping, table of contents, and search.</dc:description>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles.css" media-type="text/css"/>
    <item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="chapter3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`
  );

  // 4. OEBPS/toc.ncx (EPUB 2 compatibility)
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:12345678-1234-5678-1234-567812345678"/>
    <meta name="dtb:depth" content="2"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>Docs Reader EPUB Test Suite</text>
  </docTitle>
  <navMap>
    <navPoint id="np-1" playOrder="1">
      <navLabel><text>Chapter 1: Offline Architecture</text></navLabel>
      <content src="chapter1.xhtml"/>
    </navPoint>
    <navPoint id="np-2" playOrder="2">
      <navLabel><text>Chapter 2: High Frame-Rate Virtual Scroll</text></navLabel>
      <content src="chapter2.xhtml"/>
      <navPoint id="np-2-1" playOrder="3">
        <navLabel><text>Sub-Section: Pre-calculated Layout</text></navLabel>
        <content src="chapter2.xhtml#layout"/>
      </navPoint>
    </navPoint>
    <navPoint id="np-3" playOrder="4">
      <navLabel><text>Chapter 3: Zed Dark Theming</text></navLabel>
      <content src="chapter3.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`
  );

  // 5. OEBPS/nav.xhtml (EPUB 3 Navigation Document)
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>Table of Contents</title>
  <link rel="stylesheet" href="styles.css" type="text/css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
      <li><a href="chapter1.xhtml">Chapter 1: Offline Architecture</a></li>
      <li>
        <a href="chapter2.xhtml">Chapter 2: High Frame-Rate Virtual Scroll</a>
        <ol>
          <li><a href="chapter2.xhtml#layout">Sub-Section: Pre-calculated Layout</a></li>
        </ol>
      </li>
      <li><a href="chapter3.xhtml">Chapter 3: Zed Dark Theming</a></li>
    </ol>
  </nav>
</body>
</html>`
  );

  // 6. OEBPS/styles.css
  zip.file(
    'OEBPS/styles.css',
    `body {
  font-family: serif;
  line-height: 1.6;
  margin: 0;
  padding: 1rem;
}
h1 {
  color: #0078D4;
}
p {
  margin-bottom: 1em;
}
.highlight {
  background-color: #FEF08A;
}
`
  );

  // 7. OEBPS/cover.png
  zip.file('OEBPS/cover.png', Buffer.from(TINY_PNG_BASE64, 'base64'));

  // 8. OEBPS/chapter1.xhtml
  zip.file(
    'OEBPS/chapter1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Chapter 1: Offline Architecture</title>
  <link rel="stylesheet" href="styles.css" type="text/css"/>
</head>
<body>
  <h1>Chapter 1: Offline Architecture</h1>
  <p>Docs Reader executes 100% locally with zero cloud dependencies, external CDNs, or telemetry trackers.</p>
  <p>All assets including internal graphics, stylesheets, and typographic fonts are extracted in-memory and mapped to local object URLs.</p>
  <img src="cover.png" alt="Cover Preview"/>
</body>
</html>`
  );

  // 9. OEBPS/chapter2.xhtml
  zip.file(
    'OEBPS/chapter2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Chapter 2: High Frame-Rate Virtual Scroll</title>
  <link rel="stylesheet" href="styles.css" type="text/css"/>
</head>
<body>
  <h1>Chapter 2: High Frame-Rate Virtual Scroll</h1>
  <p>The virtual scroll engine pre-calculates chapter coordinates up-front, guaranteeing zero Cumulative Layout Shift (CLS) during rapid navigation.</p>
  <h2 id="layout">Sub-Section: Pre-calculated Layout</h2>
  <p>Directional overscan anticipates user scroll trajectory by buffering 1.5 viewport heights ahead of the scroll position.</p>
</body>
</html>`
  );

  // 10. OEBPS/chapter3.xhtml
  zip.file(
    'OEBPS/chapter3.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <title>Chapter 3: Zed Dark Theming</title>
  <link rel="stylesheet" href="styles.css" type="text/css"/>
</head>
<body>
  <h1>Chapter 3: Zed Dark Theming</h1>
  <p>The reader integrates seamlessly with the Zed One Dark theme, maintaining full WCAG AA contrast compliance across all text surfaces.</p>
  <p>Dim Pages mode provides a calibrated brightness attenuation to eliminate white glare while reading in low-light environments.</p>
</body>
</html>`
  );

  const content = await zip.generateAsync({ type: 'nodebuffer', mimeType: 'application/epub+zip' });
  fs.writeFileSync(outputPath, content);
  console.log(`Generated sample EPUB 3 archive: ${outputPath} (${content.length} bytes)`);
  return outputPath;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createSampleEpub3().catch(console.error);
}
