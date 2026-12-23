import { Alert, Button, CircularProgress } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { Printer, X } from "lucide-react";
import { useMemo } from "react";
import { api } from "../../lib/api";
import { useAuthStore } from "../auth/authStore";
import { buildPortfolio, portfolioTotals, type PortfolioCompany, type PortfolioMeter, type PortfolioNode } from "./portfolio";

interface MeterRecord extends PortfolioMeter { companyId?: string | number | null }
interface RateOption { id: string | number; name?: string | null }

const PAGE = 500;
const text = (value: unknown) => (value == null || String(value).trim() === "" ? "–" : String(value));
const active = (value: boolean | number | null | undefined) => Boolean(value);

// Meters come in pages; the companies list returns every company in one request.
async function loadAll<T>(path: string) {
  const rows: T[] = [];
  let total = 0;
  do {
    const page = (await api.get(path, { params: { take: PAGE, skip: rows.length } })).data as { total: number; data: T[] };
    total = page.total;
    rows.push(...page.data);
    if (!page.data.length) break;
  } while (rows.length < total);
  return rows;
}

const METER_COLUMNS: Array<{ heading: string; value: (meter: MeterRecord, rate: (value: unknown) => string) => string }> = [
  { heading: "Meter", value: (meter) => text(meter.meter) },
  { heading: "Account Number", value: (meter) => text(meter.accountNumber) },
  { heading: "Service Ref/POD", value: (meter) => text(meter.serviceRefPod) },
  { heading: "Utility", value: (meter) => text(meter.utility) },
  { heading: "Product", value: (meter) => text(meter.product) },
  { heading: "Type", value: (meter) => text(meter.type) },
  { heading: "Rate", value: (meter, rate) => rate(meter.rate) },
  { heading: "Service Address", value: (meter) => text(meter.serviceAddress) },
  { heading: "City", value: (meter) => text(meter.city) },
  { heading: "State", value: (meter) => text(meter.state) },
  { heading: "Zip", value: (meter) => text(meter.zip) },
  { heading: "Status", value: (meter) => text(meter.status ?? (meter.isActive === undefined ? null : active(meter.isActive) ? "Active" : "Inactive")) }
];

function CompanyBlock({ node, depth, rate }: { node: PortfolioNode<PortfolioCompany, MeterRecord>; depth: number; rate: (value: unknown) => string }) {
  const { company } = node;
  const Heading = depth === 0 ? "h2" : "h3";
  const address = [company.mailingAddress, company.city, company.state, company.postalCode].map((part) => String(part ?? "").trim()).filter(Boolean).join(", ");
  const details: Array<[string, string]> = [
    ["Customer ID", text(company.customerId)],
    ["Legal Entity", text(company.legalEntityName)],
    ["Address", text(address)],
    ["Email", text(company.email)],
    ["Phone", text(company.phoneNumber)],
    ["Status", text(company.companyStatus ?? (active(company.isActive) ? "Active" : "Inactive"))]
  ];
  return (
    <section className={`portfolio-company depth-${Math.min(depth, 3)}`}>
      <Heading>
        {company.companyName ?? "Company"}
        <small>{depth === 0 ? "Company" : "Subcompany"} · {node.meters.length} meter{node.meters.length === 1 ? "" : "s"}</small>
      </Heading>
      <dl className="portfolio-details">
        {details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <h4>Meters</h4>
      {node.meters.length ? (
        <div className="portfolio-table-wrap">
          <table className="portfolio-table">
            <thead><tr>{METER_COLUMNS.map((column) => <th key={column.heading} scope="col">{column.heading}</th>)}</tr></thead>
            <tbody>
              {node.meters.map((meter) => <tr key={meter.id}>{METER_COLUMNS.map((column) => <td key={column.heading}>{column.value(meter, rate)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No meters.</p>}
      {node.children.length ? (
        <div className="portfolio-children">
          <h4>Subcompanies of {company.companyName ?? "this company"}</h4>
          {node.children.map((child) => <CompanyBlock key={child.company.id} node={child} depth={depth + 1} rate={rate} />)}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Opened in its own tab from the Companies list: every company, subcompany and
 * meter the signed-in user can see (the server limits members to their own
 * companies), laid out under headings so it can be read or printed.
 */
export function UtilityPortfolioPage() {
  const user = useAuthStore((state) => state.user);
  const companies = useQuery({ queryKey: ["portfolio-companies", user?.id], queryFn: async () => ((await api.get("/reports/tbl-companies")).data as { data: PortfolioCompany[] }).data, retry: false });
  const meters = useQuery({ queryKey: ["portfolio-meters", user?.id], queryFn: () => loadAll<MeterRecord>("/reports/meters"), retry: false });
  const lookups = useQuery({ queryKey: ["meter-lookups"], queryFn: async () => (await api.get("/reports/meter-lookups")).data as { rates?: RateOption[] }, retry: false });

  const rateNames = useMemo(() => new Map((lookups.data?.rates ?? []).map((rate) => [String(rate.id), String(rate.name ?? "")])), [lookups.data]);
  const rateName = (value: unknown) => (value == null || String(value).trim() === "" ? "–" : rateNames.get(String(value)) || String(value));
  const roots = useMemo(() => buildPortfolio(companies.data ?? [], meters.data ?? []), [companies.data, meters.data]);
  const totals = useMemo(() => portfolioTotals(roots), [roots]);
  const person = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.email || "";
  const loading = companies.isLoading || meters.isLoading;
  const failed = companies.isError || meters.isError;

  return (
    <main className="portfolio-page">
      <header className="portfolio-header">
        <div>
          <h1>Utility Portfolio</h1>
          <p className="muted">{person ? `Prepared for ${person} · ` : ""}{new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}</p>
        </div>
        <div className="portfolio-actions">
          <Button variant="outlined" startIcon={<Printer size={16} />} onClick={() => window.print()} disabled={loading || failed}>Print</Button>
          <Button startIcon={<X size={16} />} onClick={() => window.close()}>Close</Button>
        </div>
      </header>

      {loading ? <p className="portfolio-loading"><CircularProgress size={20} /> Loading your companies and meters…</p> : null}
      {failed ? <Alert severity="error">Unable to load the portfolio. Please refresh the page and try again.</Alert> : null}

      {!loading && !failed ? (
        <>
          <dl className="portfolio-summary">
            <div><dt>Companies</dt><dd>{totals.companies}</dd></div>
            <div><dt>Subcompanies</dt><dd>{totals.subcompanies}</dd></div>
            <div><dt>Meters</dt><dd>{totals.meters}</dd></div>
          </dl>
          {roots.length ? roots.map((node) => <CompanyBlock key={node.company.id} node={node} depth={0} rate={rateName} />)
            : <p className="muted">No companies are available to you yet.</p>}
        </>
      ) : null}
    </main>
  );
}
