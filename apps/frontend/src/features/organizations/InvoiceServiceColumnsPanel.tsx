import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, MenuItem, TextField } from "@mui/material";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { DEFAULT_HIDDEN_INVOICE_COLUMNS, normalizeInvoiceKey } from "../invoices/invoiceFields";

interface UtilityOption { id: number; name: string }
interface ProductOption { id: number; name: string; table: string }
interface ColumnsResponse {
  table: string;
  productName: string;
  configured: boolean;
  columns: Array<{ name: string; dataType: string }>;
  selected: string[];
}

const apiError = (error: unknown) => isAxiosError<{ error?: string }>(error) ? error.response?.data.error : undefined;
const columnLabel = (name: string) => name.replace(/_/g, " ");

/**
 * Organization → invoiceServiceColumns: choose, per utility and product, which
 * columns of the product's invoice table appear in the meter view's Related
 * Invoice List and in the Utilities page.
 */
export function InvoiceServiceColumnsPanel() {
  const queryClient = useQueryClient();
  const [utilityId, setUtilityId] = useState("");
  const [productId, setProductId] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const utilities = useQuery({
    queryKey: ["invoice-service-columns", "utilities"],
    queryFn: async () => (await api.get("/invoice-service-columns/utilities")).data as { data: UtilityOption[] }
  });
  const products = useQuery({
    queryKey: ["invoice-service-columns", "products", utilityId],
    queryFn: async () => (await api.get("/invoice-service-columns/products", { params: { utilityId } })).data as { related: boolean; products: ProductOption[] },
    enabled: Boolean(utilityId)
  });
  const columns = useQuery({
    queryKey: ["invoice-service-columns", "columns", utilityId, productId],
    queryFn: async () => (await api.get("/invoice-service-columns/columns", { params: { utilityId, productId } })).data as ColumnsResponse,
    enabled: Boolean(utilityId && productId)
  });

  // A utility with one product has nothing to choose between.
  useEffect(() => {
    const list = products.data?.products ?? [];
    if (list.length === 1 && !productId) setProductId(String(list[0].id));
  }, [products.data, productId]);

  const defaultChecked = (names: string[]) => new Set(names.filter((name) => !DEFAULT_HIDDEN_INVOICE_COLUMNS.has(normalizeInvoiceKey(name))));
  // Show what is saved; with nothing saved, start from what the meter view shows today.
  useEffect(() => {
    const data = columns.data;
    if (!data) return;
    const names = data.columns.map((column) => column.name);
    setChecked(data.configured ? new Set(data.selected) : defaultChecked(names));
    setNotice("");
  }, [columns.data]);

  const names = useMemo(() => columns.data?.columns.map((column) => column.name) ?? [], [columns.data]);
  const shown = names.filter((name) => columnLabel(name).toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (name: string) => setChecked((current) => {
    const next = new Set(current);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const save = useMutation({
    mutationFn: async () => (await api.put("/invoice-service-columns", {
      utilityId: Number(utilityId), productId: Number(productId), columns: names.filter((name) => checked.has(name))
    })).data as { saved: number },
    onSuccess: (data) => {
      const utility = utilities.data?.data.find((item) => String(item.id) === utilityId)?.name ?? "the utility";
      setNotice(`Saved ${data.saved} column${data.saved === 1 ? "" : "s"} for ${utility} · ${columns.data?.productName ?? "product"}.`);
      void queryClient.invalidateQueries({ queryKey: ["invoice-service-columns"] });
      void queryClient.invalidateQueries({ queryKey: ["viewed-meter-invoices"] });
    }
  });

  return (
    <section className="panel companies-panel invoice-service-columns-panel">
      <div className="panel-title-row">
        <h2>invoiceServiceColumns</h2>
      </div>
      <p className="muted">Choose a utility and product, then tick the invoice columns to show. They appear in the Utilities page and in the Related Invoice List of the meter view for meters with that utility and product.</p>
      <div className="invoice-service-columns-selectors">
        <TextField select size="small" label="Utility" value={utilityId} sx={{ minWidth: 280 }}
          disabled={utilities.isLoading}
          onChange={(event) => { setUtilityId(event.target.value); setProductId(""); setChecked(new Set()); setNotice(""); save.reset(); }}>
          {(utilities.data?.data ?? []).map((utility) => <MenuItem key={utility.id} value={String(utility.id)}>{utility.name}</MenuItem>)}
        </TextField>
        {utilityId ? <TextField select size="small" label="Product type" value={productId} sx={{ minWidth: 240 }}
          disabled={products.isLoading || !products.data?.products.length}
          onChange={(event) => { setProductId(event.target.value); setNotice(""); save.reset(); }}>
          {(products.data?.products ?? []).map((product) => <MenuItem key={product.id} value={String(product.id)}>{product.name}</MenuItem>)}
        </TextField> : null}
      </div>
      {utilities.isError ? <Alert severity="error">Unable to load utilities.</Alert> : null}
      {products.isError ? <Alert severity="error">Unable to load this utility's products.</Alert> : null}
      {products.data && !products.data.related && products.data.products.length ? <Alert severity="info">No products are linked to this utility, so every product with an invoice table is listed.</Alert> : null}
      {products.data && !products.data.products.length ? <Alert severity="warning">No product with an invoice table is available for this utility.</Alert> : null}

      {productId ? <>
        {columns.isError ? <Alert severity="error">{apiError(columns.error) ?? "Unable to load the invoice columns."}</Alert> : null}
        {columns.isFetching ? <p className="muted">Loading columns…</p> : null}
        {columns.data && !columns.isFetching ? <>
          <p className="muted">
            {columns.data.table} · {checked.size} of {names.length} selected{columns.data.configured ? "" : " · nothing saved yet, showing the meter view's current columns"}
          </p>
          <div className="invoice-service-columns-tools">
            <TextField size="small" label="Find a column" value={filter} onChange={(event) => setFilter(event.target.value)} />
            <Button size="small" onClick={() => setChecked(new Set(names))}>Select all</Button>
            <Button size="small" onClick={() => setChecked(new Set())}>Clear all</Button>
            <Button size="small" onClick={() => setChecked(defaultChecked(names))}>Meter view defaults</Button>
          </div>
          <div className="invoice-service-columns-list" role="group" aria-label="Invoice columns">
            {shown.map((name) => <FormControlLabel key={name} label={columnLabel(name)}
              control={<Checkbox size="small" checked={checked.has(name)} onChange={() => toggle(name)} />} />)}
            {!shown.length ? <p className="muted">No column matches.</p> : null}
          </div>
          {save.isError ? <Alert severity="error">{apiError(save.error) ?? "Unable to save the columns. Please try again."}</Alert> : null}
          {notice ? <Alert severity="success">{notice}</Alert> : null}
          <div className="upload-columns-actions">
            <Button variant="contained" disabled={!checked.size || save.isPending} onClick={() => setConfirmOpen(true)}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            {!checked.size ? <span className="muted">Select at least one column.</span> : null}
          </div>
        </> : null}
      </> : null}
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Save invoice columns?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Save {checked.size} of {names.length} columns for {utilities.data?.data.find((item) => String(item.id) === utilityId)?.name ?? "this utility"} · {columns.data?.productName ?? "this product"}? This replaces the saved list and changes the columns shown in the meter view.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button variant="contained" autoFocus onClick={() => { setConfirmOpen(false); save.mutate(); }}>Confirm</Button>
        </DialogActions>
      </Dialog>
    </section>
  );
}
