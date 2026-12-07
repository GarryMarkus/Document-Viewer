# Docs Reader — System Architecture & Technical Specifications

**Version**: 4.1.0  
**Target Platform**: Windows 10 / 11 (x64)  
**Author**: GarryMarkus  
**Repository**: [Document-Viewer](https://github.com/GarryMarkus/Document-Viewer.git)

---

## 1. Executive Architectural Summary

**Docs Reader** is a high-performance, completely offline desktop multi-format document reader for Windows. The application is built using a hybrid desktop architecture combining **Tauri v2** (Rust native core and Windows system integrations) with **React 19**, **TypeScript 5.8**, and **Vite 7** for the frontend user interface.

### Architectural Tenets
1. **100% Offline & Zero Telemetry**: Completely self-contained execution. No external network requests, CDNs, or cloud telemetry.
2. **Unified Rendering Abstraction (`DocumentRenderer`)**: A polymorphically implemented interface driving five distinct rendering engines (PDF, DOCX, XLSX, PPTX, EPUB) through an identical lifecycle (`open`, `getPageCount`, `getPageSize`, `renderPage`, `search`, `getOutline`, `destroy`).
3. **Zero Cumulative Layout Shift (0 CLS) Virtual Scrolling**: Strict pre-computation of chapter and page dimensions prior to rendering, directional overscan (1.5x viewport height), and debounced native device pixel ratio re-rendering.
4. **LRU-Pruned Multi-Tab Memory Management**: Concurrent multi-document workspace with strict lifecycle discipline (`MAX_ALIVE_TABS = 5`), disposing inactive renderer instances while preserving view states (scroll coordinates, zoom levels, rotation, bookmarks).
5. **Deterministic Office Conversion & Caching**: Background conversion pipeline leveraging Windows COM interop (Word/PowerPoint) with headless LibreOffice fallback, 64-bit FNV-1a content hashing, cancellable worker threads, and an LRU disk cache (500MB cap).

---

## 2. High-Level System Overview

The high-level system overview diagram below illustrates the core architectural boundaries, primary tiers, persistent data stores, and external integrations in a presentation-ready container view.

```mermaid
flowchart TB

    subgraph CLIENT_TIER ["Presentation & Client Tier"]
        USER["Desktop User & Windows Shell<br/>[Win32 File Drops / CLI Arguments]<br/>Primary User Persona & Ingestion Triggers"]
        CLIENT_UI["Desktop Client Application<br/>[React 19 / TypeScript / Vite 7]<br/>Multi-Tab Workspace, Virtual Scroll & Polymorphic Renderers"]
        WEBVIEW["Embedded Browser Engine<br/>[Microsoft Edge WebView2 Runtime]<br/>Hardware-Accelerated HTML5 Canvas, SVG & DOM Shell"]
    end

    subgraph GATEWAY_TIER ["Gateway & Security Tier"]
        TAURI_IPC["Native IPC Command Gateway<br/>[Tauri v2 IPC / Serde JSON]<br/>Secure IPC Command Dispatcher & Capability Policies"]
    end

    subgraph SERVICES_TIER ["Core Native Application Services Tier"]
        TAURI_CORE["Application Core Runtime<br/>[Rust / docs_reader_lib]<br/>Native Window Management, Startup Routing & File I/O"]
        JOB_QUEUE["Async Conversion Engine<br/>[Rust Worker Thread Pool / Mutex Queue]<br/>Cancellable Background Document Conversion Workers"]
    end

    subgraph STORAGE_TIER ["Persistence & Caching Tier"]
        LOCAL_CACHE["Document Conversion Cache<br/>[%LOCALAPPDATA% / FNV-1a Hashed PDFs]<br/>Deterministic LRU Disk Cache (500MB Cap, 7-Day TTL)"]
        LOCAL_STORE["Browser LocalStorage<br/>[Web Storage API]<br/>Theme Preferences, UI State & Recent Files Registry"]
    end

    subgraph EXTERNAL_TIER ["Host OS & External Integrations"]
        MS_OFFICE["Microsoft Office Automation<br/>[PowerShell / Word & PPT COM Interop]<br/>Native High-Fidelity Office-to-PDF Conversion"]
        LIBRE_OFFICE["LibreOffice Fallback Engine<br/>[Headless CLI / soffice.exe]<br/>Secondary Portable Document Converter"]
        WIN_SHELL["Windows Shell & Win32 APIs<br/>[explorer.exe / Win32 Job Objects]<br/>File Reveal in Folder & Process Sandboxing"]
    end

    %% User Interactions & Client Rendering
    USER -->|"User Actions & File Drops"| CLIENT_UI
    CLIENT_UI -->|"DOM & Canvas Paint Calls"| WEBVIEW
    CLIENT_UI -->|"State Persistence [JSON]"| LOCAL_STORE

    %% Client <-> Gateway IPC
    CLIENT_UI -->|"IPC Command Invocations [JSON]"| TAURI_IPC
    TAURI_IPC -->|"Native Function Calls"| TAURI_CORE
    TAURI_CORE -->|"Event Stream [conversion-job-progress]"| TAURI_IPC
    TAURI_IPC -->|"IPC Responses & Push Events"| CLIENT_UI

    %% Core Services <-> Queue & Cache
    TAURI_CORE -->|"Enqueues Conversion Tasks"| JOB_QUEUE
    TAURI_CORE -->|"Lookup / Read Cached Artifacts"| LOCAL_CACHE
    TAURI_CORE -->|"Shell Execution & Window Drag"| WIN_SHELL

    %% Queue <-> External Tools & Cache Output
    JOB_QUEUE -->|"PowerShell Interop Scripts"| MS_OFFICE
    JOB_QUEUE -->|"Headless CLI Execution"| LIBRE_OFFICE
    JOB_QUEUE -->|"Persists Converted PDF Artifacts"| LOCAL_CACHE
```

### High-Level System Architecture Summary

#### Architectural Pattern & Topology
Docs Reader follows an **Offline Desktop Hybrid Architecture**, conceptually organized into a reactive client presentation tier hosted within Microsoft Edge WebView2 and an event-driven native core service layer written in Rust via Tauri v2. Rather than relying on cloud microservices or external server infrastructure, the system functions as a completely self-contained, air-gapped desktop system where all IPC routing, concurrent task execution, document transformation, and caching occur locally on the host machine. The architecture enforces strict boundary isolation between the untrusted web frontend sandbox and the privileged native Win32/Rust subsystem through a fine-grained capability security model and asynchronous JSON-RPC IPC dispatchers.

#### Primary Request & Document Processing Lifecycle
The end-to-end request lifecycle begins when a user supplies a file through CLI arguments, system drag-and-drop, or native file pickers into the React application tier. Native documents (PDF, EPUB) and spreadsheet workbooks (XLSX) are parsed and rendered directly in-memory on the client via polymorphic TypeScript engine implementations (`PDFRenderer`, `EPUBRenderer`, `XLSXRenderer`) backed by an offset-precomputed, zero Cumulative Layout Shift (0 CLS) virtualized scroll container. Complex Office formats (DOCX, PPTX) trigger an asynchronous query across the Tauri IPC gateway into the native Rust conversion subsystem. The engine inspects a 64-bit FNV-1a content-hashed disk cache in `%LOCALAPPDATA%`; upon a cache miss, the job is submitted to a prioritized background worker thread pool (`job_queue.rs`) that orchestrates headless Microsoft Office COM automation (or LibreOffice CLI fallback) under hidden Win32 Job Object flags (`CREATE_NO_WINDOW`), streaming real-time conversion progress events back to the client before rendering the resulting PDF artifact.

#### Technology Stack Rationale
The choice of **Tauri v2** and **Rust** delivers near-instant cold startup, minimal memory overhead (<100MB baseline), and direct Win32/COM automation capabilities without bundling a heavy Chromium distribution. **React 19**, **TypeScript 5.8**, and **Vite 7** provide a modern component model with concurrent rendering features and custom virtualized 2D canvas grids (`XlsxGridView`). Document AST parsing and visual fidelity rely on production-proven, client-side libraries—**PDF.js** (utilizing web workers and offscreen canvases), **SheetJS** (custom cell grid math), and **docx-preview** (DOM section extraction)—complemented by local filesystem persistence for fast resumption and deterministic LRU cache recycling (capped at 500MB).

---

## 3. Unified Full Architecture Diagram

The unified Mermaid diagram below captures the complete end-to-end architecture across all layers: System & Infrastructure, Object-Oriented System Design (OOSD), and Runtime Data Flows.

```mermaid
flowchart TB

    %% =========================================================================
    %% 1. SYSTEM & INFRASTRUCTURE ARCHITECTURE
    %% =========================================================================
    subgraph SUB_INFRA ["1. System & Infrastructure Architecture"]
        subgraph INF_HOST ["Windows OS Host & Native Platform"]
            OS_WIN["Windows 10 / 11 (x64 Host OS)<br/>Win32 Subsystem"]
            EXPLORER["Windows Explorer Shell<br/>explorer.exe /select, path"]
            MS_WORD_COM["Microsoft Word COM Automation<br/>Word.Application (SaveAs PDF:17)"]
            MS_PPT_COM["Microsoft PowerPoint COM Automation<br/>PowerPoint.Application (SaveAs PDF:32)"]
            LIBREOFFICE["LibreOffice Headless Fallback<br/>soffice.exe --headless --convert-to pdf"]
            WIN_JOB["Windows Job Object & Process Flags<br/>CREATE_NO_WINDOW (0x08000000)"]
        end

        subgraph INF_TAURI ["Tauri v2 Native Rust Backend (src-tauri)"]
            TAURI_MAIN["Tauri Entry Point<br/>src-tauri/src/main.rs<br/>docs_reader_lib::run()"]
            TAURI_CONF["Tauri Configuration & Capabilities<br/>src-tauri/tauri.conf.json<br/>capabilities/default.json"]
            WEBVIEW2["Microsoft Edge WebView2 Runtime<br/>Chromium Embedded Frame"]
        end

        subgraph INF_IPC ["IPC Command Layer (src-tauri/src/lib.rs)"]
            CMD_STARTUP["check_startup_file()<br/>Inspects std::env::args"]
            CMD_READ_BYTES["read_file_bytes(path: String)<br/>Zero-copy IPC byte response"]
            CMD_SHOW_FOLDER["show_in_folder(path: String)<br/>Spawns explorer /select"]
            CMD_CHECK_CACHE["check_office_cache(path, filename)<br/>Fast cache lookup"]
            CMD_CONVERT_JOB["convert_document_job(tab_id, path, filename, bytes)<br/>Dispatches to thread pool"]
            CMD_CANCEL_JOB["cancel_conversion_job(tab_id)<br/>Signals AtomicBool token"]
            CMD_CONVERT_PDF["convert_office_to_pdf(path)<br/>Synchronous task wrapper"]
            CMD_CONVERT_BYTES["convert_office_bytes_to_pdf(bytes, filename)<br/>Memory conversion wrapper"]
        end

        subgraph INF_QUEUE ["Conversion Queue Subsystem (src-tauri/src/job_queue.rs)"]
            QUEUE_STATE["QUEUE_STATE (LazyLock Mutex)<br/>queue: VecDeque(JobItem)<br/>running: usize (Max 2)<br/>active_tokens: HashMap(tab_id, Arc(AtomicBool))"]
            WORKER_POOL["Background Worker Threads<br/>tauri::async_runtime::spawn_blocking"]
            EVENT_EMITTER["IPC Event Emitter<br/>app.emit(conversion-job-progress)"]
        end

        subgraph INF_CONV ["Converter & Cache Subsystem (src-tauri/src/converter.rs)"]
            FNV_HASH["fnv1a_hash(bytes: Uint8Array) -> u64<br/>64-bit FNV-1a Content Hashing"]
            CACHE_KEY_GEN["compute_file_cache_key() / compute_bytes_cache_key()<br/>Key: stem_size_mtime_hash"]
            CACHE_MGR["clean_cache(cache_dir: &Path)<br/>LRU Eviction (500MB cap, 400MB target, 7d TTL)"]
            OFFICE_EXEC["perform_office_conversion_cancellable()<br/>PowerShell COM Script / soffice runner"]
        end

        subgraph INF_PROC ["Process Utilities (src-tauri/src/process_utils.rs)"]
            PROC_SPAWN["spawn_process(program, args)<br/>Enforces CREATE_NO_WINDOW & piped stdio"]
            PROC_CANCEL["run_cancellable_process(program, args, cancelled)<br/>Periodic 40ms kill checks"]
        end

        subgraph INF_STORAGE ["Persistence, Cache & Static Assets"]
            DISK_CACHE["Disk Conversion Cache<br/>%LOCALAPPDATA%/docs_viewer_cache/conversions/*.pdf"]
            LOCAL_STORAGE["Browser LocalStorage<br/>docs_viewer_recent_files<br/>darkMode: true/false<br/>dimPages: true/false"]
            ASSET_DIR["Bundled Static Assets (public/ & dist/)<br/>pdf.worker.mjs<br/>cMaps/ & standard_fonts/<br/>wasm/ & iccs/<br/>WinUI Symbolic SVGs"]
        end
    end

    %% =========================================================================
    %% 2. OBJECT-ORIENTED SYSTEM DESIGN & CORE COMPONENTS
    %% =========================================================================
    subgraph SUB_OOSD ["2. Object-Oriented System Design (OOSD) & Core Components"]
        subgraph OOSD_TYPES ["Core Domain Entities & Contracts (src/types/ & src/engine/)"]
            T_FORMAT["DocumentFormat<br/>'pdf' | 'docx' | 'xlsx' | 'pptx' | 'epub' | 'unknown'"]
            T_METADATA["DocumentMetadata<br/>title, author, creator, producer<br/>publisher, language, rights, publicationDate<br/>coverUrl, pageCount, wordCount, fileSize"]
            T_OUTLINE["DocumentOutlineItem<br/>title: string<br/>pageNum?: number<br/>level?: number<br/>href?: string<br/>items?: DocumentOutlineItem[]"]
            T_PAGESIZE["DocumentPageSize<br/>width: number<br/>height: number"]
            T_RENDER_OPTS["PageRenderOptions<br/>scale: number<br/>rotation: number<br/>dpr?: number<br/>isPreview?: boolean"]
            T_SEARCH_RES["SearchResult<br/>pageIndex: number<br/>matchIndex: number<br/>text: string<br/>row?: number, col?: number"]
            
            INTERFACE_RENDERER["interface DocumentRenderer (src/engine/types.ts)<br/>+ format: DocumentFormat<br/>+ open(data, name, pwd): Promise(DocumentMetadata)<br/>+ getPageCount(): number<br/>+ getPageSize(pageIdx): DocumentPageSize<br/>+ renderPage(pageIdx, canvas, opts, wrapper): Promise(void)<br/>+ cancelRender(pageIdx): void<br/>+ search(query): Promise(SearchResult[])<br/>+ getOutline(): Promise(DocumentOutlineItem[])<br/>+ destroy(): void"]
        end

        subgraph OOSD_RENDERERS ["Polymorphic Renderer Implementations (src/engine/renderers/)"]
            R_PDF["PDFRenderer<br/>src/engine/renderers/PDFRenderer.ts<br/>pdfDoc: PDFDocumentProxy<br/>pageProxies: Map(number, PDFPageProxy)<br/>activeRenderTasks: Map(number, RenderTask)<br/>Uses PDF.js OffscreenCanvas & TextLayer"]
            R_DOCX["DOCXRenderer<br/>src/engine/renderers/DOCXRenderer.ts<br/>offscreenContainer: HTMLDivElement<br/>pageElements: HTMLElement[]<br/>Uses docx-preview DOM section extraction"]
            R_XLSX["XLSXRenderer<br/>src/engine/renderers/XLSXRenderer.ts<br/>workbook: XLSX.WorkBook<br/>sheets: Map(string, XlsxSheetData)<br/>activeSheetName: string<br/>Uses SheetJS + Custom 2D Canvas"]
            R_PPTX["PPTXRenderer<br/>src/engine/renderers/PPTXRenderer.ts<br/>slides: SlideData[]<br/>slideSize: DocumentPageSize (16:9)<br/>Uses JSZip OpenXML & speaker notes parser"]
            R_EPUB["EPUBRenderer<br/>src/engine/renderers/EPUBRenderer.ts<br/>chapters: SpineChapter[]<br/>createdBlobUrls: Set(string)<br/>Uses OCF container, OPF package, Nav/NCX & reflow"]
        end

        subgraph OOSD_STORE ["Central Tab Store & Lifecycle Manager (src/store/tabStore.ts)"]
            TAB_STORE["tabStore (External Store Singleton)<br/>state: tabs: TabState[], activeTabId?: string<br/>MAX_ALIVE_TABS = 5<br/>+ addTab(init)<br/>+ closeTab(id)<br/>+ setActiveTab(id)<br/>+ updateTab(id, updates)<br/>+ pruneInactiveTabs(tabs, activeId)<br/>+ setTabScroll(id, scrollTop)<br/>+ setTabPage(id, page)<br/>+ setTabScale(id, scale)<br/>+ toggleTabBookmark(id, pageNum)"]
            HOOK_TABSTORE["useTabStore() (React Hook)<br/>useSyncExternalStore binding"]
        end

        subgraph OOSD_ROOT ["Application Orchestrator (src/)"]
            C_APP["App.tsx<br/>Root Orchestrator & Global Event Bus"]
        end

        subgraph OOSD_LAYOUT ["Layout Components (src/components/layout/)"]
            C_TITLEBAR["TitleBar.tsx<br/>Window drag region<br/>Tab strip with close/aux-click<br/>Theme toggle & window controls"]
            C_RIBBON["CommandRibbon.tsx<br/>Page jumper input & zoom controls<br/>Continuous/dual view toggles<br/>Rotate, print, presentation triggers"]
            C_RAIL["NavigationRail.tsx<br/>Icon triggers: Pages, Outline, Bookmarks, Props<br/>Shortcuts modal trigger (?)"]
            C_DRAWER["NavigationDrawer.tsx<br/>Virtualized page/slide thumbnails<br/>Hierarchical TOC outline tree filter<br/>Bookmark manager & document metadata"]
            C_FOOTER["StatusFooter.tsx<br/>Document status & page indicator<br/>File size & Read Only badge<br/>Zoom slider & FPS HUD toggle"]
            C_SHORTCUTS["ShortcutsModal.tsx<br/>Searchable shortcut & gesture cheatsheet"]
            C_GOTOPAGE["GoToPageModal.tsx<br/>Direct page jump dialog (Ctrl+G)"]
        end

        subgraph OOSD_READERS ["Specialized Reader Views (src/components/reader/)"]
            C_VIRTUAL["VirtualScrollContainer.tsx<br/>Precalculated 0-CLS row offsets<br/>Directional overscan (1.5x viewport)<br/>Debounced scaling & focal preservation<br/>Touchpad & touchscreen pinch tracking"]
            C_XLSX_GRID["XlsxGridView.tsx<br/>2D virtualized HTML5 canvas grid<br/>Frozen A..Z columns & 1..N rows<br/>Formula bar (fx) & active cell inspector"]
            C_PRESENTATION["PresentationView.tsx<br/>Fullscreen slideshow deck (F5)<br/>Slide progression & speaker notes HUD"]
            C_SEARCHBAR["SearchBar.tsx<br/>Floating acrylic HUD (Ctrl+F)<br/>Match counter (X of Y) & navigation"]
            C_FABS["FloatingActionButtons.tsx<br/>Bottom-right zoom overlay controls"]
        end

        subgraph OOSD_FEEDBACK ["Feedback & Auxiliary Views (src/components/)"]
            C_RECENTS["RecentFilesView.tsx<br/>Dashboard with format badges & drop target"]
            C_LOADING["DocumentLoadingView.tsx<br/>WinUI animated ring, progress bar & cancel"]
            C_ERROR["DocumentErrorView.tsx<br/>Password unlock dialog & error states"]
            C_FPS["FPSOverlay.tsx<br/>Real-time FPS, 1% low & benchmark runner"]
            C_ICON["FormatIcon.tsx<br/>Format color chip badge renderer"]
        end

        subgraph OOSD_UTILS ["Utility & Helper Modules (src/utils/)"]
            U_RECENTS["recentFiles.ts<br/>detectFormat(fileName)<br/>formatBytes(bytes)<br/>getRecentFiles() / addRecentFile()"]
            U_SEARCH["searchHighlight.ts<br/>applySearchHighlights(root, query, ...)<br/>DOM TreeWalker highlight span injector"]
        end
    end

    %% =========================================================================
    %% 3. DATA FLOW & STATE MANAGEMENT LIFECYCLES
    %% =========================================================================
    subgraph SUB_DATAFLOW ["3. Data Flow & State Management Lifecycles"]
        subgraph DF_INGEST ["Data Flow: Document Ingestion & Loading"]
            FLOW_TRIGGER["Input Triggers:<br/>1. CLI argument (check_startup_file)<br/>2. Windows file drop (onDragDropEvent)<br/>3. Open dialog / file input (openNativeFile)<br/>4. Recent files item click (handleSelectRecent)"]
            FLOW_READ["read_file_bytes(path)<br/>Rust fs::read -> binary Uint8Array"]
            FLOW_TAB_INIT["tabStore.addTab()<br/>Initializes TabState with status: 'loading'"]
        end

        subgraph DF_CONV ["Data Flow: Office Conversion & Cache"]
            FLOW_CACHE_QUERY["check_office_cache(path, filename)<br/>Inspects hash in %LOCALAPPDATA%"]
            FLOW_JOB_DISPATCH["convert_document_job(tab_id, path, filename, bytes)<br/>Submitted to QUEUE_STATE"]
            FLOW_PROGRESS["app.emit(conversion-job-progress)<br/>Real-time percent & stage updates"]
            FLOW_CONV_OUT["PDF Output Artifact Written<br/>Cache saved -> read_file_bytes(cachedPdfPath)"]
        end

        subgraph DF_RENDER ["Data Flow: Rendering & Virtual Scroll"]
            FLOW_INSTANTIATE["Instantiate Renderer Instance<br/>PDFRenderer | DOCXRenderer | XLSXRenderer | PPTXRenderer | EPUBRenderer"]
            FLOW_OPEN["renderer.open(bytes, name, password)<br/>Parses AST/DOM, extracts metadata & outline"]
            FLOW_LAYOUT["VirtualScrollContainer Measure Phase<br/>Precalculates PageRow coordinates (0 CLS)"]
            FLOW_PAINT["Visible Window + 1.5x Directional Overscan<br/>renderer.renderPage(index, canvas, opts, wrapper)"]
        end

        subgraph DF_SEARCH ["Data Flow: In-Document Search & Selection"]
            FLOW_SEARCH_INPUT["User types query in SearchBar (Ctrl+F)"]
            FLOW_SEARCH_EXEC["Debounced renderer.search(query)<br/>Returns SearchResult[] array"]
            FLOW_SEARCH_NAV["handlePageChange(result.pageIndex + 1)<br/>Auto-scrolls viewport to match"]
            FLOW_SEARCH_DOM["applySearchHighlights()<br/>Injects .search-highlight-active spans"]
        end

        subgraph DF_PRUNE ["Data Flow: Tab Switching & LRU Memory Eviction"]
            FLOW_TAB_SWITCH["User clicks tab / presses Ctrl+Tab / Ctrl+1..9"]
            FLOW_ACTIVE_SET["tabStore.setActiveTab(id)<br/>Updates lastActiveTime"]
            FLOW_EVICT["pruneInactiveTabs()<br/>Destroys renderers outside top 5 active tabs"]
            FLOW_NOTIFY["useSyncExternalStore notify()<br/>Zero layout shift viewport restoration"]
        end
    end

    %% =========================================================================
    %% INTER-SUBGRAPH CONNECTIVITY & STRUCTURAL RELATIONSHIPS
    %% =========================================================================

    %% Host <-> Tauri Backend
    OS_WIN -->|"Spawns process"| TAURI_MAIN
    TAURI_MAIN -->|"Initializes Window & Security"| WEBVIEW2
    CMD_SHOW_FOLDER -->|"Win32 Command"| EXPLORER
    PROC_SPAWN -->|"Windows Job Object / CREATE_NO_WINDOW"| WIN_JOB
    OFFICE_EXEC -.->|"PowerShell COM Interop"| MS_WORD_COM
    OFFICE_EXEC -.->|"PowerShell COM Interop"| MS_PPT_COM
    OFFICE_EXEC -.->|"CLI Headless Call"| LIBREOFFICE
    CACHE_MGR -->|"Reads & Writes Cached PDFs"| DISK_CACHE

    %% Tauri Backend Internal Wiring
    TAURI_MAIN -->|"Registers IPC Handlers"| CMD_STARTUP
    CMD_CONVERT_JOB -->|"Submits JobItem"| QUEUE_STATE
    QUEUE_STATE -->|"Executes on thread pool"| WORKER_POOL
    WORKER_POOL -->|"Invokes with AtomicBool"| OFFICE_EXEC
    OFFICE_EXEC -->|"Spawns hidden process"| PROC_CANCEL
    WORKER_POOL -->|"Emits progress events"| EVENT_EMITTER
    OFFICE_EXEC -->|"Calculates Cache Key"| CACHE_KEY_GEN
    CACHE_KEY_GEN -->|"Computes Hash"| FNV_HASH
    CMD_CHECK_CACHE -->|"Validates file on disk"| DISK_CACHE

    %% Frontend <-> Tauri IPC Interop
    WEBVIEW2 -->|"Hosts React Application"| C_APP
    C_APP -->|"invoke('check_startup_file')"| CMD_STARTUP
    C_APP -->|"invoke('read_file_bytes')"| CMD_READ_BYTES
    C_APP -->|"invoke('check_office_cache')"| CMD_CHECK_CACHE
    C_APP -->|"invoke('convert_document_job')"| CMD_CONVERT_JOB
    TAB_STORE -->|"invoke('cancel_conversion_job')"| CMD_CANCEL_JOB
    EVENT_EMITTER -->|"listen('conversion-job-progress')"| C_APP
    C_DRAWER -->|"invoke('show_in_folder')"| CMD_SHOW_FOLDER

    %% OOSD Interface Inheritances
    R_PDF -.->|implements| INTERFACE_RENDERER
    R_DOCX -.->|implements| INTERFACE_RENDERER
    R_XLSX -.->|implements| INTERFACE_RENDERER
    R_PPTX -.->|implements| INTERFACE_RENDERER
    R_EPUB -.->|implements| INTERFACE_RENDERER

    %% OOSD Types Associations
    INTERFACE_RENDERER -.->|uses| T_FORMAT
    INTERFACE_RENDERER -.->|uses| T_METADATA
    INTERFACE_RENDERER -.->|uses| T_OUTLINE
    INTERFACE_RENDERER -.->|uses| T_PAGESIZE
    INTERFACE_RENDERER -.->|uses| T_RENDER_OPTS
    INTERFACE_RENDERER -.->|uses| T_SEARCH_RES

    %% Store <-> Component Relationships
    TAB_STORE -->|"Subscribes via useSyncExternalStore"| HOOK_TABSTORE
    HOOK_TABSTORE -->|"Supplies activeTab & tabs"| C_APP
    C_APP -->|"Props & State"| C_TITLEBAR
    C_APP -->|"Props & State"| C_RIBBON
    C_APP -->|"Props & State"| C_RAIL
    C_APP -->|"Props & State"| C_DRAWER
    C_APP -->|"Props & State"| C_FOOTER
    C_APP -->|"Props & State"| C_VIRTUAL
    C_APP -->|"Props & State"| C_XLSX_GRID
    C_APP -->|"Props & State"| C_PRESENTATION
    C_APP -->|"Props & State"| C_SEARCHBAR
    C_APP -->|"Props & State"| C_RECENTS
    C_APP -->|"Props & State"| C_LOADING
    C_APP -->|"Props & State"| C_ERROR

    %% Engine & Renderer Invocations
    C_APP -->|"Instantiates and owns"| INTERFACE_RENDERER
    C_VIRTUAL -->|"renderPage() / getPageSize()"| INTERFACE_RENDERER
    C_XLSX_GRID -->|"Reads cell Map & sheets"| R_XLSX
    C_PRESENTATION -->|"getSlide() & notes"| R_PPTX
    C_DRAWER -->|"getOutline() & thumbnails"| INTERFACE_RENDERER
    C_SEARCHBAR -->|"search(query)"| INTERFACE_RENDERER

    %% Storage & Utilities Invocations
    C_APP -->|"Syncs Recent Files"| U_RECENTS
    U_RECENTS -->|"Persists JSON string"| LOCAL_STORAGE
    C_VIRTUAL -->|"Executes text highlighting"| U_SEARCH
    ASSET_DIR -.->|"Web Worker & Fonts"| R_PDF

    %% Data Flow Connections
    FLOW_TRIGGER --> FLOW_READ
    FLOW_READ --> FLOW_TAB_INIT
    FLOW_TAB_INIT -->|"If Office format (.docx/.xlsx/.pptx)"| FLOW_CACHE_QUERY
    FLOW_CACHE_QUERY -->|"Cache Miss"| FLOW_JOB_DISPATCH
    FLOW_JOB_DISPATCH --> FLOW_PROGRESS
    FLOW_PROGRESS --> FLOW_CONV_OUT
    FLOW_CONV_OUT --> FLOW_INSTANTIATE
    FLOW_CACHE_QUERY -->|"Cache Hit"| FLOW_INSTANTIATE
    FLOW_TAB_INIT -->|"Direct PDF/EPUB"| FLOW_INSTANTIATE
    FLOW_INSTANTIATE --> FLOW_OPEN
    FLOW_OPEN --> FLOW_LAYOUT
    FLOW_LAYOUT --> FLOW_PAINT
    FLOW_SEARCH_INPUT --> FLOW_SEARCH_EXEC
    FLOW_SEARCH_EXEC --> FLOW_SEARCH_NAV
    FLOW_SEARCH_NAV --> FLOW_SEARCH_DOM
    FLOW_TAB_SWITCH --> FLOW_ACTIVE_SET
    FLOW_ACTIVE_SET --> FLOW_EVICT
    FLOW_EVICT --> FLOW_NOTIFY
```

---

## 4. Exhaustive System Breakdown by Layer

### Layer 1: Client Host, Windows OS & Native Integrations
- **Platform**: Windows 10 / 11 (x64 architecture).
- **Embedded Web Engine**: Microsoft Edge WebView2 control initialized frameless without default OS title bar decorations (`decorations: false`).
- **File Shell Associations**: Configured in `src-tauri/tauri.conf.json` for `.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.pptx`, `.ppt`, and `.epub`.
- **Process Isolation**: All sub-processes spawned via `src-tauri/src/process_utils.rs` strictly enforce the Windows process creation flag `CREATE_NO_WINDOW = 0x08000000`, ensuring zero console flashing when calling PowerShell or LibreOffice.

### Layer 2: Tauri v2 Rust Backend Infrastructure (`src-tauri`)
The backend is written in Rust (2021 edition) and exposes eight secure IPC commands registered in `src-tauri/src/lib.rs`:

| Command Name | Parameters | Return Type | Description |
| :--- | :--- | :--- | :--- |
| `check_startup_file` | None | `Option<String>` | Inspects CLI arguments on launch (`std::env::args().skip(1)`) to open files passed by double-click or CLI. |
| `read_file_bytes` | `path: String` | `Result<ipc::Response, String>` | Reads binary contents of local files on disk and streams them directly to the Webview as raw byte buffers. |
| `show_in_folder` | `path: String` | `Result<(), String>` | Invokes Windows Explorer (`explorer.exe /select, <path>`) highlighting the active document in its folder. |
| `check_office_cache` | `path: Option<String>, filename: String` | `Option<String>` | Checks `%LOCALAPPDATA%/docs_viewer_cache/conversions/` for previously converted PDF artifacts. |
| `convert_document_job` | `tab_id, path, filename, bytes` | `Result<String, String>` | Submits a heavy document conversion job to `job_queue.rs`. |
| `cancel_conversion_job` | `tab_id: String` | `()` | Atomically flags in-flight conversion jobs for the specified tab and terminates associated worker processes. |
| `convert_office_to_pdf` | `path: String` | `Result<String, String>` | Blocking conversion helper for path-based Office files. |
| `convert_office_bytes_to_pdf` | `bytes: Vec<u8>, filename: String` | `Result<String, String>` | In-memory conversion helper using temporary file staging. |

#### Backend Subsystems:
1. **Thread-Safe Queue Manager (`src-tauri/src/job_queue.rs`)**:
   - Manages maximum concurrent conversions (`MAX_CONCURRENT_CONVERSIONS = 2`).
   - Maintains an in-memory `QUEUE_STATE` guarded by a mutex containing `VecDeque<JobItem>` and `active_tokens: HashMap<String, Arc<AtomicBool>>`.
   - Emits IPC progress events (`conversion-job-progress`) transmitting `{ tab_id, stage, percent }`.
2. **Deterministic Conversion & Cache Engine (`src-tauri/src/converter.rs`)**:
   - Generates stable 64-bit FNV-1a content hashes (`fnv1a_hash`).
   - Constructs cache keys formatted as `{clean_stem}_{size}_{mtime}_{content_hash}` for disk files, and `byte_{clean_stem}_{len}_{hash}` for in-memory streams.
   - Enforces LRU disk cache eviction when directory size exceeds `MAX_CACHE_BYTES = 500 MB`, pruning down to `TARGET_CACHE_BYTES = 400 MB` or purging entries older than 7 days (`MAX_CACHE_AGE_SECS`).
   - Executes PowerShell COM scripts against `Word.Application` and `PowerPoint.Application`, safely releasing COM objects in `finally` blocks, with automated fallback to headless LibreOffice (`soffice.exe --headless --convert-to pdf`).

---

### Layer 3: Application State Management & Tab Architecture (`src/store/tabStore.ts`)
The application implements an external reactive store pattern via `tabStore` and connects to React components using `useSyncExternalStore`.

#### `TabState` Data Structure:
- **Identification & Source**: `id`, `name`, `path`, `format`, `effectiveFormat`, `fileBytes`, `url`, `cachedPdfPath`, `convertedBytes`, `effectiveDocumentUrl`.
- **Status & Progress**: `status` (`'idle' | 'loading' | 'ready' | 'error'`), `progress` (`{ status, percent }`), `error` (`DocumentErrorInfo`).
- **Engine Bindings**: `renderer: DocumentRenderer | null`, `numPages: number`, `metadata: DocumentMetadata | null`, `outline: DocumentOutlineItem[]`, `bookmarks: number[]`.
- **Viewport States**: `scale`, `rotation`, `currentPage`, `goToPage`, `scrollTop`, `scrollLeft`, `isContinuous`, `isDual`, `drawerTab`, `isApproximatePreview`, `lastActiveTime`.

#### Memory Discipline (`MAX_ALIVE_TABS = 5`):
To prevent memory leaks when users open dozens of heavy documents, `pruneInactiveTabs()` sorts tabs by `lastActiveTime`. Only the 5 most recently viewed tabs retain live instantiated `DocumentRenderer` objects in memory. Evicted tabs retain all navigation and scroll state, calling `.destroy()` on their renderer to release canvas contexts and Web Workers, re-instantiating on reactivation without layout shift.

---

### Layer 4: Multi-Format Document Rendering Subsystems

All document formats implement the uniform `DocumentRenderer` contract defined in `src/engine/types.ts`:

```typescript
export interface DocumentRenderer {
  format: DocumentFormat;
  open(fileData: ArrayBuffer | Uint8Array, fileName: string, password?: string): Promise<DocumentMetadata>;
  getPageCount(): number;
  getPageSize(pageIndex: number): DocumentPageSize;
  renderPage(pageIndex: number, canvas: HTMLCanvasElement, options: PageRenderOptions, wrapper?: HTMLDivElement): Promise<void>;
  cancelRender?(pageIndex: number): void;
  search(query: string): Promise<SearchResult[]>;
  getOutline(): Promise<DocumentOutlineItem[]>;
  destroy(): void;
}
```

#### 1. PDF Renderer (`src/engine/renderers/PDFRenderer.ts`)
- **Core Library**: `pdfjs-dist` (v6) with worker script `pdf.worker.mjs`.
- **Rendering Pipeline**: Renders vector documents using `OffscreenCanvas` contexts scaled to the device pixel ratio (`dpr`).
- **Interactive Layers**: Mounts `TextLayer` spans over the canvas for native mouse selection, copy, and search highlighting, alongside `AnnotationLayer` for internal and external hyperlink navigation.
- **Security**: Catches `PasswordException` to trigger password unlock flows via `DocumentErrorView`.

#### 2. Word DOCX Renderer (`src/engine/renderers/DOCXRenderer.ts`)
- **Core Library**: `docx-preview`.
- **Parsing**: Loads binary Word OpenXML packages into an offscreen staging container (`#docx-staging`), breaking document sections into discrete pages.
- **Typography & Layout**: Injects scoped styles (`#docx-injected-styles`), extracts heading outlines (H1..H6) for navigation, and computes word counts.

#### 3. Excel XLSX / CSV Renderer (`src/engine/renderers/XLSXRenderer.ts` & `XlsxGridView.tsx`)
- **Core Library**: `xlsx` (SheetJS).
- **Data Engine**: Parses workbook sheets into `Map<string, XlsxCellData>`, preserving formulas, raw values, and formatted text.
- **Virtual Grid UI**: Rendered via a specialized 2D HTML5 canvas (`XlsxGridView.tsx`) supporting 100,000+ cells at 60 fps. Features frozen column headers (`A..Z`), frozen row headers (`1..N`), formula bar (`fx`), active cell inspector, and multi-sheet tabs.

#### 4. PowerPoint PPTX Renderer (`src/engine/renderers/PPTXRenderer.ts` & `PresentationView.tsx`)
- **Core Library**: `jszip` + XML DOM parser.
- **Parsing**: Reads `ppt/presentation.xml` for slide geometry and dimensions (EMUs converted to points), parsing `ppt/slides/slide*.xml` for text blocks and vector shapes.
- **Speaker Notes**: Extracts speaker notes from `ppt/notesSlides/notesSlide*.xml`.
- **Presentation Mode**: Dedicated full-screen slideshow mode (`F5`) in `PresentationView.tsx` with slide advance controls and speaker notes popover.

#### 5. EPUB eBook Renderer (`src/engine/renderers/EPUBRenderer.ts`)
- **Core Library**: `jszip` + native DOM parser.
- **Standards Compliance**: Full support for EPUB 3 (Navigation Document `nav.xhtml`) and EPUB 2 (NCX `toc.ncx`).
- **Asset Virtualization**: Recursively parses the OPF manifest, reading embedded images, SVG graphics, stylesheets, and fonts into in-memory `Blob` URLs (`createdBlobUrls: Set<string>`), rewriting chapter XHTML references in real time.
- **Reflow & Measurement**: Pre-measures chapter heights inside an offscreen stage (`#epub-measurement-stage`) to reserve exact row bounds, guaranteeing zero layout shift.

---

### Layer 5: High-Frame-Rate Virtual Scroll & Viewport Engine (`src/engine/VirtualScrollContainer.tsx`)

The central document viewer uses a virtualized continuous rendering architecture:

1. **Pre-Calculated Row Offsets (0 CLS)**:
   - Queries `renderer.getPageSize(i)` for each page or chapter.
   - Calculates exact cumulative pixel coordinates (`PageRow`), reserving height in the outer virtual frame before pages mount.
2. **Directional Overscan**:
   - Tracks scroll velocity and direction via `isScrollingDownRef`.
   - Pre-renders pages 1.5 viewport heights ahead of the user's scroll direction, minimizing blank page flashing.
3. **Debounced Scale Rendering**:
   - Rapid zooming via `Ctrl+Wheel` or pinch gestures immediately scales CSS transforms on existing page containers for instant feedback.
   - Debounces sharp canvas re-renders by 150ms at native Device Pixel Ratio (DPR).
4. **Focal Center Preservation**:
   - Anchors the user's focal center (cursor position or screen midpoint) during zoom scaling, preventing the document from sliding away during zoom operations.
5. **Hardware Gesture Support**:
   - **Precision Touchpad**: Exponential zoom scaling via `wheel` events with `e.ctrlKey`.
   - **Touchscreen**: Multi-touch 2-finger Euclidean distance pinch tracking.
   - **Mouse**: Middle-click drag pan tool, hardware navigation buttons (Mouse 4 & 5), and double-click to toggle Fit Page Width.

---

### Layer 6: User Interface & Component Hierarchy

- **TitleBar (`src/components/layout/TitleBar.tsx`)**: Custom frameless title bar with draggable region (`data-tauri-drag-region`), multi-document tab strip with close buttons, middle-click tab closing, light/dark theme toggle, and window control buttons (minimize, maximize/restore, close).
- **CommandRibbon (`src/components/layout/CommandRibbon.tsx`)**: Action toolbar housing file open, print, page navigation input (`Page X of Y`), zoom controls (`+`, `-`, slider, reset, fit width), continuous/single/dual spread view toggles, rotation, presentation trigger (`F5`), and dim pages toggle.
- **NavigationRail (`src/components/layout/NavigationRail.tsx`)**: Vertical icon rail pinned to the left edge with toggles for Pages/Thumbnails, Document Outline, Bookmarks, Properties, and Keyboard Shortcuts.
- **NavigationDrawer (`src/components/layout/NavigationDrawer.tsx`)**: Collapsible 240px side drawer displaying intersection-observed virtual thumbnails, filterable table of contents outline tree, bookmarks list, and document metadata inspector.
- **StatusFooter (`src/components/layout/StatusFooter.tsx`)**: Bottom status strip displaying document readiness status, page/slide/chapter counts, file size, read-only indicator, developer FPS HUD toggle, and interactive zoom slider.
- **SearchBar (`src/components/reader/SearchBar.tsx`)**: Floating acrylic HUD (`Ctrl+F`) with match counter (`X of Y matches`), next (`Enter`/`F3`), previous (`Shift+Enter`/`Shift+F3`), and case-sensitivity toggle (`Aa`).
- **RecentFilesView (`src/components/home/RecentFilesView.tsx`)**: Home screen dashboard with format badge chips, drag-and-drop file target, recent documents list with timestamps, file sizes, and quick removal.
- **Feedback Overlays**:
  - `DocumentLoadingView.tsx`: Displays circular spinner ring, progress track, and conversion status.
  - `DocumentErrorView.tsx`: Displays password entry prompt or file corruption diagnostics.
  - `FPSOverlay.tsx`: Real-time frame rate, frame time (ms), dropped frame counter, and automated 60 fps benchmark runner (`Ctrl+Shift+D`).

---

### Layer 7: In-Document Search & Text Highlighting Pipeline (`src/utils/searchHighlight.ts`)

1. **Search Query Execution**:
   - `App.tsx` debounces search queries by 200ms and calls `renderer.search(query)`.
   - Each renderer scans its text representation (PDF text content streams, Word text nodes, Excel cell maps, PowerPoint text paragraphs, or EPUB chapter text).
   - Returns structured `SearchResult[]` containing `pageIndex`, `matchIndex`, snippet `text`, and optional `row`/`col` coordinates.
2. **DOM Highlight Injection**:
   - `applySearchHighlights()` uses a DOM `TreeWalker` to find matching text nodes across the active page container without modifying layout.
   - Splits text nodes and inserts `<span class="search-highlight">` or `<span class="search-highlight-active">`.
   - Cleans up and normalizes previous highlights on search reset or query updates.

---

### Layer 8: Developer Tooling, Benchmarks & Verification Suite

1. **Benchmark Data Generator (`scripts/create-benchmark-samples.js`)**:
   - Generates synthetic test fixtures: `sample-500-pages.pdf` (500 pages), `sample-financial-model.xlsx` (multi-sheet workbook with 5,000+ data rows), and `sample-100-slides.pptx` (100 slides with shape layouts and speaker notes).
2. **EPUB Creation & Verification (`scripts/create-sample-epub.js` & `scripts/verify-epub.js`)**:
   - Generates `sample-epub3.epub` verifying Open Container Format (OCF), package documents (`content.opf`), navigation documents (`nav.xhtml`), NCX tables of contents (`toc.ncx`), and embedded SVG covers.
3. **Automated FPS & Frame-Time HUD (`src/components/dev/FPSOverlay.tsx`)**:
   - Measures frame intervals via `requestAnimationFrame`.
   - Computes rolling average FPS, 1% low frame time, and dropped frames (>20ms).
   - Executes an automated 2.5-second sinusoidal continuous scroll benchmark to verify 60–120 fps smoothness.
4. **Backend Rust Integration Tests (`src-tauri/tests/verify_layer6.rs`)**:
   - Tests FNV-1a cache key generation consistency.
   - Tests cache hit speedup factors (>10x speedup on reopen).
   - Verifies cache invalidation when document modification time or size changes.
   - Validates that cancellation tokens kill running conversion processes in under 500ms.

---

## 5. Comprehensive File Registry & Mapping Table

| File Path | Primary Technology | Key Responsibilities & Module Role |
| :--- | :--- | :--- |
| `src-tauri/src/main.rs` | Rust (Tauri v2) | Native application entry point; initializes windows subsystem and hands off to `docs_reader_lib::run()`. |
| `src-tauri/src/lib.rs` | Rust (Tauri v2) | Registers IPC commands, checks startup arguments (`check_startup_file`), and exposes byte readers. |
| `src-tauri/src/converter.rs` | Rust | Office COM interop scripts, LibreOffice fallback runner, FNV-1a hashing, and LRU cache eviction. |
| `src-tauri/src/job_queue.rs` | Rust | Thread-safe conversion queue with `AtomicBool` cancellation tokens and IPC progress events. |
| `src-tauri/src/process_utils.rs` | Rust | Windows process spawning enforcing `CREATE_NO_WINDOW (0x08000000)` and cancellable execution loops. |
| `src-tauri/tauri.conf.json` | JSON | Window bounds, frameless decorations, security CSP, and native file associations. |
| `src-tauri/capabilities/default.json` | JSON | Tauri v2 permission definitions for window controls and shell opening. |
| `src-tauri/tests/verify_layer6.rs` | Rust (Tests) | Integration tests for cache performance, source file invalidation, and process cancellation. |
| `src/main.tsx` | TypeScript / React 19 | Frontend React root entry point; mounts `<App />` into the DOM. |
| `src/App.tsx` | TypeScript / React 19 | Root coordinator; manages active tabs, keyboard shortcuts, window icon updates, and drag-and-drop. |
| `src/index.css` | CSS / Tailwind | Theme CSS variables (Zed One Dark & WinUI Light), font configurations, and custom scrollbar styles. |
| `src/store/tabStore.ts` | TypeScript | Reactive multi-tab store (`useSyncExternalStore`) with LRU renderer memory management (`MAX_ALIVE_TABS = 5`). |
| `src/types/document.ts` | TypeScript | Core type definitions: `DocumentFormat`, `DocumentMetadata`, `DocumentOutlineItem`, `RecentFileItem`. |
| `src/engine/types.ts` | TypeScript | Contracts: `DocumentRenderer` interface, `PageRenderOptions`, `DocumentPageSize`, `SearchResult`. |
| `src/engine/VirtualScrollContainer.tsx` | TypeScript / React 19 | Virtualized document scroll engine with 0 CLS, directional overscan, and touchpad/touchscreen gestures. |
| `src/engine/renderers/PDFRenderer.ts` | TypeScript | PDF.js implementation with OffscreenCanvas, TextLayer, AnnotationLayer, and password handling. |
| `src/engine/renderers/DOCXRenderer.ts` | TypeScript | docx-preview wrapper; sections Word documents into pages, extracts headings, and counts words. |
| `src/engine/renderers/XLSXRenderer.ts` | TypeScript | SheetJS workbook adapter; parses sheets into cell maps, column widths, and row heights. |
| `src/engine/renderers/PPTXRenderer.ts` | TypeScript | JSZip OpenXML presentation parser; converts slide XML into 16:9 cards and extracts speaker notes. |
| `src/engine/renderers/EPUBRenderer.ts` | TypeScript | EPUB 2/3 parser; resolves OCF container, OPF manifest, spine order, NCX/Nav TOC, and blob URLs. |
| `src/components/layout/TitleBar.tsx` | TypeScript / React 19 | Custom title bar with document tabs, tab closing, theme toggling, and native window buttons. |
| `src/components/layout/CommandRibbon.tsx` | TypeScript / React 19 | Main toolbar with zoom controls, page jumping, view mode toggles, print trigger, and presentation button. |
| `src/components/layout/NavigationRail.tsx` | TypeScript / React 19 | Vertical left-side rail with navigation buttons for thumbnails, outline, bookmarks, and shortcuts. |
| `src/components/layout/NavigationDrawer.tsx` | TypeScript / React 19 | Collapsible drawer with virtual thumbnails, hierarchical TOC tree, bookmarks, and properties. |
| `src/components/layout/StatusFooter.tsx` | TypeScript / React 19 | Bottom status bar with page count, file size, zoom slider, read-only status, and FPS toggle. |
| `src/components/layout/ShortcutsModal.tsx` | TypeScript / React 19 | Interactive searchable keyboard shortcuts and gestures reference modal. |
| `src/components/layout/GoToPageModal.tsx` | TypeScript / React 19 | Direct page navigation modal dialog triggered by `Ctrl+G`. |
| `src/components/reader/SearchBar.tsx` | TypeScript / React 19 | Floating acrylic search HUD with match count, case sensitivity, and next/prev cycling. |
| `src/components/reader/XlsxGridView.tsx` | TypeScript / React 19 | 2D HTML5 Canvas virtual spreadsheet viewer with formula bar (`fx`) and frozen headers. |
| `src/components/reader/PresentationView.tsx` | TypeScript / React 19 | Full-screen slideshow mode for PPTX decks with speaker notes popover (`F5`). |
| `src/components/reader/FloatingActionButtons.tsx` | TypeScript / React 19 | Quick zoom floating buttons anchored to the bottom-right of the viewport. |
| `src/components/home/RecentFilesView.tsx` | TypeScript / React 19 | Empty-state dashboard displaying recent files, format badges, and drag-and-drop target. |
| `src/components/common/DocumentLoadingView.tsx` | TypeScript / React 19 | Loading overlay with animated spinner ring, percentage indicator, and cancel button. |
| `src/components/common/DocumentErrorView.tsx` | TypeScript / React 19 | Error display handling password unlock prompts, corrupted files, and unsupported formats. |
| `src/components/common/FormatIcon.tsx` | TypeScript / React 19 | Visual format icon badge for PDF, DOCX, XLSX, PPTX, and EPUB files. |
| `src/components/dev/FPSOverlay.tsx` | TypeScript / React 19 | Performance diagnostic overlay displaying real-time FPS, frame time, and automated scroll benchmark. |
| `src/utils/recentFiles.ts` | TypeScript | Utility helpers for file extension format detection, byte formatting, and `localStorage` persistence. |
| `src/utils/searchHighlight.ts` | TypeScript | DOM `TreeWalker` utility that highlights search terms without disrupting selection or layout. |
| `scripts/copy-assets.js` | Node.js | Copies PDF.js worker, cMaps, standard fonts, wasm, and ICC profiles into `dist/` and `public/`. |
| `scripts/create-benchmark-samples.js` | Node.js | Generates 500-page PDF, multi-sheet XLSX, and 100-slide PPTX benchmark test files. |
| `scripts/create-sample-epub.js` | Node.js | Generates a fully compliant EPUB 3 test eBook with cover image and nested TOC. |
| `scripts/verify-epub.js` | Node.js | Verifies EPUB archive compliance, OCF structure, and metadata extraction. |
| `scripts/rename-portable.js` | Node.js | Renames release builds to standard portable executable naming conventions. |
