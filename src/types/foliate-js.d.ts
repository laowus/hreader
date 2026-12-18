declare module "foliate-js/view.js" {
  export function makeBook(file: File | Blob | string): Promise<FoliateBook>;

  export interface RelocateDetail {
    cfi?: string;
    fraction?: number;
    reason?: string;
    index?: number;
    label?: string;
    tocItem?: { label?: string };
    pageItem?: { label?: string };
    section?: { current: number; total: number };
    location?: { current: number; next: number; total: number };
    time?: { section: number; total: number };
    range?: Range;
  }

  export interface BookMetadata {
    title?: string | Record<string, string>;
    author?: string | Record<string, string>;
    language?: string;
  }

  export interface BookTOCItem {
    label?: string;
    href?: string;
    subitems?: BookTOCItem[];
  }

  export interface FoliateBook {
    dir?: "ltr" | "rtl";
    toc?: BookTOCItem[];
    metadata?: BookMetadata;
    rendition?: { layout?: string; [key: string]: unknown };
    sections: { id?: unknown; [key: string]: unknown }[];
    getCover?: () => Promise<Blob | undefined>;
  }

  export interface FoliateRenderer {
    setAttribute(name: string, value: string): void;
    setStyles?(css: string): void;
    next(distance?: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    getContents(): { doc: Document; index: number }[];
    goTo?(target: { index: number; anchor?: (doc: Document) => unknown }): Promise<void>;
    scrollToAnchor?(anchor: unknown, select?: boolean): Promise<void>;
  }

  export class View extends HTMLElement {
    readonly book?: FoliateBook;
    readonly renderer?: FoliateRenderer;
    isFixedLayout?: boolean;
    open(book: File | Blob | string): Promise<void>;
    close(): void;
    init(opts?: { lastLocation?: unknown; showTextStart?: boolean }): Promise<void>;
    next(distance?: number): Promise<void>;
    prev(distance?: number): Promise<void>;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
    goTo(target: unknown): Promise<void>;
    goToFraction(fraction: number): Promise<void>;
    getSectionFractions(): number[];
  }
}

declare module "foliate-js/epubcfi.js" {
  export function fromRange(range: Range): string;
}