// Counts the server requests a button click is waiting for, so the global
// indicator can show the animated processing image until they finish.

/** A read that starts this soon after a button click was started by that click. */
const CLICK_WINDOW_MS = 700;
// PDF extraction and bill-file uploads show their own progress, and can run minimised.
const OWN_PROGRESS = ["/pdf/", "/utility-invoices/bill-file"];

let pending = 0;
let lastClick = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    if ((event.target as Element | null)?.closest?.('button, [role="button"], [role="menuitem"], input[type="submit"]')) lastClick = Date.now();
  }, true);
}

export function showsProcessing(method: string | undefined, url: string | undefined, now = Date.now()) {
  if (OWN_PROGRESS.some((part) => String(url ?? "").includes(part))) return false;
  // Saves, updates and deletes always; reads only when a click has just asked for them.
  return (method ?? "get").toLowerCase() !== "get" || now - lastClick < CLICK_WINDOW_MS;
}

export async function trackProcessing<T>(method: string | undefined, url: string | undefined, request: () => Promise<T>): Promise<T> {
  if (!showsProcessing(method, url)) return request();
  pending += 1;
  notify();
  try {
    return await request();
  } finally {
    pending -= 1;
    notify();
  }
}

export const isProcessing = () => pending > 0;

export function subscribeProcessing(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
