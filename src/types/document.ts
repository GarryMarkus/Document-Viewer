export type DocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'epub' | 'unknown';

export const MIME_TYPE_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  epub: 'application/epub+zip',
};

export interface RecentFileItem {
  path: string;
  name: string;
  format: DocumentFormat;
  size?: number;
  lastOpened: number;
  lastPage?: number;
  lastScrollTop?: number;
}

export interface DocumentTab {
  id: string;
  name: string;
  path?: string;
  format: DocumentFormat;
  fileBytes?: Uint8Array;
  url?: string;
  cachedPdfPath?: string;
  convertedBytes?: Uint8Array;
  status?: 'idle' | 'loading' | 'ready' | 'error';
  progress?: { status: string; percent: number } | null;
}

export interface DocumentOutlineItem {
  title: string;
  pageNum?: number;
  level?: number;
  href?: string;
  items?: DocumentOutlineItem[];
}

export interface DocumentMetadata {
  title?: string;
  author?: string;
  creator?: string;
  producer?: string;
  publisher?: string;
  language?: string;
  rights?: string;
  publicationDate?: string;
  coverUrl?: string;
  description?: string;
  pageCount?: number;
  wordCount?: number;
  fileSize?: string;
  format?: DocumentFormat;
  created?: string;
  modified?: string;
}
