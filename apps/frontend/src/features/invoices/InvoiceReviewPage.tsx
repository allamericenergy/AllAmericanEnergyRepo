import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Alert, Button, CircularProgress, FormControlLabel, Checkbox, TextField } from "@mui/material";
import { isAxiosError } from "axios";
import { Database, FileText, X } from "lucide-react";
import { api } from "../../lib/api";
import { clearInvoiceReview, loadInvoiceReview, type ReviewSaveResult } from "../../lib/invoiceReviewHandoff";
import { billFileMessage, uploadInvoiceBillFile, type BillFileUpload } from "../../lib/uploadInvoiceBillFile";
import { fieldLabel } from "../organizations/ExtractPdfDialog";

// Filled in by code, not read from the bill, so they are not edited by hand.
const READ_ONLY_KEYS = new Set(["product", "billCheck"]);

const cents = (value: string | undefined) => {
  const text = String(value ?? "").trim();
  const number = Number(text.replace(/[$,\s]/g, ""));
  return text !== "" && Number.isFinite(number) ? Math.round(number * 100) : null;
};

/** Same rule as the extractor: Total New Charges + Miscellaneous Charges (when not empty) + Balance Forward must equal Total Invoice Cost. */
function calculateBillCheck(bill: Record<string, string>) {
  const charges = cents(bill.totalNewCharges);
  const balance = cents(bill.balanceForward);
  const invoice = cents(bill.totalInvoiceCost);
  if (charges == null || balance == null || invoice == null) return "";
  const money = (value: number) => (value / 100).toFixed(2);
  const misc = cents(bill.miscellaneousCharges);
  const expected = charges + (misc ?? 0) + balance;
  const sum = misc == null ? `${money(charges)} + ${money(balance)}` : `${money(charges)} + ${money(misc)} + ${money(balance)}`;
  return expected === invoice ? "OK" : `Mismatch: ${sum} = ${money(expected)}, invoice ${money(invoice)}`;
}

function errorText(cause: unknown) {
  const serverError = isAxiosError(cause) ? cause.response?.data?.error : undefined;
  return typeof serverError === "string" ? serverError : serverError?.message ?? "Unable to save the invoice. Please try again.";
}

/**
 * Opened in a new tab from ExtractPDF / Upload Invoices for a bill that needs
 * review: every extracted field can be edited, then saved to the database.
 */
export function InvoiceReviewPage() {
  const key = useSearchParams()[0].get("key") ?? "";
  const handoff = useMemo(() => loadInvoiceReview(key), [key]);
  const payload = handoff?.payload;
  const [bill, setBill] = useState<Record<string, string>>(() => ({ ...(payload?.bill ?? {}) }));
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<ReviewSaveResult | null>(null);
  const [saved, setSaved] = useState<{ result: ReviewSaveResult; upload: BillFileUpload | null } | null>(null);

  if (!payload) {
    return <section className="invoice-review-page">
      <Alert severity="warning">This review is no longer available. Go back to ExtractPDF or Upload Invoices and click Review again.</Alert>
    </section>;
  }

  const originalKeys = new Set(Object.keys(payload.bill));
  const info = new Map(payload.fields.map((field) => [field.key, field]));
  const issuesByField = new Map<string, string[]>();
  for (const issue of payload.issues) issuesByField.set(issue.field, [...(issuesByField.get(issue.field) ?? []), issue.message]);
  // Required fields first, in the bill type's order, then anything else that was read.
  const keys = [...payload.requiredFields, ...Object.keys(bill).filter((name) => !payload.requiredFields.includes(name))]
    .filter((name) => name !== "billType");
  const flagged = (name: string) => !originalKeys.has(name) || info.get(name)?.confidence === "low" || issuesByField.has(name);
  const visibleKeys = onlyFlagged ? keys.filter(flagged) : keys;

  const currentBill = () => {
    const next = { ...bill };
    if (payload.requiredFields.includes("billCheck")) {
      const check = calculateBillCheck(next);
      if (check) next.billCheck = check; else delete next.billCheck;
    }
    return next;
  };

  async function save(allowDuplicate = false) {
    if (saving || saved) return;
    setSaving(true);
    setError("");
    setDuplicate(null);
    const finalBill = currentBill();
    setBill(finalBill);
    try {
      const { data } = await api.post<{ data: ReviewSaveResult[] }>("/utility-invoices", {
        invoices: [{ fileName: payload!.fileName, billType: payload!.billType, bill: finalBill, allowDuplicate, extraction: payload!.extraction }]
      });
      const result = data.data[0];
      if (result?.status === "inserted") {
        // The PDF goes to the company's UtilityBills/<product> folder when this tab can still reach it.
        const upload = handoff?.file && result.table && result.invoiceId
          ? await uploadInvoiceBillFile(handoff.file, result.table, result.invoiceId) : null;
        handoff?.onUpdate?.(finalBill, result, upload ?? undefined);
        clearInvoiceReview(key);
        setSaved({ result, upload });
        // The opener already has the result; close this tab once the saved notice has shown briefly.
        // (A tab that was not opened by a script keeps the notice, since browsers refuse to close it.)
        window.setTimeout(() => window.close(), 800);
      } else {
        handoff?.onUpdate?.(finalBill);
        if (result?.status === "duplicate") setDuplicate(result);
        else setError(result?.message ?? "The invoice was not saved.");
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  const locked = Boolean(saved);
  return <section className="invoice-review-page">
    <div className="invoice-review-header">
      <div>
        <h1><FileText size={26} />Review invoice</h1>
        <p className="muted">{payload.fileName}{payload.label ? ` · ${payload.label}` : ""} · {payload.billType} bill</p>
      </div>
      <div className="invoice-review-actions">
        <Button onClick={() => window.close()} startIcon={<X size={16} />}>Close</Button>
        <Button variant="contained" color="success" disabled={saving || locked}
          startIcon={saving ? <CircularProgress size={14} /> : <Database size={16} />} onClick={() => void save()}>
          {saving ? "Saving…" : locked ? "Saved" : "Save"}
        </Button>
      </div>
    </div>

    {saved ? <Alert severity="success" sx={{ mb: 2 }}>
      <strong>Saved to {String(saved.result.table ?? "the database").replace(/^tbl_|_UtilityInvoices$/g, "")} invoices (Invoice ID {saved.result.invoiceId}).</strong>
      {saved.result.skippedFields?.length ? <div>Not saved: {saved.result.skippedFields.join("; ")}</div> : null}
      <div>{saved.upload ? billFileMessage(saved.upload) : "The PDF was not uploaded to the company folder because the window that opened this page is no longer available."}</div>
    </Alert> : null}
    {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
    {duplicate ? <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" size="small" disabled={saving} onClick={() => void save(true)}>Insert anyway</Button>}>
      An invoice with the same Account Number, Service Ref/POD, Meter and Statement Date already exists ({String(duplicate.matchCount ?? 1)} found, latest Invoice ID {duplicate.invoiceId}).
    </Alert> : null}
    {!handoff?.file && !saved ? <Alert severity="info" sx={{ mb: 2 }}>The upload window is no longer open, so the values can be saved but the PDF will not be copied to the company folder.</Alert> : null}
    {payload.issues.length ? <Alert severity="warning" sx={{ mb: 2 }}>
      <strong>Review notes</strong>
      <ul>{payload.issues.map((issue, index) => <li key={index}>{fieldLabel(issue.field)}: {issue.message}</li>)}</ul>
    </Alert> : null}

    <FormControlLabel control={<Checkbox checked={onlyFlagged} onChange={(event) => setOnlyFlagged(event.target.checked)} />}
      label="Show only fields that need attention" />
    <div className="invoice-review-grid">
      {visibleKeys.map((name) => {
        const field = info.get(name);
        const notes = issuesByField.get(name) ?? [];
        const missing = !originalKeys.has(name);
        const low = field?.confidence === "low";
        const readOnly = READ_ONLY_KEYS.has(name) || locked;
        const value = name === "billCheck" ? calculateBillCheck(bill) || bill[name] || "" : bill[name] ?? "";
        const helper = [missing ? "Not found on the bill" : "", low ? `Hard to read${field?.page ? ` (page ${field.page})` : ""} — check` : "", ...notes].filter(Boolean).join(" · ");
        return <TextField key={name} label={fieldLabel(name)} size="small" value={value} disabled={READ_ONLY_KEYS.has(name)}
          color={low || notes.length || missing ? "warning" : undefined} focused={Boolean(low || notes.length || missing) || undefined}
          helperText={helper || undefined} multiline={name === "billCheck"} slotProps={{ input: { readOnly } }}
          onChange={(event) => setBill((current) => ({ ...current, [name]: event.target.value }))} />;
      })}
      {!visibleKeys.length ? <p className="muted">No fields need attention.</p> : null}
    </div>
  </section>;
}
