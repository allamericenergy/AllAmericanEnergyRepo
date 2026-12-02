import { isAxiosError } from "axios";
import { api } from "./api";

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read the PDF."));
    reader.readAsDataURL(file);
  });
}

export type BillFileUpload = { ok: true; folder: string } | { ok: false; message: string };

/**
 * Uploads an inserted invoice's PDF to its company's SharePoint folder
 * UtilityBills/<product>. The server finds the company from the invoice's meter.
 */
export async function uploadInvoiceBillFile(file: File, table: string, invoiceId: string): Promise<BillFileUpload> {
  try {
    const { data } = await api.post<{ data: { folder: string } }>("/utility-invoices/bill-file", {
      table,
      invoiceId,
      file: { name: file.name, contentType: "application/pdf", contentBase64: await fileToBase64(file) }
    });
    return { ok: true, folder: data.data.folder };
  } catch (cause) {
    const serverError = isAxiosError(cause) ? cause.response?.data?.error : undefined;
    return { ok: false, message: typeof serverError === "string" ? serverError : serverError?.message ?? "Unable to upload the PDF to the company folder." };
  }
}

export const billFileMessage = (upload: BillFileUpload) => upload.ok
  ? `PDF uploaded to the company's ${upload.folder} folder.`
  : `PDF not uploaded to the company folder: ${upload.message}`;
