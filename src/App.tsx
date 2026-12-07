import { useState, useEffect, useCallback, useRef } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import TitleBar from './components/layout/TitleBar';
import MinimalTitleBar from './components/layout/MinimalTitleBar';
import CommandRibbon from './components/layout/CommandRibbon';
import NavigationRail from './components/layout/NavigationRail';
import NavigationDrawer from './components/layout/NavigationDrawer';
import StatusFooter from './components/layout/StatusFooter';
import RecentFilesView from './components/home/RecentFilesView';
import ShortcutsModal from './components/layout/ShortcutsModal';
import GoToPageModal from './components/layout/GoToPageModal';
import VirtualScrollContainer from './engine/VirtualScrollContainer';
import XlsxGridView from './components/reader/XlsxGridView';
import PresentationView from './components/reader/PresentationView';
import FPSOverlay from './components/dev/FPSOverlay';
import FloatingActionButtons from './components/reader/FloatingActionButtons';
import SearchBar from './components/reader/SearchBar';
import DocumentErrorView from './components/common/DocumentErrorView';
import DocumentLoadingView from './components/common/DocumentLoadingView';

import { DocumentFormat, RecentFileItem } from './types/document';
import { detectFormat, formatBytes, getRecentFiles, addRecentFile, removeRecentFile, updateFilePosition } from './utils/recentFiles';
import { DocumentRenderer, SearchResult } from './engine/types';
import { PDFRenderer } from './engine/renderers/PDFRenderer';
import { DOCXRenderer } from './engine/renderers/DOCXRenderer';
import { XLSXRenderer } from './engine/renderers/XLSXRenderer';
import { PPTXRenderer } from './engine/renderers/PPTXRenderer';
import { EPUBRenderer } from './engine/renderers/EPUBRenderer';
import { useTabStore, TabState } from './store/tabStore';

const appWindow = getCurrentWindow();

interface WindowDocState {
  label: string;
  path?: string | null;
  name: string;
  current_page: number;
  scale: number;
  scroll_top: number;
  temp_id?: string | null;
}

interface PendingMerge {
  docs: WindowDocState[];
  active_label: string;
}

const initialUrlParams = new URLSearchParams(window.location.search);
const INITIAL_VIEW_MODE: 'minimal' | 'max' =
  initialUrlParams.get('mode') === 'minimal' ? 'minimal' : 'max';

function App() {
  const [viewMode, setViewMode] = useState<'minimal' | 'max'>(INITIAL_VIEW_MODE);
  const [isPinned, setIsPinned] = useState(false);

  // Theme state
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem('darkMode') === 'true';
  });

  // Dim pages state (persisted per user)
  const [dimPages, setDimPages] = useState(() => {
    return localStorage.getItem('dimPages') === 'true';
  });

  const toggleDimPages = useCallback(() => {
    setDimPages(prev => {
      const next = !prev;
      localStorage.setItem('dimPages', String(next));
      return next;
    });
  }, []);

  // Central Tab Store
  const {
    tabs,
    activeTabId,
    activeTab,
    aliveTabs,
    addTab,
    closeTab,
    setActiveTab,
    updateTab,
    updateActiveTab,
    setTabScroll,
    setTabCurrentPage,
    setTabPage,
    setTabScale,
    setTabRotation,
    setTabDrawer,
    toggleTabBookmark,
  } = useTabStore();

  const [recentFiles, setRecentFiles] = useState<RecentFileItem[]>(() => getRecentFiles());

  // Search & Find State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [matchCase, setMatchCase] = useState(false);

  // Modals & Tools
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showGoToPageModal, setShowGoToPageModal] = useState(false);
  const [showFpsOverlay, setShowFpsOverlay] = useState(false);
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [isPresentationMode, setIsPresentationMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadingTabsRef = useRef<Set<string>>(new Set());
  const scrollSaveTimerRef = useRef<number | null>(null);

  // Active Tab Derived Properties
  const currentFormat: DocumentFormat = activeTab?.effectiveFormat || activeTab?.format || 'unknown';
  const scale = activeTab?.scale ?? 1.2;
  const currentPage = activeTab?.currentPage ?? 1;
  const numPages = activeTab?.numPages ?? 0;
  const rotation = activeTab?.rotation ?? 0;
  const isContinuous = activeTab?.isContinuous ?? true;
  const isDual = activeTab?.isDual ?? false;
  const drawerTab = activeTab?.drawerTab ?? 'pages';

  // Apply Dark Mode class
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('darkMode', String(darkMode));
  }, [darkMode]);

  // Apply unified application window icon once on mount
  useEffect(() => {
    const applyIcon = async () => {
      try {
        const response = await fetch('/logo.png');
        const buffer = await response.arrayBuffer();
        await appWindow.setIcon(new Uint8Array(buffer));
      } catch (e) {
        console.warn('Failed to set window icon:', e);
      }
    };
    applyIcon();
  }, []);

  // Window Maximized State tracking
  useEffect(() => {
    const checkMaximized = async () => {
      try {
        const max = await appWindow.isMaximized();
        setIsMaximized(max);
      } catch {}
    };
    checkMaximized();
    window.addEventListener('resize', checkMaximized);
    return () => window.removeEventListener('resize', checkMaximized);
  }, []);

  // Async document loader for a specific tab
  const loadTabDocument = useCallback(async (tab: TabState, password?: string) => {
    if (!tab || !tab.fileBytes || loadingTabsRef.current.has(tab.id)) {
      return;
    }
    if (tab.renderer !== null && tab.status === 'ready') {
      return;
    }

    loadingTabsRef.current.add(tab.id);

    if (tab.format === 'unknown') {
      updateTab(tab.id, {
        status: 'error',
        error: {
          type: 'unsupported',
          message: 'The file format could not be identified or is unsupported. Supported formats: PDF, DOCX, XLSX, PPTX, and EPUB.',
        },
      });
      loadingTabsRef.current.delete(tab.id);
      return;
    }

    updateTab(tab.id, { status: 'loading', error: null, isApproximatePreview: false });

    let renderFormat = tab.format;
    let finalBytes = tab.fileBytes;
    let displayUrl = tab.url;
    let cachedPdfPath = tab.cachedPdfPath;

    if (['docx', 'pptx'].includes(tab.format)) {
      if (tab.convertedBytes && tab.cachedPdfPath) {
        finalBytes = tab.convertedBytes;
        renderFormat = 'pdf';
        const pdfBlob = new Blob([finalBytes as any], { type: 'application/pdf' });
        displayUrl = URL.createObjectURL(pdfBlob);
      } else {
        if (!cachedPdfPath) {
          try {
            cachedPdfPath = (await invoke<string | null>('check_office_cache', {
              path: tab.path,
              filename: tab.name,
            })) || undefined;
          } catch {}
        }

        if (cachedPdfPath) {
          try {
            finalBytes = await invoke<Uint8Array>('read_file_bytes', { path: cachedPdfPath });
            renderFormat = 'pdf';
            const pdfBlob = new Blob([finalBytes as any], { type: 'application/pdf' });
            displayUrl = URL.createObjectURL(pdfBlob);
            updateTab(tab.id, { cachedPdfPath, convertedBytes: finalBytes });
          } catch {
            cachedPdfPath = undefined;
          }
        }

        if (!cachedPdfPath) {
          let unlisten: any;
          try {
            unlisten = await listen<{ tab_id: string; stage: string; percent: number }>(
              'conversion-job-progress',
              (event) => {
                if (event.payload.tab_id === tab.id) {
                  updateTab(tab.id, {
                    progress: {
                      status: event.payload.stage,
                      percent: event.payload.percent,
                    },
                  });
                }
              }
            );

            cachedPdfPath = await invoke<string>('convert_document_job', {
              tabId: tab.id,
              path: tab.path,
              filename: tab.name,
              bytes: tab.path ? undefined : (tab.fileBytes ? Array.from(tab.fileBytes) : undefined),
            });

            finalBytes = await invoke<Uint8Array>('read_file_bytes', { path: cachedPdfPath });
            renderFormat = 'pdf';
            const pdfBlob = new Blob([finalBytes as any], { type: 'application/pdf' });
            displayUrl = URL.createObjectURL(pdfBlob);
            updateTab(tab.id, { cachedPdfPath, convertedBytes: finalBytes });
          } catch (e: any) {
            const errStr = String(e || '');
            if (errStr.includes('Cancelled')) {
              console.log(`Conversion for tab ${tab.id} was cancelled.`);
              return;
            }
            console.warn('Office conversion failed, falling back to approximate JS renderer', e);
            updateTab(tab.id, { isApproximatePreview: true });
          } finally {
            if (unlisten) unlisten();
            updateTab(tab.id, { progress: null });
          }
        }
      }
    }

    updateTab(tab.id, { effectiveFormat: renderFormat, effectiveDocumentUrl: displayUrl });

    let r: DocumentRenderer | null = null;
    if (renderFormat === 'pdf') {
      r = new PDFRenderer();
    } else if (renderFormat === 'docx') {
      r = new DOCXRenderer();
    } else if (renderFormat === 'xlsx') {
      r = new XLSXRenderer();
    } else if (renderFormat === 'pptx') {
      r = new PPTXRenderer();
    } else if (renderFormat === 'epub') {
      r = new EPUBRenderer();
    }

    if (r) {
      try {
        const meta = await r.open(finalBytes, tab.name, password);
        const pages = r.getPageCount();
        const docOutline = await r.getOutline();

        updateTab(tab.id, {
          renderer: r,
          status: 'ready',
          error: null,
          numPages: pages,
          outline: docOutline,
          metadata: {
            ...meta,
            fileSize: formatBytes(tab.fileBytes.byteLength),
          },
        });
      } catch (e: any) {
        console.error(`Failed to load ${tab.format} in engine:`, e);
        if (e?.name === 'PasswordException' || e?.isPasswordRequired) {
          updateTab(tab.id, {
            status: 'error',
            error: {
              type: 'password',
              message: e.message || 'Password required',
              isIncorrectPassword: e.isIncorrectPassword,
            },
          });
        } else {
          updateTab(tab.id, {
            status: 'error',
            error: {
              type: 'corrupted',
              message: e?.message || 'Could not parse document structure. File may be corrupted or damaged.',
            },
          });
        }
      } finally {
        loadingTabsRef.current.delete(tab.id);
      }
    } else {
      loadingTabsRef.current.delete(tab.id);
    }
  }, [updateTab]);

  // Trigger loading when active tab needs renderer
  useEffect(() => {
    if (activeTab && activeTab.status === 'loading' && activeTab.renderer === null) {
      loadTabDocument(activeTab);
    }
  }, [activeTab, loadTabDocument]);

  // Unlock password-protected document
  const handleUnlockDocument = useCallback((password: string) => {
    if (!activeTab) return;
    loadTabDocument(activeTab, password);
  }, [activeTab, loadTabDocument]);

  // Retry loading current document
  const handleRetryDocument = useCallback(() => {
    if (!activeTab) return;
    updateTab(activeTab.id, { renderer: null, status: 'loading', error: null });
  }, [activeTab, updateTab]);

  // Open Document File
  const openDocumentBytes = useCallback(async (
    name: string,
    bytes: Uint8Array,
    filePath?: string,
    lastPage?: number,
    lastScrollTop?: number
  ) => {
    const format = detectFormat(name);
    const id = filePath || `${name}-${Date.now()}`;
    const blob = new Blob([bytes as any], {
      type: format === 'pdf' ? 'application/pdf' : format === 'epub' ? 'application/epub+zip' : 'application/octet-stream',
    });
    const url = URL.createObjectURL(blob);

    addTab({
      id,
      name,
      path: filePath,
      format,
      fileBytes: bytes,
      url,
      lastPage,
      lastScrollTop,
    });

    // Record in Recent Files
    const updated = addRecentFile({
      path: filePath || id,
      name,
      format,
      size: bytes.byteLength,
      lastOpened: Date.now(),
      lastPage: lastPage || 1,
      lastScrollTop: lastScrollTop || 0,
    });
    setRecentFiles(updated);
  }, [addTab]);

  // Open any file in its own minimal reader window
  const openInMinimalWindow = useCallback(async (
    name: string,
    filePath?: string,
    bytes?: Uint8Array,
    lastPage?: number,
    lastScrollTop?: number
  ) => {
    try {
      await invoke('open_minimal_window', {
        path: filePath ?? null,
        name,
        bytes: filePath ? null : (bytes ? Array.from(bytes) : null),
        lastPage: lastPage ?? null,
        lastScrollTop: lastScrollTop ?? null,
      });
    } catch (e) {
      console.error('Failed to open minimal window, falling back to tab:', e);
      if (bytes) {
        await openDocumentBytes(name, bytes, filePath, lastPage, lastScrollTop);
      }
    }
  }, [openDocumentBytes]);

  // Apply merged windows into tabs in Max View
  const applyMergedDocs = useCallback(async (merge: PendingMerge) => {
    setViewMode('max');
    let targetActiveId: string | undefined;

    for (const doc of merge.docs) {
      try {
        let fileBytes: Uint8Array | undefined;
        if (doc.path) {
          fileBytes = await invoke<Uint8Array>('read_file_bytes', { path: doc.path });
        } else if (doc.temp_id) {
          fileBytes = await invoke<Uint8Array>('take_temp_file_bytes', { tempId: doc.temp_id });
        }
        if (fileBytes) {
          const tabId = doc.path || `${doc.name}-${Date.now()}`;
          await openDocumentBytes(doc.name, fileBytes, doc.path || undefined, doc.current_page, doc.scroll_top);
          if (doc.scale && doc.scale !== 1.2) {
            setTabScale(tabId, doc.scale);
          }
          if (doc.label === merge.active_label) {
            targetActiveId = tabId;
          }
        }
      } catch (e) {
        console.error('Failed to restore merged window:', doc.name, e);
      }
    }

    if (targetActiveId) {
      setActiveTab(targetActiveId);
    }
  }, [openDocumentBytes, setTabScale, setActiveTab]);

  // Initialize window (minimal window doc, pending merge, or startup CLI file)
  useEffect(() => {
    const initWindow = async () => {
      try {
        if (INITIAL_VIEW_MODE === 'minimal') {
          const docState = await invoke<WindowDocState | null>('get_window_doc_state', {
            label: appWindow.label,
          });
          if (docState) {
            let fileBytes: Uint8Array | undefined;
            if (docState.path) {
              fileBytes = await invoke<Uint8Array>('read_file_bytes', { path: docState.path });
            } else if (docState.temp_id) {
              fileBytes = await invoke<Uint8Array>('take_temp_file_bytes', { tempId: docState.temp_id });
            }
            if (fileBytes) {
              await openDocumentBytes(
                docState.name,
                fileBytes,
                docState.path || undefined,
                docState.current_page,
                docState.scroll_top
              );
            }
          }
          return;
        }

        const pending = await invoke<PendingMerge | null>('take_pending_merge');
        if (pending && pending.docs.length > 0) {
          await applyMergedDocs(pending);
          return;
        }

        if (appWindow.label === 'main') {
          const filePath = await invoke<string | null>('check_startup_file');
          if (filePath) {
            const name = filePath.split(/[\\/]/).pop() || 'Document.pdf';
            setViewMode('minimal');
            await invoke('register_minimal_window', {
              doc: {
                label: appWindow.label,
                path: filePath,
                name,
                current_page: 1,
                scale: 1.2,
                scroll_top: 0,
                temp_id: null,
              },
            });
            const fileBytes = await invoke<Uint8Array>('read_file_bytes', { path: filePath });
            await openDocumentBytes(name, fileBytes, filePath);
          }
        }
      } catch (e) {
        console.error('Failed to initialize window:', e);
      }
    };
    initWindow();
  }, [openDocumentBytes, applyMergedDocs]);

  // Listen for merge-windows event when Max View window is already open
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<PendingMerge>('merge-windows', (event) => {
      if (event.payload && event.payload.docs?.length > 0) {
        applyMergedDocs(event.payload);
      }
    }).then((u) => { unlisten = u; }).catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [applyMergedDocs]);

  // Sync minimal window reading state back to Rust registry
  useEffect(() => {
    if (viewMode !== 'minimal' || !activeTab) return;
    const timer = setTimeout(() => {
      invoke('update_window_doc_state', {
        label: appWindow.label,
        currentPage: activeTab.currentPage,
        scale: activeTab.scale,
        scrollTop: activeTab.scrollTop,
      }).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [viewMode, activeTab?.currentPage, activeTab?.scale, activeTab?.scrollTop]);

  // Merge all open minimal windows into Max View with tabs
  const handleMergeToMaxView = useCallback(async () => {
    try {
      await invoke('merge_windows_to_max_view', {
        activeLabel: appWindow.label,
        currentPage: activeTab?.currentPage ?? 1,
        scale: activeTab?.scale ?? 1.2,
        scrollTop: activeTab?.scrollTop ?? 0,
      });
    } catch (e) {
      console.error('Failed to merge windows to max view:', e);
      setViewMode('max');
    }
  }, [activeTab]);

  // Toggle Always-on-Top pin in minimal mode
  const handleTogglePin = useCallback(async () => {
    try {
      const next = !isPinned;
      await appWindow.setAlwaysOnTop(next);
      setIsPinned(next);
    } catch (e) {
      console.warn('Failed to toggle always-on-top:', e);
    }
  }, [isPinned]);

  // Open from native File object
  const openNativeFile = useCallback(async (file: File) => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const diskPath = (file as any).path || undefined;
    if (viewMode === 'minimal' || tabs.length === 0) {
      await openInMinimalWindow(file.name, diskPath, bytes);
    } else {
      await openDocumentBytes(file.name, bytes, diskPath);
    }
  }, [viewMode, tabs.length, openInMinimalWindow, openDocumentBytes]);

  // Native window drag-and-drop listener to always capture absolute file paths
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    appWindow.onDragDropEvent(async (event) => {
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setIsDragging(true);
        return;
      }
      if (event.payload.type === 'leave') {
        setIsDragging(false);
        return;
      }
      if (event.payload.type === 'drop') {
        setIsDragging(false);
        const paths = event.payload.paths;
        if (paths && paths.length > 0) {
          for (const filePath of paths) {
            const name = filePath.split(/[\\/]/).pop() || 'Document';
            try {
              if (viewMode === 'minimal' || tabs.length === 0) {
                await openInMinimalWindow(name, filePath);
              } else {
                const fileBytes = await invoke<Uint8Array>('read_file_bytes', { path: filePath });
                await openDocumentBytes(name, fileBytes, filePath);
              }
            } catch (e) {
              console.error('Failed to load dropped file:', e);
            }
          }
        }
      }
    }).then(u => { unlisten = u; }).catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, [viewMode, tabs.length, openInMinimalWindow, openDocumentBytes]);

  // Open from Recent Files -> always opens in its own minimal window
  const handleSelectRecent = useCallback(async (item: RecentFileItem) => {
    if (item.path && !item.path.startsWith('blob:')) {
      await openInMinimalWindow(item.name, item.path, undefined, item.lastPage, item.lastScrollTop);
      return;
    }
    fileInputRef.current?.click();
  }, [openInMinimalWindow]);

  // Drag and drop handlers (DOM fallback for non-Tauri browser dev; Tauri uses onDragDropEvent)
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const isTauriRuntime = typeof (window as any).__TAURI_INTERNALS__?.transformCallback === 'function';
    if (isTauriRuntime) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      const diskPath = (file as any).path || undefined;
      file.arrayBuffer().then(buf => {
        const bytes = new Uint8Array(buf);
        if (viewMode === 'minimal' || tabs.length === 0) {
          openInMinimalWindow(file.name, diskPath, bytes);
        } else {
          openDocumentBytes(file.name, bytes, diskPath);
        }
      });
    }
  };

  // Track passive scroll page change without triggering smooth-scroll jumps
  const handleScrollPageChange = useCallback((tabId: string, tabPath: string | undefined, scrollTop: number, page: number) => {
    setTabCurrentPage(tabId, page);
    if (tabPath) {
      updateFilePosition(tabPath, page, scrollTop);
    }
  }, [setTabCurrentPage]);

  // Explicit page jump (Go To Page, Outline, Search, Page buttons, Shortcuts)
  const handlePageChange = (page: number) => {
    if (!activeTab) return;
    setTabPage(activeTab.id, page);
    if (activeTab.path) {
      updateFilePosition(activeTab.path, page, activeTab.scrollTop);
    }
  };

  // Debounced in-document search runner
  useEffect(() => {
    const renderer = activeTab?.renderer;
    if (!renderer || !searchQuery.trim()) {
      setSearchResults([]);
      setActiveSearchIndex(0);
      setIsSearching(false);
      return;
    }

    let isCancelled = false;
    setIsSearching(true);

    const timer = setTimeout(async () => {
      try {
        const results = await renderer.search(searchQuery.trim(), { matchCase });
        if (!isCancelled) {
          setSearchResults(results);
          setActiveSearchIndex(0);
          setIsSearching(false);

          if (results.length > 0) {
            const firstResult = results[0];
            const targetPage = firstResult.pageIndex + 1;
            handlePageChange(targetPage);
          }
        }
      } catch (err) {
        console.error('Search error in document:', err);
        if (!isCancelled) setIsSearching(false);
      }
    }, 200);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab?.renderer, searchQuery, matchCase]);

  const handleNextSearch = useCallback(() => {
    if (searchResults.length === 0) return;
    const nextIdx = (activeSearchIndex + 1) % searchResults.length;
    setActiveSearchIndex(nextIdx);
    const targetPage = searchResults[nextIdx].pageIndex + 1;
    handlePageChange(targetPage);
  }, [searchResults, activeSearchIndex]);

  const handlePrevSearch = useCallback(() => {
    if (searchResults.length === 0) return;
    const prevIdx = (activeSearchIndex - 1 + searchResults.length) % searchResults.length;
    setActiveSearchIndex(prevIdx);
    const targetPage = searchResults[prevIdx].pageIndex + 1;
    handlePageChange(targetPage);
  }, [searchResults, activeSearchIndex]);

  // Automated Scroll Benchmark Runner
  const runScrollBenchmark = async () => {
    const container = document.querySelector('.virtual-scroll-viewport') as HTMLElement;
    if (!container) return;
    setIsBenchmarking(true);

    const startTime = performance.now();
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const duration = 2500;

    return new Promise<void>((resolve) => {
      const scrollStep = (time: number) => {
        const elapsed = time - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const wave = Math.sin(progress * Math.PI);
        container.scrollTop = wave * maxScroll;

        if (progress < 1) {
          requestAnimationFrame(scrollStep);
        } else {
          setIsBenchmarking(false);
          resolve();
        }
      };
      requestAnimationFrame(scrollStep);
    });
  };

  // Global Keyboard Shortcuts & Gestures
  const liveScaleRef = useRef(scale);
  useEffect(() => {
    liveScaleRef.current = scale;
  }, [scale]);

  const stateRef = useRef({
    isContinuous,
    isDual,
    rotation,
    drawerTab,
    isPresentationMode,
    currentPage,
    numPages,
    activeTabId,
    currentFormat,
    isSearchOpen,
    showShortcuts,
    showGoToPageModal,
    handleNextSearch,
    handlePrevSearch,
    handlePageChange,
    tabs,
    scale,
    activeTab,
  });
  useEffect(() => {
    stateRef.current = {
      isContinuous,
      isDual,
      rotation,
      drawerTab,
      isPresentationMode,
      currentPage,
      numPages,
      activeTabId,
      currentFormat,
      isSearchOpen,
      showShortcuts,
      showGoToPageModal,
      handleNextSearch,
      handlePrevSearch,
      handlePageChange,
      tabs,
      scale,
      activeTab,
    };
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable;

      // PPTX Slideshow
      if (e.key === 'F5' && stateRef.current.currentFormat === 'pptx') {
        e.preventDefault();
        setIsPresentationMode(true);
        return;
      }

      // FPS Overlay
      if (e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'D') {
        e.preventDefault();
        setShowFpsOverlay(v => !v);
        return;
      }

      // ===== 1. Standard Tab & Window Shortcuts =====
      // Ctrl + W / Ctrl + F4: Close current active tab
      if ((e.ctrlKey && e.key.toLowerCase() === 'w') || (e.ctrlKey && e.key === 'F4')) {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          closeTab(stateRef.current.activeTabId);
        }
        return;
      }

      // Ctrl + T / Ctrl + O: New Tab / Open file dialog
      if (e.ctrlKey && !e.shiftKey && (e.key.toLowerCase() === 't' || e.key.toLowerCase() === 'o')) {
        e.preventDefault();
        fileInputRef.current?.click();
        return;
      }

      // Ctrl + Tab / Ctrl + Shift + Tab / Ctrl + PageDown / Ctrl + PageUp: Cycle tabs
      if (e.ctrlKey && (e.key === 'Tab' || e.key === 'PageDown' || e.key === 'PageUp')) {
        const currentTabs = stateRef.current.tabs;
        if (currentTabs.length > 1) {
          e.preventDefault();
          const currentIndex = currentTabs.findIndex(t => t.id === stateRef.current.activeTabId);
          const isBack = e.shiftKey || e.key === 'PageUp';
          const nextIndex = isBack
            ? (currentIndex - 1 + currentTabs.length) % currentTabs.length
            : (currentIndex + 1) % currentTabs.length;
          setActiveTab(currentTabs[nextIndex].id);
          return;
        }
      }

      // Ctrl + 1..9: Direct tab switching (1-8 first tabs, 9 last tab, supports Numpad)
      const isDigit = e.key >= '1' && e.key <= '9';
      const isNumpadDigit = e.code.startsWith('Numpad') && e.code.length === 7 && e.code[6] >= '1' && e.code[6] <= '9';
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (isDigit || isNumpadDigit)) {
        const currentTabs = stateRef.current.tabs;
        if (currentTabs.length > 0) {
          e.preventDefault();
          const digit = isDigit ? parseInt(e.key, 10) : parseInt(e.code[6], 10);
          const targetIndex = digit === 9 ? currentTabs.length - 1 : Math.min(digit - 1, currentTabs.length - 1);
          if (currentTabs[targetIndex]) {
            setActiveTab(currentTabs[targetIndex].id);
          }
          return;
        }
      }

      // ===== 2. Search & Modals =====
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsSearchOpen(true);
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setShowGoToPageModal(true);
        return;
      }
      if (e.key === 'F3') {
        e.preventDefault();
        if (e.shiftKey) {
          stateRef.current.handlePrevSearch();
        } else {
          stateRef.current.handleNextSearch();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (stateRef.current.isSearchOpen) {
          setIsSearchOpen(false);
          return;
        }
        if (stateRef.current.showShortcuts) {
          setShowShortcuts(false);
          return;
        }
        if (stateRef.current.showGoToPageModal) {
          setShowGoToPageModal(false);
          return;
        }
        if (stateRef.current.isPresentationMode) {
          setIsPresentationMode(false);
          return;
        }
        if (stateRef.current.activeTabId && stateRef.current.drawerTab !== 'none') {
          setTabDrawer(stateRef.current.activeTabId, 'none');
          return;
        }
      }
      if (!isTyping && e.key === '?') {
        e.preventDefault();
        setShowShortcuts(v => !v);
        return;
      }

      // ===== 3. Standard Document Tools & Actions =====
      // Ctrl + P: Print document
      if (e.ctrlKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        window.print();
        return;
      }

      // Ctrl + B: Toggle navigation sidebar drawer (Pages / Outline / Bookmarks)
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabDrawer(stateRef.current.activeTabId, stateRef.current.drawerTab === 'none' ? 'pages' : 'none');
        }
        return;
      }

      // Ctrl + D: Toggle bookmark for current page
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const st = stateRef.current;
        if (st.activeTabId && st.currentPage) {
          toggleTabBookmark(st.activeTabId, st.currentPage);
        }
        return;
      }

      // Ctrl + R: Reload current document
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        if (stateRef.current.activeTab) {
          loadTabDocument(stateRef.current.activeTab);
        }
        return;
      }

      // Ctrl + Shift + L: Toggle Dark / Light theme
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setDarkMode(d => !d);
        return;
      }

      // ===== 4. Zoom Controls (Keyboard + Numpad) =====
      const isZoomIn = e.ctrlKey && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd');
      const isZoomOut = e.ctrlKey && (e.key === '-' || e.code === 'NumpadSubtract');
      const isZoomReset = e.ctrlKey && (e.key === '0' || e.code === 'Numpad0');

      if (isZoomIn) {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabScale(stateRef.current.activeTabId, Math.min(5.0, stateRef.current.scale + 0.15));
        }
        return;
      }
      if (isZoomOut) {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabScale(stateRef.current.activeTabId, Math.max(0.2, stateRef.current.scale - 0.15));
        }
        return;
      }
      if (isZoomReset) {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabScale(stateRef.current.activeTabId, 1.0);
        }
        return;
      }

      // Fullscreen & Drawer legacy shortcuts
      if (e.key === 'F11') {
        e.preventDefault();
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabDrawer(stateRef.current.activeTabId, stateRef.current.drawerTab === 'none' ? 'pages' : 'none');
        }
        return;
      }
      if (!isTyping && (e.key === 'c' || e.key === 'C')) {
        if (stateRef.current.activeTabId) {
          updateActiveTab({ isContinuous: !stateRef.current.isContinuous });
        }
        return;
      }
      if (!isTyping && (e.key === 'd' || e.key === 'D')) {
        if (stateRef.current.activeTabId) {
          updateActiveTab({ isDual: !stateRef.current.isDual });
        }
        return;
      }
      if (e.ctrlKey && e.key === 'ArrowRight') {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabRotation(stateRef.current.activeTabId, (stateRef.current.rotation + 90) % 360);
        }
        return;
      }
      if (e.ctrlKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        if (stateRef.current.activeTabId) {
          setTabRotation(stateRef.current.activeTabId, (stateRef.current.rotation + 270) % 360);
        }
        return;
      }

      // ===== 5. Standard Document Navigation Shortcuts =====
      const st = stateRef.current;

      // Ctrl + Home: Jump to page 1 in all modes
      if (e.ctrlKey && e.key === 'Home') {
        e.preventDefault();
        st.handlePageChange(1);
        const viewport = document.querySelector('.virtual-scroll-viewport');
        if (viewport) viewport.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Ctrl + End: Jump to last page in all modes
      if (e.ctrlKey && e.key === 'End') {
        e.preventDefault();
        if (st.numPages > 0) {
          st.handlePageChange(st.numPages);
        }
        const viewport = document.querySelector('.virtual-scroll-viewport');
        if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
        return;
      }

      // Space / Shift + Space: Scroll down / up one page screen
      if (!isTyping && e.key === ' ' && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          if (!st.isContinuous && st.numPages > 0) {
            st.handlePageChange(Math.max(st.currentPage - 1, 1));
          } else {
            const viewport = document.querySelector('.virtual-scroll-viewport');
            if (viewport) viewport.scrollBy({ top: -viewport.clientHeight * 0.85, behavior: 'smooth' });
          }
        } else {
          if (!st.isContinuous && st.numPages > 0) {
            st.handlePageChange(Math.min(st.currentPage + 1, st.numPages));
          } else {
            const viewport = document.querySelector('.virtual-scroll-viewport');
            if (viewport) viewport.scrollBy({ top: viewport.clientHeight * 0.85, behavior: 'smooth' });
          }
        }
        return;
      }

      // PageDown / PageUp across all modes (continuous and single-page)
      if (!isTyping && (e.key === 'PageDown' || e.key === 'PageUp') && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const isUp = e.key === 'PageUp';
        if (!st.isContinuous && st.numPages > 0) {
          const step = st.isDual ? 2 : 1;
          const target = isUp ? Math.max(st.currentPage - step, 1) : Math.min(st.currentPage + step, st.numPages);
          st.handlePageChange(target);
        } else {
          const viewport = document.querySelector('.virtual-scroll-viewport');
          if (viewport) {
            viewport.scrollBy({ top: (isUp ? -1 : 1) * viewport.clientHeight * 0.85, behavior: 'smooth' });
          }
        }
        return;
      }

      // Home / End (without Ctrl) across all modes
      if (!isTyping && (e.key === 'Home' || e.key === 'End') && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const isHome = e.key === 'Home';
        if (isHome) {
          st.handlePageChange(1);
          const viewport = document.querySelector('.virtual-scroll-viewport');
          if (viewport) viewport.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          if (st.numPages > 0) {
            st.handlePageChange(st.numPages);
          }
          const viewport = document.querySelector('.virtual-scroll-viewport');
          if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' });
        }
        return;
      }

      // Arrow keys navigation in single / dual page mode
      if (!isTyping && !st.isContinuous && st.numPages > 0 && st.activeTabId) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          const step = st.isDual ? 2 : 1;
          const next = Math.min(st.currentPage + step, st.numPages);
          st.handlePageChange(next);
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          const step = st.isDual ? 2 : 1;
          const prev = Math.max(st.currentPage - step, 1);
          st.handlePageChange(prev);
        }
      }
    };

    // Smooth Touchpad Pinch-to-Zoom & Ctrl + Wheel Zoom, plus Shift + Wheel horizontal scroll
    const handleWheel = (e: WheelEvent) => {
      // Shift + Wheel: horizontal scroll
      if (e.shiftKey && !e.ctrlKey) {
        const viewport = (e.target as HTMLElement)?.closest('.virtual-scroll-viewport') as HTMLElement | null;
        if (viewport && e.deltaY !== 0) {
          viewport.scrollLeft += e.deltaY;
          e.preventDefault();
          return;
        }
      }

      // Pinch to Zoom (Touchpads emit ctrlKey with fine fractional deltaY)
      // and physical mouse wheel zoom (ctrlKey with larger ±100 deltaY)
      if (e.ctrlKey) {
        e.preventDefault();
        e.stopPropagation();

        const activeId = stateRef.current.activeTabId;
        if (!activeId) return;

        // Normalize delta across deltaMode (0 = pixels, 1 = lines, 2 = pages)
        let delta = e.deltaY;
        if (e.deltaMode === 1) {
          delta *= 33;
        } else if (e.deltaMode === 2) {
          delta *= 600;
        }

        // Distinguish precision trackpad fine pinch (|delta| < 40) vs physical notched wheel (|delta| >= 40)
        const isNotchedWheel = Math.abs(delta) >= 40;
        const sensitivity = isNotchedWheel ? 0.0018 : 0.008;
        const factor = Math.exp(-delta * sensitivity);

        const currentScale = liveScaleRef.current;
        const newScale = Math.min(5.0, Math.max(0.2, currentScale * factor));
        liveScaleRef.current = newScale;

        setTabScale(activeId, Math.round(newScale * 1000) / 1000);
      }
    };

    // Support WebKit/Trackpad gesture events where supported
    const handleGesture = (e: any) => {
      e.preventDefault();
      const activeId = stateRef.current.activeTabId;
      if (activeId && e.scale) {
        const currentScale = liveScaleRef.current;
        const factor = e.scale > 1 ? 1.025 : 0.975;
        const newScale = Math.min(5.0, Math.max(0.2, currentScale * factor));
        liveScaleRef.current = newScale;
        setTabScale(activeId, Math.round(newScale * 1000) / 1000);
      }
    };

    // Mouse Side Navigation Buttons (Button 3 = Back, Button 4 = Forward)
    const handleMouseNav = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        const st = stateRef.current;
        if (st.currentPage > 1) {
          st.handlePageChange(st.currentPage - 1);
        }
      } else if (e.button === 4) {
        e.preventDefault();
        const st = stateRef.current;
        if (st.currentPage < st.numPages) {
          st.handlePageChange(st.currentPage + 1);
        }
      }
    };

    const handleGestureStart = (e: Event) => e.preventDefault();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('wheel', handleWheel, { passive: false, capture: true });
    window.addEventListener('mouseup', handleMouseNav);
    window.addEventListener('auxclick', handleMouseNav);
    window.addEventListener('gesturestart', handleGestureStart, { passive: false });
    window.addEventListener('gesturechange', handleGesture, { passive: false });
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('wheel', handleWheel, true);
      window.removeEventListener('mouseup', handleMouseNav);
      window.removeEventListener('auxclick', handleMouseNav);
      window.removeEventListener('gesturestart', handleGestureStart);
      window.removeEventListener('gesturechange', handleGesture);
    };
  }, [
    updateActiveTab,
    setTabScale,
    setTabRotation,
    setTabDrawer,
    toggleTabBookmark,
    closeTab,
    setActiveTab,
    loadTabDocument,
  ]);

  return (
    <div
      className={`window-frame ${isDragging ? 'drag-over-active' : ''} ${isMaximized ? 'maximized' : ''}`}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      {/* 1. TitleBar: Minimal Reader Bar vs Full WinUI TitleBar + Ribbon */}
      {viewMode === 'minimal' && activeTab ? (
        <MinimalTitleBar
          fileName={activeTab.name}
          currentPage={currentPage}
          numPages={numPages}
          showSidebar={drawerTab !== 'none'}
          onToggleSidebar={() => setTabDrawer(activeTab.id, drawerTab === 'none' ? 'pages' : 'none')}
          isPinned={isPinned}
          onTogglePin={handleTogglePin}
          onOpenFileClick={() => fileInputRef.current?.click()}
          onMergeToMaxView={handleMergeToMaxView}
          onOpenSearch={() => setIsSearchOpen(true)}
          scale={scale}
          onZoomIn={() => setTabScale(activeTab.id, Math.min(5.0, scale + 0.15))}
          onZoomOut={() => setTabScale(activeTab.id, Math.max(0.2, scale - 0.15))}
          onResetZoom={() => setTabScale(activeTab.id, 1.0)}
          dimPages={dimPages}
          onToggleDimPages={toggleDimPages}
        />
      ) : (
        <>
          <TitleBar
            tabs={tabs}
            activeTabId={activeTabId}
            onSelectTab={setActiveTab}
            onCloseTab={closeTab}
            onOpenFileClick={() => fileInputRef.current?.click()}
            searchQuery={searchQuery}
            onSearchChange={(q) => {
              setSearchQuery(q);
              if (q.trim()) setIsSearchOpen(true);
            }}
            onSearchFocus={() => setIsSearchOpen(true)}
            darkMode={darkMode}
            onToggleDarkMode={() => setDarkMode(d => !d)}
          />

          {activeTab && (
            <CommandRibbon
              format={currentFormat}
              currentPage={currentPage}
              numPages={numPages}
              onPageChange={handlePageChange}
              scale={scale}
              onZoomIn={() => setTabScale(activeTab.id, Math.min(5.0, scale + 0.15))}
              onZoomOut={() => setTabScale(activeTab.id, Math.max(0.2, scale - 0.15))}
              onResetZoom={() => setTabScale(activeTab.id, 1.0)}
              onFitWidth={() => setTabScale(activeTab.id, 1.2)}
              isContinuous={isContinuous}
              onToggleContinuous={() => updateActiveTab({ isContinuous: !isContinuous })}
              isDual={isDual}
              onToggleDual={() => updateActiveTab({ isDual: !isDual })}
              rotation={rotation}
              onRotate={() => setTabRotation(activeTab.id, (rotation + 90) % 360)}
              onOpenFileClick={() => fileInputRef.current?.click()}
              onPrint={() => window.print()}
              wordCount={activeTab.metadata?.wordCount}
              sheetCount={currentFormat === 'xlsx' ? numPages : undefined}
              onStartPresentation={() => setIsPresentationMode(true)}
              dimPages={dimPages}
              onToggleDimPages={toggleDimPages}
            />
          )}
        </>
      )}

      {/* 3. Main Workspace Area */}
      <div className="flex flex-1 min-w-0 overflow-hidden relative">
        {activeTab ? (
          <>
            {/* Left Navigation Rail (48px) - hidden in minimal mode */}
            {viewMode !== 'minimal' && (
              <NavigationRail
                activeTab={drawerTab}
                onTabChange={(tab) => setTabDrawer(activeTab.id, tab)}
                format={currentFormat}
                onOpenShortcuts={() => setShowShortcuts(true)}
              />
            )}

            {/* Expandable Navigation Drawer */}
            {(viewMode !== 'minimal' || currentFormat !== 'xlsx') && (
              <NavigationDrawer
                activeTab={drawerTab}
                onClose={() => setTabDrawer(activeTab.id, 'none')}
                format={currentFormat}
                renderer={activeTab.renderer}
                numPages={numPages}
                currentPage={currentPage}
                onPageSelect={handlePageChange}
                outline={activeTab.outline}
                metadata={activeTab.metadata || undefined}
                filePath={activeTab.path}
                bookmarks={activeTab.bookmarks}
                onToggleBookmark={(pageNum) => toggleTabBookmark(activeTab.id, pageNum)}
                minimalDark={viewMode === 'minimal'}
              />
            )}

            {/* Document Canvas / Grid Bed (keeps up to 5 recently used tab views mounted) */}
            <div className="flex-1 min-w-0 relative h-full bg-background">
              {aliveTabs.map((tab) => {
                const isTabActive = tab.id === activeTabId;
                return (
                  <div
                    key={tab.id}
                    className={isTabActive ? 'h-full w-full relative' : 'hidden'}
                    style={{ display: isTabActive ? 'block' : 'none' }}
                  >
                    {tab.error ? (
                      <DocumentErrorView
                        fileName={tab.name}
                        format={tab.effectiveFormat}
                        error={tab.error}
                        onRetry={handleRetryDocument}
                        onUnlock={handleUnlockDocument}
                        onOpenFile={() => fileInputRef.current?.click()}
                        onCloseTab={() => closeTab(tab.id)}
                      />
                    ) : (
                      <>
                        {tab.status === 'loading' && (
                          <DocumentLoadingView
                            fileName={tab.name}
                            format={tab.effectiveFormat}
                            statusText={tab.progress?.status || 'Loading document...'}
                            percent={tab.progress?.percent || 15}
                            onCancel={() => closeTab(tab.id)}
                          />
                        )}

                        {tab.isApproximatePreview && (
                          <div className="absolute top-0 left-0 right-0 z-40 bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-xs px-4 py-2 text-center border-b border-amber-200 dark:border-amber-700 shadow-sm flex items-center justify-center gap-2">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                            <strong>Approximate Preview Mode:</strong> Native conversion failed or file was dropped without a path. Formatting may not be perfect.
                          </div>
                        )}

                        {/* Floating In-Document Find Bar */}
                        {isTabActive && (
                          <SearchBar
                            isOpen={isSearchOpen}
                            onClose={() => setIsSearchOpen(false)}
                            query={searchQuery}
                            onQueryChange={setSearchQuery}
                            matchIndex={activeSearchIndex}
                            totalMatches={searchResults.length}
                            onNext={handleNextSearch}
                            onPrev={handlePrevSearch}
                            matchCase={matchCase}
                            onToggleMatchCase={() => setMatchCase(v => !v)}
                            isSearching={isSearching}
                          />
                        )}

                        {tab.effectiveFormat === 'xlsx' && tab.renderer instanceof XLSXRenderer ? (
                          <XlsxGridView
                            renderer={tab.renderer}
                            darkMode={darkMode}
                            scale={tab.scale}
                            activeSheetIndex={tab.currentPage - 1}
                            onSheetChange={(idx) => setTabCurrentPage(tab.id, idx + 1)}
                            onScaleChange={(s) => setTabScale(tab.id, s)}
                            searchQuery={isSearchOpen && isTabActive ? searchQuery : ''}
                            matchCase={matchCase}
                            activeMatchCell={
                              searchResults[activeSearchIndex]
                                ? {
                                    sheetIndex: searchResults[activeSearchIndex].pageIndex,
                                    r: searchResults[activeSearchIndex].row || 0,
                                    c: searchResults[activeSearchIndex].col || 0,
                                  }
                                : undefined
                            }
                          />
                        ) : (
                          <VirtualScrollContainer
                            renderer={tab.renderer}
                            scale={tab.scale}
                            rotation={tab.rotation}
                            isContinuous={tab.isContinuous}
                            isDual={tab.isDual}
                            currentPage={tab.currentPage}
                            goToPage={tab.goToPage}
                            goToPageSeq={tab.goToPageSeq}
                            initialScrollTop={tab.scrollTop}
                            onScrollPositionChange={(top) => {
                              setTabScroll(tab.id, top);
                              if (tab.path) {
                                if (scrollSaveTimerRef.current) {
                                  window.clearTimeout(scrollSaveTimerRef.current);
                                }
                                const targetPath = tab.path;
                                const targetPage = tab.currentPage;
                                scrollSaveTimerRef.current = window.setTimeout(() => {
                                  updateFilePosition(targetPath, targetPage, top);
                                }, 300);
                              }
                            }}
                            onPageChange={(page) => handleScrollPageChange(tab.id, tab.path, tab.scrollTop, page)}
                            onScaleChange={(s) => setTabScale(tab.id, s)}
                            darkMode={darkMode}
                            isVisible={isTabActive}
                            dimPages={dimPages}
                            searchQuery={isSearchOpen && isTabActive ? searchQuery : ''}
                            matchCase={matchCase}
                            activeMatchPageIndex={searchResults[activeSearchIndex]?.pageIndex}
                            activeMatchIndex={searchResults[activeSearchIndex]?.matchIndex}
                          />
                        )}

                        {viewMode !== 'minimal' && tab.effectiveFormat !== 'xlsx' && isTabActive && (
                          <FloatingActionButtons
                            onZoomIn={() => setTabScale(tab.id, Math.min(5.0, tab.scale + 0.15))}
                            onZoomOut={() => setTabScale(tab.id, Math.max(0.2, tab.scale - 0.15))}
                            canZoomIn={tab.scale < 4.9}
                            canZoomOut={tab.scale > 0.25}
                            darkMode={darkMode}
                          />
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          /* Empty State: Recent Files & Drag-Drop */
          <RecentFilesView
            recentFiles={recentFiles}
            onOpenFile={() => fileInputRef.current?.click()}
            onSelectRecent={handleSelectRecent}
            onRemoveRecent={(id) => setRecentFiles(removeRecentFile(id))}
            onClearRecents={() => {
              localStorage.removeItem('docs_viewer_recent_files');
              setRecentFiles([]);
            }}
          />
        )}
      </div>

      {/* 4. WinUI Status Footer */}
      {viewMode !== 'minimal' && activeTab && (
        <StatusFooter
          format={currentFormat}
          currentPage={currentPage}
          numPages={numPages}
          scale={scale}
          onScaleChange={(s) => setTabScale(activeTab.id, s)}
          fileSize={activeTab.metadata?.fileSize}
          isContinuous={isContinuous}
          onToggleContinuous={() => updateActiveTab({ isContinuous: !isContinuous })}
          isDual={isDual}
          onToggleFpsOverlay={() => setShowFpsOverlay(v => !v)}
          showFpsOverlay={showFpsOverlay}
        />
      )}

      {/* Hidden File Input */}
      <input
        type="file"
        accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.pptx,.ppt,.epub,application/pdf,application/epub+zip"
        ref={fileInputRef}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) openNativeFile(file);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Keyboard Shortcuts Dialog */}
      <ShortcutsModal
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
      />

      {/* Go to Page Modal (Ctrl+G) */}
      <GoToPageModal
        isOpen={showGoToPageModal}
        onClose={() => setShowGoToPageModal(false)}
        currentPage={currentPage}
        numPages={numPages}
        onGoToPage={handlePageChange}
      />

      {/* Fullscreen PPTX Slideshow Mode */}
      {isPresentationMode && currentFormat === 'pptx' && activeTab?.renderer instanceof PPTXRenderer && (
        <PresentationView
          renderer={activeTab.renderer}
          initialSlide={currentPage}
          onExit={() => setIsPresentationMode(false)}
        />
      )}

      {/* Dev FPS & Frame-time Overlay */}
      {showFpsOverlay && (
        <FPSOverlay
          onRunBenchmark={runScrollBenchmark}
          isBenchmarking={isBenchmarking}
        />
      )}
    </div>
  );
}

export default App;
