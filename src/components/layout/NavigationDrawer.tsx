import React from 'react';
import { NavDrawerTab } from './NavigationRail';
import { DocumentFormat, DocumentOutlineItem, DocumentMetadata } from '../../types/document';
import { DocumentRenderer } from '../../engine/types';
import { PDFRenderer } from '../../engine/renderers/PDFRenderer';
import { invoke } from '@tauri-apps/api/core';

interface NavigationDrawerProps {
  activeTab: NavDrawerTab;
  onClose: () => void;
  format: DocumentFormat;
  renderer?: DocumentRenderer | null;
  numPages: number;
  currentPage: number;
  onPageSelect: (page: number) => void;
  outline?: DocumentOutlineItem[];
  metadata?: DocumentMetadata;
  filePath?: string;
  bookmarks: number[];
  onToggleBookmark: (page: number) => void;
  minimalDark?: boolean;
}

export default function NavigationDrawer({
  activeTab,
  onClose,
  format,
  renderer = null,
  numPages,
  currentPage,
  onPageSelect,
  outline = [],
  metadata,
  filePath,
  bookmarks,
  onToggleBookmark,
  minimalDark = false,
}: NavigationDrawerProps) {
  const [thumbnails, setThumbnails] = React.useState<Map<number, string>>(new Map());
  const [outlineFilter, setOutlineFilter] = React.useState('');
  const thumbElementsRef = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const inFlightThumbsRef = React.useRef<Set<number>>(new Set());

  // Reset thumbnail cache whenever active renderer changes
  React.useEffect(() => {
    setThumbnails(new Map());
    inFlightThumbsRef.current.clear();
  }, [renderer]);

  // Observe visible thumbnail slots using the active PDFRenderer (avoids duplicate PDF loading)
  React.useEffect(() => {
    if (activeTab !== 'pages' || format !== 'pdf' || !(renderer instanceof PDFRenderer) || numPages === 0) {
      return;
    }

    let cancelled = false;
    const pdfRenderer = renderer;

    const generateThumbnail = async (pageNum: number) => {
      if (cancelled || inFlightThumbsRef.current.has(pageNum)) return;
      inFlightThumbsRef.current.add(pageNum);
      const dataUrl = await pdfRenderer.renderThumbnail(pageNum, 0.25);
      if (!cancelled && dataUrl) {
        setThumbnails((prev) => {
          if (prev.has(pageNum)) return prev;
          const next = new Map(prev);
          next.set(pageNum, dataUrl);
          return next;
        });
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const p = parseInt((entry.target as HTMLElement).dataset.page || '0', 10);
            if (p > 0) {
              generateThumbnail(p);
              observer.unobserve(entry.target);
            }
          }
        }
      },
      { rootMargin: '200% 0px' }
    );

    thumbElementsRef.current.forEach((el, pageNum) => {
      el.dataset.page = String(pageNum);
      observer.observe(el);
    });

    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [activeTab, format, renderer, numPages]);

  if (activeTab === 'none') return null;

  const renderOutlineItems = (items: DocumentOutlineItem[], depth = 0): React.ReactElement[] => {
    if (!items || items.length === 0) return [];
    return items
      .filter(item => !outlineFilter || item.title.toLowerCase().includes(outlineFilter.toLowerCase()))
      .map((item, idx) => {
        const isCurrentPage = item.pageNum === currentPage;
        return (
          <div key={`${depth}-${idx}`} className="select-none">
            <button
              onClick={() => item.pageNum && onPageSelect(item.pageNum)}
              className={`w-full text-left py-1.5 px-2.5 rounded text-xs transition-colors flex items-center justify-between group ${
                isCurrentPage
                  ? 'bg-primary/10 text-primary font-semibold'
                  : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
              }`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
            >
              <span className="truncate mr-2 font-medium">{item.title}</span>
              {item.pageNum && (
                <span className={`text-[10px] shrink-0 font-mono ${isCurrentPage ? 'text-primary' : 'text-on-surface-variant'}`}>
                  {item.pageNum}
                </span>
              )}
            </button>
            {item.items && item.items.length > 0 && renderOutlineItems(item.items, depth + 1)}
          </div>
        );
      });
  };

  const pagesLabel = format === 'pptx' ? 'Slide Deck' : format === 'epub' ? 'Chapters' : 'Pages';
  const itemUnit = format === 'pptx' ? 'slides' : format === 'epub' ? 'chapters' : 'pages';

  return (
    <aside className={`${minimalDark ? 'w-52 bg-[#252526] border-r border-white/10 text-[#CCCCCC]' : 'w-60 bg-surface-container-low border-r border-outline-variant'} flex flex-col shrink-0 select-none h-full z-20 transition-all duration-200`}>
      {/* Header */}
      {!minimalDark && (
        <div className="p-2.5 bg-surface-container/60 border-b border-outline-variant/60 flex items-center justify-between">
          <span className="font-semibold text-xs text-on-surface uppercase tracking-wider pl-1">
            {activeTab === 'pages' ? pagesLabel :
             activeTab === 'outline' ? (format === 'docx' ? 'Headings Map' : 'Outline') :
             activeTab === 'bookmarks' ? 'Bookmarks' : 'Properties'}
          </span>
          <button
            onClick={onClose}
            className="w-5 h-5 rounded flex items-center justify-center text-on-surface-variant hover:bg-surface-hover hover:text-on-surface transition-colors"
            title="Collapse Panel (F9)"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
        </div>
      )}

      {/* Main Drawer Body */}
      <div className="flex-1 overflow-y-auto p-2">
        {/* --- Pages / Thumbnails / Chapters Tab --- */}
        {activeTab === 'pages' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1 text-[11px] text-on-surface-variant">
              <span>{numPages} {itemUnit} total</span>
              {bookmarks.length > 0 && (
                <span className="text-secondary cursor-pointer">
                  {bookmarks.length} marked
                </span>
              )}
            </div>

            {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
              const isCurrent = pageNum === currentPage;
              const isMarked = bookmarks.includes(pageNum);
              const matchingOutline = outline.find(o => o.pageNum === pageNum);
              const chapterLabel = matchingOutline?.title || (format === 'pptx' ? `Slide ${pageNum}` : format === 'epub' ? `Chapter ${pageNum}` : `Page ${pageNum}`);

              return (
                <div
                  key={pageNum}
                  onClick={() => onPageSelect(pageNum)}
                  className="group relative flex flex-col items-center cursor-pointer transition-transform duration-150 active:scale-[0.98]"
                >
                  <div
                    ref={(el) => {
                      if (el) thumbElementsRef.current.set(pageNum, el);
                      else thumbElementsRef.current.delete(pageNum);
                    }}
                    className={`${
                      format === 'pptx' ? 'w-48 h-28' : 'w-36 h-48'
                    } bg-white dark:bg-surface-container rounded shadow-xs group-hover:shadow-md transition-all p-1 flex flex-col justify-between overflow-hidden relative border ${
                      isCurrent
                        ? 'ring-2 ring-primary border-primary shadow-sm'
                        : 'border-outline-variant'
                    }`}
                  >
                    {thumbnails.has(pageNum) ? (
                      <img src={thumbnails.get(pageNum)} alt={`Page ${pageNum}`} className="w-full h-full object-contain" />
                    ) : format === 'epub' && pageNum === 1 && metadata?.coverUrl ? (
                      <img src={metadata.coverUrl} alt={metadata?.title || 'Cover'} className="w-full h-full object-cover rounded-xs" />
                    ) : format === 'epub' ? (
                      <div className="w-full h-full flex flex-col justify-between p-2.5 bg-surface-container/50 dark:bg-[#282C33] rounded-xs select-none">
                        <div className="flex items-center justify-between">
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-surface-container-highest/80 text-on-surface-variant font-medium">
                            Ch {pageNum}
                          </span>
                          <svg className="w-3 h-3 text-on-surface-variant/70" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                          </svg>
                        </div>
                        <div className="my-auto px-1 text-center">
                          <p className="text-[10px] font-medium text-on-surface line-clamp-3 leading-snug">
                            {matchingOutline?.title || `Chapter ${pageNum}`}
                          </p>
                        </div>
                        <div className="w-full flex flex-col gap-1 opacity-20">
                          <div className="h-1 bg-current rounded-full w-full"></div>
                          <div className="h-1 bg-current rounded-full w-4/5"></div>
                          <div className="h-1 bg-current rounded-full w-3/5"></div>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-surface-container text-[10px] text-on-surface-variant">
                        <span className="font-mono">
                          {format === 'pptx' ? `Slide ${pageNum}` : pageNum}
                        </span>
                      </div>
                    )}

                    {/* Bookmark indicator */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBookmark(pageNum);
                      }}
                      className={`absolute top-1 right-1 w-5 h-5 rounded flex items-center justify-center transition-opacity ${
                        isMarked
                          ? 'text-amber-500 opacity-100'
                          : 'text-on-surface-variant opacity-0 group-hover:opacity-70 hover:opacity-100 bg-surface-container-highest/80'
                      }`}
                      title={isMarked ? "Remove Bookmark" : "Bookmark Page"}
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill={isMarked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2">
                        <path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                      </svg>
                    </button>
                  </div>
                  <span
                    className={`text-[11px] mt-1 px-1 text-center truncate max-w-[140px] transition-colors ${
                      isCurrent ? 'font-semibold text-primary' : 'text-on-surface-variant group-hover:text-on-surface'
                    }`}
                    title={chapterLabel}
                  >
                    {chapterLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* --- Outline / Headings Tab --- */}
        {activeTab === 'outline' && (
          <div className="space-y-2">
            <div className="h-7 px-2 rounded bg-surface-container flex items-center gap-1.5 text-on-surface-variant">
              <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                value={outlineFilter}
                onChange={(e) => setOutlineFilter(e.target.value)}
                placeholder="Filter outline..."
                className="w-full bg-transparent text-xs text-on-surface placeholder:text-placeholder focus:outline-none"
              />
            </div>

            {outline.length > 0 ? (
              <div className="py-1">
                {renderOutlineItems(outline)}
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-on-surface-variant">
                No outline available for this document.
              </div>
            )}
          </div>
        )}

        {/* --- Bookmarks Tab --- */}
        {activeTab === 'bookmarks' && (
          <div className="space-y-2">
            {bookmarks.length > 0 ? (
              bookmarks.map((bm) => (
                <div
                  key={bm}
                  onClick={() => onPageSelect(bm)}
                  className="p-2 rounded bg-surface-container/60 hover:bg-surface-container flex items-center justify-between cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <svg className="w-3.5 h-3.5 text-amber-500 fill-current" viewBox="0 0 24 24">
                      <path d="M19 21l-7-4.5L5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                    </svg>
                    <span className="text-xs font-medium text-on-surface">Page {bm}</span>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleBookmark(bm);
                    }}
                    className="w-4 h-4 text-on-surface-variant hover:text-error rounded flex items-center justify-center transition-colors"
                    title="Remove Bookmark"
                  >
                    ×
                  </button>
                </div>
              ))
            ) : (
              <div className="py-8 text-center text-xs text-on-surface-variant">
                No bookmarks added yet.
              </div>
            )}
          </div>
        )}

        {/* --- Properties Tab --- */}
        {activeTab === 'properties' && (
          <div className="space-y-3 p-1">
            {metadata?.coverUrl && (
              <div className="flex justify-center mb-2">
                <img
                  src={metadata.coverUrl}
                  alt="Cover"
                  className="w-24 h-36 object-cover rounded shadow-md border border-outline-variant"
                />
              </div>
            )}

            <div className="space-y-2 text-xs">
              <div className="flex flex-col">
                <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Title</span>
                <span className="text-on-surface font-medium truncate">{metadata?.title || 'Unknown Title'}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Author</span>
                <span className="text-on-surface">{metadata?.author || 'Unknown Author'}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Format</span>
                <span className="text-on-surface uppercase font-mono">{format}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-on-surface-variant text-[10px] uppercase font-semibold">
                  {format === 'pptx' ? 'Slides' : format === 'epub' ? 'Chapters' : 'Pages'}
                </span>
                <span className="text-on-surface">{numPages}</span>
              </div>
              {metadata?.fileSize && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">File Size</span>
                  <span className="text-on-surface">{metadata.fileSize}</span>
                </div>
              )}
              {metadata?.publisher && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Publisher</span>
                  <span className="text-on-surface truncate">{metadata.publisher}</span>
                </div>
              )}
              {metadata?.language && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Language</span>
                  <span className="text-on-surface uppercase">{metadata.language}</span>
                </div>
              )}
              {metadata?.publicationDate && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Publication Date</span>
                  <span className="text-on-surface">{metadata.publicationDate}</span>
                </div>
              )}
              {metadata?.rights && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Rights</span>
                  <span className="text-on-surface truncate">{metadata.rights}</span>
                </div>
              )}
              {metadata?.creator && (
                <div className="flex flex-col">
                  <span className="text-on-surface-variant text-[10px] uppercase font-semibold">Application</span>
                  <span className="text-on-surface truncate">{metadata.creator}</span>
                </div>
              )}

              {filePath && !filePath.startsWith('blob:') && (
                <div className="pt-3 border-t border-surface-container-high/60">
                  <button
                    onClick={() => {
                      invoke('show_in_folder', { path: filePath }).catch((err) => {
                        console.warn('Failed to reveal file in folder:', err);
                      });
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-surface-container hover:bg-surface-container-high text-xs text-on-surface font-medium transition-colors border border-surface-container-highest/60 shadow-xs active:scale-[0.98]"
                    title="Reveal file in Windows File Explorer"
                  >
                    <svg className="w-3.5 h-3.5 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                    </svg>
                    <span>Open File Location</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
