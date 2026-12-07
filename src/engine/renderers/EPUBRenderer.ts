import JSZip from 'jszip';
import { DocumentRenderer, DocumentPageSize, PageRenderOptions, SearchOptions, SearchResult } from '../types';
import { DocumentOutlineItem, DocumentMetadata } from '../../types/document';
import { getPageDomTransform } from '../domTransform';
import { sanitizeDomSubtree } from '../../utils/htmlSanitizer';

const EPUB_CONTENT_STYLES = `
  .epub-page-content {
    box-sizing: border-box;
    padding: 48px 56px;
    background-color: var(--surface-bright, #FFFFFF);
    color: var(--on-surface, #1A1A1A);
    font-family: 'Geist', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    font-size: 16px;
    line-height: 1.68;
    word-break: break-word;
  }
  .dark .epub-page-content {
    background-color: #2F343E !important;
    color: #D1D5DB !important;
  }
  .epub-page-content h1, .epub-page-content h2, .epub-page-content h3 {
    font-weight: 700;
    color: inherit;
    margin-top: 1.2em;
    margin-bottom: 0.6em;
    line-height: 1.25;
  }
  .epub-page-content p {
    margin-top: 0;
    margin-bottom: 1em;
    text-align: justify;
  }
  .epub-page-content img {
    max-width: 100% !important;
    height: auto !important;
    display: block;
    margin: 16px auto;
    border-radius: 4px;
  }
  .epub-page-content svg {
    max-width: 100% !important;
    height: auto !important;
    max-height: 85vh;
    display: block;
    margin: 0 auto;
  }
  .epub-page-content svg image {
    max-width: 100%;
    height: auto;
  }
  .epub-page-content table {
    max-width: 100%;
    border-collapse: collapse;
    margin: 12px 0;
  }
  .epub-page-content th, .epub-page-content td {
    padding: 6px 10px;
    vertical-align: top;
  }
  .epub-page-content table[border]:not([border="0"]) th,
  .epub-page-content table[border]:not([border="0"]) td,
  .epub-page-content table.bordered th,
  .epub-page-content table.bordered td {
    border: 1px solid var(--outline-variant, #D0D4DC);
  }
  .dark .epub-page-content table[border]:not([border="0"]) th,
  .dark .epub-page-content table[border]:not([border="0"]) td,
  .dark .epub-page-content table.bordered th,
  .dark .epub-page-content table.bordered td {
    border-color: #4B5263 !important;
  }
  .epub-page-content a {
    color: var(--primary, #0078D4);
    text-decoration: underline;
  }
`;

interface SpineChapter {
  index: number;
  id: string;
  href: string;
  title: string;
  htmlContent: string;
  plainText: string;
}

export class EPUBRenderer implements DocumentRenderer {
  public format = 'epub' as const;
  private chapters: SpineChapter[] = [];
  private pageSizes: DocumentPageSize[] = [];
  private outlineItems: DocumentOutlineItem[] = [];
  private metadata: DocumentMetadata = { format: 'epub' };
  private createdBlobUrls: Set<string> = new Set<string>();
  private isDestroyed = false;
  private offscreenStage: HTMLDivElement | null = null;
  private defaultPageSize: DocumentPageSize = { width: 816, height: 1056 };

  async open(fileData: ArrayBuffer | Uint8Array, fileName: string): Promise<DocumentMetadata> {
    this.destroy();
    this.isDestroyed = false;

    const buffer = fileData instanceof Uint8Array
      ? fileData.buffer.slice(fileData.byteOffset, fileData.byteOffset + fileData.byteLength)
      : fileData;
    const zip = await JSZip.loadAsync(buffer);

    if (this.isDestroyed) {
      throw new Error('EPUBRenderer was destroyed during load');
    }

    // 1. Locate root package file (.opf) from META-INF/container.xml
    const containerXmlStr = await zip.file('META-INF/container.xml')?.async('text');
    let opfPath = '';

    if (containerXmlStr) {
      const parser = new DOMParser();
      const containerDoc = parser.parseFromString(containerXmlStr, 'application/xml');
      const rootfileEl = containerDoc.querySelector('rootfile[media-type="application/oebps-package+xml"]') ||
        containerDoc.querySelector('rootfile');
      if (rootfileEl) {
        opfPath = rootfileEl.getAttribute('full-path') || '';
      }
    }

    // Fallback search for any .opf file in the archive
    if (!opfPath) {
      const foundOpf = Object.keys(zip.files).find(p => p.toLowerCase().endsWith('.opf'));
      if (foundOpf) {
        opfPath = foundOpf;
      } else {
        throw new Error('Invalid EPUB archive: missing .opf package document');
      }
    }

    const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';
    const opfXmlStr = await zip.file(opfPath)?.async('text');
    if (!opfXmlStr) {
      throw new Error(`Could not read EPUB package file at ${opfPath}`);
    }

    const parser = new DOMParser();
    const opfDoc = parser.parseFromString(opfXmlStr, 'application/xml');

    // 2. Extract Document Metadata
    const titleEl = opfDoc.querySelector('title, dc\\:title');
    const authorEl = opfDoc.querySelector('creator, dc\\:creator');
    const publisherEl = opfDoc.querySelector('publisher, dc\\:publisher');
    const languageEl = opfDoc.querySelector('language, dc\\:language');
    const rightsEl = opfDoc.querySelector('rights, dc\\:rights');
    const dateEl = opfDoc.querySelector('date, dc\\:date');
    const descEl = opfDoc.querySelector('description, dc\\:description');

    const cleanTitle = titleEl?.textContent?.trim() || fileName.replace(/\.epub$/i, '');
    const cleanAuthor = authorEl?.textContent?.trim();
    const cleanPublisher = publisherEl?.textContent?.trim();
    const cleanLanguage = languageEl?.textContent?.trim();
    const cleanRights = rightsEl?.textContent?.trim();
    const cleanDate = dateEl?.textContent?.trim();
    const cleanDescription = descEl?.textContent?.trim();

    // 3. Parse Manifest Items
    const manifestItems = new Map<string, { id: string; href: string; mediaType: string; properties?: string }>();
    const itemElements = Array.from(opfDoc.querySelectorAll('manifest > item'));
    for (const item of itemElements) {
      const id = item.getAttribute('id') || '';
      const rawHref = item.getAttribute('href') || '';
      const mediaType = item.getAttribute('media-type') || '';
      const properties = item.getAttribute('properties') || '';
      if (id && rawHref) {
        const normalizedHref = this.normalizeZipPath(opfDir + rawHref);
        manifestItems.set(id, { id, href: normalizedHref, mediaType, properties });
      }
    }

    // 4. Resolve and cache internal assets (pass 1: images/fonts, pass 2: CSS with rewritten url(...))
    const assetUrlMap = new Map<string, string>();
    const cssManifestItems: Array<{ href: string; mediaType: string }> = [];

    for (const [, item] of manifestItems) {
      if (this.isAssetType(item.mediaType, item.href)) {
        const isCss = item.mediaType === 'text/css' || item.href.toLowerCase().endsWith('.css');
        if (isCss) {
          cssManifestItems.push({ href: item.href, mediaType: item.mediaType });
          continue;
        }
        const fileInZip = zip.file(item.href);
        if (fileInZip) {
          try {
            const fileBytes = await fileInZip.async('uint8array');
            const mime = item.mediaType || this.inferMimeType(item.href);
            const blob = new Blob([fileBytes as any], { type: mime });
            const blobUrl = URL.createObjectURL(blob);
            this.createdBlobUrls.add(blobUrl);
            assetUrlMap.set(item.href, blobUrl);
          } catch (e) {
            console.warn(`Failed to create blob for asset ${item.href}:`, e);
          }
        }
      }
    }

    for (const cssItem of cssManifestItems) {
      const fileInZip = zip.file(cssItem.href);
      if (fileInZip) {
        try {
          const cssText = await fileInZip.async('text');
          const cssDir = cssItem.href.includes('/')
            ? cssItem.href.substring(0, cssItem.href.lastIndexOf('/') + 1)
            : '';
          const rewrittenCss = this.rewriteCssUrls(cssText, cssDir, assetUrlMap);
          const blob = new Blob([rewrittenCss], { type: 'text/css' });
          const blobUrl = URL.createObjectURL(blob);
          this.createdBlobUrls.add(blobUrl);
          assetUrlMap.set(cssItem.href, blobUrl);
        } catch (e) {
          console.warn(`Failed to create blob for CSS ${cssItem.href}:`, e);
        }
      }
    }

    // Also look for cover image in metadata or manifest
    let coverUrl: string | undefined;
    const coverMeta = opfDoc.querySelector('meta[name="cover"]');
    const coverId = coverMeta?.getAttribute('content');
    if (coverId && manifestItems.has(coverId)) {
      const coverItem = manifestItems.get(coverId)!;
      coverUrl = assetUrlMap.get(coverItem.href);
    }
    if (!coverUrl) {
      for (const [, item] of manifestItems) {
        if (
          item.properties?.includes('cover-image') ||
          item.id.toLowerCase().includes('cover') ||
          (item.href.toLowerCase().includes('cover') && item.mediaType.startsWith('image/'))
        ) {
          coverUrl = assetUrlMap.get(item.href);
          if (coverUrl) break;
        }
      }
    }

    // 5. Parse Spine Reading Order
    const spineElements = Array.from(opfDoc.querySelectorAll('spine > itemref'));
    const spineHrefs: string[] = [];

    for (const itemref of spineElements) {
      const idref = itemref.getAttribute('idref') || '';
      const manifestItem = manifestItems.get(idref);
      if (manifestItem && manifestItem.href) {
        spineHrefs.push(manifestItem.href);
      }
    }

    // Fallback if spine is empty: gather all xhtml/html documents from manifest
    if (spineHrefs.length === 0) {
      for (const [, item] of manifestItems) {
        if (item.mediaType.includes('html') || item.href.endsWith('.xhtml') || item.href.endsWith('.html')) {
          spineHrefs.push(item.href);
        }
      }
    }

    // 6. Build Outline (EPUB 3 nav.xhtml or EPUB 2 toc.ncx)
    this.outlineItems = await this.parseTableOfContents(zip, opfDoc, manifestItems, opfDir, spineHrefs);

    // 7. Parse and Prepare Chapters
    this.chapters = [];
    let totalWordCount = 0;

    for (let i = 0; i < spineHrefs.length; i++) {
      const href = spineHrefs[i];
      const fileInZip = zip.file(href);
      if (!fileInZip) continue;

      const rawContent = await fileInZip.async('text');
      const chapterDir = href.includes('/') ? href.substring(0, href.lastIndexOf('/') + 1) : '';

      // Rewrite asset paths inside this chapter's XHTML
      const processedHtml = this.rewriteChapterAssets(rawContent, chapterDir, assetUrlMap);

      // Extract plain text for word count and search
      const doc = parser.parseFromString(rawContent, 'text/html');
      const plainText = doc.body?.innerText || doc.body?.textContent || '';
      const words = plainText.trim().split(/\s+/).filter(Boolean);
      totalWordCount += words.length;

      // Extract chapter title from outline first, then headings
      let chapterTitle = `Chapter ${i + 1}`;
      const matchingOutline = this.outlineItems.find(o => o.pageNum === i + 1);
      if (matchingOutline?.title) {
        chapterTitle = matchingOutline.title;
      } else {
        const firstHeading = doc.querySelector('h1, h2, h3');
        if (firstHeading?.textContent?.trim()) {
          chapterTitle = firstHeading.textContent.trim();
        }
      }

      this.chapters.push({
        index: i,
        id: `chapter-${i}`,
        href,
        title: chapterTitle,
        htmlContent: processedHtml,
        plainText,
      });
    }

    // Fallback: check first chapter for cover image if not yet identified
    if (!coverUrl && this.chapters.length > 0) {
      const firstHtml = this.chapters[0].htmlContent;
      const match = firstHtml.match(/(?:src|xlink:href|href)=["'](blob:[^"']+)["']/i);
      if (match) {
        coverUrl = match[1];
      }
    }

    // 8. Measure chapter dimensions for zero Cumulative Layout Shift (CLS)
    await this.measureChapterHeights();

    this.metadata = {
      title: cleanTitle,
      author: cleanAuthor,
      publisher: cleanPublisher,
      language: cleanLanguage,
      rights: cleanRights,
      publicationDate: cleanDate,
      description: cleanDescription,
      coverUrl,
      format: 'epub',
      pageCount: this.chapters.length,
      wordCount: totalWordCount,
    };

    return this.metadata;
  }

  private normalizeZipPath(path: string): string {
    const parts = path.replace(/\\/g, '/').split('/');
    const resolved: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') {
        resolved.pop();
      } else {
        resolved.push(part);
      }
    }
    return resolved.join('/');
  }

  private isAssetType(mediaType: string, path: string): boolean {
    if (mediaType.startsWith('image/') || mediaType.startsWith('font/') || mediaType === 'text/css') {
      return true;
    }
    const lower = path.toLowerCase();
    return /\.(png|jpe?g|gif|svg|webp|css|woff2?|otf|ttf)$/.test(lower);
  }

  private inferMimeType(path: string): string {
    const ext = path.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'png': return 'image/png';
      case 'jpg':
      case 'jpeg': return 'image/jpeg';
      case 'gif': return 'image/gif';
      case 'svg': return 'image/svg+xml';
      case 'webp': return 'image/webp';
      case 'css': return 'text/css';
      case 'woff': return 'font/woff';
      case 'woff2': return 'font/woff2';
      case 'otf': return 'font/otf';
      case 'ttf': return 'font/ttf';
      default: return 'application/octet-stream';
    }
  }

  private rewriteCssUrls(
    cssText: string,
    baseDir: string,
    assetUrlMap: Map<string, string>
  ): string {
    return cssText.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (match, url) => {
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return match;
      const cleanUrl = url.split('#')[0].split('?')[0];
      const resolved = this.normalizeZipPath(baseDir + cleanUrl);
      const blob = assetUrlMap.get(resolved);
      return blob ? `url("${blob}")` : match;
    });
  }

  private rewriteChapterAssets(
    rawHtml: string,
    chapterDir: string,
    assetUrlMap: Map<string, string>
  ): string {
    let rewritten = rawHtml;

    // 1. Regex pass for SVG xlink:href attributes (e.g. cover images)
    rewritten = rewritten.replace(/(xlink:href\s*=\s*["'])([^"']+)(["'])/gi, (match, prefix, url, suffix) => {
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return match;
      const cleanUrl = url.split('#')[0];
      const resolved = this.normalizeZipPath(chapterDir + cleanUrl);
      const blob = assetUrlMap.get(resolved);
      if (blob) {
        return `${prefix}${blob}${suffix} href="${blob}"`;
      }
      return match;
    });

    // 2. Regex pass for standard src="..." attributes
    rewritten = rewritten.replace(/(src\s*=\s*["'])([^"']+)(["'])/gi, (match, prefix, url, suffix) => {
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return match;
      const cleanUrl = url.split('#')[0];
      const resolved = this.normalizeZipPath(chapterDir + cleanUrl);
      const blob = assetUrlMap.get(resolved);
      if (blob) {
        return `${prefix}${blob}${suffix}`;
      }
      return match;
    });

    // 3. Regex pass for stylesheet href="..." attributes
    rewritten = rewritten.replace(/(href\s*=\s*["'])([^"']+\.css(?:[?#][^"']*)?)(["'])/gi, (match, prefix, url, suffix) => {
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return match;
      const cleanUrl = url.split('#')[0];
      const resolved = this.normalizeZipPath(chapterDir + cleanUrl);
      const blob = assetUrlMap.get(resolved);
      if (blob) {
        return `${prefix}${blob}${suffix}`;
      }
      return match;
    });

    // 4. Regex pass for CSS url(...) references
    rewritten = rewritten.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (match, url) => {
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http')) return match;
      const cleanUrl = url.split('#')[0];
      const resolved = this.normalizeZipPath(chapterDir + cleanUrl);
      const blob = assetUrlMap.get(resolved);
      if (blob) {
        return `url("${blob}")`;
      }
      return match;
    });

    // 5. DOM parser pass to remap DOM elements, sanitize unsafe markup, and collect head styles
    const parser = new DOMParser();
    const doc = parser.parseFromString(rewritten, 'text/html');
    sanitizeDomSubtree(doc);

    const mediaElements = Array.from(doc.querySelectorAll('img, image, source, video, audio'));
    for (const el of mediaElements) {
      const tagName = el.tagName.toLowerCase();
      if (tagName === 'image') {
        const rawHref = el.getAttribute('xlink:href') || el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
        if (rawHref && !rawHref.startsWith('blob:') && !rawHref.startsWith('data:') && !rawHref.startsWith('http')) {
          const resolved = this.normalizeZipPath(chapterDir + rawHref.split('#')[0]);
          const blob = assetUrlMap.get(resolved);
          if (blob) {
            el.setAttribute('href', blob);
            el.setAttribute('xlink:href', blob);
            try {
              el.setAttributeNS('http://www.w3.org/1999/xlink', 'href', blob);
            } catch {}
          }
        }
      } else {
        const rawSrc = el.getAttribute('src') || '';
        if (rawSrc && !rawSrc.startsWith('blob:') && !rawSrc.startsWith('data:') && !rawSrc.startsWith('http')) {
          const resolved = this.normalizeZipPath(chapterDir + rawSrc.split('#')[0]);
          const blob = assetUrlMap.get(resolved);
          if (blob) {
            el.setAttribute('src', blob);
          }
        }
      }
    }

    const links = Array.from(doc.querySelectorAll('link[rel="stylesheet"][href]'));
    for (const link of links) {
      const rawHref = link.getAttribute('href') || '';
      if (rawHref && !rawHref.startsWith('http') && !rawHref.startsWith('blob:')) {
        const resolved = this.normalizeZipPath(chapterDir + rawHref.split('#')[0]);
        const blobUrl = assetUrlMap.get(resolved);
        if (blobUrl) {
          link.setAttribute('href', blobUrl);
        }
      }
    }

    // Extract body content or complete HTML container
    const bodyContent = doc.body?.innerHTML || rewritten;
    const headStyles = Array.from(doc.head?.querySelectorAll('style, link[rel="stylesheet"]') || [])
      .map(el => el.outerHTML)
      .join('\n');

    return `
      ${headStyles}
      <div class="epub-chapter-body">
        ${bodyContent}
      </div>
    `;
  }

  private async parseTableOfContents(
    zip: JSZip,
    opfDoc: Document,
    manifestItems: Map<string, { id: string; href: string; mediaType: string; properties?: string }>,
    _opfDir: string,
    spineHrefs: string[]
  ): Promise<DocumentOutlineItem[]> {
    // 1. Try EPUB 3 Navigation Document (properties="nav")
    let navHref = '';
    for (const [, item] of manifestItems) {
      if (item.properties?.includes('nav')) {
        navHref = item.href;
        break;
      }
    }

    if (!navHref) {
      const candidate = manifestItems.get('nav') || manifestItems.get('toc');
      if (candidate && (candidate.href.endsWith('.xhtml') || candidate.href.endsWith('.html'))) {
        navHref = candidate.href;
      }
    }

    if (navHref) {
      const navXmlStr = await zip.file(navHref)?.async('text');
      if (navXmlStr) {
        const parser = new DOMParser();
        const navDoc = parser.parseFromString(navXmlStr, 'text/html');
        const tocNav = navDoc.querySelector('nav[epub\\:type="toc"], nav#toc, nav');
        if (tocNav) {
          const navDir = navHref.includes('/') ? navHref.substring(0, navHref.lastIndexOf('/') + 1) : '';
          const parseNavList = (parentEl: Element, depth = 0): DocumentOutlineItem[] => {
            const items: DocumentOutlineItem[] = [];
            const listItems = Array.from(parentEl.children).filter(el => el.tagName.toLowerCase() === 'li');

            for (const li of listItems) {
              const a = li.querySelector(':scope > a, :scope > span');
              const title = a?.textContent?.trim() || '';
              const rawHref = a?.getAttribute('href') || '';
              let pageNum = 1;

              if (rawHref) {
                const targetPath = this.normalizeZipPath(navDir + rawHref.split('#')[0]);
                const spineIdx = spineHrefs.findIndex(h => h === targetPath);
                if (spineIdx >= 0) {
                  pageNum = spineIdx + 1;
                }
              }

              const childList = li.querySelector(':scope > ol, :scope > ul');
              const children = childList ? parseNavList(childList, depth + 1) : undefined;

              if (title) {
                items.push({
                  title,
                  pageNum,
                  level: depth,
                  href: rawHref,
                  items: children && children.length > 0 ? children : undefined,
                });
              }
            }
            return items;
          };

          const rootList = tocNav.querySelector('ol, ul');
          if (rootList) {
            return parseNavList(rootList, 0);
          }
        }
      }
    }

    // 2. Try EPUB 2 NCX Document (toc.ncx)
    let ncxHref = '';
    const spineEl = opfDoc.querySelector('spine');
    const tocId = spineEl?.getAttribute('toc');
    if (tocId && manifestItems.has(tocId)) {
      ncxHref = manifestItems.get(tocId)!.href;
    }
    if (!ncxHref) {
      for (const [, item] of manifestItems) {
        if (item.mediaType === 'application/x-dtbncx+xml' || item.href.endsWith('.ncx')) {
          ncxHref = item.href;
          break;
        }
      }
    }

    if (ncxHref) {
      const ncxXmlStr = await zip.file(ncxHref)?.async('text');
      if (ncxXmlStr) {
        const parser = new DOMParser();
        const ncxDoc = parser.parseFromString(ncxXmlStr, 'application/xml');
        const ncxDir = ncxHref.includes('/') ? ncxHref.substring(0, ncxHref.lastIndexOf('/') + 1) : '';

        const parseNavPoints = (parentElement: Element, depth = 0): DocumentOutlineItem[] => {
          const items: DocumentOutlineItem[] = [];
          const navPoints = Array.from(parentElement.querySelectorAll(':scope > navPoint'));

          for (const np of navPoints) {
            const labelText = np.querySelector('navLabel > text')?.textContent?.trim() || 'Untitled';
            const contentSrc = np.querySelector('content')?.getAttribute('src') || '';
            let pageNum = 1;

            if (contentSrc) {
              const targetPath = this.normalizeZipPath(ncxDir + contentSrc.split('#')[0]);
              const spineIdx = spineHrefs.findIndex(h => h === targetPath);
              if (spineIdx >= 0) {
                pageNum = spineIdx + 1;
              }
            }

            const children = parseNavPoints(np, depth + 1);

            items.push({
              title: labelText,
              pageNum,
              level: depth,
              href: contentSrc,
              items: children.length > 0 ? children : undefined,
            });
          }
          return items;
        };

        const navMap = ncxDoc.querySelector('navMap');
        if (navMap) {
          return parseNavPoints(navMap, 0);
        }
      }
    }

    // 3. Fallback: generate default outline based on spine chapters
    return spineHrefs.map((_href, idx) => ({
      title: `Chapter ${idx + 1}`,
      pageNum: idx + 1,
      level: 0,
    }));
  }

  private async measureChapterHeights(): Promise<void> {
    if (typeof document === 'undefined') {
      this.pageSizes = this.chapters.map(() => ({ ...this.defaultPageSize }));
      return;
    }

    this.offscreenStage = document.createElement('div');
    this.offscreenStage.id = 'epub-measurement-stage';
    this.offscreenStage.style.position = 'fixed';
    this.offscreenStage.style.left = '-99999px';
    this.offscreenStage.style.top = '0';
    this.offscreenStage.style.width = '816px';
    this.offscreenStage.style.boxSizing = 'border-box';
    this.offscreenStage.style.visibility = 'hidden';
    this.offscreenStage.style.overflow = 'hidden';
    document.body.appendChild(this.offscreenStage);

    this.pageSizes = [];

    for (const chapter of this.chapters) {
      this.offscreenStage.innerHTML = `
        <style>${EPUB_CONTENT_STYLES}</style>
        <div class="epub-page-content" style="width: 816px;">
          ${chapter.htmlContent}
        </div>
      `;
      const measured = this.offscreenStage.offsetHeight;
      const height = Math.max(measured, 800);
      this.pageSizes.push({ width: 816, height });
    }

    if (this.offscreenStage && this.offscreenStage.parentNode) {
      this.offscreenStage.parentNode.removeChild(this.offscreenStage);
      this.offscreenStage = null;
    }
  }

  getPageCount(): number {
    return this.chapters.length;
  }

  getPageSize(pageIndex: number): DocumentPageSize {
    return this.pageSizes[pageIndex] || this.defaultPageSize;
  }

  async renderPage(
    pageIndex: number,
    canvas: HTMLCanvasElement,
    options: PageRenderOptions,
    wrapper?: HTMLDivElement
  ): Promise<void> {
    if (this.isDestroyed || !wrapper) return;
    const chapter = this.chapters[pageIndex];
    if (!chapter) return;

    // Hide canvas in EPUB mode (DOM provides sharp typography and reflow)
    canvas.style.display = 'none';

    const size = this.getPageSize(pageIndex);
    const { scale, rotation } = options;

    let chapterContainer = wrapper.querySelector<HTMLDivElement>('.epub-page-content');
    if (!chapterContainer) {
      chapterContainer = document.createElement('div');
      chapterContainer.className = 'epub-page-content selectable-content';
      chapterContainer.style.position = 'absolute';
      chapterContainer.style.left = '0';
      chapterContainer.style.top = '0';
      chapterContainer.style.boxSizing = 'border-box';
      chapterContainer.style.transformOrigin = 'top left';
      wrapper.appendChild(chapterContainer);
    }

    chapterContainer.innerHTML = `
      <style>${EPUB_CONTENT_STYLES}</style>
      ${chapter.htmlContent}
    `;

    chapterContainer.style.width = `${size.width}px`;
    chapterContainer.style.minHeight = `${size.height}px`;
    chapterContainer.style.transform = getPageDomTransform(size.width, size.height, scale, rotation);
  }

  cancelRender(): void {
    // Synchronous DOM mounting
  }

  async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
    const trimmed = query.trim();
    if (!trimmed || this.chapters.length === 0) return [];

    const matchCase = Boolean(options?.matchCase);
    const needle = matchCase ? trimmed : trimmed.toLowerCase();
    const results: SearchResult[] = [];

    this.chapters.forEach((chapter) => {
      const text = matchCase ? chapter.plainText : chapter.plainText.toLowerCase();
      let pos = 0;
      let matchIdx = 0;

      while ((pos = text.indexOf(needle, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + needle.length + 40);
        const snippet = chapter.plainText.substring(start, end).replace(/\s+/g, ' ').trim();

        results.push({
          pageIndex: chapter.index,
          matchIndex: matchIdx++,
          text: `...${snippet}...`,
        });

        pos += needle.length;
        if (matchIdx >= 50) break; // Cap per-chapter matches
      }
    });

    return results;
  }

  async getOutline(): Promise<DocumentOutlineItem[]> {
    return this.outlineItems;
  }

  destroy(): void {
    this.isDestroyed = true;

    // Revoke all created Object URLs to prevent memory leaks
    this.createdBlobUrls.forEach(url => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    });
    this.createdBlobUrls.clear();

    if (this.offscreenStage && this.offscreenStage.parentNode) {
      this.offscreenStage.parentNode.removeChild(this.offscreenStage);
      this.offscreenStage = null;
    }

    this.chapters = [];
    this.pageSizes = [];
    this.outlineItems = [];
  }

  // Alias for memory discipline / tab lifecycle
  dispose(): void {
    this.destroy();
  }
}
