import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Tooltip } from "@mui/material";
import { isAxiosError } from "axios";
import { Database, FileText, Maximize2, Minimize2 } from "lucide-react";
import { api } from "../../lib/api";
import { meterOfLabel, splitBillByMeter, type BillMeter } from "../../lib/billMeters";
import { openInvoiceReview, type ReviewUpdate } from "../../lib/invoiceReviewHandoff";
import { billFileMessage, uploadInvoiceBillFile, type BillFileUpload } from "../../lib/uploadInvoiceBillFile";

const MAX_FILE_MB = 15;
const PARALLEL_EXTRACTIONS = 3;

interface ExtractionResult {
  fileName: string;
  billType: string;
  bill: Record<string, string>;
  fields: Array<{ key: string; value: string; page: number | null; confidence: "high" | "medium" | "low" }>;
  requiredFields: string[];
  /** Every meter on the bill; more than one gives one invoice row per meter. */
  meters?: BillMeter[];
  extraction: {
    status: "complete" | "needs_review"; confidence?: number | null; processedOn?: string;
    issues: Array<{ field: string; message: string }>;
  };
}
type AccountCheck = "matches" | "otherMeter" | "notFound" | "missing" | "unknown";
interface UploadItem {
  id: string;
  file: File;
  status: "Extracting" | "Checking" | "Done" | "Failed";
  /** When extraction of this file started (ms), for the progress estimate. */
  startedAt?: number;
  error?: string;
  result?: ExtractionResult;
  account?: AccountCheck;
}
/** Save outcome of one invoice row (one meter of a bill). */
interface RowSave {
  status: "inserted" | "duplicate" | "failed";
  message: string;
  /** Upload of the PDF to the company's UtilityBills/<product> folder after insert. */
  fileUpload?: "uploading" | BillFileUpload;
}
/** One invoice row: a whole bill, or one meter of a bill that lists several. */
interface InvoiceRow { id: string; item: UploadItem; result?: ExtractionResult; meterLabel: string }
type SaveResult =
  | { status: "inserted"; table: string; invoiceId: string; updated?: boolean }
  | { status: "duplicate"; matchCount: number; invoiceId: string }
  | { status: "failed"; message: string };

// Extraction reports no progress, so each file's share eases toward 85% over
// Claude's usual 20–60 s read; the account check moves it to 90%, done is 100%.
function itemProgress(item: UploadItem, now: number) {
  if (item.status === "Done" || item.status === "Failed") return 100;
  if (item.status === "Checking") return 90;
  if (!item.startedAt) return 0;
  return 85 * (1 - Math.exp(-(now - item.startedAt) / 25_000));
}

const normalizeAccount = (value: unknown) => String(value ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
export const isPdfFile = (file: File) => /\.pdf$/i.test(file.name) && (!file.type || file.type === "application/pdf");

function serverMessage(cause: unknown, fallback: string) {
  const serverError = isAxiosError(cause) ? cause.response?.data?.error : undefined;
  return typeof serverError === "string" ? serverError : serverError?.message ?? fallback;
}

const accountText: Record<AccountCheck, { severity: "success" | "warning" | "error"; text: string }> = {
  matches: { severity: "success", text: "Account number exists in the meter list." },
  otherMeter: { severity: "warning", text: "Account number exists in the meter list, but not on this meter." },
  notFound: { severity: "error", text: "Account number does not exist in the meter list." },
  missing: { severity: "error", text: "No account number was found on the bill." },
  unknown: { severity: "warning", text: "Unable to check whether the account number exists." }
};

/**
 * Upload Invoices from the meter view: runs ExtractPDF on each PDF, then checks
 * the bill's account number against this meter and the meter list.
 */
export function MeterInvoiceUploadDialog({ files, meterAccountNumber, anyMeter, onClose, onSaved }: {
  files: File[];
  meterAccountNumber: string | null | undefined;
  /** Not opened from a meter: an account number found in the meter list counts as matching. */
  anyMeter?: boolean;
  onClose: () => void;
  /** Called when a bill is saved, with the PDF it came from. */
  onSaved: (file?: File) => void;
}) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saves, setSaves] = useState<Record<string, RowSave>>({});
  // Values corrected on the Review page, by row id; they replace the extracted bill when saving.
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  // Minimised to the bottom-right corner while PDFs are processing; restored when done.
  const [minimized, setMinimized] = useState(false);
  useEffect(() => setMinimized(running), [running]);
  const request = useRef<AbortController | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [running]);

  const update = (id: string, patch: Partial<UploadItem>) =>
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));

  async function checkAccount(accountNumber: string | undefined, signal: AbortSignal): Promise<AccountCheck> {
    const value = (accountNumber ?? "").trim();
    if (!value) return "missing";
    if (normalizeAccount(value) === normalizeAccount(meterAccountNumber) && normalizeAccount(value)) return "matches";
    try {
      const { data } = await api.get<{ exists: boolean }>("/reports/meters/check-duplicate", { params: { field: "accountNumber", value }, signal });
      return data.exists ? (anyMeter ? "matches" : "otherMeter") : "notFound";
    } catch {
      return "unknown";
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const initial = files.map((file, index): UploadItem => {
      const error = !isPdfFile(file) ? "Only PDF files can be uploaded."
        : !file.size || file.size > MAX_FILE_MB * 1024 * 1024 ? `Choose a non-empty PDF no larger than ${MAX_FILE_MB} MB.` : undefined;
      return { id: String(index), file, error, status: error ? "Failed" : "Extracting" };
    });
    setItems(initial);
    const queue = initial.filter((item) => !item.error);
    if (!queue.length) return () => controller.abort();
    setRunning(true);
    async function worker() {
      for (let item = queue.shift(); item && !controller.signal.aborted; item = queue.shift()) {
        update(item.id, { startedAt: Date.now() });
        const form = new FormData();
        form.append("pdf", item.file);
        try {
          const { data } = await api.post<ExtractionResult>("/pdf/extract-claude", form, { signal: controller.signal });
          if (controller.signal.aborted) return;
          update(item.id, { result: data, status: "Checking" });
          const account = await checkAccount(data.bill.accountNumber, controller.signal);
          if (controller.signal.aborted) return;
          update(item.id, { account, status: "Done" });
        } catch (cause) {
          if (controller.signal.aborted) return;
          update(item.id, { status: "Failed", error: serverMessage(cause, "Unable to extract this PDF.") });
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(PARALLEL_EXTRACTIONS, queue.length) }, worker))
      .finally(() => { if (!controller.signal.aborted) setRunning(false); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  function close() {
    request.current?.abort();
    onClose();
  }

  // A bill listing several meters becomes one row per meter, each with all the
  // bill's amounts and that meter's Meter and Service Ref/POD.
  const rows = useMemo(() => items.flatMap((item): InvoiceRow[] => {
    if (!item.result) return [{ id: item.id, item, meterLabel: "" }];
    const parts = splitBillByMeter(item.result);
    return parts.map((part, index) => {
      const id = parts.length > 1 ? `${item.id}:m${index + 1}` : item.id;
      return { id, item, result: edits[id] ? { ...part, bill: edits[id] } : part, meterLabel: meterOfLabel(index, parts.length) };
    });
  }), [items, edits]);

  // Only bills whose account number exists in the meter list can be inserted.
  const savable = rows.filter((row) => row.result && (row.item.account === "matches" || row.item.account === "otherMeter")
    && saves[row.id]?.status !== "inserted" && saves[row.id]?.status !== "duplicate");
  const duplicates = rows.filter((row) => saves[row.id]?.status === "duplicate");
  // A bill that needs review can be corrected on the Review page, which saves it and reports back here.
  function reviewRow(row: InvoiceRow) {
    const { id, item, result } = row;
    if (!result) return;
    const onUpdate: ReviewUpdate = (bill, saveResult, upload) => {
      setEdits((current) => ({ ...current, [id]: bill }));
      if (saveResult?.status !== "inserted") return;
      setSaves((current) => ({ ...current, [id]: {
        status: "inserted", message: `Saved to ${saveResult.table} (Invoice ID ${saveResult.invoiceId}).`, fileUpload: upload
      } }));
      onSaved(item.file);
    };
    openInvoiceReview({
      fileName: item.file.name, label: row.meterLabel || undefined, billType: result.billType, bill: result.bill,
      fields: result.fields, requiredFields: result.requiredFields, issues: result.extraction.issues,
      extraction: { status: result.extraction.status, confidence: result.extraction.confidence ?? null, processedOn: result.extraction.processedOn }
    }, item.file, onUpdate);
  }
  const setSave = (ids: string[], patch: Partial<RowSave>) => setSaves((current) => ({
    ...current, ...Object.fromEntries(ids.map((id) => [id, { ...current[id], ...patch } as RowSave]))
  }));

  async function save(toSave: InvoiceRow[], updateExisting = false) {
    if (!toSave.length || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      const { data } = await api.post<{ data: SaveResult[] }>("/utility-invoices", {
        invoices: toSave.map(({ item, result }) => ({
          fileName: item.file.name, billType: result!.billType, bill: result!.bill, updateExisting,
          extraction: { status: result!.extraction.status, confidence: result!.extraction.confidence ?? null, processedOn: result!.extraction.processedOn }
        }))
      });
      setSaves((current) => {
        const next = { ...current };
        toSave.forEach((row, index) => {
          const result = data.data[index];
          if (!result) return;
          next[row.id] = {
            status: result.status,
            message: result.status === "inserted" ? `${result.updated ? "Updated existing invoice in" : "Saved to"} ${result.table} (Invoice ID ${result.invoiceId}).`
              : result.status === "duplicate" ? `Duplicate: ${result.matchCount} existing invoice(s) with the same Account Number, Service Ref/POD, Meter and Statement Date.`
                : result.message
          };
        });
        return next;
      });
      const inserted = toSave.flatMap((row, index) => {
        const result = data.data[index];
        return result?.status === "inserted" ? [{ row, result }] : [];
      });
      for (const file of new Set(inserted.map(({ row }) => row.item.file))) onSaved(file);
      // Each PDF goes once to its company's UtilityBills/<product> folder, even
      // when it holds several meters; every meter row shows the outcome.
      const byFile = new Map<File, typeof inserted>();
      for (const entry of inserted) byFile.set(entry.row.item.file, [...(byFile.get(entry.row.item.file) ?? []), entry]);
      await Promise.all([...byFile.values()].map(async (entries) => {
        const ids = entries.map(({ row }) => row.id);
        setSave(ids, { fileUpload: "uploading" });
        const upload = await uploadInvoiceBillFile(entries[0].row.item.file, entries[0].result.table, entries[0].result.invoiceId);
        setSave(ids, { fileUpload: upload });
      }));
    } catch (cause) {
      setSaveError(serverMessage(cause, "Unable to save the invoices. Please try again."));
    } finally {
      setSaving(false);
    }
  }

  const done = items.filter((item) => item.status === "Done" || item.status === "Failed").length;
  const percent = items.length ? Math.min(100, Math.round(items.reduce((sum, item) => sum + itemProgress(item, now), 0) / items.length)) : 0;

  const processingImage = <div className="member-bill-processing-image" aria-hidden="true">
    <span className="member-bill-processing-ring" />
    <FileText size={34} />
    <span className="extract-pdf-scan-line" />
    <span className="member-bill-processing-dot dot-one" />
    <span className="member-bill-processing-dot dot-two" />
    <span className="member-bill-processing-dot dot-three" />
  </div>;

  return <>
  {minimized ? createPortal(
    <div className="meter-upload-mini" role="region" aria-label="Upload Invoices processing">
      <div className="meter-upload-mini-image">{processingImage}</div>
      <div className="meter-upload-mini-body" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        aria-label={`Processing invoices, ${percent}% complete`}>
        <strong>Upload Invoices · {percent}%</strong>
        <div className="meter-upload-bar"><span style={{ width: `${percent}%` }} /></div>
        <span className="muted">{done} of {items.length} done</span>
      </div>
      <Tooltip title="Open Upload Invoices">
        <IconButton size="small" aria-label="Open Upload Invoices" onClick={() => setMinimized(false)}><Maximize2 size={16} /></IconButton>
      </Tooltip>
    </div>,
    document.body
  ) : null}
  <Dialog open={!minimized} onClose={close} fullWidth maxWidth="md" aria-labelledby="meter-upload-invoices-title">
    <DialogTitle id="meter-upload-invoices-title" sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      Upload Invoices
      {running ? <Tooltip title="Minimise">
        <IconButton size="small" aria-label="Minimise Upload Invoices" onClick={() => setMinimized(true)}><Minimize2 size={16} /></IconButton>
      </Tooltip> : null}
    </DialogTitle>
    <DialogContent className={`meter-upload-content${running ? " is-processing" : ""}`}>
      {running ? <div className="extract-pdf-overlay meter-upload-overlay">
        <div className="meter-upload-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
          aria-label={`Processing invoices, ${percent}% complete`}>
          <div className="extract-pdf-processing">{processingImage}</div>
          <strong className="meter-upload-percent">{percent}%</strong>
          <div className="meter-upload-bar"><span style={{ width: `${percent}%` }} /></div>
          <span className="muted">Processing invoices… {done} of {items.length} done</span>
        </div>
      </div> : null}
      <table className="duplicate-invoice-table">
        <thead><tr><th>PDF File</th><th>Bill Type</th><th>Account Number</th><th>Meter</th><th>Service Ref/POD</th><th>Statement Date</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((row) => {
            const { id, item, result, meterLabel } = row;
            const rowSave = saves[id];
            return <tr key={id}>
            <td>{item.file.name}{meterLabel ? <div className="muted">{meterLabel}</div> : null}</td>
            <td>{result?.billType ?? "—"}</td>
            <td>{result?.bill.accountNumber || "—"}</td>
            <td>{result?.bill.meter || "—"}</td>
            <td>{result?.bill.serviceRefPod || "—"}</td>
            <td>{result?.bill.statementDate || "—"}</td>
            <td>
              {item.status === "Extracting" ? <span className="extract-pdf-row-status"><CircularProgress size={12} aria-hidden="true" /> Reading…</span>
                : item.status === "Checking" ? <span className="extract-pdf-row-status"><CircularProgress size={12} aria-hidden="true" /> Checking account…</span>
                  : item.error ? <Alert severity="error" sx={{ py: 0 }}>{item.error}</Alert>
                    : item.account ? <Alert severity={accountText[item.account].severity} sx={{ py: 0 }}>
                      {accountText[item.account].text}
                      {result?.extraction.status === "needs_review" ? " Some values need review." : ""}
                      {rowSave?.message ? <div><b>{rowSave.message}</b></div> : null}
                      {result?.extraction.status === "needs_review" && rowSave?.status !== "inserted"
                        ? <div><Button size="small" variant="outlined" color="warning" sx={{ mt: 0.5 }} onClick={() => reviewRow(row)}>Review &amp; edit</Button></div> : null}
                      {rowSave?.fileUpload === "uploading" ? <div className="extract-pdf-row-status"><CircularProgress size={12} aria-hidden="true" /> Uploading PDF to company folder…</div>
                        : rowSave?.fileUpload ? <div className={rowSave.fileUpload.ok ? undefined : "error"}>{billFileMessage(rowSave.fileUpload)}</div> : null}
                    </Alert> : null}
            </td>
          </tr>;
          })}
        </tbody>
      </table>
      {saveError ? <Alert severity="error" sx={{ mt: 2 }}>{saveError}</Alert> : null}
    </DialogContent>
    <DialogActions>
      <Button onClick={close} disabled={saving}>{running ? "Cancel" : "Close"}</Button>
      {duplicates.length ? <Button variant="outlined" color="warning" disabled={saving} onClick={() => void save(duplicates, true)}>
        Update existing duplicates ({duplicates.length})
      </Button> : null}
      <Button variant="contained" color="success" disabled={running || saving || !savable.length}
        startIcon={saving ? <CircularProgress size={14} /> : <Database size={16} />} onClick={() => void save(savable)}>
        {saving ? "Saving…" : `Submit to DB (${savable.length})`}
      </Button>
    </DialogActions>
  </Dialog>
  </>;
}
