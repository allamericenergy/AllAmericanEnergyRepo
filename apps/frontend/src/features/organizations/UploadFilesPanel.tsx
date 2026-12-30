import { Alert, Button } from "@mui/material";
import { isAxiosError } from "axios";
import { useRef, useState } from "react";
import { api } from "../../lib/api";

interface UploadResult {
  fileName: string;
  status: "uploading" | "saved" | "failed";
  message: string;
}

const MAX_FILE_MB = 15;
const isPdf = (file: File) => /\.pdf$/i.test(file.name) && (!file.type || file.type === "application/pdf");

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Unable to read the file."));
    reader.readAsDataURL(file);
  });
}

function errorText(error: unknown) {
  if (isAxiosError(error)) {
    const data = error.response?.data as { error?: string | { message?: string } } | undefined;
    if (typeof data?.error === "string") return data.error;
    if (data?.error?.message) return data.error.message;
  }
  return error instanceof Error ? error.message : "Upload failed.";
}

/** Organization > UploadFiles: bills are filed in SharePoint by the account number and year in their file names. */
export function UploadFilesPanel() {
  const input = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");

  function choose(list: FileList | null) {
    const chosen = Array.from(list ?? []);
    setResults([]);
    const invalid = chosen.filter((file) => !isPdf(file));
    if (invalid.length) {
      const message = `Only PDF files can be uploaded: ${invalid.map((file) => file.name).join(", ")}`;
      setNotice(message);
      window.alert(message);
    } else setNotice("");
    setFiles(chosen.filter(isPdf));
    if (input.current) input.current.value = "";
  }

  async function submit() {
    if (!files.length || submitting) return;
    setSubmitting(true);
    setNotice("");
    const next: UploadResult[] = files.map((file) => ({ fileName: file.name, status: "uploading", message: "Waiting..." }));
    setResults(next);
    const set = (index: number, patch: Partial<UploadResult>) => setResults((current) => current.map((row, i) => i === index ? { ...row, ...patch } : row));
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      set(index, { message: "Uploading..." });
      if (file.size > MAX_FILE_MB * 1024 * 1024 || !file.size) {
        set(index, { status: "failed", message: `Choose a non-empty PDF no larger than ${MAX_FILE_MB} MB.` });
        continue;
      }
      try {
        const { data } = await api.post<{ data: { companyName: string | null; folder: string; year: string; name: string } }>("/utility-invoices/upload-organized", {
          file: { name: file.name, contentType: "application/pdf", contentBase64: await readBase64(file) }
        });
        const saved = data.data;
        set(index, { status: "saved", message: `${saved.companyName ?? "Company"} / ${saved.folder} / ${saved.name}` });
      } catch (error) {
        set(index, { status: "failed", message: errorText(error) });
      }
    }
    setSubmitting(false);
    setFiles([]);
  }

  const saved = results.filter((row) => row.status === "saved").length;
  return (
    <section className="panel upload-files-panel">
      <div className="panel-title-row"><h2>UploadFiles</h2></div>
      <p className="muted">Choose bill PDFs. Each file name must be like accountnumber_date (for example 57975506031_10-22-2026.pdf); any text before the account number is removed and the file is saved in the company's UtilityBills/product/account number/year folder in SharePoint.</p>
      {notice ? <Alert severity="error" onClose={() => setNotice("")}>{notice}</Alert> : null}
      <div className="upload-files-actions">
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(event) => choose(event.target.files)} />
        <Button variant="outlined" disabled={submitting} onClick={() => input.current?.click()}>Choose files</Button>
        <Button variant="contained" disabled={submitting || !files.length} onClick={() => void submit()}>{submitting ? "Submitting..." : "Submit"}</Button>
        <span className="muted">{files.length ? `${files.length} file(s) selected` : "No files selected"}</span>
      </div>
      {files.length && !results.length ? <ul className="upload-files-list">{files.map((file) => <li key={`${file.name}-${file.size}`}>{file.name}</li>)}</ul> : null}
      {results.length ? (
        <>
          {!submitting ? <Alert severity={saved === results.length ? "success" : "warning"}>{saved} of {results.length} file(s) saved.</Alert> : null}
          <table className="member-upload-table">
            <thead><tr><th>File</th><th>Status</th><th>Result</th></tr></thead>
            <tbody>{results.map((row, index) => (
              <tr key={`${row.fileName}-${index}`}><td>{row.fileName}</td><td>{row.status === "saved" ? "Saved" : row.status === "failed" ? "Failed" : "Uploading"}</td><td>{row.message}</td></tr>
            ))}</tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}
