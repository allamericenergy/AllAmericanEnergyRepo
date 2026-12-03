import type { BillFileUpload } from "./uploadInvoiceBillFile";

/** What the review page needs to edit and save one extracted invoice. */
export interface ReviewPayload {
  fileName: string;
  /** "Meter 2 of 3" for one meter of a multi-meter bill. */
  label?: string;
  billType: string;
  bill: Record<string, string>;
  fields: Array<{ key: string; value: string; page: number | null; confidence: "high" | "medium" | "low" }>;
  requiredFields: string[];
  issues: Array<{ field: string; message: string }>;
  extraction: { status: "complete" | "needs_review"; confidence?: number | null; processedOn?: string };
}

/** One element of the server's POST /utility-invoices response. */
export type ReviewSaveResult = { status: string; table?: string; invoiceId?: string; message?: string; skippedFields?: string[]; [key: string]: unknown };

/** Called by the review page after each save attempt, so the dialog that opened it stays in step. */
export type ReviewUpdate = (bill: Record<string, string>, result?: ReviewSaveResult, upload?: BillFileUpload) => void;

interface Handoff { payload: ReviewPayload; file?: File; onUpdate?: ReviewUpdate }

declare global {
  interface Window { __invoiceReviews?: Map<string, Handoff> }
}

const storageKey = (key: string) => `invoice-review:${key}`;

/**
 * Opens the review page in a new tab. The PDF and the update callback stay in
 * this window's memory (the new tab reads them through window.opener); the
 * extracted values are also copied to localStorage so the page still opens, and
 * can save the invoice, if this window was reloaded or closed.
 */
export function openInvoiceReview(payload: ReviewPayload, file: File | undefined, onUpdate: ReviewUpdate) {
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  window.__invoiceReviews ??= new Map();
  window.__invoiceReviews.set(key, { payload, file, onUpdate });
  try { localStorage.setItem(storageKey(key), JSON.stringify(payload)); } catch { /* storage full or blocked: opener still works */ }
  // No "noopener": the new tab needs window.opener to reach the PDF and the callback.
  window.open(`/invoices/review?key=${encodeURIComponent(key)}`, "_blank");
}

/** Review data for a key: from the opening window when it is still there, else from localStorage (no PDF). */
export function loadInvoiceReview(key: string): Handoff | null {
  try {
    const fromOpener = window.opener?.__invoiceReviews?.get(key) as Handoff | undefined;
    if (fromOpener) return fromOpener;
  } catch { /* opener navigated to another origin */ }
  try {
    const stored = localStorage.getItem(storageKey(key));
    return stored ? { payload: JSON.parse(stored) as ReviewPayload } : null;
  } catch {
    return null;
  }
}

export function clearInvoiceReview(key: string) {
  try { localStorage.removeItem(storageKey(key)); } catch { /* ignore */ }
}
