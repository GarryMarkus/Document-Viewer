import { useState, useRef, useEffect } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';

const appWindow = getCurrentWindow();

interface MinimalTitleBarProps {
  fileName: string;
  currentPage: number;
  numPages: number;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  isPinned: boolean;
  onTogglePin: () => void;
  onOpenFileClick: () => void;
  onMergeToMaxView: () => void;
  onOpenSearch: () => void;
  scale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  dimPages: boolean;
  onToggleDimPages: () => void;
}

export default function MinimalTitleBar({
  fileName,
  currentPage,
  numPages,
  showSidebar,
  onToggleSidebar,
  isPinned,
  onTogglePin,
  onOpenFileClick,
  onMergeToMaxView,
  onOpenSearch,
  scale,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  dimPages,
  onToggleDimPages,
}: MinimalTitleBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  const titleText = numPages > 0 ? `${currentPage} / ${numPages}: ${fileName}` : fileName;

  return (
    <header
      className="h-9 shrink-0 select-none bg-[#202020] text-[#E5E5E5] border-b border-white/10 px-2 flex items-center justify-between gap-2 z-50 relative"
      data-tauri-drag-region
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        appWindow.toggleMaximize();
      }}
    >
      {/* Left: Sidebar Toggle, Pin, Page Counter & Filename */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1" data-tauri-drag-region>
        <button
          onClick={onToggleSidebar}
          className={`w-7 h-7 rounded flex items-center justify-center transition-colors shrink-0 ${
            showSidebar
              ? 'bg-white/15 text-white'
              : 'text-[#CCCCCC] hover:bg-white/10 hover:text-white'
          }`}
          title="Toggle Thumbnails Sidebar (F9)"
          aria-label="Toggle Thumbnails Sidebar"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="9" y1="3" x2="9" y2="21" />
          </svg>
        </button>

        <button
          onClick={onTogglePin}
          className={`w-7 h-7 rounded flex items-center justify-center transition-colors shrink-0 ${
            isPinned
              ? 'bg-blue-500/25 text-blue-400'
              : 'text-[#CCCCCC] hover:bg-white/10 hover:text-white'
          }`}
          title={isPinned ? 'Unpin Window' : 'Pin Always on Top'}
          aria-label={isPinned ? 'Unpin Window' : 'Pin Always on Top'}
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill={isPinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 17v5" />
            <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
          </svg>
        </button>

        <span
          className="text-[13px] text-[#E8E8E8] font-normal truncate ml-1 tracking-tight"
          title={titleText}
          data-tauri-drag-region
        >
          {titleText}
        </span>
      </div>

      {/* Right: More Menu, Open File, Merge to Max View, Close */}
      <div className="flex items-center gap-1 shrink-0" data-tauri-drag-region>
        {/* Overflow Menu (...) */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="w-7 h-7 rounded flex items-center justify-center text-[#CCCCCC] hover:bg-white/10 hover:text-white transition-colors"
            title="More Options"
            aria-label="More Options"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="5" cy="12" r="1.5" />
              <circle cx="12" cy="12" r="1.5" />
              <circle cx="19" cy="12" r="1.5" />
            </svg>
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-8 w-48 bg-[#2B2B2B] border border-white/15 rounded-md shadow-xl py-1 text-xs text-[#E5E5E5] z-50">
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSearch();
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center justify-between"
              >
                <span>Find in Document</span>
                <span className="text-[10px] text-white/50 font-mono">Ctrl+F</span>
              </button>
              <div className="my-1 border-t border-white/10" />
              <div className="px-3 py-1 flex items-center justify-between">
                <span className="text-white/70">Zoom ({Math.round(scale * 100)}%)</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={onZoomOut}
                    className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center"
                    title="Zoom Out"
                  >
                    -
                  </button>
                  <button
                    onClick={onResetZoom}
                    className="px-1.5 h-5 rounded bg-white/10 hover:bg-white/20 text-[10px]"
                    title="Reset Zoom"
                  >
                    100%
                  </button>
                  <button
                    onClick={onZoomIn}
                    className="w-5 h-5 rounded bg-white/10 hover:bg-white/20 flex items-center justify-center"
                    title="Zoom In"
                  >
                    +
                  </button>
                </div>
              </div>
              <button
                onClick={() => {
                  onToggleDimPages();
                  setMenuOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-white/10 flex items-center justify-between"
              >
                <span>Dim Pages</span>
                <span className="text-[11px] text-blue-400">{dimPages ? 'On' : 'Off'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Open Another File in New Minimal Window */}
        <button
          onClick={onOpenFileClick}
          className="w-7 h-7 rounded flex items-center justify-center text-[#CCCCCC] hover:bg-white/10 hover:text-white transition-colors"
          title="Open Another File (Ctrl+O)"
          aria-label="Open Another File"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="12" y1="18" x2="12" y2="12" />
            <line x1="9" y1="15" x2="15" y2="15" />
          </svg>
        </button>

        {/* Merge All Windows into Max View */}
        <button
          onClick={onMergeToMaxView}
          className="h-7 px-2 rounded flex items-center gap-1.5 text-[#E5E5E5] bg-white/10 hover:bg-blue-600 hover:text-white transition-colors text-xs font-medium"
          title="Open all windows in Max View with tabs"
          aria-label="Open all windows in Max View"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 3 21 3 21 9" />
            <polyline points="9 21 3 21 3 15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
          <span className="hidden sm:inline">Max View</span>
        </button>

        {/* Close Window */}
        <button
          onClick={() => appWindow.close()}
          className="w-8 h-7 rounded flex items-center justify-center text-[#CCCCCC] hover:bg-[#C42B1C] hover:text-white transition-colors ml-0.5"
          title="Close Window"
          aria-label="Close Window"
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </header>
  );
}
