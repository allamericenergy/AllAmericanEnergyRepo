import { loadAllMeters } from "../../lib/loadAllMeters";
import { companyRowBackground, companyStatusColor, effectiveCompanyStatus } from "../../lib/companyStatusColor";
import { DeleteRecordButton } from "./DeleteRecordButton";
import { formatCompanyPhone } from "../../lib/companyPhone";
import { contractMeterLabel } from "../../lib/contractMeterLabel";
import { Alert, Autocomplete, Badge, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, InputAdornment, MenuItem, TextField, Tooltip } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Activity, ArrowLeftRight, Building2, Columns3, Droplet, Eye, FileText, Flame, Folder, FolderOpen, GitBranch, PanelLeftClose, Pencil, Plus, Power, Sun, Trash2, Upload, Waves, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api } from "../../lib/api";
import { hasMeterInputData } from "../../lib/spreadsheetRows";
import { IntiliGrid, type GridColumn, type GridSortModel } from "@intiligrid";
import { useAuthStore } from "../auth/authStore";
import { InvoiceCostLineChart, UsageBarChart, type UsagePoint } from "./UsagePieChart";
import { billCheck, foldMiscellaneousCharges, formatInvoiceValue, INVOICE_SECTIONS, invoiceChangeFormat, invoiceNumber, invoiceOptionLabel, invoicePercentFormat, invoiceStatementKey, invoiceTypeForProduct, normalizeInvoiceKey, openInvoiceCompare, visibleInvoiceKeys, type MeterInvoiceRow } from "../invoices/invoiceFields";
import { MembersPanel } from "../members/MembersPage";
import type { ExtractPdfReturnState } from "../organizations/ExtractPdfDialog";
import { isPdfFile, MeterInvoiceUploadDialog } from "./MeterInvoiceUploadDialog";

interface DashboardPageProps {
  view?: "reports" | "companies" | "contracts" | "meters";
}

export function DashboardPage({ view }: DashboardPageProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [companyViewParams, setCompanyViewParams] = useSearchParams();
  const requestedCompanyId = companyViewParams.get("companyId");
  const requestedCompanyStatus = companyViewParams.get("status");
  const requestedContractFilter = companyViewParams.get("filter");
  const requestedMeterStatus = companyViewParams.get("meterStatus");
  const user = useAuthStore((state) => state.user);
  const isCompaniesView = view === "companies";
  const isContractsView = view === "contracts";
  const isMetersView = view === "meters";
  const isDashboardView = !view || view === "reports";
  const hasAdminDashboard = user?.role === "superadmin" || user?.role === "admin";
  const hasCompanyDashboard = hasAdminDashboard || user?.role === "member";
  const canManageCompanies = hasAdminDashboard;
  const canManageMembers = hasAdminDashboard;
  const canDeleteCompanies = user?.role === "superadmin";
  // Members can view meters but not edit them.
  const canEditMeters = user?.role !== "member";
  const [companiesToDelete, setCompaniesToDelete] = useState<TblCompanyRow[]>([]);
  const [isDeletingCompanies, setIsDeletingCompanies] = useState(false);
  const [deleteCompanyError, setDeleteCompanyError] = useState("");
  const [isCompanyModalOpen, setIsCompanyModalOpen] = useState(false);
  // True while Add New Company was opened from the meter form; the new company is then selected there.
  const [isCompanyForMeter, setIsCompanyForMeter] = useState(false);
  const [meterCompanySearch, setMeterCompanySearch] = useState("");
  const [companyFormMode, setCompanyFormMode] = useState<"create" | "edit">("create");
  const [viewedCompany, setViewedCompany] = useState<TblCompanyRow | null>(null);
  const [companyTray, setCompanyTray] = useState(false);
  const [companySearch, setCompanySearch] = useState("");
  const [companyStatusFilter, setCompanyStatusFilter] = useState<"" | "Active" | "Inactive" | "Sold" | "Closed">("");
  const [isCompanyMeterListDismissed, setIsCompanyMeterListDismissed] = useState(true);
  const [isCompanyContractListOpen, setIsCompanyContractListOpen] = useState(false);
  const [isCompanyMemberListOpen, setIsCompanyMemberListOpen] = useState(false);
  useEffect(() => {
    setCompanyTray(false);
    // Contract List opens only through its button, never automatically.
    setIsCompanyContractListOpen(false);
    // Member List also opens only through its button.
    setIsCompanyMemberListOpen(false);
    // Automatic meter pop-out is disabled; Open Meter List opens it on demand.
    // setIsCompanyMeterListDismissed(false);
    setIsCompanyMeterListDismissed(true);
  }, [viewedCompany?.id]);
  const [editingCompanyId, setEditingCompanyId] = useState<TblCompanyRow["id"] | null>(null);
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [activatingCompanyId, setActivatingCompanyId] = useState<TblCompanyRow["id"] | null>(null);
  const [isUpdatingViewedCompanyStatus, setIsUpdatingViewedCompanyStatus] = useState(false);
  const [viewedCompanyStatusError, setViewedCompanyStatusError] = useState("");
  const [companyError, setCompanyError] = useState("");
  const [newCompany, setNewCompany] = useState<NewCompanyForm>(emptyCompanyForm());
  const isCompanyFormValid = [
    newCompany.companyName,
    newCompany.legalEntityName,
    newCompany.phoneNumber,
    newCompany.mailingAddress,
    newCompany.city,
    newCompany.state,
    newCompany.postalCode
  ].every((value) => value.trim())
    && /^\d{3}-\d{3}-\d{4}$/.test(newCompany.phoneNumber)
    && (!newCompany.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newCompany.email.trim()));
  const [isBulkCompanyModalOpen, setIsBulkCompanyModalOpen] = useState(false);
  const [bulkCompanyRows, setBulkCompanyRows] = useState<NewCompanyForm[]>([]);
  const [bulkCompanyFileName, setBulkCompanyFileName] = useState("");
  const [bulkCompanyError, setBulkCompanyError] = useState("");
  const [bulkCompanyResult, setBulkCompanyResult] = useState<BulkCompanyResult | null>(null);
  const [isUploadingCompanies, setIsUploadingCompanies] = useState(false);
  const [duplicateCompanyNames, setDuplicateCompanyNames] = useState<string[]>([]);
  const [isDuplicateCompanyConfirmOpen, setIsDuplicateCompanyConfirmOpen] = useState(false);
  const [companyUploadNotice, setCompanyUploadNotice] = useState<{ message: string; severity: "success" | "warning" } | null>(null);
  const [selectedCompanies, setSelectedCompanies] = useState<TblCompanyRow[]>([]);
  const [isUpdatingCompanyStatus, setIsUpdatingCompanyStatus] = useState(false);
  const [isContractEndAlertDismissed, setIsContractEndAlertDismissed] = useState(false);
  const [companyGridKey, setCompanyGridKey] = useState(0);

  useEffect(() => {
    if (!companyUploadNotice) return;
    const timeoutId = window.setTimeout(() => setCompanyUploadNotice(null), 3000);
    return () => window.clearTimeout(timeoutId);
  }, [companyUploadNotice]);
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);
  const [contractFormMode, setContractFormMode] = useState<"create" | "edit">("create");
  const [viewedContract, setViewedContract] = useState<ContractRow | null>(null);
  const [contractTray, setContractTray] = useState(false);
  const [editingContractId, setEditingContractId] = useState<ContractRow["id"] | null>(null);
  const [savingContract, setSavingContract] = useState(false);
  const [isContractSubmitConfirmOpen, setIsContractSubmitConfirmOpen] = useState(false);
  const [selectedContracts, setSelectedContracts] = useState<ContractRow[]>([]);
  const [contractSummaryFilter, setContractSummaryFilter] = useState<"" | "active" | "inactive" | "dropRequested" | "endingSoon" | "ended">("");
  const [isUpdatingContractStatus, setIsUpdatingContractStatus] = useState(false);
  const [contractGridKey, setContractGridKey] = useState(0);
  const [togglingContractId, setTogglingContractId] = useState<ContractRow["id"] | null>(null);
  const [contractError, setContractError] = useState("");
  const [contractAvailabilityNotice, setContractAvailabilityNotice] = useState("");
  const [contractForm, setContractForm] = useState<ContractForm>(emptyContractForm());
  const activityUnreadCounts = useQuery({
    queryKey: ["activity-unread-counts"],
    queryFn: async () => (await api.get("/reports/activity-unread-counts")).data as { total: number; byCompany: Record<string, number> },
    refetchInterval: 30000,
    retry: false
  });
  const contractCompanyId = viewedCompany?.id ? Number(viewedCompany.id) : contractForm.companyId;
  const [isMeterModalOpen, setIsMeterModalOpen] = useState(false);
  const [meterFormMode, setMeterFormMode] = useState<"create" | "edit">("create");
  const [viewedMeter, setViewedMeter] = useState<MeterRow | null>(null);
  const [viewedInvoice, setViewedInvoice] = useState<MeterInvoiceRow | null>(null);
  // The meter view's related contracts open from a button beside the invoice list title.
  const [isMeterContractsOpen, setIsMeterContractsOpen] = useState(false);
  useEffect(() => setViewedInvoice(null), [viewedMeter?.id]);
  // Upload Invoices (meter view): PDFs picked for ExtractPDF + account number check.
  const meterInvoiceInput = useRef<HTMLInputElement | null>(null);
  // Kept outside the meter view so processing continues (minimised) if the meter view closes.
  const [meterInvoiceUpload, setMeterInvoiceUpload] = useState<{ files: File[]; accountNumber: string | null | undefined } | null>(null);
  const [meterInvoiceUploadError, setMeterInvoiceUploadError] = useState("");
  const [meterInvoiceUploadNotice, setMeterInvoiceUploadNotice] = useState("");
  const queryClient = useQueryClient();
  useEffect(() => { setMeterInvoiceUploadError(""); setMeterInvoiceUploadNotice(""); }, [viewedMeter?.id]);
  // Members do not extract bills: the PDFs go to the company's Bills folder for the SuperAdmin to process.
  async function submitMemberMeterBills(files: File[], companyId: number) {
    setMeterInvoiceUploadError("");
    setMeterInvoiceUploadNotice("");
    const sent: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      const problem = await pdfFileProblem(file);
      if (problem) { failed.push(problem); window.alert(problem); continue; }
      if (file.size > 15 * 1024 * 1024) { failed.push(`${file.name} is larger than 15 MB.`); continue; }
      try {
        await api.post("/reports/member-bills", { companyId, file: { name: file.name, contentType: "application/pdf", contentBase64: await fileToBase64(file) } });
        sent.push(file.name);
      } catch (error) {
        failed.push(`${file.name}: ${billProcessingError(error) ?? "upload failed."}`);
      }
    }
    if (sent.length) setMeterInvoiceUploadNotice("Files sent to All American Energy for processing.");
    if (failed.length) setMeterInvoiceUploadError(failed.join(" "));
  }
  const [meterTray, setMeterTray] = useState(false);
  const [editingMeterId, setEditingMeterId] = useState<MeterRow["id"] | null>(null);
  const [savingMeter, setSavingMeter] = useState(false);
  const [togglingMeterId, setTogglingMeterId] = useState<MeterRow["id"] | null>(null);
  const [selectedMeters, setSelectedMeters] = useState<MeterRow[]>([]);
  const [meterSummaryFilter, setMeterSummaryFilter] = useState<"" | "active" | "inactive">("");
  const [meterTypeFilter, setMeterTypeFilter] = useState("");
  const [meterProductFilter, setMeterProductFilter] = useState("");
  const [isUpdatingMeterStatus, setIsUpdatingMeterStatus] = useState(false);
  const [meterGridKey, setMeterGridKey] = useState(0);
  const [isMeterColumnMenuOpen, setIsMeterColumnMenuOpen] = useState(true);
  const [meterColumnVisibility, setMeterColumnVisibility] = useState<Record<string, boolean>>({});
  const [meterError, setMeterError] = useState("");
  const [extraMeters, setExtraMeters] = useState<ExtraMeter[]>([]);
  const [isMeterConfirmOpen, setIsMeterConfirmOpen] = useState(false);
  const [meterAvailabilityNotice, setMeterAvailabilityNotice] = useState("");
  const [meterForm, setMeterForm] = useState<MeterForm>(emptyMeterForm());
  const meterDuplicateSession = useRef(0);
  const meterDuplicateApproved = useRef(new Set<string>());
  const meterDuplicateRequests = useRef(new Map<string, Promise<boolean>>());
  const [meterDuplicates, setMeterDuplicates] = useState<Array<{ field: "accountNumber" | "serviceRefPod"; value: string }>>([]);
  const latestMeterForm = useRef(meterForm);
  latestMeterForm.current = meterForm;
  const accountNumberInput = useRef<HTMLInputElement>(null);
  const serviceRefInput = useRef<HTMLInputElement>(null);
  const [isBulkMeterModalOpen, setIsBulkMeterModalOpen] = useState(false);
  const [bulkMeterRows, setBulkMeterRows] = useState<MeterForm[]>([]);
  const [bulkMeterFileName, setBulkMeterFileName] = useState("");
  const [bulkMeterError, setBulkMeterError] = useState("");
  const [bulkMeterResult, setBulkMeterResult] = useState<BulkMeterResult | null>(null);
  const [isUploadingMeters, setIsUploadingMeters] = useState(false);
  const [bulkMeterCompanyId, setBulkMeterCompanyId] = useState(0);
  const billFileInput = useRef<HTMLInputElement>(null);
  const [isBillUploadPanelOpen, setIsBillUploadPanelOpen] = useState(false);
  const [billCompanyId, setBillCompanyId] = useState(0);
  const [billFile, setBillFile] = useState<File | null>(null);
  const [billUploadError, setBillUploadError] = useState("");
  const [billUploadNotice, setBillUploadNotice] = useState("");
  const [isUploadingBill, setIsUploadingBill] = useState(false);
  const isBillProcessing = isUploadingBill;

  useEffect(() => {
    if (!contractAvailabilityNotice) return;
    const timeoutId = window.setTimeout(() => setContractAvailabilityNotice(""), 2000);
    return () => window.clearTimeout(timeoutId);
  }, [contractAvailabilityNotice]);
  const pipeline = useQuery({
    queryKey: ["pipeline", user?.id],
    queryFn: async () => (await api.get("/reports/pipeline")).data,
    enabled: isDashboardView && user?.role !== "member",
    retry: false
  });
  const companies = useQuery({
    queryKey: ["tbl-companies", user?.id],
    queryFn: async () => (await api.get("/reports/tbl-companies")).data as { total: number; data: TblCompanyRow[] },
    enabled: hasCompanyDashboard || isCompaniesView || isContractsView || isMetersView,
    retry: false
  });
  const companyStatuses = useQuery({
    queryKey: ["company-status-lookups"],
    queryFn: async () => (await api.get("/reports/company-status-lookups")).data as { data: LookupOption[] },
    enabled: isCompanyModalOpen || selectedCompanies.length > 0 || Boolean(viewedCompany),
    retry: false
  });
  useEffect(() => {
    if (!isCompaniesView || !requestedCompanyId || !companies.data) return;
    const company = companies.data.data.find((item) => String(item.id) === requestedCompanyId);
    if (!company) return;
    setViewedCompany(company);
    setCompanyViewParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("companyId");
      return next;
    }, { replace: true });
  }, [isCompaniesView, requestedCompanyId, companies.data, setCompanyViewParams]);
  useEffect(() => {
    if (!isCompaniesView) return;
    const normalizedStatus = requestedCompanyStatus?.trim().toLowerCase();
    const matchingStatus = (["Active", "Inactive", "Sold", "Closed"] as const)
      .find((status) => status.toLowerCase() === normalizedStatus);
    if (matchingStatus) setCompanyStatusFilter(matchingStatus);
  }, [isCompaniesView, requestedCompanyStatus]);
  useEffect(() => {
    if (!isContractsView) return;
    const normalizedFilter = requestedContractFilter?.trim();
    const matchingFilter = (["active", "inactive", "dropRequested", "endingSoon", "ended"] as const)
      .find((filter) => filter.toLowerCase() === normalizedFilter?.toLowerCase());
    setContractSummaryFilter(matchingFilter ?? "");
    setSelectedContracts([]);
  }, [isContractsView, requestedContractFilter]);
  useEffect(() => {
    if (!isMetersView) return;
    const normalizedStatus = requestedMeterStatus?.trim().toLowerCase();
    setMeterSummaryFilter(normalizedStatus === "active" || normalizedStatus === "inactive" ? normalizedStatus : "");
    setMeterTypeFilter("");
    setSelectedMeters([]);
  }, [isMetersView, requestedMeterStatus]);
  const contracts = useQuery({
    queryKey: ["contracts", isContractsView || isCompaniesView ? "all" : viewedCompany?.id, user?.id],
    queryFn: async () => {
      // The API returns at most 500 contracts per request, so fetch every page.
      const companyId = isContractsView || isCompaniesView || viewedCompany?.companyType === "Company" ? undefined : viewedCompany?.id;
      const data: ContractRow[] = [];
      let total = 0;
      do {
        const page = (await api.get("/reports/contracts", { params: { companyId, take: 500, skip: data.length } })).data as { total: number; data: ContractRow[] };
        total = page.total;
        data.push(...page.data);
        if (!page.data.length) break;
      } while (data.length < total);
      return { total, data };
    },
    enabled: Boolean(viewedCompany) || isContractsView || isCompaniesView || (hasCompanyDashboard && isDashboardView),
    retry: false
  });
  const contractLookups = useQuery({
    queryKey: ["contract-lookups"],
    queryFn: async () => (await api.get("/reports/contract-lookups")).data as {
      brokers: LookupOption[];
      suppliers: LookupOption[];
      swings: LookupOption[];
      passThroughs: LookupOption[];
      billTypes: LookupOption[];
      products: LookupOption[];
    },
    enabled: Boolean(viewedCompany) || isContractModalOpen,
    retry: false
  });
  const meters = useQuery({
    queryKey: ["meters", isMetersView ? "all" : viewedCompany?.id, user?.id],
    queryFn: ({ signal }) => loadAllMeters<MeterRow>({ companyId: isMetersView || viewedCompany?.companyType === "Company" ? undefined : viewedCompany?.id }, signal),
    enabled: Boolean(viewedCompany?.id) || isMetersView || (hasCompanyDashboard && isDashboardView),
    retry: false
  });
  const members = useQuery({
    queryKey: ["members", "dashboard", user?.id],
    queryFn: async () => (await api.get("/reports/members")).data as { total: number; data: Array<{ isActive?: boolean | number | null }> },
    enabled: hasAdminDashboard && isDashboardView,
    retry: false
  });
  const meterLookups = useQuery({
    queryKey: ["meter-lookups"],
    queryFn: async () => (await api.get("/reports/meter-lookups")).data as MeterLookups,
    enabled: Boolean(viewedCompany) || isMetersView || isMeterModalOpen || isBulkMeterModalOpen,
    retry: false
  });
  const usStates = useQuery({
    queryKey: ["us-states"],
    queryFn: async () => (await api.get("/reports/us-states")).data as { data: USStateOption[] },
    retry: false
  });
  // Cities for the state picked in the Add / Edit Company form.
  const companyCities = useQuery({
    queryKey: ["us-cities", newCompany.state],
    queryFn: async () => (await api.get("/reports/us-cities", { params: { state: newCompany.state } })).data as { data: Array<{ id: string | number; name: string }> },
    enabled: isCompanyModalOpen && Boolean(newCompany.state),
    staleTime: 10 * 60 * 1000,
    retry: false
  });
  const companyCityOptions = useMemo(() => {
    const names = [...new Set((companyCities.data?.data ?? []).map((city) => String(city.name ?? "").trim()).filter(Boolean))];
    // Keep a saved city that is not in the list so editing an older company does not blank it.
    const current = newCompany.city.trim();
    if (current && !names.some((name) => name.toLowerCase() === current.toLowerCase())) names.unshift(current);
    return names;
  }, [companyCities.data, newCompany.city]);
  const meterZipMatches = useQuery({
    queryKey: ["meter-zip-details", meterForm.zip],
    queryFn: async () => (await api.get("/reports/zip-code-details", { params: { zip: meterForm.zip.trim() } })).data as { data: ZipDetailOption[] },
    enabled: Boolean(isMeterModalOpen && meterForm.zip.trim().length >= 2),
    retry: false
  });
  const normalizedMeterZip = meterForm.zip.trim();
  const exactMeterZipMatch = meterZipMatches.data?.data.find(
    (item) => String(item.code).trim() === normalizedMeterZip
  );
  const isMeterZipUnavailable = normalizedMeterZip.length >= 5
    && meterZipMatches.isSuccess
    && !exactMeterZipMatch;
  useEffect(() => {
    const normalizedZip = meterForm.zip.trim();
    const match = meterZipMatches.data?.data.find((item) => String(item.code).trim() === normalizedZip);
    if (!match) return;
    setMeterForm((current) => current.state === match.state && current.city === match.city
      ? current
      : { ...current, state: match.state, city: match.city });
  }, [meterForm.zip, meterZipMatches.data]);
  const contractMeters = useQuery({
    queryKey: ["contract-meters", contractCompanyId, contractForm.productId, user?.id],
    queryFn: ({ signal }) => loadAllMeters<MeterRow>({
      companyId: contractCompanyId || undefined,
      productId: contractForm.productId || undefined
    }, signal),
    enabled: Boolean(isContractModalOpen && contractCompanyId),
    retry: false
  });
  const visibleCompanies = useMemo(() => {
    const query = companySearch.trim().toLocaleLowerCase();
    return (companies.data?.data ?? []).filter((company) => {
      if (companyStatusFilter && effectiveCompanyStatus(company).trim().toLowerCase() !== companyStatusFilter.toLowerCase()) return false;
      if (!query) return true;
      return [
        company.companyName,
        company.legalEntityName,
        company.customerId,
        company.city,
        company.state,
        company.phoneNumber,
        company.email,
        company.parentCompanyName
      ].some((value) => String(value ?? "").toLocaleLowerCase().includes(query));
    });
  }, [companies.data?.data, companySearch, companyStatusFilter]);
  const companyStatusCounts = useMemo(() => {
    const counts = { Active: 0, Inactive: 0, Sold: 0, Closed: 0 };
    for (const company of companies.data?.data ?? []) {
      const status = effectiveCompanyStatus(company).trim().toLowerCase();
      if (status === "active") counts.Active += 1;
      else if (status === "inactive") counts.Inactive += 1;
      else if (status === "sold") counts.Sold += 1;
      else if (status === "closed") counts.Closed += 1;
    }
    return counts;
  }, [companies.data?.data]);
  const recentlyRegisteredCompanies = useMemo(() => [...(companies.data?.data ?? [])]
    .sort((left, right) => {
      const dateDifference = Date.parse(right.createdAt ?? "") - Date.parse(left.createdAt ?? "");
      if (Number.isFinite(dateDifference) && dateDifference !== 0) return dateDifference;
      return Number(right.id) - Number(left.id);
    })
    .slice(0, 4), [companies.data?.data]);
  const contractsEndingSoon = useMemo(() => [...(contracts.data?.data ?? [])]
    .filter((contract) => isContractEndingSoon(contract))
    .sort((left, right) => new Date(String(left.endDate)).getTime() - new Date(String(right.endDate)).getTime()), [contracts.data?.data]);
  const contractsNearEndDate = useMemo(() => contractsEndingSoon.slice(0, 4), [contractsEndingSoon]);
  const contractStatusCounts = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return (contracts.data?.data ?? []).reduce((counts, contract) => {
      const status = contractStatusOf(contract);
      if (status === "Active") counts.active += 1;
      else if (status === "Drop Requested") counts.dropRequested += 1;
      else counts.inactive += 1;
      if (isContractEndingSoon(contract, today)) counts.endingSoon += 1;
      if (isContractEnded(contract, today)) counts.ended += 1;
      return counts;
    }, { active: 0, inactive: 0, dropRequested: 0, endingSoon: 0, ended: 0 });
  }, [contracts.data?.data]);
  const visibleContracts = useMemo(() => (contracts.data?.data ?? []).filter((contract) => {
    if (!contractSummaryFilter) return true;
    if (contractSummaryFilter === "active") return contractStatusOf(contract) === "Active";
    if (contractSummaryFilter === "inactive") return contractStatusOf(contract) === "Inactive";
    if (contractSummaryFilter === "dropRequested") return contractStatusOf(contract) === "Drop Requested";
    if (contractSummaryFilter === "endingSoon") return isContractEndingSoon(contract);
    return isContractEnded(contract);
  }), [contracts.data?.data, contractSummaryFilter]);
  const meterStatusCounts = useMemo(() => (meters.data?.data ?? []).reduce((counts, meter) => {
    if (meter.isActive) counts.active += 1;
    else counts.inactive += 1;
    return counts;
  }, { active: 0, inactive: 0 }), [meters.data?.data]);
  const meterTypeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const meter of meters.data?.data ?? []) {
      const status = meter.status?.trim() || "Not Set";
      counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([left], [right]) => left.localeCompare(right));
  }, [meters.data?.data]);
  const meterProductCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const meter of meters.data?.data ?? []) {
      const product = meter.product?.trim() || "Not Set";
      counts.set(product, (counts.get(product) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([left], [right]) => left.localeCompare(right));
  }, [meters.data?.data]);
  const visibleMeters = useMemo(() => (meters.data?.data ?? []).filter((meter) => {
    if (meterSummaryFilter && (meterSummaryFilter === "active" ? !meter.isActive : meter.isActive)) return false;
    if (meterTypeFilter && (meter.status?.trim() || "Not Set").toLowerCase() !== meterTypeFilter.toLowerCase()) return false;
    if (meterProductFilter && (meter.product?.trim() || "Not Set").toLowerCase() !== meterProductFilter.toLowerCase()) return false;
    return true;
  }), [meters.data?.data, meterSummaryFilter, meterTypeFilter, meterProductFilter]);
  const recentlyAddedMeters = useMemo(() => [...(meters.data?.data ?? [])]
    .sort((left, right) => {
      const dateDifference = Date.parse(right.createdAt ?? "") - Date.parse(left.createdAt ?? "");
      if (Number.isFinite(dateDifference) && dateDifference !== 0) return dateDifference;
      return Number(right.id) - Number(left.id);
    })
    .slice(0, 4), [meters.data?.data]);
  const memberStatusCounts = useMemo(() => (members.data?.data ?? []).reduce((counts, member) => {
    if (member.isActive) counts.active += 1;
    else counts.inactive += 1;
    return counts;
  }, { active: 0, inactive: 0 }), [members.data?.data]);
  const viewedCompanyIds = useMemo(() => {
    if (!viewedCompany) return [];
    const ids = new Set([String(viewedCompany.id)]);
    let changed = true;
    while (changed) {
      changed = false;
      (companies.data?.data ?? []).forEach((company) => {
        if (company.parentCompanyId != null && ids.has(String(company.parentCompanyId)) && !ids.has(String(company.id))) {
          ids.add(String(company.id));
          changed = true;
        }
      });
    }
    return Array.from(ids);
  }, [companies.data?.data, viewedCompany]);
  // Every subcompany below the viewed company, each listed under its own parent.
  const viewedSubcompanies = useMemo(() => {
    const rows = companies.data?.data ?? [];
    const list: Array<TblCompanyRow & { level: number }> = [];
    const visited = new Set<string>();
    const addChildren = (parentId: string, level: number) => {
      rows.filter((company) => String(company.parentCompanyId ?? "") === parentId && !visited.has(String(company.id)))
        .sort((left, right) => (left.companyName ?? "").localeCompare(right.companyName ?? ""))
        .forEach((company) => {
          visited.add(String(company.id));
          list.push({ ...company, level });
          addChildren(String(company.id), level + 1);
        });
    };
    if (viewedCompany) {
      visited.add(String(viewedCompany.id));
      addChildren(String(viewedCompany.id), 1);
    }
    return list;
  }, [companies.data?.data, viewedCompany]);
  const companyLabels = useMemo(() => Object.fromEntries(
    viewedCompanyIds.map((id) => {
      const company = (companies.data?.data ?? []).find((item) => String(item.id) === String(id));
      const marker = String(id) === String(viewedCompany?.id) ? "▾ Parent" : "↳ Child";
      return [String(id), `${marker} · ${company?.companyName ?? "Company"}`];
    })
  ), [companies.data?.data, viewedCompany?.id, viewedCompanyIds]);
  const viewedCompanyMeters = useMemo(() => (meters.data?.data ?? [])
    .filter((meter) => viewedCompanyIds.includes(String(meter.companyId)))
    .map((meter) => {
      const name = meter.companyName ?? (companies.data?.data ?? []).find((item) => String(item.id) === String(meter.companyId))?.companyName ?? viewedCompany?.companyName ?? "";
      const marker = String(meter.companyId) === String(viewedCompany?.id) ? "▾" : "↳";
      return { ...meter, companyName: `${marker} ${name}` };
    }),
  [meters.data?.data, viewedCompanyIds, companies.data?.data, viewedCompany?.id, viewedCompany?.companyName]);
  const viewedContractMeters = useQuery({
    queryKey: ["viewed-contract-meters", viewedContract?.id, user?.id],
    queryFn: ({ signal }) => loadAllMeters<MeterRow>({ contractId: viewedContract!.id }, signal),
    enabled: Boolean(viewedContract),
    retry: false
  });
  function viewContract(contract: ContractRow) {
    window.focus();
    setIsMeterContractsOpen(false);
    setViewedMeter(null);
    setContractTray(false);
    setViewedContract(contract);
  }
  const viewedMeterContracts = useQuery({
    queryKey: ["viewed-meter-contracts", viewedMeter?.id, user?.id],
    queryFn: async ({ signal }) => {
      const data: ContractRow[] = [];
      let total = 0;
      do {
        const response = await api.get<{ total: number; data: ContractRow[] }>("/reports/contracts", {
          params: { meterId: viewedMeter!.id, take: 500, skip: data.length }, signal
        });
        total = response.data.total;
        if (!response.data.data.length && data.length < total) throw new Error("Unable to load all related contracts.");
        data.push(...response.data.data);
      } while (data.length < total);
      return { total, data };
    },
    enabled: Boolean(viewedMeter),
    retry: false
  });
  const viewedMeterInvoices = useQuery({
    queryKey: ["viewed-meter-invoices", viewedMeter?.id, user?.id],
    queryFn: async ({ signal }) => {
      const response = await api.get<MeterInvoicesResponse>(`/utility-invoices/by-meter/${viewedMeter!.id}`, { signal });
      return { ...response.data, data: foldMiscellaneousCharges(response.data.data.map((row, index): MeterInvoiceRow => ({ ...row, id: String(row.InvoiceID ?? `row-${index}`) }))) };
    },
    enabled: Boolean(viewedMeter),
    retry: false
  });
  // The API returns newest first; the grid lists only the latest MAX_METER_INVOICE_ROWS.
  const viewedMeterInvoiceRows = useMemo(() => (viewedMeterInvoices.data?.data ?? []).slice(0, MAX_METER_INVOICE_ROWS), [viewedMeterInvoices.data]);
  const meterInvoiceColumns = useMemo<GridColumn<MeterInvoiceRow>[]>(() => {
    const rows = viewedMeterInvoices.data?.data ?? [];
    if (!rows.length) return [];
    const columnKey = (name: string) => Object.keys(rows[0]).find((key) => key.replace(/[^A-Za-z0-9]/g, "").toLowerCase() === name);
    const newChargesKey = columnKey("totalnewcharges");
    const balanceForwardKey = columnKey("balanceforward");
    const miscellaneousKey = columnKey("miscellaneouscharges");
    const invoiceCostKey = columnKey("totalinvoicecost");
    const billCheckKey = columnKey("billcheck");
    const documentTitleKey = columnKey("documenttitle");
    const companyId = viewedMeter?.companyId;
    const productFolder = utilityBillsFolderForProduct(viewedMeterInvoices.data?.product ?? viewedMeter?.product);
    const fileName = (row: MeterInvoiceRow) => String((documentTitleKey && row[documentTitleKey]) ?? "").trim();
    const fileColumn: GridColumn<MeterInvoiceRow> = {
      field: "file",
      headerName: "File",
      width: 80,
      pinned: "left",
      sortable: false,
      renderCell: ({ row }) => {
        const name = fileName(row);
        if (!name || companyId == null) return "-";
        const params = new URLSearchParams({ fileName: name });
        if (productFolder) params.set("folder", `UtilityBills/${productFolder}`);
        return (
          <Tooltip title={`Open ${name}`}>
            <a
              className="invoice-file-link"
              href={`/companies/${encodeURIComponent(String(companyId))}/documents?${params.toString()}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open document ${name}`}
              onClick={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <PdfIcon />
            </a>
          </Tooltip>
        );
      },
      exportValue: (row) => fileName(row)
    };
    // Opens the company's activity page (to tag a team member about this invoice) in a new tab, so the meter view stays open.
    const activityColumn: GridColumn<MeterInvoiceRow> = {
      field: "activity",
      headerName: "Activity",
      width: 90,
      pinned: "left",
      sortable: false,
      renderCell: ({ row }) => companyId == null ? "-" : (
        <Tooltip title="Add Note">
          <IconButton
            size="small"
            aria-label={`Add note for invoice ${String(row.id)}`}
            onClick={(event) => {
              event.stopPropagation();
              // The activity page opens as a Note for a Super Admin, pre-filled with the company, account number and meter of this invoice.
              const value = (name: string) => String(Object.entries(row).find(([key]) => normalizeInvoiceKey(key) === name)?.[1] ?? "").trim();
              const params = new URLSearchParams({
                source: "invoice",
                company: viewedMeter?.companyName ?? "",
                account: value("accountnumber") || String(viewedMeter?.accountNumber ?? ""),
                meter: value("meter") || String(viewedMeter?.meter ?? "")
              });
              window.open(`/companies/${encodeURIComponent(String(companyId))}/activities?${params.toString()}`, "_blank", "noopener");
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <Activity size={16} />
          </IconButton>
        </Tooltip>
      ),
      exportValue: () => ""
    };
    // Columns chosen in Organization → invoiceServiceColumns for this meter's utility and product, else the defaults.
    const visibleKeys = visibleInvoiceKeys(Object.keys(rows[0]).filter((key) => key !== "id"), viewedMeterInvoices.data?.visibleColumns);
    return [fileColumn, activityColumn, ...visibleKeys.map((key) => {
      const sample = rows.find((row) => row[key] != null && row[key] !== "")?.[key];
      const isDate = typeof sample === "string" && /^\d{4}-\d{2}-\d{2}(T|$)/.test(sample);
      const isFlag = typeof sample === "boolean";
      if (key === billCheckKey) {
        const check = (row: MeterInvoiceRow) => billCheck(
          newChargesKey && row[newChargesKey],
          balanceForwardKey && row[balanceForwardKey],
          invoiceCostKey && row[invoiceCostKey],
          miscellaneousKey && row[miscellaneousKey]
        );
        return {
          field: key,
          headerName: key.replace(/_/g, " "),
          minWidth: 130,
          renderCell: ({ row }) => {
            const result = check(row);
            if (!result) return "-";
            return <span className={`bill-check-cell ${result.matches ? "bill-check-match" : "bill-check-mismatch"}`}
              title={`Total New Charges + Miscellaneous Charges + Balance Forward = ${result.text}; Total Invoice Cost = ${result.invoiceText}`}>{result.text}</span>;
          },
          exportValue: (row) => check(row)?.text ?? ""
        } as GridColumn<MeterInvoiceRow>;
      }
      return {
        field: key,
        headerName: key.replace(/_/g, " "),
        minWidth: Math.min(Math.max(key.length * 9 + 40, 120), 260),
        exportAsText: /account|meter|service_ref|pod/i.test(key),
        ...(isDate ? { valueFormatter: formatDate } : isFlag ? { valueFormatter: (value: unknown) => (value ? "Yes" : "No") } : {})
      } as GridColumn<MeterInvoiceRow>;
    })];
  }, [viewedMeterInvoices.data, viewedMeter?.companyId, viewedMeter?.product, viewedMeter?.companyName, viewedMeter?.accountNumber, viewedMeter?.meter]);
  // Statement date + total invoice cost / total usage per invoice, for the meter view charts.
  const { meterCostPoints, meterUsagePoints } = useMemo(() => {
    const rows = viewedMeterInvoices.data?.data ?? [];
    if (!rows.length) return { meterCostPoints: [] as UsagePoint[], meterUsagePoints: [] as UsagePoint[] };
    const columnKey = (name: string) => Object.keys(rows[0]).find((key) => key.replace(/[^A-Za-z0-9]/g, "").toLowerCase() === name);
    const dateKey = columnKey("statementdate");
    const pointsFor = (valueKey: string | undefined, positiveOnly: boolean): UsagePoint[] => {
      if (!dateKey || !valueKey) return [];
      return rows.flatMap((row) => {
        const date = String(row[dateKey] ?? "").trim();
        const raw = row[valueKey];
        if (raw === null || raw === undefined || String(raw).trim() === "") return [];
        const value = Number(String(raw).replace(/[$,\s]/g, ""));
        return date && Number.isFinite(value) && (!positiveOnly || value > 0) ? [{ date, usage: value }] : [];
      });
    };
    return { meterCostPoints: pointsFor(columnKey("totalinvoicecost"), false), meterUsagePoints: pointsFor(columnKey("totalusage"), true) };
  }, [viewedMeterInvoices.data]);
  // The meter's company name (no list markers) and, for a subcompany's meter, its parent company.
  const viewedMeterCompanyInfo = useMemo(() => {
    if (!viewedMeter) return { name: "", parentId: null as string | null, parentName: "" };
    const company = (companies.data?.data ?? []).find((item) => String(item.id) === String(viewedMeter.companyId));
    const name = company?.companyName ?? viewedMeter.companyName?.replace(/^(?:[▾↳]\s*)?(?:(?:Parent|Child)\s*·\s*)?/, "") ?? "";
    return { name, parentId: company?.parentCompanyId == null ? null : String(company.parentCompanyId), parentName: company?.parentCompanyName ?? "" };
  }, [companies.data?.data, viewedMeter]);
  // "Parent.Company" for the meter heading and compare links.
  const viewedMeterCompanyLabel = viewedMeterCompanyInfo.parentName ? `${viewedMeterCompanyInfo.parentName}.${viewedMeterCompanyInfo.name}` : viewedMeterCompanyInfo.name;
  const meterInvoiceTableLabel =viewedMeterInvoices.data?.table?.replace(/^tbl_|_UtilityInvoices$/g, "") ?? "";
  function viewMeter(meter: MeterRow) {
    window.focus();
    setViewedContract(null);
    setMeterTray(false);
    setViewedInvoice(null);
    setViewedMeter(meter);
  }
  useEffect(() => {
    if (!isContractModalOpen || contractFormMode !== "create" || contractMeters.data?.data.length !== 1) return;
    const meterId = Number(contractMeters.data.data[0].id);
    setContractForm((current) => current.meterIds.length === 1 && current.meterIds[0] === meterId
      ? current
      : { ...current, meterIds: [meterId] });
  }, [contractFormMode, contractMeters.data, isContractModalOpen]);
  const companyDocuments = useQuery({
    queryKey: ["company-documents", viewedCompany?.id, user?.id],
    queryFn: async () => (
      await api.get(`/reports/tbl-companies/${viewedCompany?.id}/documents`)
    ).data as CompanyDocumentsResponse,
    enabled: Boolean(viewedCompany?.id),
    retry: false
  });

  const companyTreeDataPaths = useMemo(() => {
    const rows = companies.data?.data ?? [];
    const byId = new Map(rows.map((company) => [String(company.id), company]));
    const paths = new Map<string, string[]>();

    const resolvePath = (company: TblCompanyRow, visiting = new Set<string>()): string[] => {
      const id = String(company.id);
      const cached = paths.get(id);
      if (cached) return cached;
      if (visiting.has(id)) return [id];

      const parentId = company.parentCompanyId == null ? "" : String(company.parentCompanyId);
      const parent = parentId ? byId.get(parentId) : undefined;
      const path = parent
        ? [...resolvePath(parent, new Set(visiting).add(id)), id]
        : [id];
      paths.set(id, path);
      return path;
    };

    rows.forEach((company) => resolvePath(company));
    return paths;
  }, [companies.data?.data]);

  const getCompanyTreeDataPath = useMemo(
    () => (company: TblCompanyRow) => companyTreeDataPaths.get(String(company.id)) ?? [String(company.id)],
    [companyTreeDataPaths]
  );

  const companyColumns: GridColumn<TblCompanyRow>[] = [
    {
      field: "companyStatus",
      headerName: "Status",
      minWidth: 110,
      renderCell: ({ row }) => {
        const status = effectiveCompanyStatus(row);
        return <span className="status-badge" style={companyStatusColor(status)}>{status}</span>;
      }
    },
    { field: "customerId", headerName: "Customer ID", width: 140 },
    { field: "companyName", headerName: "Company", minWidth: 220, flex: 1 },
    { field: "legalEntityName", headerName: "Legal Entity", minWidth: 220 },
    { field: "mailingAddress", headerName: "Address", minWidth: 240 },
    { field: "city", headerName: "City", width: 140 },
    { field: "state", headerName: "State", width: 120 },
    { field: "email", headerName: "Email", minWidth: 220 },
    { field: "phoneNumber", headerName: "Phone", width: 150 },
    {
      field: "id",
      headerName: "Actions",
      width: 230,
      pinned: "right",
      renderCell: ({ row }) => (
        <span className="grid-action-buttons">
          <Tooltip title="View company">
            <IconButton size="small" aria-label="View company" onClick={(event) => { event.stopPropagation(); viewCompany(row); }}>
              <Eye size={16} />
            </IconButton>
          </Tooltip>
          {canManageCompanies ? (
            <Tooltip title="Edit company">
              <IconButton size="small" aria-label="Edit company" onClick={(event) => { event.stopPropagation(); editCompany(row); }}>
                <Pencil size={16} />
              </IconButton>
            </Tooltip>
          ) : null}
          {canDeleteCompanies ? (
            <Tooltip title="Delete company">
              <IconButton size="small" color="error" aria-label="Delete company" disabled={isDeletingCompanies} onClick={(event) => {
                event.stopPropagation(); setDeleteCompanyError(""); setCompaniesToDelete([row]);
              }}><Trash2 size={16} /></IconButton>
            </Tooltip>
          ) : null}
          {canManageCompanies ? (
            <Tooltip title={`Add subcompany to ${row.companyName ?? "company"}`}>
              <IconButton size="small" aria-label="Add subcompany" onClick={(event) => { event.stopPropagation(); openCreateSubcompany(row); }}>
                <GitBranch size={16} />
              </IconButton>
            </Tooltip>
          ) : null}
          <Tooltip title="Company activity">
            <IconButton size="small" aria-label="Company activity" onClick={(event) => { event.stopPropagation(); navigate(`/companies/${row.id}/activities`); }}>
              <Badge className="company-activity-count" badgeContent={activityUnreadCounts.data?.byCompany[String(row.id)] ?? 0} color="error" max={99}>
                <Activity size={16} />
              </Badge>
            </IconButton>
          </Tooltip>
          {canManageCompanies ? (
            <Tooltip title={row.isActive ? "Already active" : "Activate company"}>
              <span>
                <IconButton
                  size="small"
                  aria-label="Activate company"
                  disabled={Boolean(row.isActive) || activatingCompanyId === row.id}
                  onClick={(event) => { event.stopPropagation(); void activateCompany(row); }}
                >
                  <Power size={16} />
                </IconButton>
              </span>
            </Tooltip>
          ) : null}
        </span>
      )
    },
  ];
  const contractColumns: GridColumn<ContractRow>[] = [
    {
      field: "months",
      headerName: "Months",
      width: 100,
      renderCell: ({ row }) => calculateContractRowMonths(row.startDate, row.endDate) ?? "-"
    },
    { field: "contractId", headerName: "Contract ID", width: 140 },
    {
      field: "companyName", headerName: "Company", minWidth: 220, flex: 1,
      renderCell: ({ row, value }) => (
        <button type="button" className="grid-link-button" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (row.companyId != null) {
            setViewedContract(null);
            setViewedMeter(null);
            navigate(`/companies?companyId=${encodeURIComponent(String(row.companyId))}`);
          }
        }} disabled={row.companyId == null}>
          {String(value ?? "")}
        </button>
      )
    },
    { field: "broker", headerName: "Broker", minWidth: 180 },
    { field: "supplier", headerName: "Supplier", minWidth: 180 },
    { field: "swing", headerName: "Swing", minWidth: 140 },
    { field: "passThrough", headerName: "Pass Through", minWidth: 150 },
    { field: "billType", headerName: "Bill Type", minWidth: 140 },
    { field: "rate", headerName: "Rate", width: 120, valueFormatter: formatContractAmount },
    { field: "fee", headerName: "Fee", width: 120, valueFormatter: formatContractAmount },
    { field: "startDate", headerName: "Start Date", width: 140, valueFormatter: formatDate },
    { field: "endDate", headerName: "End Date", width: 140, valueFormatter: formatDate },
    {
      field: "status",
      headerName: "Status",
      width: 150,
      renderCell: ({ row }) => {
        const status = contractStatusOf(row);
        return <span className={`status-badge ${contractStatusClass(status)}`}>{status}</span>;
      }
    },
    {
      field: "id",
      headerName: "Actions",
      width: 150,
      pinned: "right",
      renderCell: ({ row }) => (
        <span className="grid-action-buttons">
          <Tooltip title="View contract">
            <IconButton size="small" aria-label="View contract" onClick={(event) => { event.stopPropagation(); viewContract(row); }}>
              <Eye size={16} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Edit contract">
            <IconButton size="small" aria-label="Edit contract" onClick={(event) => { event.stopPropagation(); editContract(row); }}>
              <Pencil size={16} />
            </IconButton>
          </Tooltip>
          {canDeleteCompanies && <DeleteRecordButton kind="contracts" id={row.id} onDeleted={() => { setViewedContract(null); setSelectedContracts([]); setContractGridKey((key) => key + 1); }} />}
          <Tooltip title={row.isActive ? "Set inactive" : "Set active"}>
            <span>
              <IconButton
                size="small"
                aria-label={row.isActive ? "Set contract inactive" : "Set contract active"}
                disabled={togglingContractId === row.id}
                onClick={(event) => { event.stopPropagation(); void toggleContractActive(row); }}
              >
                <Power size={16} />
              </IconButton>
            </span>
          </Tooltip>
        </span>
      )
    }
  ];
  const meterColumns: GridColumn<MeterRow>[] = [

    {
      field: "parentCompanyName", headerName: "Parent Company", minWidth: 220, flex: 1,
      renderCell: ({ row, value }) => <button type="button" className="grid-link-button" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (row.parentCompanyId != null) { setViewedContract(null); setViewedMeter(null); navigate(`/companies?companyId=${encodeURIComponent(String(row.parentCompanyId))}`); } }} disabled={row.parentCompanyId == null}>{String(value ?? "")}</button>
    },
    {
      field: "companyName", headerName: "Company", minWidth: 220, flex: 1,
      renderCell: ({ row, value }) => {
        const productIcon = meterProductIcon(row.product);
        const ProductIcon = productIcon?.Icon;
        return <span className="meter-company-cell">
          {productIcon && ProductIcon ? (
            <Tooltip title={row.product?.trim() || "Product"} arrow>
              <span className={`meter-company-product-icon ${productIcon.className}`} aria-label={row.product?.trim() || "Product"}>
                <ProductIcon aria-hidden="true" />
              </span>
            </Tooltip>
          ) : null}
          <button type="button" className="grid-link-button" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.preventDefault(); event.stopPropagation(); if (row.companyId != null) { setViewedContract(null); setViewedMeter(null); navigate(`/companies?companyId=${encodeURIComponent(String(row.companyId))}`); } }} disabled={row.companyId == null}>{String(value ?? "")}</button>
        </span>;
      }
    },
    { field: "utilityAccountName", headerName: "Utility Account Name", minWidth: 220 },
    {
      field: "accountNumber",
      headerName: "Account Number",
      minWidth: 170,
      exportAsText: true,
      renderCell: ({ row, value }) => row.accountNumberSize === 0 ? "NO" : String(value ?? ""),
      exportValue: (row, value) => row.accountNumberSize === 0 ? "NO" : value
    },
    {
      field: "serviceRefPod",
      headerName: "Service Ref/POD",
      minWidth: 170,
      exportAsText: true,
      renderCell: ({ row, value }) => row.serviceRefSize === 0 ? "NO" : String(value ?? ""),
      exportValue: (row, value) => row.serviceRefSize === 0 ? "NO" : value
    },
    { field: "nameKey", headerName: "Name Key", minWidth: 140 },
    { field: "meter", headerName: "Meter", minWidth: 140, exportAsText: true },
    { field: "serviceAddress", headerName: "Service Address", minWidth: 220 },
    { field: "city", headerName: "City", minWidth: 130 },
    { field: "state", headerName: "State", width: 110 },
    { field: "zip", headerName: "Zip", width: 110 },
    { field: "taxExempt", headerName: "Tax Exempt", minWidth: 140, valueFormatter: (value) => lookupName(value, meterLookups.data?.taxExempts) },
    { field: "cycleReadDay", headerName: "Cycle/Read Day", minWidth: 150 },
    { field: "rate", headerName: "Rate", minWidth: 120, valueFormatter: (value) => lookupName(value, meterLookups.data?.rates) },
    { field: "demand", headerName: "Demand", minWidth: 120 },
    { field: "annualUsage", headerName: "Ann. Usage-Dth/kWh", minWidth: 190 },
    {
      field: "loadProfile",
      headerName: "Load Profile",
      minWidth: 150,
      renderCell: ({ row, value }) => String(row.demand ?? "").trim() ? String(value ?? "") : "",
      exportValue: (row, value) => String(row.demand ?? "").trim() ? value : ""
    },
    { field: "iEnergyBill", headerName: "iEnergyBill", minWidth: 130, valueFormatter: (value) => lookupName(value, meterLookups.data?.iEnergyBills) },
    { field: "energyDashboard", headerName: "EnergyDashboard", minWidth: 170, valueFormatter: (value) => lookupName(value, meterLookups.data?.energyDashboards) },
    { field: "onSiteGeneration", headerName: "OnSiteGeneration", minWidth: 180, valueFormatter: (value) => lookupName(value, meterLookups.data?.onSiteGenerations) },
    { field: "status", headerName: "Status", minWidth: 140 },
    { field: "type", headerName: "Type", minWidth: 140 },
    { field: "product", headerName: "Product", minWidth: 140 },
    { field: "utility", headerName: "Utility", minWidth: 170 },
    {
      field: "isActive",
      headerName: "IsActive",
      width: 120,
      exportValue: (_row, value) => (value ? "Active" : "Inactive"),
      renderCell: ({ value }) => {
        const isActive = Boolean(value);
        return <span className={`status-badge ${isActive ? "active" : "inactive"}`}>{isActive ? "Active" : "Inactive"}</span>;
      }
    },
    {
      field: "id",
      headerName: "Actions",
      width: 180,
      pinned: "right",
      excludeFromExport: true,
      renderCell: ({ row }) => (
        <span className="grid-action-buttons">
          <Tooltip title="View meter">
            <IconButton size="small" aria-label="View meter" onClick={(event) => { event.stopPropagation(); viewMeter(row); }}>
              <Eye size={16} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Compare invoices">
            <IconButton size="small" aria-label="Compare invoices" onMouseDown={(event) => event.stopPropagation()} onClick={(event) => {
              event.stopPropagation();
              openInvoiceCompare({ type: invoiceTypeForProduct(row.product), accountNumber: row.accountNumber, companyId: row.companyId });
            }}>
              <ArrowLeftRight size={16} />
            </IconButton>
          </Tooltip>
          {canEditMeters ? <Tooltip title="Edit meter">
            <IconButton size="small" aria-label="Edit meter" onClick={(event) => { event.stopPropagation(); editMeter(row); }}>
              <Pencil size={16} />
            </IconButton>
          </Tooltip> : null}
          {canDeleteCompanies && <DeleteRecordButton kind="meters" id={row.id} onDeleted={() => { setViewedMeter(null); setSelectedMeters([]); setMeterGridKey((key) => key + 1); }} />}
          <Tooltip title={row.isActive ? "Set inactive" : "Set active"}>
            <span>
              <IconButton
                size="small"
                aria-label={row.isActive ? "Set meter inactive" : "Set meter active"}
                disabled={togglingMeterId === row.id}
                onClick={(event) => { event.stopPropagation(); void toggleMeterActive(row); }}
              >
                <Power size={16} />
              </IconButton>
            </span>
          </Tooltip>
        </span>
      )
    },

  ];
  const visibleMeterColumns = meterColumns.map((column) => ({
    ...column,
    csvPreserveLeadingZeros: true,
    hidden: meterColumnVisibility[String(column.field)] === false
  }));
  const visibleMeterColumnCount = meterColumns.filter(
    (column) => meterColumnVisibility[String(column.field)] !== false
  ).length;

  function toggleMeterColumn(field: keyof MeterRow) {
    const key = String(field);
    setMeterColumnVisibility((current) => ({
      ...current,
      [key]: current[key] === false
    }));
  }

  function showAllMeterColumns() {
    setMeterColumnVisibility({});
  }

  function updateNewCompany<K extends keyof NewCompanyForm>(field: K, value: NewCompanyForm[K]) {
    setNewCompany((current) => ({ ...current, [field]: value }));
  }

  function updateContractForm<K extends keyof ContractForm>(field: K, value: ContractForm[K]) {
    setContractForm((current) => ({ ...current, [field]: value }));
  }

  function updateContractCurrency(field: "rate" | "fee", value: string) {
    if (/^\d*(?:\.\d*)?$/.test(value)) updateContractForm(field, value);
  }

  function updateContractCompany(value: number) {
    setContractForm((current) => ({ ...current, companyId: value, meterIds: [] }));
  }

  function updateContractProduct(value: number) {
    setContractForm((current) => ({ ...current, productId: value, meterIds: [] }));
  }

  function toggleContractMeter(meterId: number, checked: boolean) {
    setContractForm((current) => ({
      ...current,
      meterIds: checked
        ? Array.from(new Set([...current.meterIds, meterId]))
        : current.meterIds.filter((id) => id !== meterId)
    }));
  }

  function updateContractFile(file: File | null) {
    setContractError("");
    if (!file) {
      setContractForm((current) => ({ ...current, contractFile: null, cFile: "" }));
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setContractForm((current) => ({ ...current, contractFile: null, cFile: "" }));
      setContractError("Contract file must be 15 MB or smaller.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const contentBase64 = result.includes(",") ? result.split(",")[1] : result;
      setContractForm((current) => ({
        ...current,
        cFile: file.name,
        contractFile: {
          name: file.name,
          contentType: file.type || "application/octet-stream",
          contentBase64
        }
      }));
    };
    reader.readAsDataURL(file);
  }

  async function selectBillFile(file: File | null) {
    setBillUploadError("");
    setBillUploadNotice("");
    if (!file) return setBillFile(null);
    const problem = await pdfFileProblem(file);
    if (problem) {
      setBillFile(null);
      setBillUploadError(problem);
      window.alert(problem);
      if (billFileInput.current) billFileInput.current.value = "";
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setBillFile(null);
      setBillUploadError("Bill file must be 15 MB or smaller.");
      return;
    }
    setBillFile(file);
  }

  async function uploadMemberBill() {
    if (!billCompanyId || !billFile || isUploadingBill) return;
    setBillUploadError("");
    setBillUploadNotice("");
    setIsUploadingBill(true);
    try {
      const contentBase64 = await fileToBase64(billFile);
      await api.post("/reports/member-bills", {
        companyId: billCompanyId,
        file: { name: billFile.name, contentType: billFile.type || "application/octet-stream", contentBase64 }
      });
      setBillUploadNotice("Files sent to All American Energy for processing.");
      setBillFile(null);
      if (billFileInput.current) billFileInput.current.value = "";
    } catch (error) {
      setBillUploadError(billProcessingError(error) ?? "Unable to process or upload the bill.");
    } finally {
      setIsUploadingBill(false);
    }
  }

  function updateMeterForm<K extends keyof MeterForm>(field: K, value: MeterForm[K]) {
    setMeterForm((current) => ({ ...current, [field]: value }));
  }

  function updateMeterZip(value: string) {
    setMeterForm((current) => ({ ...current, zip: value, state: "", city: "" }));
  }

  function updateMeterProduct(value: number) {
    setMeterForm((current) => ({ ...current, productId: value }));
  }

  function updateMeterUtility(value: number) {
    const utility = meterLookups.data?.utilities.find((option) => Number(option.id) === value);
    setMeterForm((current) => ({
      ...current,
      utilityId: value,
      rate: current.utilityId === value ? current.rate : 0,
      accountNumber: utility?.accountNumberSize === 0 && !utility.accountNumberRequired ? "" : current.accountNumber,
      serviceRefPod: utility?.serviceRefSize === 0 && !utility.serviceRefRequired ? "" : current.serviceRefPod
    }));
  }

  function openCreateCompany() {
    setCompanyError("");
    setCompanyFormMode("create");
    setEditingCompanyId(null);
    setNewCompany(emptyCompanyForm());
    setIsCompanyModalOpen(true);
  }

  function openCreateCompanyForMeter(searchText: string) {
    openCreateCompany();
    setNewCompany({ ...emptyCompanyForm(), companyName: searchText.trim() });
    setIsCompanyForMeter(true);
  }

  function closeCompanyModal() {
    setIsCompanyModalOpen(false);
    setIsCompanyForMeter(false);
  }

  function openCreateSubcompany(parent: TblCompanyRow) {
    setCompanyError("");
    setCompanyFormMode("create");
    setEditingCompanyId(null);
    setNewCompany({
      ...emptyCompanyForm(),
      parentCompanyId: Number(parent.id),
      mailingAddress: parent.mailingAddress ?? "",
      city: parent.city ?? "",
      state: parent.state ?? "",
      country: parent.country ?? "",
      postalCode: parent.postalCode ?? "",
      phoneNumber: formatCompanyPhone(parent.phoneNumber ?? "")
    });
    setIsCompanyModalOpen(true);
  }

  function viewCompany(company: TblCompanyRow) {
    setViewedCompanyStatusError("");
    setViewedCompany(company);
  }

  function applyCompanyStatusFilter(status: "Active" | "Inactive" | "Sold" | "Closed") {
    const nextStatus = companyStatusFilter === status ? "" : status;
    setCompanyStatusFilter(nextStatus);
    setCompanyViewParams((current) => {
      const next = new URLSearchParams(current);
      if (nextStatus) next.set("status", nextStatus.toLowerCase());
      else next.delete("status");
      return next;
    }, { replace: true });
  }

  function applyMeterSummaryFilter(status: "" | "active" | "inactive") {
    setMeterSummaryFilter(status);
    setMeterTypeFilter("");
    setMeterProductFilter("");
    setSelectedMeters([]);
    setCompanyViewParams((current) => {
      const next = new URLSearchParams(current);
      if (status) next.set("meterStatus", status);
      else next.delete("meterStatus");
      return next;
    }, { replace: true });
  }

  function applyMeterTypeFilter(status: string) {
    setMeterTypeFilter((current) => current.toLowerCase() === status.toLowerCase() ? "" : status);
    setMeterSummaryFilter("");
    setMeterProductFilter("");
    setSelectedMeters([]);
    setCompanyViewParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("meterStatus");
      return next;
    }, { replace: true });
  }

  function applyMeterProductFilter(product: string) {
    setMeterProductFilter((current) => current.toLowerCase() === product.toLowerCase() ? "" : product);
    setMeterSummaryFilter("");
    setMeterTypeFilter("");
    setSelectedMeters([]);
    setCompanyViewParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("meterStatus");
      return next;
    }, { replace: true });
  }

  function editCompany(company: TblCompanyRow) {
    setCompanyError("");
    setCompanyFormMode("edit");
    setEditingCompanyId(company.id);
    setNewCompany(companyToForm(company));
    setIsCompanyModalOpen(true);
  }

  async function activateCompany(company: TblCompanyRow) {
    setCompanyError("");
    setActivatingCompanyId(company.id);
    try {
      await api.patch(`/reports/tbl-companies/${company.id}`, { isActive: true });
      await companies.refetch();
      setViewedCompany((current) => current?.id === company.id ? { ...current, isActive: true } : current);
    } catch (error) {
      const serverMessage = companyApiError(error);
      setCompanyError(serverMessage ?? "Unable to activate company. Try again.");
    } finally {
      setActivatingCompanyId(null);
    }
  }

  async function updateViewedCompanyStatus(companyStatusId: number) {
    if (!viewedCompany || isUpdatingViewedCompanyStatus) return;
    const viewedCompanyId = viewedCompany.id;
    setViewedCompanyStatusError("");
    setIsUpdatingViewedCompanyStatus(true);
    try {
      await api.patch("/reports/tbl-companies/bulk-company-status", {
        ids: [viewedCompanyId],
        companyStatusId
      });
      const refreshed = await companies.refetch();
      const updatedCompany = refreshed.data?.data.find((company) => String(company.id) === String(viewedCompanyId));
      if (updatedCompany) setViewedCompany(updatedCompany);
    } catch (error) {
      setViewedCompanyStatusError(companyApiError(error) ?? "Unable to update company status.");
    } finally {
      setIsUpdatingViewedCompanyStatus(false);
    }
  }

  async function openCreateContract() {
    setContractAvailabilityNotice("");
    setContractError("");
    const companyResult = companies.data ?? (await companies.refetch()).data;
    const companyCount = companyResult?.total ?? companyResult?.data.length;
    if (companyCount === 0) {
      setContractAvailabilityNotice("A contract cannot be assigned without a company. Add a company before creating a contract.");
      return;
    }
    if (viewedCompany?.id) {
      try {
        const response = await api.get("/reports/meters", { params: { companyId: viewedCompany.id } });
        const availableMeters = response.data as { total: number; data: MeterRow[] };
        if (!availableMeters.data.length) {
          setContractError("");
          setContractAvailabilityNotice("Please add meters first before adding a contract.");
          return;
        }
      } catch (error) {
        setContractError(companyApiError(error) ?? "Unable to check available meters. Try again.");
        return;
      }
    }
    setContractError("");
    setContractFormMode("create");
    setEditingContractId(null);
    setContractForm({ ...emptyContractForm(), companyId: Number(viewedCompany?.id ?? 0) });
    setIsContractModalOpen(true);
  }

  function editContract(contract: ContractRow) {
    setContractError("");
    setContractFormMode("edit");
    setEditingContractId(contract.id);
    setContractForm(contractToForm(contract));
    setIsContractModalOpen(true);
  }

  async function toggleContractActive(contract: ContractRow) {
    setContractError("");
    setTogglingContractId(contract.id);
    try {
      await api.patch(`/reports/contracts/${contract.id}`, { isActive: !contract.isActive });
      await contracts.refetch();
    } catch (error) {
      const serverMessage = companyApiError(error);
      setContractError(serverMessage ?? "Unable to update contract status. Try again.");
    } finally {
      setTogglingContractId(null);
    }
  }

  const contractMonths = calculateContractMonths(contractForm.startDate, contractForm.endDate);
  const meterLoadProfile = calculateMeterLoadProfile(meterForm.demand, meterForm.annualUsage);
  const selectedMeterUtility = meterLookups.data?.utilities.find((utility) => Number(utility.id) === meterForm.utilityId);
  const accountNumberDisabled = selectedMeterUtility?.accountNumberSize === 0 && !selectedMeterUtility.accountNumberRequired;
  const serviceRefDisabled = selectedMeterUtility?.serviceRefSize === 0 && !selectedMeterUtility.serviceRefRequired;
  const bulkMeterCompany = viewedCompany ?? companies.data?.data.find((company) => Number(company.id) === bulkMeterCompanyId);
  const contractNotesText = contractForm.notes.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, "").trim();
  const requiredContractFieldsValid = Boolean(
    contractForm.brokerId
    && contractForm.supplierId
    && contractForm.swingId
    && contractForm.passThroughId
    && contractForm.billTypeId
    && contractForm.rate
    && contractForm.fee
    && contractForm.startDate
    && contractForm.endDate
    && contractMonths !== null
    && contractForm.cFile
    && contractNotesText
  );
  const isContractFormValid = requiredContractFieldsValid && (contractFormMode === "edit" || Boolean(
    (viewedCompany?.id || contractForm.companyId)
    && contractForm.productId
    && contractForm.meterIds.length
  ));
  const selectedContractMeterNumbers = (contractMeters.data?.data ?? [])
    .filter((meter) => contractForm.meterIds.includes(Number(meter.id)))
    .map(contractMeterLabel);
  const displayedContractFileName = shortenFileName(contractForm.cFile);

  function requestContractSubmit() {
    if (contractFormMode === "create") {
      setIsContractSubmitConfirmOpen(true);
      return;
    }
    void saveContract();
  }

  async function saveContract() {
    setContractError("");
    if (!viewedCompany && !contractForm.companyId) {
      setContractError("Company is required.");
      return;
    }
    if (!isContractFormValid) {
      setContractError("Complete all required contract fields, select at least one meter, and ensure the end date is not before the start date.");
      return;
    }

    setSavingContract(true);
    try {
      const payload = {
        companyId: viewedCompany?.id ? Number(viewedCompany.id) : contractForm.companyId || undefined,
        brokerId: contractForm.brokerId || undefined,
        supplierId: contractForm.supplierId || undefined,
        swingId: contractForm.swingId || undefined,
        passThroughId: contractForm.passThroughId || undefined,
        billTypeId: contractForm.billTypeId || undefined,
        productId: contractFormMode === "create" ? contractForm.productId || undefined : undefined,
        meterIds: contractFormMode === "create" ? contractForm.meterIds : undefined,
        rate: contractForm.rate.trim(),
        fee: contractForm.fee.trim(),
        startDate: contractForm.startDate,
        endDate: contractForm.endDate,
        cFile: contractForm.cFile.trim(),
        contractFile: contractForm.contractFile ?? undefined,
        notes: contractForm.notes,
        isActive: contractForm.status !== "Inactive",
        status: contractForm.status
      };

      if (contractFormMode === "edit" && editingContractId !== null) {
        await api.patch(`/reports/contracts/${editingContractId}`, payload);
      } else {
        await api.post("/reports/contracts", payload);
      }

      await contracts.refetch();
      setIsContractModalOpen(false);
      setIsContractSubmitConfirmOpen(false);
      setEditingContractId(null);
      setContractFormMode("create");
      setContractForm(emptyContractForm());
    } catch (error) {
      const serverMessage = companyApiError(error);
      setContractError(serverMessage ?? "Unable to save contract. Check required fields and try again.");
    } finally {
      setSavingContract(false);
    }
  }

  async function companyIsAvailableForMeter() {
    const companyResult = companies.data ?? (await companies.refetch()).data;
    if (!companyResult) {
      setMeterError("Unable to check available companies. Try again.");
      return false;
    }
    const companyCount = companyResult.total ?? companyResult.data.length;
    if (companyCount === 0) {
      setMeterAvailabilityNotice("A meter cannot be assigned without a company. Add a company before creating or uploading meters.");
      return false;
    }
    return true;
  }

  async function openCreateMeter(prefill: Partial<MeterForm> = {}) {
    setMeterAvailabilityNotice("");
    setMeterError("");
    if (!await companyIsAvailableForMeter()) return;
    resetMeterDuplicateChecks();
    setMeterError("");
    setMeterFormMode("create");
    setEditingMeterId(null);
    setMeterForm({ ...emptyMeterForm(), ...prefill });
    setMeterCompanySearch("");
    setExtraMeters([]);
    setIsMeterModalOpen(true);
  }

  // ExtractPDF sends users here with the bill's details when no meter matched it.
  const meterNavigationState = location.state as { addMeter?: ExtractedMeterPrefill; returnToExtractPdf?: string } | null;
  const requestedMeterPrefill = meterNavigationState?.addMeter;
  // Where to go once the meter form closes, when it was opened from ExtractPDF.
  const [meterReturnPath, setMeterReturnPath] = useState<string | null>(null);
  const meterPrefillLookupsReady = (meterLookups.isSuccess || meterLookups.isError) && (usStates.isSuccess || usStates.isError);
  useEffect(() => {
    // Wait for the product and state lists so names can be turned into their ids/codes.
    if (!isMetersView || !requestedMeterPrefill || !meterPrefillLookupsReady) return;
    // Clear the navigation state first so a refresh does not reopen the form.
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    setMeterReturnPath(meterNavigationState?.returnToExtractPdf ?? null);
    const { productName, state, ...fields } = requestedMeterPrefill;
    const sameText = (left: unknown, right: string) => String(left ?? "").trim().toLowerCase() === right.trim().toLowerCase();
    const product = productName ? meterLookups.data?.products.find((option) => sameText(option.name, productName)) : undefined;
    const stateOption = state ? usStates.data?.data.find((option) => sameText(option.code, state) || sameText(option.name, state)) : undefined;
    void openCreateMeter({
      ...fields,
      ...(product ? { productId: Number(product.id) } : {}),
      state: stateOption?.code ?? state?.trim().toUpperCase() ?? ""
    });
  }, [isMetersView, requestedMeterPrefill, meterPrefillLookupsReady]);

  async function openBulkMeterUpload() {
    setMeterAvailabilityNotice("");
    setMeterError("");
    if (!await companyIsAvailableForMeter()) return;
    setBulkMeterError("");
    setBulkMeterResult(null);
    setBulkMeterRows([]);
    setBulkMeterFileName("");
    setBulkMeterCompanyId(viewedCompany?.id ? Number(viewedCompany.id) : 0);
    setIsBulkMeterModalOpen(true);
  }

  function updateBulkMeterCompany(companyId: number) {
    setBulkMeterCompanyId(companyId);
    setBulkMeterError("");
    setBulkMeterResult(null);
    setBulkMeterRows([]);
    setBulkMeterFileName("");
  }

  /** Sends the user back to ExtractPDF when the meter form was opened from there. */
  function returnToExtractPdf(meterAdded: boolean) {
    if (!meterReturnPath) return;
    const state: ExtractPdfReturnState = { resumeExtractPdf: true, meterAdded };
    setMeterReturnPath(null);
    navigate(meterReturnPath, { state });
  }

  function cancelMeterModal() {
    closeMeterModal();
    returnToExtractPdf(false);
  }

  function closeMeterModal() {
    resetMeterDuplicateChecks();
    setIsMeterModalOpen(false);
    setEditingMeterId(null);
    setMeterFormMode("create");
    setMeterForm(emptyMeterForm());
    setMeterCompanySearch("");
    setExtraMeters([]);
    setIsMeterConfirmOpen(false);
  }

  function editMeter(meter: MeterRow) {
    resetMeterDuplicateChecks();
    setMeterError("");
    setMeterFormMode("edit");
    setEditingMeterId(meter.id);
    setExtraMeters([]);
    setMeterForm(meterToForm(meter));
    setMeterCompanySearch(companies.data?.data.find((company) => String(company.id) === String(meter.companyId))?.companyName ?? "");
    setIsMeterModalOpen(true);
  }

  async function toggleMeterActive(meter: MeterRow) {
    setMeterError("");
    setTogglingMeterId(meter.id);
    try {
      await api.patch(`/reports/meters/${meter.id}`, { isActive: !meter.isActive });
      await meters.refetch();
    } catch (error) {
      const serverMessage = companyApiError(error);
      setMeterError(serverMessage ?? "Unable to update meter status. Try again.");
    } finally {
      setTogglingMeterId(null);
    }
  }

  function resetMeterDuplicateChecks() {
    meterDuplicateSession.current += 1;
    meterDuplicateApproved.current.clear();
    meterDuplicateRequests.current.clear();
    setMeterDuplicates([]);
  }

  function checkMeterDuplicate(field: "accountNumber" | "serviceRefPod"): Promise<boolean> {
    const value = latestMeterForm.current[field].trim();
    if (meterFormMode !== "create" || !value || (field === "accountNumber" ? accountNumberDisabled : serviceRefDisabled)) return Promise.resolve(true);
    const key = `${field}:${value}`;
    if (meterDuplicateApproved.current.has(key)) return Promise.resolve(true);
    const existing = meterDuplicateRequests.current.get(key);
    if (existing) return existing;
    const session = meterDuplicateSession.current;
    const request = (async () => {
      try {
        const response = await api.get<{ exists: boolean }>("/reports/meters/check-duplicate", { params: { field, value } });
        if (session !== meterDuplicateSession.current || latestMeterForm.current[field].trim() !== value) return false;
        if (response.data.exists) {
          setMeterDuplicates((current) => current.some((item) => item.field === field && item.value === value) ? current : [...current, { field, value }]);
          return false;
        }
        return true;
      } catch {
        if (session === meterDuplicateSession.current && latestMeterForm.current[field].trim() === value) {
          setMeterError("Unable to check for duplicate meter details. Please try again before saving.");
        }
        return false;
      } finally {
        if (session === meterDuplicateSession.current) meterDuplicateRequests.current.delete(key);
      }
    })();
    meterDuplicateRequests.current.set(key, request);
    return request;
  }

  function resolveMeterDuplicate(keepValue: boolean) {
    const duplicate = meterDuplicates[0];
    if (!duplicate) return;
    if (keepValue) meterDuplicateApproved.current.add(`${duplicate.field}:${duplicate.value}`);
    else {
      if (latestMeterForm.current[duplicate.field].trim() === duplicate.value) updateMeterForm(duplicate.field, "");
      window.setTimeout(() => (duplicate.field === "accountNumber" ? accountNumberInput : serviceRefInput).current?.focus(), 0);
    }
    setMeterDuplicates((current) => current.slice(1));
  }

  function addExtraMeter() {
    setExtraMeters((current) => [...current, { key: Date.now() + current.length, serviceRefPod: "", rate: meterForm.rate, meter: "" }]);
  }

  function updateExtraMeter(key: number, patch: Partial<Omit<ExtraMeter, "key">>) {
    setExtraMeters((current) => current.map((row) => row.key === key ? { ...row, ...patch } : row));
  }

  // With added meter rows the values are checked and confirmed before anything is saved.
  function requestSaveMeter() {
    if (savingMeter) return;
    if (!extraMeters.length) { void saveMeter(); return; }
    const rows = [{ meter: meterForm.meter, serviceRefPod: meterForm.serviceRefPod }, ...extraMeters];
    if (rows.some((row) => !row.meter.trim())) { setMeterError("Enter a meter number in every meter row."); return; }
    if (selectedMeterUtility?.serviceRefRequired && !serviceRefDisabled && extraMeters.some((row) => !row.serviceRefPod.trim())) {
      setMeterError("Service Ref/POD is required in every added meter row for the selected utility.");
      return;
    }
    const repeated = (values: string[]) => values.map((value) => value.trim().toUpperCase()).filter(Boolean).find((value, index, all) => all.indexOf(value) !== index);
    const repeatedMeter = repeated(rows.map((row) => row.meter));
    if (repeatedMeter) { setMeterError(`Meter ${repeatedMeter} is entered more than once.`); return; }
    const repeatedRef = serviceRefDisabled ? undefined : repeated(rows.map((row) => row.serviceRefPod));
    if (repeatedRef) { setMeterError(`Service Ref/POD ${repeatedRef} is entered more than once.`); return; }
    setMeterError("");
    setIsMeterConfirmOpen(true);
  }

  async function saveMeter() {
    if (savingMeter) return;
    const companyId = viewedCompany?.id ? Number(viewedCompany.id) : meterForm.companyId;
    if (!companyId) {
      setMeterError("Company is required.");
      return;
    }
    if (selectedMeterUtility?.accountNumberRequired && !meterForm.accountNumber.trim()) {
      setMeterError("Account Number is required for the selected utility.");
      return;
    }
    if (selectedMeterUtility?.serviceRefRequired && !meterForm.serviceRefPod.trim()) {
      setMeterError("Service Ref/POD is required for the selected utility.");
      return;
    }
    if (isMeterZipUnavailable && (!meterForm.city.trim() || !meterForm.state.trim())) {
      setMeterError("Enter the city and state for this new ZIP code.");
      return;
    }

    setMeterError("");
    setSavingMeter(true);
    try {
      const session = meterDuplicateSession.current;
      const results = await Promise.all([checkMeterDuplicate("accountNumber"), checkMeterDuplicate("serviceRefPod")]);
      if (results.some((allowed) => !allowed) || session !== meterDuplicateSession.current || latestMeterForm.current !== meterForm) return;
      const payload = {
        ...meterForm,
        companyId,
        taxExempt: meterForm.taxExempt || undefined,
        rate: meterForm.rate || undefined,
        loadProfile: meterLoadProfile,
        iEnergyBillId: meterForm.iEnergyBillId || undefined,
        energyDashboardId: meterForm.energyDashboardId || undefined,
        onSiteGenerationId: meterForm.onSiteGenerationId || undefined,
        typeId: meterForm.typeId || undefined,
        productId: meterForm.productId || undefined,
        utilityId: meterForm.utilityId || undefined,
        statusId: meterForm.statusId || undefined
      };

      let savedMeterId = editingMeterId;
      if (meterFormMode === "edit" && editingMeterId !== null) {
        await api.patch(`/reports/meters/${editingMeterId}`, payload);
      } else {
        const created = await api.post<{ data?: { id?: number | string } }>("/reports/meters", payload);
        savedMeterId = Number(created.data?.data?.id) || null;
      }

      // Each added row is another meter of the same account, with its own Service Ref/POD and rate.
      const savedRows = new Set<number>();
      try {
        for (const row of extraMeters) {
          await api.post("/reports/meters", { ...payload, meter: row.meter.trim(), serviceRefPod: serviceRefDisabled ? payload.serviceRefPod : row.serviceRefPod.trim(), rate: row.rate || undefined });
          savedRows.add(row.key);
        }
      } catch (error) {
        // Keep only the rows that failed, and turn the saved first meter into an edit so a retry cannot duplicate it.
        setExtraMeters((current) => current.filter((row) => !savedRows.has(row.key)));
        if (savedMeterId) { setMeterFormMode("edit"); setEditingMeterId(savedMeterId); }
        await meters.refetch();
        setMeterError(`${companyApiError(error) ?? "Unable to save an added meter."} ${savedRows.size + 1} of ${extraMeters.length + 1} meters were saved; fix the rows left and submit again.`);
        return;
      }

      await meters.refetch();
      setEditingMeterId(null);
      setMeterFormMode("create");
      closeMeterModal();
      returnToExtractPdf(true);
    } catch (error) {
      const serverMessage = companyApiError(error);
      setMeterError(serverMessage ?? "Unable to save meter. Check fields and try again.");
    } finally {
      setSavingMeter(false);
    }
  }

  async function saveCompany() {
    setCompanyError("");
    const requiredFields = [
      ["Company name", newCompany.companyName],
      ["Legal name", newCompany.legalEntityName],
      ["Phone number", newCompany.phoneNumber],
      ["Mailing address", newCompany.mailingAddress],
      ["City", newCompany.city],
      ["State", newCompany.state],
      ["ZIP", newCompany.postalCode]
    ] as const;
    const missingField = requiredFields.find(([, value]) => !value.trim());
    if (missingField) {
      setCompanyError(`${missingField[0]} is required.`);
      return;
    }
    if (newCompany.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newCompany.email.trim())) {
      setCompanyError("Enter a valid email address.");
      return;
    }

    if (!/^\d{3}-\d{3}-\d{4}$/.test(newCompany.phoneNumber)) {
      setCompanyError("Enter a phone number in xxx-xxx-xxxx format.");
      return;
    }
    setIsSavingCompany(true);
    try {
      const selectedCompanyStatus = companyStatuses.data?.data.find(
        (status) => Number(status.id) === newCompany.companyStatusId
      );
      const payload = {
        ...newCompany,
        isActive: selectedCompanyStatus
          ? String(selectedCompanyStatus.name ?? "").trim().toLowerCase() !== "inactive"
          : newCompany.isActive,
        companyStatusId: newCompany.companyStatusId || null,
        organizationId: newCompany.organizationId || 1,
        parentCompanyId: newCompany.parentCompanyId || (companyFormMode === "edit" ? null : undefined),
        companyName: newCompany.companyName.trim(),
        legalEntityName: newCompany.legalEntityName.trim(),
        mailingAddress: newCompany.mailingAddress.trim(),
        city: newCompany.city.trim(),
        state: newCompany.state.trim(),
        country: newCompany.country.trim(),
        postalCode: newCompany.postalCode.trim(),
        email: newCompany.email.trim(),
        phoneNumber: newCompany.phoneNumber.trim(),
        taxId: newCompany.taxId.trim(),
        url: newCompany.url.trim(),
        notes: newCompany.notes
      };

      if (companyFormMode === "edit" && editingCompanyId !== null) {
        const response = await api.patch<{ data: TblCompanyRow }>(`/reports/tbl-companies/${editingCompanyId}`, payload);
        setViewedCompany((current) => current?.id === editingCompanyId ? response.data.data : current);
      } else {
        const response = await api.post<{ data: TblCompanyRow | null }>("/reports/tbl-companies", payload);
        const createdId = Number(response.data.data?.id);
        if (isCompanyForMeter && createdId) {
          updateMeterForm("companyId", createdId);
          setMeterCompanySearch(response.data.data?.companyName ?? payload.companyName);
        }
      }

      await companies.refetch();
      setIsCompanyModalOpen(false);
      setIsCompanyForMeter(false);
      setEditingCompanyId(null);
      setCompanyFormMode("create");
      setNewCompany(emptyCompanyForm());
    } catch (error) {
      const serverMessage = companyApiError(error);
      setCompanyError(serverMessage ?? "Unable to save company. Check required fields and try again.");
    } finally {
      setIsSavingCompany(false);
    }
  }

  async function selectBulkCompanyFile(file: File | undefined) {
    setBulkCompanyError("");
    setBulkCompanyResult(null);
    setBulkCompanyRows([]);
    setBulkCompanyFileName(file?.name ?? "");
    if (!file) return;

    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!worksheet) throw new Error("The workbook does not contain a worksheet.");
      const rows = parseBulkCompanies(worksheet, companies.data?.data ?? []);
      if (!rows.length) throw new Error("No company rows were found in the file.");
      if (rows.length > 500) throw new Error("A maximum of 500 companies can be uploaded at once.");
      setBulkCompanyRows(rows);
    } catch (error) {
      setBulkCompanyError(error instanceof Error ? error.message : "Unable to read the selected file.");
    }
  }

  async function selectBulkMeterFile(file: File | undefined) {
    const companyId = viewedCompany?.id ? Number(viewedCompany.id) : bulkMeterCompanyId;
    setBulkMeterError("");
    setBulkMeterResult(null);
    setBulkMeterRows([]);
    setBulkMeterFileName(file?.name ?? "");
    if (!file) return;
    if (!companyId) {
      setBulkMeterError("Select a company before choosing the meter file.");
      return;
    }

    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!worksheet) throw new Error("The workbook does not contain a worksheet.");
      const rows = parseBulkMeters(worksheet, companyId, meterLookups.data);
      if (!rows.length) throw new Error("No meter rows were found in the file.");
      if (rows.length > 500) throw new Error("A maximum of 500 meters can be uploaded at once.");
      setBulkMeterRows(rows);
    } catch (error) {
      setBulkMeterError(error instanceof Error ? error.message : "Unable to read the selected file.");
    }
  }

  async function uploadBulkMeters() {
    const companyId = viewedCompany?.id ? Number(viewedCompany.id) : bulkMeterCompanyId;
    if (!companyId || !bulkMeterRows.length) return;
    setBulkMeterError("");
    setBulkMeterResult(null);
    setIsUploadingMeters(true);
    try {
      const response = await api.post("/reports/meters/bulk", {
        companyId,
        meters: bulkMeterRows
      });
      const result = response.data as BulkMeterResult;
      setBulkMeterResult(result);
      setBulkMeterRows([]);
      setBulkMeterFileName("");
      await meters.refetch();
    } catch (error) {
      setBulkMeterError(companyApiError(error) ?? "Unable to upload meters.");
    } finally {
      setIsUploadingMeters(false);
    }
  }

  async function updateSelectedContractStatus(status: ContractStatusName) {
    if (!selectedContracts.length) return;
    setContractError("");
    setIsUpdatingContractStatus(true);
    try {
      await api.patch("/reports/contracts/bulk-status", {
        ids: selectedContracts.map((contract) => contract.id),
        status
      });
      await contracts.refetch();
      setSelectedContracts([]);
      setContractGridKey((current) => current + 1);
    } catch (error) {
      setContractError(companyApiError(error) ?? `Unable to set the selected contracts to ${status}.`);
    } finally {
      setIsUpdatingContractStatus(false);
    }
  }

  async function updateSelectedMeterStatus(isActive: boolean) {
    if (!selectedMeters.length) return;
    setMeterError("");
    setIsUpdatingMeterStatus(true);
    try {
      await api.patch("/reports/meters/bulk-status", {
        ids: selectedMeters.map((meter) => meter.id),
        isActive
      });
      await meters.refetch();
      setSelectedMeters([]);
      setMeterGridKey((current) => current + 1);
    } catch (error) {
      setMeterError(companyApiError(error) ?? `Unable to mark selected meters ${isActive ? "active" : "inactive"}.`);
    } finally {
      setIsUpdatingMeterStatus(false);
    }
  }

  async function uploadBulkCompanies(confirmDuplicates = false) {
    if (!bulkCompanyRows.length) return;
    setBulkCompanyError("");
    setBulkCompanyResult(null);
    setIsUploadingCompanies(true);
    try {
      const response = await api.post("/reports/tbl-companies/bulk", { companies: bulkCompanyRows.map((company) => ({ ...company, companyStatusId: company.companyStatusId || null })), confirmDuplicates });
      const result = response.data as BulkCompanyResult;
      setBulkCompanyResult(result);
      await companies.refetch();
      setIsDuplicateCompanyConfirmOpen(false);
      setDuplicateCompanyNames([]);
      setIsBulkCompanyModalOpen(false);
      setBulkCompanyRows([]);
      setBulkCompanyFileName("");
      setCompanyUploadNotice({
        severity: result.failed ? "warning" : "success",
        message: result.failed
          ? `Uploaded ${result.imported} of ${result.total} companies. ${result.failed} row(s) failed.`
          : `Successfully uploaded ${result.imported} companies.`
      });
    } catch (error) {
      if (isAxiosError<{ requiresConfirmation?: boolean; duplicates?: string[]; error?: string }>(error) && error.response?.data.requiresConfirmation) {
        setDuplicateCompanyNames(error.response.data.duplicates ?? []);
        setIsDuplicateCompanyConfirmOpen(true);
        setBulkCompanyError("");
      } else {
        setBulkCompanyError(companyApiError(error) ?? "Unable to upload companies.");
      }
    } finally {
      setIsUploadingCompanies(false);
    }
  }

  async function confirmDeleteCompanies() {
    if (!canDeleteCompanies || !companiesToDelete.length || isDeletingCompanies) return;
    setIsDeletingCompanies(true);
    setDeleteCompanyError("");
    try {
      const ids = companiesToDelete.map((company) => company.id);
      const response = ids.length === 1
        ? await api.delete(`/reports/tbl-companies/${ids[0]}`)
        : await api.delete("/reports/tbl-companies/bulk", { data: { ids } });
      if (viewedCompany && ids.includes(viewedCompany.id)) setViewedCompany(null);
      setCompaniesToDelete([]);
      setSelectedCompanies([]);
      setCompanyGridKey((current) => current + 1);
      await companies.refetch();
      setCompanyUploadNotice({ severity: "success", message: `${response.data.deleted} compan${response.data.deleted === 1 ? "y" : "ies"} deleted.` });
    } catch (error) {
      setDeleteCompanyError(companyApiError(error) ?? "Unable to delete companies.");
    } finally { setIsDeletingCompanies(false); }
  }

  async function updateSelectedCompanyStatus(companyStatusId: number) {
    if (!selectedCompanies.length) return;
    const selectedCount = selectedCompanies.length;
    const selectedStatus = companyStatuses.data?.data.find((status) => Number(status.id) === companyStatusId);
    setCompanyError("");
    setIsUpdatingCompanyStatus(true);
    try {
      await api.patch("/reports/tbl-companies/bulk-company-status", {
        ids: selectedCompanies.map((company) => company.id),
        companyStatusId
      });
      const refreshed = await companies.refetch();
      if (viewedCompany) {
        const updatedViewedCompany = refreshed.data?.data.find((company) => company.id === viewedCompany.id);
        if (updatedViewedCompany) setViewedCompany(updatedViewedCompany);
      }
      setSelectedCompanies([]);
      setCompanyGridKey((current) => current + 1);
      setCompanyUploadNotice({
        severity: "success",
        message: `${selectedCount} compan${selectedCount === 1 ? "y" : "ies"} changed to ${selectedStatus?.name ?? "the selected status"}.`
      });
    } catch (error) {
      setCompanyError(companyApiError(error) ?? "Unable to update selected companies.");
    } finally {
      setIsUpdatingCompanyStatus(false);
    }
  }

  async function downloadCompanyTemplate() {
    const companyRows = companies.data?.data ?? (await companies.refetch()).data?.data ?? [];
    const ExcelJS = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    workbook.calcProperties.fullCalcOnLoad = true;

    const worksheet = workbook.addWorksheet("Companies", { views: [{ state: "frozen", ySplit: 1 }] });
    worksheet.columns = [
      { header: "Organization ID", key: "organizationId", width: 16 },
      { header: "Parent Company", key: "parentCompany", width: 34 },
      { header: "Parent Company ID", key: "parentCompanyId", width: 2, hidden: true },
      { header: "Company Name", key: "companyName", width: 32 },
      { header: "Legal Entity Name", key: "legalEntityName", width: 34 },
      { header: "Email", key: "email", width: 28 },
      { header: "Phone Number", key: "phoneNumber", width: 18 },
      { header: "Mailing Address", key: "mailingAddress", width: 32 },
      { header: "City", key: "city", width: 18 },
      { header: "State", key: "state", width: 12 },
      { header: "Country", key: "country", width: 16 },
      { header: "Postal Code", key: "postalCode", width: 14, style: { numFmt: "@" } },
      { header: "Tax ID", key: "taxId", width: 18 },
      { header: "URL", key: "url", width: 28 },
      { header: "Active", key: "active", width: 12 }
    ];
    worksheet.addRow({
      organizationId: 1,
      companyName: "Example Company",
      legalEntityName: "Example Company LLC",
      email: "company@example.com",
      phoneNumber: "212-555-0100",
      mailingAddress: "100 Main Street",
      city: "Austin",
      state: "TX",
      country: "USA",
      postalCode: "78701",
      active: "TRUE"
    });
    worksheet.autoFilter = "A1:O1";
    worksheet.getRow(1).height = 24;
    worksheet.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1683D8" } };
      cell.alignment = { vertical: "middle" };
    });

    if (companyRows.length) {
      const parentSheet = workbook.addWorksheet("Parent Companies", { views: [{ state: "frozen", ySplit: 1 }] });
      parentSheet.columns = [
        { header: "Company ID", key: "id", width: 14 },
        { header: "Company Name", key: "name", width: 40 }
      ];
      parentSheet.addRows(companyRows.map((company) => ({ id: company.id, name: company.companyName ?? "" })));
      parentSheet.getRow(1).font = { bold: true };
      workbook.definedNames.add(`'Parent Companies'!$A$2:$A$${companyRows.length + 1}`, "ParentCompanyIds");
      workbook.definedNames.add(`'Parent Companies'!$B$2:$B$${companyRows.length + 1}`, "ParentCompanyNames");

      const parentNameColumn = worksheet.getColumn("parentCompany").letter;
      for (let row = 2; row <= 501; row += 1) {
        worksheet.getRow(row).getCell("parentCompany").dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: ["ParentCompanyNames"],
          showErrorMessage: true,
          errorTitle: "Invalid parent company",
          error: "Choose a parent company from the dropdown."
        };
        worksheet.getRow(row).getCell("parentCompanyId").value = {
          formula: `IFERROR(INDEX(ParentCompanyIds,MATCH(${parentNameColumn}${row},ParentCompanyNames,0)),"")`
        };
      }
    }

    for (let row = 2; row <= 501; row += 1) {
      worksheet.getRow(row).getCell("active").dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: ['"TRUE,FALSE"']
      };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "company-upload-template.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function downloadMeterTemplate() {
    const ExcelJS = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    workbook.calcProperties.fullCalcOnLoad = true;
    const meterSheet = workbook.addWorksheet("Meters", { views: [{ state: "frozen", ySplit: 1 }] });
    meterSheet.columns = [
      { header: "Utility Account Name", key: "utilityAccountName", width: 24 },
      { header: "Account Number", key: "accountNumber", width: 18 },
      { header: "Service Ref/POD", key: "serviceRefPod", width: 18 },
      { header: "Name Key", key: "nameKey", width: 14 },
      { header: "Meter", key: "meter", width: 18 },
      { header: "Service Address", key: "serviceAddress", width: 24 },
      { header: "City", key: "city", width: 16 },
      { header: "State", key: "state", width: 12 },
      { header: "Zip", key: "zip", width: 12, style: { numFmt: "@" } },
      { header: "Tax Exempt", key: "taxExempt", width: 18 },
      { header: "Cycle/Read Day", key: "cycleReadDay", width: 18 },
      { header: "Demand", key: "demand", width: 14 },
      { header: "Annual Usage", key: "annualUsage", width: 16 },
      { header: "iEnergyBill", key: "iEnergyBill", width: 18 },
      { header: "EnergyDashboard", key: "energyDashboard", width: 20 },
      { header: "OnSiteGeneration", key: "onSiteGeneration", width: 20 },
      { header: "Type", key: "type", width: 16 },
      { header: "Product", key: "product", width: 18 },
      { header: "Utility", key: "utility", width: 20 },
      { header: "Rate", key: "rate", width: 16 },
      { header: "Utility / Rate Alert", key: "utilityRateAlert", width: 34 },
      { header: "Status", key: "status", width: 16 },
      { header: "Notes", key: "notes", width: 28 },
      { header: "Active", key: "active", width: 12 },
      { header: "Utility Rate Range", key: "utilityRateRange", width: 2, hidden: true }
    ];
    meterSheet.addRow({
      accountNumber: "10001234",
      meter: "MTR-10001",
      serviceAddress: "100 Main Street",
      city: "Austin",
      state: "TX",
      zip: "012345",
      active: "TRUE"
    });
    meterSheet.autoFilter = "A1:W1";
    meterSheet.getRow(1).height = 24;
    meterSheet.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1683D8" } };
      cell.alignment = { vertical: "middle" };
    });

    const lookupColumns = [
      { column: "taxExempt", sheet: "Tax Exempt", range: "TaxExemptOptions", options: meterLookups.data?.taxExempts },
      { column: "iEnergyBill", sheet: "iEnergyBill", range: "IEnergyBillOptions", options: meterLookups.data?.iEnergyBills },
      { column: "energyDashboard", sheet: "Energy Dashboard", range: "EnergyDashboardOptions", options: meterLookups.data?.energyDashboards },
      { column: "onSiteGeneration", sheet: "On Site Generation", range: "OnSiteGenerationOptions", options: meterLookups.data?.onSiteGenerations },
      { column: "type", sheet: "Types", range: "TypeOptions", options: meterLookups.data?.types },
      { column: "product", sheet: "Products", range: "ProductOptions", options: meterLookups.data?.products },
      { column: "utility", sheet: "Utilities", range: "UtilityOptions", options: meterLookups.data?.utilities },
      { column: "status", sheet: "Statuses", range: "StatusOptions", options: meterLookups.data?.statuses }
    ];

    for (const lookup of lookupColumns) {
      if (!lookup.options?.length) continue;
      const lookupSheet = workbook.addWorksheet(lookup.sheet, { views: [{ state: "frozen", ySplit: 1 }] });
      lookupSheet.columns = [
        { header: "ID", key: "id", width: 12 },
        { header: "Name", key: "name", width: 32 }
      ];
      lookupSheet.addRows(lookup.options.map((option) => ({ id: option.id, name: option.name ?? "" })));
      lookupSheet.getRow(1).font = { bold: true };
      workbook.definedNames.add(`'${lookup.sheet}'!$B$2:$B$${lookup.options.length + 1}`, lookup.range);
      if (lookup.range === "UtilityOptions") {
        workbook.definedNames.add(`'${lookup.sheet}'!$A$2:$A$${lookup.options.length + 1}`, "UtilityIds");
      }
      for (let row = 2; row <= 501; row += 1) {
        meterSheet.getRow(row).getCell(lookup.column).dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: [lookup.range],
          showErrorMessage: true,
          errorTitle: "Invalid value",
          error: `Choose a ${lookup.sheet} value from the dropdown.`
        };
      }
    }

    const utilities = meterLookups.data?.utilities ?? [];
    const rates = meterLookups.data?.rates ?? [];
    if (utilities.length) {
      const rateSheet = workbook.addWorksheet("Rates", { views: [{ state: "frozen", ySplit: 1 }] });
      rateSheet.columns = [
        { header: "Utility ID", key: "utilityId", width: 14 },
        { header: "Utility", key: "utility", width: 32 },
        { header: "Rate", key: "rate", width: 24 },
        { header: "Blank", key: "blank", width: 2 }
      ];
      rateSheet.getRow(1).font = { bold: true };
      workbook.definedNames.add("'Rates'!$D$2", "RateUtility_None");

      let rateRow = 2;
      for (const utility of utilities) {
        const utilityRates = rates.filter((rate) => String(rate.utilityId ?? "") === String(utility.id));
        const firstRateRow = rateRow;
        for (const rate of utilityRates) {
          rateSheet.addRow({ utilityId: utility.id, utility: utility.name ?? "", rate: rate.name ?? "" });
          rateRow += 1;
        }
        const range = utilityRates.length
          ? `'Rates'!$C$${firstRateRow}:$C$${rateRow - 1}`
          : "'Rates'!$D$2";
        workbook.definedNames.add(range, `RateUtility_${utility.id}`);
      }

      const utilityColumnLetter = meterSheet.getColumn("utility").letter;
      const utilityRateRangeColumnLetter = meterSheet.getColumn("utilityRateRange").letter;
      for (let row = 2; row <= 501; row += 1) {
        meterSheet.getRow(row).getCell("utilityRateRange").value = {
          formula: `"RateUtility_"&IFERROR(INDEX(UtilityIds,MATCH(${utilityColumnLetter}${row},UtilityOptions,0)),"None")`
        };
        meterSheet.getRow(row).getCell("rate").dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: [`INDIRECT($${utilityRateRangeColumnLetter}${row})`],
          showInputMessage: true,
          promptTitle: "Rate depends on Utility",
          prompt: "After changing Utility, select a new Rate from this dropdown.",
          showErrorMessage: true,
          errorTitle: "Invalid rate",
          error: "Choose a rate assigned to the selected Utility."
        };
      }
      const rateColumnLetter = meterSheet.getColumn("rate").letter;
      const alertColumnLetter = meterSheet.getColumn("utilityRateAlert").letter;
      for (let row = 2; row <= 501; row += 1) {
        meterSheet.getRow(row).getCell("utilityRateAlert").value = {
          formula: `IF(OR(${utilityColumnLetter}${row}="",${rateColumnLetter}${row}=""),"",IF(COUNTIF(INDIRECT($${utilityRateRangeColumnLetter}${row}),${rateColumnLetter}${row})>0,"","ALERT: Row "&ROW()&" - Rate does not match Utility"))`
        };
      }
      meterSheet.addConditionalFormatting({
        ref: `${rateColumnLetter}2:${rateColumnLetter}501`,
        rules: [{
          type: "expression",
          priority: 1,
          formulae: [
            `AND($${utilityColumnLetter}2<>"",$${rateColumnLetter}2<>"",COUNTIF(INDIRECT($${utilityRateRangeColumnLetter}2),$${rateColumnLetter}2)=0)`
          ],
          style: {
            font: { color: { argb: "FF9C0006" } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFC7CE" }, fgColor: { argb: "FFFFC7CE" } }
          }
        }]
      });
      meterSheet.addConditionalFormatting({
        ref: `${alertColumnLetter}2:${alertColumnLetter}501`,
        rules: [{
          type: "expression",
          priority: 2,
          formulae: [`$${alertColumnLetter}2<>""`],
          style: {
            font: { bold: true, color: { argb: "FF9C0006" } },
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFC7CE" }, fgColor: { argb: "FFFFC7CE" } }
          }
        }]
      });
    }

    for (let row = 2; row <= 501; row += 1) {
      meterSheet.getRow(row).getCell("active").dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: ['"TRUE,FALSE"']
      };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "meter-upload-template.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="page">
      {isDashboardView && hasAdminDashboard && contractsEndingSoon.length > 0 && !isContractEndAlertDismissed ? (
        <Alert severity="warning" onClose={() => setIsContractEndAlertDismissed(true)} className="contract-ending-alert">
          {contractsEndingSoon.length} active contract{contractsEndingSoon.length === 1 ? "" : "s"} end this month or within the following two months.
        </Alert>
      ) : null}
      {isDashboardView && contractsNearEndDate.length ? (
        <article className="panel ending-contract-card dashboard-ending-contract-card">
          <span className="ending-contract-title">Contracts ending this month and next 2 months</span>
          <div className="ending-contract-list">
            {contractsNearEndDate.map((contract) => (
              <button key={contract.id} type="button" onClick={() => void viewContract(contract)}>
                <span className="ending-contract-company" title={contract.companyName ?? "Company"}>{contract.companyName ?? "Company"}</span>
                <span className="ending-contract-id">#{contract.contractId ?? contract.id}</span>
                <span className="ending-contract-dates">
                  <time dateTime={contract.startDate ?? undefined}>{formatDate(contract.startDate)}</time>
                  <span aria-hidden="true">→</span>
                  <time dateTime={contract.endDate ?? undefined}>{formatDate(contract.endDate)}</time>
                </span>
              </button>
            ))}
          </div>
        </article>
      ) : null}
      {isDashboardView ? (
      <div className="kpi-grid">
        {hasCompanyDashboard ? (
          <article className="clickable-kpi companies-kpi" role="button" tabIndex={0} onClick={() => navigate("/companies")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") navigate("/companies"); }}>
            <div className="company-kpi-total">
              <span>Companies</span>
              <strong>{companies.isLoading ? "..." : companies.data?.total ?? 0}</strong>
            </div>
            <div className="company-kpi-statuses" aria-label="Company status totals">
              {(Object.entries(companyStatusCounts) as Array<[keyof typeof companyStatusCounts, number]>).map(([status, count]) => (
                <button
                  key={status}
                  type="button"
                  className="company-kpi-status"
                  style={companyStatusColor(status)}
                  onClick={(event) => {
                    event.stopPropagation();
                    navigate(`/companies?status=${status.toLowerCase()}`);
                  }}
                  aria-label={`Show ${status} companies`}
                >
                  <b>{companies.isLoading ? "..." : count}</b>
                  {status}
                </button>
              ))}
            </div>
          </article>
        ) : null}
        {hasCompanyDashboard ? (
          <article className="clickable-kpi contracts-kpi" role="button" tabIndex={0} onClick={() => navigate("/contracts")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") navigate("/contracts"); }}>
            <div className="contract-kpi-total">
              <span>Contracts</span>
              <strong>{contracts.isLoading ? "..." : contracts.data?.total ?? 0}</strong>
            </div>
            <div className="contract-kpi-statuses" aria-label="Contract status totals">
              <button type="button" className="dashboard-contract-status active" onClick={(event) => { event.stopPropagation(); navigate("/contracts?filter=active"); }}><b>{contracts.isLoading ? "..." : contractStatusCounts.active}</b><span>Active</span></button>
              <button type="button" className="dashboard-contract-status inactive" onClick={(event) => { event.stopPropagation(); navigate("/contracts?filter=inactive"); }}><b>{contracts.isLoading ? "..." : contractStatusCounts.inactive}</b><span>Inactive</span></button>
              <button type="button" className="dashboard-contract-status drop-requested" onClick={(event) => { event.stopPropagation(); navigate("/contracts?filter=dropRequested"); }}><b>{contracts.isLoading ? "..." : contractStatusCounts.dropRequested}</b><span>Drop Requested</span></button>
              <button type="button" className="dashboard-contract-status ending-soon" onClick={(event) => { event.stopPropagation(); navigate("/contracts?filter=endingSoon"); }}><b>{contracts.isLoading ? "..." : contractStatusCounts.endingSoon}</b><span>Ending Soon</span></button>
              {user?.role === "admin" ? null : <button type="button" className="dashboard-contract-status ended" onClick={(event) => { event.stopPropagation(); navigate("/contracts?filter=ended"); }}><b>{contracts.isLoading ? "..." : contractStatusCounts.ended}</b><span>Ended</span></button>}
            </div>
          </article>
        ) : null}
        {hasCompanyDashboard ? (
          <article className="clickable-kpi meters-kpi" role="button" tabIndex={0} onClick={() => navigate("/meters")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") navigate("/meters"); }}>
            <div className="meter-kpi-total">
              <span>Meters</span>
              <strong>{meters.isLoading ? "..." : meters.data?.total ?? 0}</strong>
            </div>
            <div className="meter-kpi-statuses" aria-label="Meter status totals">
              <button type="button" className="dashboard-meter-status active" onClick={(event) => { event.stopPropagation(); navigate("/meters?meterStatus=active"); }}><b>{meters.isLoading ? "..." : meterStatusCounts.active}</b><span>Active</span></button>
              <button type="button" className="dashboard-meter-status inactive" onClick={(event) => { event.stopPropagation(); navigate("/meters?meterStatus=inactive"); }}><b>{meters.isLoading ? "..." : meterStatusCounts.inactive}</b><span>Inactive</span></button>
            </div>
          </article>
        ) : null}
        {user?.role === "member" ? (
          <article
            className="clickable-kpi upload-bills-kpi"
            role="button"
            tabIndex={0}
            aria-expanded={isBillUploadPanelOpen}
            aria-controls="member-bill-upload-panel"
            onClick={() => setIsBillUploadPanelOpen(true)}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setIsBillUploadPanelOpen(true); }}
          >
            <FileText size={36} aria-hidden="true" />
            <div>
              <span>Upload Bills</span>
              <strong>Upload</strong>
              <small>Select a company and files</small>
            </div>
          </article>
        ) : null}
        {hasAdminDashboard ? (
          <article className="clickable-kpi members-kpi" role="button" tabIndex={0} onClick={() => navigate("/members")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") navigate("/members"); }}>
            <div className="member-kpi-total">
              <span>Members</span>
              <strong>{members.isLoading ? "..." : members.data?.total ?? 0}</strong>
            </div>
            <div className="member-kpi-statuses" aria-label="Member status totals">
              <button type="button" className="dashboard-member-status active" onClick={(event) => { event.stopPropagation(); navigate("/members?memberStatus=active"); }}><b>{members.isLoading ? "..." : memberStatusCounts.active}</b><span>Active</span></button>
              <button type="button" className="dashboard-member-status inactive" onClick={(event) => { event.stopPropagation(); navigate("/members?memberStatus=inactive"); }}><b>{members.isLoading ? "..." : memberStatusCounts.inactive}</b><span>Inactive</span></button>
            </div>
          </article>
        ) : null}
      </div>
      ) : null}

      {isDashboardView && user?.role === "member" && isBillUploadPanelOpen ? (
        <section id="member-bill-upload-panel" className="panel member-bill-upload-panel">
          <div className="member-bill-upload-heading">
            <div>
              <h2>Upload Bills</h2>
              <p className="muted">Choose an associated company and upload bills to its SharePoint Bills folder.</p>
            </div>
            <div className="member-bill-upload-heading-actions">
              <TextField
                select
                size="small"
                label="Associated company"
                disabled={isBillProcessing}
                value={billCompanyId || ""}
                onChange={(event) => {
                  setBillCompanyId(Number(event.target.value));
                  setBillUploadError("");
                  setBillUploadNotice("");
                }}
                sx={{ minWidth: 260 }}
              >
                {(companies.data?.data ?? []).map((company) => (
                  <MenuItem key={company.id} value={Number(company.id)}>{company.companyName ?? `Company ${company.id}`}</MenuItem>
                ))}
              </TextField>
              <Button disabled={isBillProcessing} onClick={() => setIsBillUploadPanelOpen(false)}>Close</Button>
            </div>
          </div>
          <input
            ref={billFileInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(event) => selectBillFile(event.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            className={`member-bill-dropzone${billFile ? " has-file" : ""}`}
            disabled={isBillProcessing}
            onClick={() => billFileInput.current?.click()}
            onDragOver={(event) => { event.preventDefault(); event.currentTarget.classList.add("is-dragging"); }}
            onDragLeave={(event) => event.currentTarget.classList.remove("is-dragging")}
            onDrop={(event) => {
              event.preventDefault();
              event.currentTarget.classList.remove("is-dragging");
              selectBillFile(event.dataTransfer.files?.[0] ?? null);
            }}
          >
            <Upload size={28} aria-hidden="true" />
            <strong>{billFile ? billFile.name : "Click to select a bill or drag and drop it here"}</strong>
            <span>{billFile ? `${(billFile.size / 1024 / 1024).toFixed(2)} MB` : "PDF only · Maximum file size: 15 MB"}</span>
          </button>
          {isBillProcessing ? (
            <div className="member-bill-processing" role="status" aria-live="polite">
              <div className="member-bill-processing-image" aria-hidden="true">
                <span className="member-bill-processing-ring" />
                <FileText size={34} />
                <span className="member-bill-processing-dot dot-one" />
                <span className="member-bill-processing-dot dot-two" />
                <span className="member-bill-processing-dot dot-three" />
              </div>
              <div>
                <strong>Uploading bill</strong>
                <p>Saving the PDF to the company's Bills folder in SharePoint…</p>
              </div>
            </div>
          ) : null}
          {billUploadError ? <Alert severity="error" onClose={() => setBillUploadError("")}>{billUploadError}</Alert> : null}
          {billUploadNotice ? <Alert severity="success" onClose={() => setBillUploadNotice("")}>{billUploadNotice}</Alert> : null}
          <div className="member-bill-upload-actions">
            <Button variant="contained" startIcon={<Upload size={17} />} disabled={!billCompanyId || !billFile || isUploadingBill} onClick={() => void uploadMemberBill()}>
              {isUploadingBill ? "Uploading..." : "Submit Bill"}
            </Button>
          </div>
        </section>
      ) : null}

      {isCompaniesView ? (
        <div className="company-page-cards">
          <article className="panel company-page-summary-card companies-kpi">
            <div className="company-page-summary-totals">
              <div className="company-kpi-total">
                <span>Companies</span>
                <strong>{companies.isLoading ? "..." : companies.data?.total ?? 0}</strong>
              </div>
              <div className="company-kpi-statuses" aria-label="Company status totals">
                {(Object.entries(companyStatusCounts) as Array<[keyof typeof companyStatusCounts, number]>).map(([status, count]) => (
                  <button
                    key={status}
                    type="button"
                    className={`company-kpi-status${companyStatusFilter === status ? " selected" : ""}`}
                    style={companyStatusColor(status)}
                    onClick={() => applyCompanyStatusFilter(status)}
                    aria-pressed={companyStatusFilter === status}
                    aria-label={`Filter companies by ${status}`}
                  >
                    <b>{companies.isLoading ? "..." : count}</b>
                    {status}
                  </button>
                ))}
              </div>
            </div>
          </article>
          <article className="panel recent-company-card">
            <div className="recent-company-block">
              <span className="recent-company-title">Recently registered</span>
              <div className="recent-company-list">
                {companies.isLoading ? <span className="muted">Loading...</span> : recentlyRegisteredCompanies.length ? recentlyRegisteredCompanies.map((company) => {
                  const companyName = company.companyName ?? `Company ${company.id}`;
                  return (
                    <Tooltip key={company.id} title={companyName} placement="top" arrow>
                      <button type="button" onClick={() => viewCompany(company)}>
                        <span>{companyName}</span>
                        <time dateTime={company.createdAt}>{company.createdAt ? formatDate(company.createdAt) : "—"}</time>
                      </button>
                    </Tooltip>
                  );
                }) : <span className="muted">No companies registered.</span>}
              </div>
            </div>
          </article>
          <article className="panel ending-contract-card">
            <span className="ending-contract-title">Contracts ending this month and next 2 months</span>
            <div className="ending-contract-list">
              {contracts.isLoading ? <span className="muted">Loading...</span> : contractsNearEndDate.length ? contractsNearEndDate.map((contract) => (
                <button key={contract.id} type="button" onClick={() => void viewContract(contract)}>
                  <span className="ending-contract-company" title={contract.companyName ?? "Company"}>{contract.companyName ?? "Company"}</span>
                  <span className="ending-contract-id">#{contract.contractId ?? contract.id}</span>
                  <span className="ending-contract-dates">
                    <time dateTime={contract.startDate ?? undefined}>{formatDate(contract.startDate)}</time>
                    <span aria-hidden="true">→</span>
                    <time dateTime={contract.endDate ?? undefined}>{formatDate(contract.endDate)}</time>
                  </span>
                </button>
              )) : <span className="muted">No contracts end this month or in the following two months.</span>}
            </div>
          </article>
        </div>
      ) : null}

      {(hasCompanyDashboard && isDashboardView) || isCompaniesView ? (
        <section className="panel companies-panel">
          <div className="panel-title-row">
            <h2><b>Companies</b></h2>
            <div className="panel-title-actions">
              <TextField
                size="small"
                value={companySearch}
                onChange={(event) => setCompanySearch(event.target.value)}
                placeholder="Search companies"
                aria-label="Search companies"
                slotProps={{ htmlInput: { "data-testid": "company-search" } }}
              />
              {canManageCompanies && selectedCompanies.length ? (
                <>
                  {canDeleteCompanies ? (
                    <Button variant="outlined" color="error" startIcon={<Trash2 size={16} />} disabled={isDeletingCompanies || selectedCompanies.length > 500} onClick={() => {
                      setDeleteCompanyError(""); setCompaniesToDelete([...selectedCompanies]);
                    }}>Delete Selected ({selectedCompanies.length})</Button>
                  ) : null}
                  <TextField
                    select
                    size="small"
                    label={isUpdatingCompanyStatus ? "Updating..." : "Change status"}
                    value=""
                    disabled={isUpdatingCompanyStatus || companyStatuses.isLoading || companyStatuses.isError}
                    onChange={(event) => void updateSelectedCompanyStatus(Number(event.target.value))}
                    sx={{ minWidth: 170 }}
                  >
                    {companyStatuses.data?.data.map((status) => (
                      <MenuItem key={status.id} value={Number(status.id)}>
                        <span className="status-badge" style={companyStatusColor(status.name)}>{status.name}</span>
                      </MenuItem>
                    ))}
                  </TextField>
                </>
              ) : null}
              {canManageCompanies ? (
                <>
                  <Button variant="outlined" startIcon={<Upload size={18} />} onClick={() => setIsBulkCompanyModalOpen(true)}>Add Multiple Companies</Button>
                  <Button variant="contained" onClick={openCreateCompany}>Add New Company</Button>
                </>
              ) : null}
              {/* Opens the report in its own tab; it lists the signed-in user's companies, subcompanies and meters. */}
              <Button variant="outlined" startIcon={<FileText size={18} />} onClick={() => window.open("/utility-portfolio", "_blank")}>Utility Portfolio</Button>
            </div>
          </div>
          {companyUploadNotice ? (
            <Alert severity={companyUploadNotice.severity} onClose={() => setCompanyUploadNotice(null)} className="company-section-notice">
              {companyUploadNotice.message}
            </Alert>
          ) : null}
          {companyError && !isCompanyModalOpen ? <Alert severity="error" onClose={() => setCompanyError("")}>{companyError}</Alert> : null}
          {/*  <p className="muted">Detailed company list from SQL Server table tblCompany.</p> */}
          {companies.isError ? <p className="error">Unable to load tblCompany records.</p> : null}
          <IntiliGrid
            key={companyGridKey}
            checkboxSelection={canManageCompanies}
            treeData
            treeDataColumnField="companyName"
            getTreeDataPath={getCompanyTreeDataPath}
            defaultTreeExpansionDepth={0}
            columns={companyColumns}
            rows={visibleCompanies}
            getRowBackgroundColor={companyRowBackground}
            onRowClick={viewCompany}
            onSelectionChange={(_ids, rows) => setSelectedCompanies(rows)}
          />
        </section>
      ) : null}

      {isContractsView && contractsNearEndDate.length ? (
        <article className="panel ending-contract-card contracts-page-ending-card">
          <span className="ending-contract-title">Contracts ending this month and next 2 months</span>
          <div className="ending-contract-list">
            {contractsNearEndDate.map((contract) => (
              <button key={contract.id} type="button" onClick={() => void viewContract(contract)}>
                <span className="ending-contract-company" title={contract.companyName ?? "Company"}>{contract.companyName ?? "Company"}</span>
                <span className="ending-contract-id">#{contract.contractId ?? contract.id}</span>
                <span className="ending-contract-dates">
                  <time dateTime={contract.startDate ?? undefined}>{formatDate(contract.startDate)}</time>
                  <span aria-hidden="true">→</span>
                  <time dateTime={contract.endDate ?? undefined}>{formatDate(contract.endDate)}</time>
                </span>
              </button>
            ))}
          </div>
        </article>
      ) : null}

      {isContractsView ? (
        <article className="panel contract-summary-card">
          <button
            type="button"
            className={`contract-summary-heading${contractSummaryFilter === "" ? " selected" : ""}`}
            onClick={() => { setContractSummaryFilter(""); setSelectedContracts([]); }}
            aria-pressed={contractSummaryFilter === ""}
          >
            <span>Contracts</span>
            <strong>{contracts.isLoading ? "..." : contracts.data?.total ?? 0}</strong>
          </button>
          <div className="contract-summary-statuses" aria-label="Contract status totals">
            <button type="button" className={`contract-summary-status active${contractSummaryFilter === "active" ? " selected" : ""}`} onClick={() => { setContractSummaryFilter("active"); setSelectedContracts([]); }} aria-pressed={contractSummaryFilter === "active"}><span>Active</span><b>{contracts.isLoading ? "..." : contractStatusCounts.active}</b></button>
            <button type="button" className={`contract-summary-status inactive${contractSummaryFilter === "inactive" ? " selected" : ""}`} onClick={() => { setContractSummaryFilter("inactive"); setSelectedContracts([]); }} aria-pressed={contractSummaryFilter === "inactive"}><span>Inactive</span><b>{contracts.isLoading ? "..." : contractStatusCounts.inactive}</b></button>
            <button type="button" className={`contract-summary-status drop-requested${contractSummaryFilter === "dropRequested" ? " selected" : ""}`} onClick={() => { setContractSummaryFilter("dropRequested"); setSelectedContracts([]); }} aria-pressed={contractSummaryFilter === "dropRequested"}><span>Drop Requested</span><b>{contracts.isLoading ? "..." : contractStatusCounts.dropRequested}</b></button>
            <button type="button" className={`contract-summary-status ending-soon${contractSummaryFilter === "endingSoon" ? " selected" : ""}`} onClick={() => { setContractSummaryFilter("endingSoon"); setSelectedContracts([]); }} aria-pressed={contractSummaryFilter === "endingSoon"}><span>Ending Soon</span><b>{contracts.isLoading ? "..." : contractStatusCounts.endingSoon}</b></button>
            {user?.role === "admin" ? null : <button type="button" className={`contract-summary-status ended${contractSummaryFilter === "ended" ? " selected" : ""}`} onClick={() => { setContractSummaryFilter("ended"); setSelectedContracts([]); }} aria-pressed={contractSummaryFilter === "ended"}><span>Ended</span><b>{contracts.isLoading ? "..." : contractStatusCounts.ended}</b></button>}
          </div>
        </article>
      ) : null}

      {isContractsView ? (
        <section className="panel companies-panel">
          <div className="panel-title-row">
            <h2>Contracts</h2>
            <div className="panel-title-actions">
              {selectedContracts.length ? (
                <>
                  <Button variant="outlined" color="success" startIcon={<Power size={16} />} onClick={() => void updateSelectedContractStatus("Active")} disabled={isUpdatingContractStatus}>Activate</Button>
                  <Button variant="outlined" color="warning" startIcon={<Power size={16} />} onClick={() => void updateSelectedContractStatus("Inactive")} disabled={isUpdatingContractStatus}>Deactivate</Button>
                  <Button variant="outlined" color="secondary" onClick={() => void updateSelectedContractStatus("Drop Requested")} disabled={isUpdatingContractStatus}>Drop Requested</Button>
                </>
              ) : null}
              <Button variant="contained" onClick={() => void openCreateContract()}>Add New Contract</Button>
            </div>
          </div>
          {contractAvailabilityNotice ? <Alert severity="error" variant="filled">{contractAvailabilityNotice}</Alert> : null}
          {contractError ? <p className="error">{contractError}</p> : null}
          {contracts.isError ? <p className="error">Unable to load contracts.</p> : null}
          {contracts.isLoading ? <p className="muted">Loading contracts...</p> : null}
          <IntiliGrid
            key={`${contractGridKey}-${contractSummaryFilter || "all"}`}
            checkboxSelection
            exportFileName="contracts"
            columns={contractColumns}
            rows={visibleContracts}
            getRowBackgroundColor={(contract) => isContractEndingSoon(contract) ? "#fee2e2" : undefined}
            onRowClick={viewContract}
            onSelectionChange={(_ids, rows) => setSelectedContracts(rows)}
          />
        </section>
      ) : null}

      {isMetersView ? (
        <div className="meter-page-cards">
          <article className="panel meter-summary-card">
            <button type="button" className={`meter-summary-total${meterSummaryFilter === "" ? " selected" : ""}`} onClick={() => applyMeterSummaryFilter("")} aria-pressed={meterSummaryFilter === ""}>
              <span>Meters</span>
              <strong>{meters.isLoading ? "..." : meters.data?.total ?? 0}</strong>
            </button>
            <div className="meter-page-summary-statuses" aria-label="Meter status totals">
              <div className="meter-type-statuses" aria-label="Meter Status column totals">
                {meterTypeCounts.map(([status, count]) => (
                  <button
                    key={status}
                    type="button"
                    className={`meter-type-status${meterTypeFilter.toLowerCase() === status.toLowerCase() ? " selected" : ""}`}
                    style={companyStatusColor(status)}
                    onClick={() => applyMeterTypeFilter(status)}
                    aria-pressed={meterTypeFilter.toLowerCase() === status.toLowerCase()}
                  >
                    <b>{count}</b><span>{status}</span>
                  </button>
                ))}
              </div>
            </div>
          </article>
          <article className="panel recent-meter-card">
            <span className="recent-meter-title">Recently added meters</span>
            <div className="recent-meter-list">
              <div className="recent-meter-list-header" aria-hidden="true">
                <span>Meter</span><span>Product</span><span>Added</span>
              </div>
              {meters.isLoading ? <span className="muted">Loading...</span> : recentlyAddedMeters.length ? recentlyAddedMeters.map((meter) => {
                const meterName = meter.meter ?? meter.utilityAccountName ?? meter.accountNumber ?? `Meter ${meter.id}`;
                return (
                  <Tooltip key={meter.id} title={meterName} placement="top" arrow>
                    <button type="button" onClick={() => viewMeter(meter)}>
                      <span>{meterName}</span>
                      <small>{meter.product?.trim() || "Product not set"}</small>
                      <time dateTime={meter.createdAt}>{meter.createdAt ? formatDate(meter.createdAt) : "—"}</time>
                    </button>
                  </Tooltip>
                );
              }) : <span className="muted">No meters added.</span>}
            </div>
          </article>
          <article className="panel meter-product-card">
            <span className="meter-product-title">Meters by product</span>
            <div className="meter-product-list" aria-label="Meter product totals">
              {meters.isLoading ? <span className="muted">Loading...</span> : meterProductCounts.length ? meterProductCounts.map(([product, count]) => {
                const normalizedProduct = product.trim().toLowerCase();
                const isGasPower = normalizedProduct.includes("gas") && /power|electric/.test(normalizedProduct);
                const ProductIcon = isGasPower
                  ? Zap
                  : normalizedProduct.includes("sewer")
                    ? Waves
                    : normalizedProduct.includes("gas")
                  ? Flame
                  : normalizedProduct.includes("water")
                    ? Droplet
                    : /power|electric/.test(normalizedProduct)
                      ? Zap
                      : null;
                const productStyle = isGasPower
                  ? { color: "#fff", backgroundColor: "#C52B6B", borderRadius: "4px" }
                  : normalizedProduct.includes("sewer")
                    ? { color: "#fff", backgroundColor: "#4F5F70", borderRadius: "4px" }
                    : normalizedProduct.includes("gas")
                  ? { color: "#fff", backgroundColor: "#DF6807", borderRadius: "4px" }
                  : normalizedProduct.includes("water")
                    ? { color: "#fff", backgroundColor: "#0f5da8", borderRadius: "4px" }
                    : /power|electric/.test(normalizedProduct)
                      ? { color: "#fff", backgroundColor: "#172554", borderRadius: "4px" }
                      : companyStatusColor(product);
                const isSelectedProduct = meterProductFilter.toLowerCase() === normalizedProduct;
                return (
                  <button
                    key={product}
                    type="button"
                    className={`meter-product-count${isSelectedProduct ? " selected" : ""}`}
                    style={productStyle}
                    onClick={() => applyMeterProductFilter(product)}
                    aria-pressed={isSelectedProduct}
                    title={isSelectedProduct ? "Show all meters" : `Show ${product} meters`}
                  >
                    {ProductIcon ? <ProductIcon className="meter-product-icon" aria-hidden="true" /> : null}
                    <b>{count}</b><span>{product}</span>
                  </button>
                );
              }) : <span className="muted">No meter products available.</span>}
            </div>
          </article>
          <article className="panel meter-trend-card">
            <div className="meter-trend-heading">
              <span>Meter Demand by Company</span>
              {/* <small>Share of demand from dated meters</small> */}
            </div>
            <MeterTrendChart meters={meters.data?.data ?? []} />
          </article>
        </div>
      ) : null}

      {isMetersView ? (
        <section className="panel companies-panel meters-page-panel">
          <div className="panel-title-row">
            <div className="meter-title-block">
              <h2>Meters{meterProductFilter ? ` — ${meterProductFilter}` : meterTypeFilter ? ` — ${meterTypeFilter}` : meterSummaryFilter ? ` — ${meterSummaryFilter === "active" ? "Active" : "Inactive"}` : ""}</h2>
              <Tooltip title={isMeterColumnMenuOpen ? "Hide grid columns menu" : "Show grid columns menu"}>
                <IconButton
                  size="small"
                  className={`meter-columns-toggle ${isMeterColumnMenuOpen ? "active" : ""}`}
                  onClick={() => setIsMeterColumnMenuOpen((current) => !current)}
                  aria-label={isMeterColumnMenuOpen ? "Hide grid columns menu" : "Show grid columns menu"}
                  aria-expanded={isMeterColumnMenuOpen}
                  aria-controls="meter-column-menu"
                >
                  <Columns3 size={18} />
                </IconButton>
              </Tooltip>
            </div>
            <div className="panel-title-actions">
              {selectedMeters.length ? (
                <>
                  <Button
                    variant="outlined"
                    color="success"
                    startIcon={<Power size={16} />}
                    onClick={() => void updateSelectedMeterStatus(true)}
                    disabled={isUpdatingMeterStatus}
                  >
                    {isUpdatingMeterStatus ? "Updating..." : "Active"}
                  </Button>
                  <Button
                    variant="outlined"
                    color="warning"
                    startIcon={<Power size={16} />}
                    onClick={() => void updateSelectedMeterStatus(false)}
                    disabled={isUpdatingMeterStatus}
                  >
                    {isUpdatingMeterStatus ? "Updating..." : "Inactive"}
                  </Button>
                </>
              ) : null}
              <Button variant="outlined" startIcon={<Upload size={18} />} onClick={() => void openBulkMeterUpload()}>Add More Meters</Button>
              <Button variant="contained" onClick={() => void openCreateMeter()}>Add New Meter</Button>
            </div>
          </div>
          {meterAvailabilityNotice ? (
            <Alert severity="error" variant="filled" onClose={() => setMeterAvailabilityNotice("")}>
              {meterAvailabilityNotice}
            </Alert>
          ) : null}
          {meterError ? <p className="error">{meterError}</p> : null}
          {meters.isError ? <p className="error">Unable to load meters.</p> : null}
          {meters.isLoading ? <p className="muted">Loading meters...</p> : null}
          <div className={`meter-grid-layout ${isMeterColumnMenuOpen ? "" : "menu-hidden"}`}>
            {isMeterColumnMenuOpen ? (
              <aside id="meter-column-menu" className="meter-column-menu" aria-label="Meter grid columns">
                <div className="meter-column-menu-heading">
                  <span><Columns3 size={18} /><strong>Grid Columns</strong></span>
                  <IconButton size="small" aria-label="Hide column menu" onClick={() => setIsMeterColumnMenuOpen(false)}>
                    <PanelLeftClose size={17} />
                  </IconButton>
                </div>
                <div className="meter-column-menu-summary">
                  <span>{visibleMeterColumnCount} of {meterColumns.length} shown</span>
                  <button type="button" onClick={showAllMeterColumns} disabled={visibleMeterColumnCount === meterColumns.length}>Show all</button>
                </div>
                <div className="meter-column-options">
                  {meterColumns.map((column) => {
                    const field = String(column.field);
                    const checked = meterColumnVisibility[field] !== false;
                    return (
                      <label className="meter-column-option" key={field}>
                        <Checkbox
                          size="small"
                          checked={checked}
                          onChange={() => toggleMeterColumn(column.field)}
                          slotProps={{ input: { "aria-label": `${checked ? "Hide" : "Show"} ${column.headerName} column` } }}
                        />
                        <span>{column.headerName}</span>
                      </label>
                    );
                  })}
                </div>
              </aside>
            ) : null}
            <div className="meter-grid-area">
              <IntiliGrid
                key={`${meterGridKey}-${meterSummaryFilter || "all"}-${meterTypeFilter || "all-statuses"}-${meterProductFilter || "all-products"}`}
                initialPageSize={50}
                checkboxSelection
                exportFileName="meters"
                columns={visibleMeterColumns}
                rows={visibleMeters}
                onRowClick={viewMeter}
                onSelectionChange={(_ids, rows) => setSelectedMeters(rows)}
              />
            </div>
          </div>
        </section>
      ) : null}

      <Dialog open={isCompanyModalOpen} onClose={closeCompanyModal} fullWidth maxWidth="md">
        <DialogTitle>
          {companyFormMode === "edit"
            ? "Edit Company"
            : newCompany.parentCompanyId
              ? `Add Subcompany to ${companies.data?.data.find((company) => Number(company.id) === newCompany.parentCompanyId)?.companyName ?? "Company"}`
              : "Add New Company"}
        </DialogTitle>
        <DialogContent>
          {companyError ? <p className="error">{companyError}</p> : null}
          <div className="company-form-grid">
            <TextField
              select
              label="Parent Company"
              value={newCompany.parentCompanyId}
              onChange={(event) => updateNewCompany("parentCompanyId", Number(event.target.value))}
              helperText="Leave blank for a top-level company"
            >
              <MenuItem value={0}>None (top-level company)</MenuItem>
              {(companies.data?.data ?? [])
                .filter((company) => company.id !== editingCompanyId)
                .map((company) => (
                  <MenuItem key={company.id} value={Number(company.id)}>
                    {company.companyName}{company.parentCompanyName ? ` — under ${company.parentCompanyName}` : ""}
                  </MenuItem>
                ))}
            </TextField>
            <TextField label="Company Name" required value={newCompany.companyName} onChange={(event) => updateNewCompany("companyName", event.target.value)} />
            <TextField label="Legal Entity Name" required value={newCompany.legalEntityName} onChange={(event) => updateNewCompany("legalEntityName", event.target.value)} />
            <TextField label="Email" type="email" value={newCompany.email} onChange={(event) => updateNewCompany("email", event.target.value)} />
            <TextField
              label="Phone Number"
              type="tel"
              required
              value={newCompany.phoneNumber}
              placeholder="xxx-xxx-xxxx"
              helperText="Format: xxx-xxx-xxxx (e.g. 212-555-0100)"
              error={Boolean(newCompany.phoneNumber) && !/^\d{3}-\d{3}-\d{4}$/.test(newCompany.phoneNumber)}
              slotProps={{ htmlInput: { pattern: "[0-9]{3}-[0-9]{3}-[0-9]{4}", inputMode: "numeric" } }}
              onChange={(event) => {
                const value = companyFormMode === "edit"
                  ? event.target.value.replace(/\D/g, "").slice(0, 10)
                  : event.target.value;
                updateNewCompany("phoneNumber", formatCompanyPhone(value));
              }}
            />
            <TextField label="Mailing Address" required value={newCompany.mailingAddress} onChange={(event) => updateNewCompany("mailingAddress", event.target.value)} />
            <TextField
              select
              label="State"
              required
              value={newCompany.state}
              // A new state means a new city list, so clear the city.
              onChange={(event) => setNewCompany((current) => ({ ...current, state: event.target.value, city: current.state === event.target.value ? current.city : "" }))}
            >
              <MenuItem value="">Select state</MenuItem>
              {usStates.data?.data.map((state) => (
                <MenuItem key={state.id} value={state.code}>{state.name} ({state.code})</MenuItem>
              ))}
            </TextField>
            <Autocomplete
              options={companyCityOptions}
              value={newCompany.city || null}
              onChange={(_event, value) => updateNewCompany("city", value ?? "")}
              disabled={!newCompany.state}
              loading={companyCities.isFetching}
              noOptionsText={companyCities.isError ? "Unable to load cities" : "No cities found"}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="City"
                  required
                  error={companyCities.isError}
                  helperText={!newCompany.state ? "Select a state first" : companyCities.isFetching ? "Loading cities..." : companyCities.isError ? "Unable to load cities for this state." : undefined}
                />
              )}
            />
            <TextField label="ZIP" required value={newCompany.postalCode} onChange={(event) => updateNewCompany("postalCode", event.target.value)} />
            <TextField label="URL" value={newCompany.url} onChange={(event) => updateNewCompany("url", event.target.value)} />
            <TextField
              select
              label="Company Status"
              value={newCompany.companyStatusId}
              onChange={(event) => updateNewCompany("companyStatusId", Number(event.target.value))}
              disabled={companyStatuses.isLoading || companyStatuses.isError}
              error={companyStatuses.isError}
              helperText={companyStatuses.isLoading ? "Loading statuses..." : companyStatuses.isError ? "Unable to load company statuses. Reopen the form to retry." : undefined}
            >
              <MenuItem value={0}>Not set</MenuItem>
              {newCompany.companyStatusId && !companyStatuses.data?.data.some((status) => Number(status.id) === newCompany.companyStatusId) ? <MenuItem value={newCompany.companyStatusId}>Current status</MenuItem> : null}
              {companyStatuses.data?.data.map((status) => (
                <MenuItem key={status.id} value={Number(status.id)}><span className="status-badge" style={companyStatusColor(status.name)}>{status.name}</span></MenuItem>
              ))}
            </TextField>
            <RichTextEditor label="Company Notes" value={newCompany.notes} onChange={(value) => updateNewCompany("notes", value)} />
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeCompanyModal}>Cancel</Button>
          <Button variant="contained" onClick={saveCompany} disabled={isSavingCompany || !isCompanyFormValid}>
            {isSavingCompany ? "Saving..." : companyFormMode === "edit" ? "Update Company" : "Save Company"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={isBulkCompanyModalOpen} onClose={() => !isUploadingCompanies && setIsBulkCompanyModalOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Bulk Upload Companies</DialogTitle>
        <DialogContent>
          <p className="muted">Upload an Excel or CSV file containing up to 500 companies. Company Name is required. Use the template&apos;s Parent Company dropdown to create subcompanies. Organization ID defaults to 1 and Active defaults to true when omitted.</p>
          <p className="muted">Phone numbers must contain 10 digits. They are formatted as xxx-xxx-xxxx (for example, 212-555-0100).</p>
          {bulkCompanyError ? <p className="error">{bulkCompanyError}</p> : null}
          {bulkCompanyResult ? (
            <Alert severity={bulkCompanyResult.failed ? "warning" : "success"}>
              Imported {bulkCompanyResult.imported} of {bulkCompanyResult.total} companies.
              {bulkCompanyResult.failed ? ` ${bulkCompanyResult.failed} row(s) failed.` : ""}
            </Alert>
          ) : null}
          {bulkCompanyResult?.errors.slice(0, 10).map((item) => (
            <p className="error" key={`${item.row}-${item.companyName}`}>Row {item.row}{item.companyName ? ` (${item.companyName})` : ""}: {item.error}</p>
          ))}
          {isUploadingCompanies ? (
            <Alert severity="info" icon={<CircularProgress size={20} />}>
              Processing companies and creating folders. Please wait...
            </Alert>
          ) : null}
          <div className="bulk-upload-controls">
            <Button component="label" variant="outlined" startIcon={<Upload size={18} />} disabled={isUploadingCompanies}>
              Choose File
              <input hidden type="file" accept=".xlsx,.xls,.csv" disabled={isUploadingCompanies} onChange={(event) => void selectBulkCompanyFile(event.target.files?.[0])} />
            </Button>
            <span>{bulkCompanyFileName || "No file selected"}</span>
          </div>
          {bulkCompanyRows.length ? <p className="muted">{bulkCompanyRows.length} company row(s) ready to upload.</p> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={downloadCompanyTemplate} disabled={isUploadingCompanies}>Download Template</Button>
          <Button onClick={() => setIsBulkCompanyModalOpen(false)} disabled={isUploadingCompanies}>Cancel</Button>
          <Button variant="contained" onClick={() => void uploadBulkCompanies(false)} disabled={!bulkCompanyRows.length || isUploadingCompanies}>
            {isUploadingCompanies ? <><CircularProgress size={18} color="inherit" /> Processing...</> : "Upload Companies"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={isDuplicateCompanyConfirmOpen} onClose={() => !isUploadingCompanies && setIsDuplicateCompanyConfirmOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Duplicate Company Names</DialogTitle>
        <DialogContent>
          <Alert severity="warning">Companies with the same name were found. Do you want to upload them anyway?</Alert>
          <ul>
            {duplicateCompanyNames.map((name) => <li key={name}>{name}</li>)}
          </ul>
          {isUploadingCompanies ? <Alert severity="info" icon={<CircularProgress size={20} />}>Processing companies. Please wait...</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsDuplicateCompanyConfirmOpen(false)} disabled={isUploadingCompanies}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={() => void uploadBulkCompanies(true)} disabled={isUploadingCompanies}>
            {isUploadingCompanies ? <><CircularProgress size={18} color="inherit" /> Processing...</> : "Confirm and Upload"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={companiesToDelete.length > 0} onClose={() => !isDeletingCompanies && setCompaniesToDelete([])} fullWidth maxWidth="sm">
        <DialogTitle>Delete {companiesToDelete.length === 1 ? "Company" : "Selected Companies"}</DialogTitle>
        <DialogContent>
          <p>Are you sure you want to delete {companiesToDelete.length === 1 ? "this company" : "these companies"}? This action cannot be undone.</p>
          <ul>{companiesToDelete.map((company) => <li key={company.id}>{company.companyName ?? company.id}</li>)}</ul>
          {deleteCompanyError ? <Alert severity="error">{deleteCompanyError}</Alert> : null}
        </DialogContent>
        <DialogActions>
          <Button disabled={isDeletingCompanies} onClick={() => setCompaniesToDelete([])}>Cancel</Button>
          <Button variant="contained" color="error" disabled={isDeletingCompanies} onClick={() => void confirmDeleteCompanies()}>{isDeletingCompanies ? "Deleting..." : "Delete"}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewedCompany)} onClose={() => setViewedCompany(null)} fullWidth maxWidth="xl" slotProps={{ paper: { className: "company-account-dialog" } }}>
        <DialogContent className="company-account-view">
          {viewedCompany ? (
            <>
              <div className="company-account-header company-view-header">
                <div>
                  <h1>
                    <Building2 size={34} />
                    <button type="button" className="company-title-button" onClick={() => setViewedCompany(null)}>
                      {viewedCompany.companyName ?? "Company Account"}
                    </button>
                  </h1>
                  <p>
                    <button type="button" className="company-breadcrumb-button" onClick={() => setViewedCompany(null)}>
                      Company
                    </button>
                    <span> &gt; Account</span>
                    {(() => {
                      const status = effectiveCompanyStatus(viewedCompany);
                      return <span className="status-badge company-header-status" style={companyStatusColor(status)}>{status}</span>;
                    })()}
                  </p>
                </div>
                <div className="company-account-actions">
                  <Button variant="outlined" startIcon={<ArrowLeftRight size={16} />} onClick={() => openInvoiceCompare({ companyId: viewedCompany.id, companyName: viewedCompany.companyName })}>
                    Compare Invoices
                  </Button>
                  {canManageCompanies ? (
                    <>
                      <Button startIcon={<GitBranch size={17} />} onClick={() => { const parent = viewedCompany; setViewedCompany(null); openCreateSubcompany(parent); }}>
                        Add Subcompany
                      </Button>
                      <TextField
                        select
                        size="small"
                        label={isUpdatingViewedCompanyStatus ? "Updating..." : "Company Status"}
                        value={viewedCompany.companyStatusId ? Number(viewedCompany.companyStatusId) : ""}
                        disabled={isUpdatingViewedCompanyStatus || companyStatuses.isLoading || companyStatuses.isError}
                        error={companyStatuses.isError}
                        onChange={(event) => void updateViewedCompanyStatus(Number(event.target.value))}
                        sx={{ minWidth: 180 }}
                      >
                        <MenuItem value="" disabled>Select status</MenuItem>
                        {viewedCompany.companyStatusId && !companyStatuses.data?.data.some((status) => Number(status.id) === Number(viewedCompany.companyStatusId)) ? (
                          <MenuItem value={Number(viewedCompany.companyStatusId)}>{effectiveCompanyStatus(viewedCompany)}</MenuItem>
                        ) : null}
                        {companyStatuses.data?.data.map((status) => (
                          <MenuItem key={status.id} value={Number(status.id)}>
                            <span className="status-badge" style={companyStatusColor(status.name)}>{status.name}</span>
                          </MenuItem>
                        ))}
                      </TextField>
                    </>
                  ) : null}
                  <Button onClick={() => setViewedCompany(null)}>Close</Button>
                </div>
              </div>

              {viewedCompanyStatusError ? <Alert severity="error">{viewedCompanyStatusError}</Alert> : null}

              <div className={`company-account-layout${companyTray ? "" : " company-account-layout-collapsed"}`}>
                <div className="company-account-side">
                  <div className="company-account-tray" role="group" aria-label="Company details">
                      <Tooltip title={`${companyTray ? "Hide" : "Show"} Account Information, Notes, and Documents`}>
                        <IconButton
                          size="small"
                          aria-label="Account Information, Notes, and Documents"
                          aria-expanded={companyTray}
                          aria-controls="company-tray-info company-tray-notes company-tray-documents"
                          color={companyTray ? "primary" : "default"}
                          onClick={() => setCompanyTray((current) => !current)}
                        >
                          {companyTray ? <PanelLeftClose size={20} /> : <Building2 size={20} />}
                        </IconButton>
                      </Tooltip>
                  </div>
                  <section id="company-tray-info" className="account-card" hidden={!companyTray}>
                    <div className="account-card-heading">
                      <h2><Building2 size={16} aria-hidden="true" />Account Information</h2>
                      {canManageCompanies ? <Button size="small" className="account-info-edit" startIcon={<Pencil size={13} />} onClick={() => editCompany(viewedCompany)}>Edit</Button> : null}
                    </div>
                    <dl className="account-info-list">
                      <dt>Company Status</dt>
                      <dd>{(() => { const status = effectiveCompanyStatus(viewedCompany); return <span className="status-badge" style={companyStatusColor(status)}>{status}</span>; })()}</dd>
                      <dt>Company ID</dt>
                      <dd>{viewedCompany.customerId ?? "-"}</dd>
                      <dt>Company Name</dt>
                      <dd>{viewedCompany.companyName ?? "-"}</dd>
                      <dt>Type</dt>
                      <dd>{viewedCompany.companyType ?? (viewedCompany.parentCompanyId ? "Subcompany" : "Company")}</dd>
                      <dt>Parent Company</dt>
                      <dd>{viewedCompany.parentCompanyName ?? "-"}</dd>
                      <dt>Legal Name</dt>
                      <dd>{viewedCompany.legalEntityName ?? "-"}</dd>
                      <dt>Address</dt>
                      <dd>{[
                        viewedCompany.mailingAddress?.trim(),
                        viewedCompany.city?.trim(),
                        [viewedCompany.state?.trim(), viewedCompany.postalCode?.trim()].filter(Boolean).join(" ")
                      ].filter(Boolean).join(", ") || "-"}</dd>
                      <dt>Phone</dt>
                      <dd>{viewedCompany.phoneNumber ?? "-"}</dd>
                      <dt>Tax ID</dt>
                      <dd>{viewedCompany.taxId ?? "-"}</dd>
                      <dt>Website</dt>
                      <dd>{viewedCompany.url ?? "-"}</dd>
                    </dl>
                  </section>

                  <section id="company-tray-notes" className="account-card notes-card" hidden={!companyTray}>
                    <h2><FileText size={16} aria-hidden="true" />Notes</h2>
                    {viewedCompany.notes?.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, "").trim() ? (
                      <>
                        <div
                          className="company-note-preview"
                          role="textbox"
                          aria-label="Company notes"
                          aria-readonly="true"
                        >
                          {richTextToPlainText(viewedCompany.notes)}
                        </div>
                        <Button
                          className="company-notes-more"
                          size="small"
                          onClick={() => {
                            const companyId = viewedCompany.id;
                            setViewedCompany(null);
                            navigate(`/organizations?section=notes&companyId=${encodeURIComponent(String(companyId))}`);
                          }}
                        >
                          More
                        </Button>
                      </>
                    ) : (
                      <p className="muted">No notes entered for this company.</p>
                    )}
                  </section>

                  <section id="company-tray-documents" className="account-card documents-card" hidden={!companyTray}>
                    <h2><Folder size={16} aria-hidden="true" />Documents</h2>
                    <div className="documents-section">
                      {companyDocuments.isLoading ? <p className="muted">Loading documents...</p> : null}
                      {companyDocuments.isError ? <p className="error">Unable to load documents.</p> : null}
                      {companyDocuments.data?.skipped ? <p className="muted">SharePoint is not configured.</p> : null}
                      {!companyDocuments.isLoading && !companyDocuments.isError && !companyDocuments.data?.skipped ? (
                        <CompanyDocumentsPreview
                          nodes={companyDocuments.data?.tree ?? []}
                          companyId={viewedCompany.id}
                        />
                      ) : null}
                    </div>
                  </section>
                </div>

                <div className="company-account-main">
                  <ContractListPanel
                    onRowClick={viewContract}
                    columns={contractColumns}
                    contracts={(contracts.data?.data ?? []).filter((contract) => viewedCompanyIds.includes(String(contract.companyId))).map((contract) => ({ ...contract, companyName: companyLabels[String(contract.companyId)] ?? contract.companyName ?? viewedCompany.companyName ?? "" }))}
                    isLoading={contracts.isLoading}
                    isError={contracts.isError}
                    error={contractError}
                    availabilityNotice={contractAvailabilityNotice}
                    onAdd={() => void openCreateContract()}
                    onExpand={() => setIsCompanyContractListOpen(true)}
                  />
                  <MeterListPanel
                    onRowClick={viewMeter}
                    columns={meterColumns}
                    meters={viewedCompanyMeters}
                    isLoading={meters.isLoading}
                    isError={meters.isError}
                    error={meterError}
                    onAdd={() => void openCreateMeter()}
                    onAddMore={openBulkMeterUpload}
                    onExpand={() => setIsCompanyMeterListDismissed(false)}
                  />
                  <SubcompanyListPanel
                    subcompanies={viewedSubcompanies}
                    isLoading={companies.isLoading}
                    isError={companies.isError}
                    onRowClick={viewCompany}
                  />
                  {canManageMembers ? (
                    <MembersPanel companyId={viewedCompany.id} companyIds={viewedCompanyIds} companyLabels={companyLabels} canAdd compact onExpand={() => setIsCompanyMemberListOpen(true)} />
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {viewedCompany && canManageMembers && isCompanyMemberListOpen ? (
        <CompanyListWindow
          key={`members-${viewedCompany.id}`}
          listName="Member"
          title={`${viewedCompany.companyName ?? "Company"} — Member List`}
          onClose={() => setIsCompanyMemberListOpen(false)}
        >
          <DialogTitle className="company-meter-list-header">
            <span>{viewedCompany.companyName ?? "Company"} — Member List</span>
            <Button onClick={() => setIsCompanyMemberListOpen(false)}>Close</Button>
          </DialogTitle>
          <DialogContent className="company-meter-list-content">
            <MembersPanel companyId={viewedCompany.id} companyIds={viewedCompanyIds} companyLabels={companyLabels} canAdd compact />
          </DialogContent>
        </CompanyListWindow>
      ) : null}

      {viewedCompany && isCompanyContractListOpen ? (
        <CompanyListWindow
          key={`contracts-${viewedCompany.id}`}
          listName="Contract"
          title={`${viewedCompany.companyName ?? "Company"} — Contract List`}
          onClose={() => setIsCompanyContractListOpen(false)}
        >
          <DialogTitle className="company-meter-list-header">
            <span>{viewedCompany.companyName ?? "Company"} — Contract List</span>
            <Button onClick={() => setIsCompanyContractListOpen(false)}>Close</Button>
          </DialogTitle>
          <DialogContent className="company-meter-list-content">
            <ContractListPanel
              onRowClick={viewContract}
              columns={contractColumns}
              contracts={(contracts.data?.data ?? []).filter((contract) => viewedCompanyIds.includes(String(contract.companyId))).map((contract) => ({ ...contract, companyName: companyLabels[String(contract.companyId)] ?? contract.companyName ?? viewedCompany.companyName ?? "" }))}
              isLoading={contracts.isLoading}
              isError={contracts.isError}
              error={contractError}
              availabilityNotice={contractAvailabilityNotice}
              onAdd={() => { window.focus(); void openCreateContract(); }}
            />
          </DialogContent>
        </CompanyListWindow>
      ) : null}

      {viewedCompany && !isCompanyMeterListDismissed ? (
      <CompanyListWindow
        listName="Meter"
        key={viewedCompany.id}
        title={`${viewedCompany.companyName ?? "Company"} — Meter List`}
        onClose={() => setIsCompanyMeterListDismissed(true)}
      >
        <DialogTitle id="company-meter-list-title" className="company-meter-list-header">
          <span>{viewedCompany?.companyName ?? "Company"} — Meter List</span>
          <Button onClick={() => setIsCompanyMeterListDismissed(true)}>Close</Button>
        </DialogTitle>
        <DialogContent className="company-meter-list-content">
          <MeterListPanel
            onRowClick={viewMeter}
            columns={meterColumns}
            meters={viewedCompanyMeters}
            isLoading={meters.isLoading}
            isError={meters.isError}
            error={meterError}
            onAdd={() => { window.focus(); openCreateMeter(); }}
            onAddMore={() => { window.focus(); openBulkMeterUpload(); }}
          />
        </DialogContent>
      </CompanyListWindow>
      ) : null}

      <Dialog open={isContractModalOpen} onClose={() => setIsContractModalOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{contractFormMode === "edit" ? "Edit Contract" : "Add New Contract"}</DialogTitle>
        <DialogContent>
          {contractError ? <p className="error">{contractError}</p> : null}
          <div className="company-form-grid">
            {!viewedCompany ? (
              <TextField select required label="Company" value={contractForm.companyId} onChange={(event) => updateContractCompany(Number(event.target.value))}>
                <MenuItem value={0}>Select company</MenuItem>
                {companies.data?.data.map((company) => (
                  <MenuItem key={company.id} value={Number(company.id)}>{company.companyName}</MenuItem>
                ))}
              </TextField>
            ) : null}
            <div className={`contract-form-row${contractFormMode === "edit" ? " contract-form-row-two" : ""}`}>
              {contractFormMode === "create" ? (
                <MeterSelect required label="Product" value={contractForm.productId} options={contractLookups.data?.products ?? []} onChange={updateContractProduct} />
              ) : null}
              <TextField select required label="Broker" value={contractForm.brokerId} onChange={(event) => updateContractForm("brokerId", Number(event.target.value))}>
                <MenuItem value={0}>Select broker</MenuItem>
                {contractLookups.data?.brokers.map((broker) => <MenuItem key={broker.id} value={Number(broker.id)}>{broker.name}</MenuItem>)}
              </TextField>
              <TextField select required label="Supplier" value={contractForm.supplierId} onChange={(event) => updateContractForm("supplierId", Number(event.target.value))}>
                <MenuItem value={0}>Select supplier</MenuItem>
                {contractLookups.data?.suppliers.map((supplier) => <MenuItem key={supplier.id} value={Number(supplier.id)}>{supplier.name}</MenuItem>)}
              </TextField>
            </div>
            <div className="contract-form-row">
              <MeterSelect required label="Swing" value={contractForm.swingId} options={contractLookups.data?.swings ?? []} onChange={(value) => updateContractForm("swingId", value)} />
              <MeterSelect required label="Pass Through" value={contractForm.passThroughId} options={contractLookups.data?.passThroughs ?? []} onChange={(value) => updateContractForm("passThroughId", value)} />
              <MeterSelect required label="Bill Type" value={contractForm.billTypeId} options={contractLookups.data?.billTypes ?? []} onChange={(value) => updateContractForm("billTypeId", value)} />
            </div>
            <div className="contract-form-row contract-form-row-five">
              <TextField required label="Rate-kWh/therms" value={contractForm.rate} onChange={(event) => updateContractCurrency("rate", event.target.value)} slotProps={{ input: { startAdornment: <InputAdornment position="start">$</InputAdornment> }, htmlInput: { inputMode: "decimal" } }} />
              <TextField required label="Fee-kWh/Dth" value={contractForm.fee} onChange={(event) => updateContractCurrency("fee", event.target.value)} slotProps={{ input: { startAdornment: <InputAdornment position="start">$</InputAdornment> }, htmlInput: { inputMode: "decimal" } }} />
              <TextField required label="Start Date" type="date" value={contractForm.startDate} onChange={(event) => updateContractForm("startDate", event.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField required label="End Date" type="date" value={contractForm.endDate} onChange={(event) => updateContractForm("endDate", event.target.value)} error={Boolean(contractForm.startDate && contractForm.endDate && contractMonths === null)} helperText={contractForm.startDate && contractForm.endDate && contractMonths === null ? "End date cannot be before start date." : ""} slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: contractForm.startDate || undefined } }} />
              <div className="contract-months-label" aria-live="polite">
                <span>Total Months</span>
                <strong>{contractMonths ?? "-"}</strong>
              </div>
            </div>
            <div className="file-upload-field">
              <Button variant="outlined" component="label">
                Upload Contract File (max 15 MB) *
                <input type="file" hidden onChange={(event) => updateContractFile(event.target.files?.[0] ?? null)} />
              </Button>
              <Tooltip title={contractForm.cFile.length > 20 ? contractForm.cFile : ""} followCursor>
                <span>{displayedContractFileName || "No file selected"}</span>
              </Tooltip>
            </div>
            <TextField select size="small" label="Status" value={contractForm.status} sx={{ minWidth: 180 }}
              onChange={(event) => updateContractForm("status", event.target.value as ContractStatusName)}>
              {CONTRACT_STATUS_OPTIONS.map((option) => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </TextField>
          </div>
          {contractFormMode === "create" && contractCompanyId ? (
            <section className="contract-meter-picker">
              <div className="section-heading-row">
                <h3>Meters</h3>
                <span>{contractForm.meterIds.length} selected</span>
              </div>
              {contractMeters.isLoading ? <p className="muted">Loading meters...</p> : null}
              {contractMeters.isError ? <p className="error">Unable to load meters.</p> : null}
              {!contractMeters.isLoading && !contractMeters.data?.data.length ? <p className="muted">No meters found for the selected company and product.</p> : null}
              <div className="meter-check-grid">
                {(contractMeters.data?.data ?? []).map((meter) => {
                  const meterId = Number(meter.id);
                  return (
                    <label key={meter.id} className="meter-check-row">
                      <Checkbox
                        checked={contractForm.meterIds.includes(meterId)}
                        onChange={(event) => toggleContractMeter(meterId, event.target.checked)}
                      />
                      <span>{contractMeterLabel(meter)}</span>
                      <span>{meter.serviceAddress || "-"}</span>
                      <span>{meter.city || "-"}</span>
                      <span>{meter.utility || "-"}</span>
                      <span>{meter.product || "-"}</span>
                    </label>
                  );
                })}
              </div>
            </section>
          ) : null}
          <div className="contract-notes-wrap">
            <RichTextEditor label="Notes *" value={contractForm.notes} onChange={(value) => updateContractForm("notes", value)} />
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsContractModalOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={requestContractSubmit} disabled={savingContract || !isContractFormValid}>
            {savingContract ? "Saving..." : contractFormMode === "edit" ? "Update Contract" : "Submit"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={isContractSubmitConfirmOpen} onClose={() => !savingContract && setIsContractSubmitConfirmOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Confirm Contract Meters</DialogTitle>
        <DialogContent>
          {contractError ? <Alert severity="error">{contractError}</Alert> : null}
          <p>Please confirm the selected meter numbers before creating this contract:</p>
          <ul className="contract-confirm-meter-list">
            {selectedContractMeterNumbers.map((meterNumber, index) => <li key={`${meterNumber}-${index}`}>{meterNumber}</li>)}
          </ul>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsContractSubmitConfirmOpen(false)} disabled={savingContract}>Cancel</Button>
          <Button variant="contained" onClick={() => void saveContract()} disabled={savingContract}>
            {savingContract ? "Creating..." : "Confirm & Create"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewedContract)} onClose={() => setViewedContract(null)} fullWidth maxWidth="xl" aria-labelledby="contract-view-title" slotProps={{ paper: { className: "company-account-dialog" } }}>
        <DialogContent className="company-account-view">
          {viewedContract ? (
            <>
              <div className="company-account-header">
                <div>
                  <h1 id="contract-view-title"><FileText size={34} />Contract {viewedContract.contractId ?? viewedContract.id}</h1>
                  <p>
                    <button type="button" className="grid-link-button" onClick={() => {
                      if (viewedContract.companyId == null) return;
                      setViewedContract(null);
                      navigate(`/companies?companyId=${encodeURIComponent(String(viewedContract.companyId))}`);
                    }} disabled={viewedContract.companyId == null}>
                      {viewedContract.companyName ?? viewedCompany?.companyName ?? "Company"}
                    </button>
                    <span> &gt; Contract</span>
                    <span className={`status-badge company-header-status ${contractStatusClass(contractStatusOf(viewedContract))}`}>
                      {contractStatusOf(viewedContract)}
                    </span>
                  </p>
                </div>
                <div className="company-account-actions">
                  <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => { const contract = viewedContract; setViewedContract(null); editContract(contract); }}>Edit Contract</Button>
                  <Button onClick={() => setViewedContract(null)}>Close</Button>
                </div>
              </div>
              <div className={`company-account-layout contract-account-layout${contractTray ? "" : " company-account-layout-collapsed"}`}>
                <div className="company-account-side">
                  <div className="company-account-tray" role="group" aria-label="Contract details">
                    <Tooltip title={`${contractTray ? "Hide" : "Show"} Contract Information, Billing & Terms, and Notes`}>
                      <IconButton
                        size="small"
                        aria-label={`${contractTray ? "Hide" : "Show"} Contract Information, Billing & Terms, and Notes`}
                        aria-expanded={contractTray}
                        aria-controls="contract-tray-info contract-tray-billing contract-tray-notes"
                        color={contractTray ? "primary" : "default"}
                        onClick={() => setContractTray((current) => !current)}
                      >
                        {contractTray ? <PanelLeftClose size={20} /> : <FileText size={20} />}
                      </IconButton>
                    </Tooltip>
                  </div>
                  <section id="contract-tray-info" className="account-card" hidden={!contractTray}>
                    <h2><FileText size={16} />Contract Information</h2>
                    <dl className="account-info-list">
                      <dt>Contract ID</dt><dd>{viewedContract.contractId ?? "-"}</dd>
                      <dt>Company</dt>
                      <dd>
                        <button type="button" className="grid-link-button" onClick={() => {
                          if (viewedContract.companyId == null) return;
                          setViewedContract(null);
                          navigate(`/companies?companyId=${encodeURIComponent(String(viewedContract.companyId))}`);
                        }} disabled={viewedContract.companyId == null}>
                          {viewedContract.companyName ?? viewedCompany?.companyName ?? "-"}
                        </button>
                      </dd>
                      <dt>Broker</dt><dd>{viewedContract.broker ?? "-"}</dd>
                      <dt>Supplier</dt><dd>{viewedContract.supplier ?? "-"}</dd>
                    </dl>
                  </section>
                  <section id="contract-tray-billing" className="account-card" hidden={!contractTray}>
                    <h2><Activity size={16} />Billing &amp; Terms</h2>
                    <dl className="account-info-list">
                      <dt>Bill Type</dt><dd>{viewedContract.billType ?? "-"}</dd>
                      <dt>Swing</dt><dd>{viewedContract.swing ?? "-"}</dd>
                      <dt>Pass Through</dt><dd>{viewedContract.passThrough ?? "-"}</dd>
                      <dt>Rate</dt><dd>{viewedContract.rate ?? "-"}</dd>
                      <dt>Fee</dt><dd>{viewedContract.fee ?? "-"}</dd>
                    </dl>
                  </section>
                  <section className="account-card contract-document-card" hidden={!contractTray}>
                    <h2><Folder size={16} />Related Document</h2>
                    <div className="contract-document-link">
                      {viewedContract.cFile ? (
                        <a
                          href={viewedContract.companyId ? `/companies/${viewedContract.companyId}/documents?fileName=${encodeURIComponent(viewedContract.cFile)}` : undefined}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open related document ${viewedContract.cFile}`}
                        >
                          <FileText size={16} aria-hidden="true" />
                          <span title={viewedContract.cFile}>{shortenFileName(viewedContract.cFile, 28)}</span>
                        </a>
                      ) : <p className="muted">No document attached to this contract.</p>}
                    </div>
                  </section>
                  <section id="contract-tray-notes" className="account-card notes-card" hidden={!contractTray}>
                    <h2><FileText size={16} />Notes</h2>
                    {viewedContract.notes?.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, "").trim() ? (
                      <div className="contract-view-notes" dangerouslySetInnerHTML={{ __html: viewedContract.notes }} />
                    ) : <p className="muted">No notes entered for this contract.</p>}
                  </section>
                </div>
                <div className="company-account-main">
                  <dl className="contract-view-summary">
                    <div><dt>Start Date</dt><dd><EasternDate value={viewedContract.startDate} /></dd></div>
                    <div><dt>End Date</dt><dd><EasternDate value={viewedContract.endDate} /></dd></div>
                    <div><dt>Term</dt><dd>{viewedContract.months != null ? `${viewedContract.months} months` : "-"}</dd></div>
                    <div><dt>Rate</dt><dd>{formatContractAmount(viewedContract.rate)}</dd></div>
                    <div><dt>Fee</dt><dd>{formatContractAmount(viewedContract.fee)}</dd></div>
                    <div><dt>Related Meters</dt><dd>{viewedContractMeters.isLoading ? "…" : viewedContractMeters.isError ? "-" : viewedContractMeters.data?.total ?? 0}</dd></div>
                  </dl>
                  <section className="account-data-panel contract-view-meters">
                    <div className="account-data-title"><h2>Related Meter List</h2></div>
                    <p className="contract-view-caption">Meters linked to this contract</p>
                    {viewedContractMeters.isLoading ? <p className="contract-view-message muted" role="status">Loading related meters...</p> : viewedContractMeters.isError ? (
                      <Alert severity="error" className="contract-view-message" action={<Button color="inherit" size="small" onClick={() => void viewedContractMeters.refetch()}>Retry</Button>}>Unable to load related meters.</Alert>
                    ) : viewedContractMeters.data?.data.length ? (
                      <div className="contract-grid-wrap">
                        <IntiliGrid key={viewedContract.id} exportFileName="contract-meters" columns={meterColumns} rows={viewedContractMeters.data.data} onRowClick={viewMeter} />
                      </div>
                    ) : (
                      <div className="contract-view-empty"><Activity size={28} aria-hidden="true" /><strong>No linked meters</strong><p>Meters assigned to this contract will appear here.</p></div>
                    )}
                  </section>
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={isBulkMeterModalOpen} onClose={() => !isUploadingMeters && setIsBulkMeterModalOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Upload Multiple Meters</DialogTitle>
        <DialogContent>
          {!viewedCompany ? (
            <TextField
              select
              required
              fullWidth
              margin="normal"
              label="Company"
              value={bulkMeterCompanyId}
              onChange={(event) => updateBulkMeterCompany(Number(event.target.value))}
              disabled={isUploadingMeters || companies.isLoading}
            >
              <MenuItem value={0}>Select company</MenuItem>
              {(companies.data?.data ?? []).map((company) => (
                <MenuItem key={company.id} value={Number(company.id)}>
                  {company.companyName}{company.isActive ? "" : " (Inactive)"}
                </MenuItem>
              ))}
            </TextField>
          ) : null}
          <p className="muted">
            Upload an Excel or CSV file containing up to 500 meters for {bulkMeterCompany?.companyName ?? "the selected company"}.
            Enter lookup names or IDs exactly as shown in the template reference sheets. Account Number or Meter is required for every row.
          </p>
          {bulkMeterError ? <p className="error">{bulkMeterError}</p> : null}
          {meterLookups.isError ? <Alert severity="error">Unable to load dropdown values for the template. Try again.</Alert> : null}
          {bulkMeterResult ? (
            <Alert severity={bulkMeterResult.failed ? "warning" : "success"}>
              Imported {bulkMeterResult.imported} of {bulkMeterResult.total} meters.
              {bulkMeterResult.failed ? ` ${bulkMeterResult.failed} row(s) failed.` : ""}
            </Alert>
          ) : null}
          {bulkMeterResult?.errors.slice(0, 10).map((item) => (
            <p className="error" key={`${item.row}-${item.meter}`}>Row {item.row}{item.meter ? ` (${item.meter})` : ""}: {item.error}</p>
          ))}
          {isUploadingMeters ? (
            <Alert severity="info" icon={<CircularProgress size={20} />}>Uploading meters. Please wait...</Alert>
          ) : null}
          <div className="bulk-upload-controls">
            <Button component="label" variant="outlined" startIcon={<Upload size={18} />} disabled={isUploadingMeters || !bulkMeterCompany}>
              Choose File
              <input hidden type="file" accept=".xlsx,.xls,.csv" disabled={isUploadingMeters || !bulkMeterCompany} onChange={(event) => void selectBulkMeterFile(event.target.files?.[0])} />
            </Button>
            <span>{bulkMeterFileName || "No file selected"}</span>
          </div>
          {bulkMeterRows.length ? <p className="muted">{bulkMeterRows.length} meter row(s) ready to upload.</p> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => void downloadMeterTemplate()} disabled={isUploadingMeters || meterLookups.isLoading || meterLookups.isError}>
            {meterLookups.isLoading ? "Loading Template..." : meterLookups.isError ? "Template Unavailable" : "Download Template"}
          </Button>
          <Button onClick={() => setIsBulkMeterModalOpen(false)} disabled={isUploadingMeters}>Close</Button>
          <Button variant="contained" onClick={() => void uploadBulkMeters()} disabled={!bulkMeterCompany || !bulkMeterRows.length || isUploadingMeters}>
            {isUploadingMeters ? <><CircularProgress size={18} color="inherit" /> Uploading...</> : "Upload Meters"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={isMeterModalOpen} onClose={cancelMeterModal} fullWidth maxWidth="md">
        <DialogTitle>{meterFormMode === "edit" ? "Edit Meter" : "Add New Meter"}</DialogTitle>
        <DialogContent>
          {meterError ? <p className="error">{meterError}</p> : null}
          <div className="company-form-grid">
            <div className="meter-form-row meter-form-row-four">
              <TextField
                label="Zip"
                value={meterForm.zip}
                onChange={(event) => updateMeterZip(event.target.value)}
                helperText={
                  meterZipMatches.isFetching
                    ? "Finding city and state..."
                    : isMeterZipUnavailable
                      ? "ZIP not found. Enter its city and state; they will be added when you save."
                      : "Enter or select a ZIP code"
                }
                slotProps={{ htmlInput: { list: "meter-zip-options", autoComplete: "postal-code" } }}
              />
              <TextField
                label="City"
                value={meterForm.city}
                onChange={(event) => updateMeterForm("city", event.target.value)}
                required={isMeterZipUnavailable}
                slotProps={{ htmlInput: { readOnly: !isMeterZipUnavailable } }}
              />
              {isMeterZipUnavailable ? (
                <TextField
                  select
                  required
                  label="State"
                  value={meterForm.state}
                  onChange={(event) => updateMeterForm("state", event.target.value)}
                  disabled={usStates.isLoading}
                >
                  <MenuItem value="">Select state</MenuItem>
                  {usStates.data?.data.map((state) => (
                    <MenuItem key={state.id} value={state.code}>{state.name} ({state.code})</MenuItem>
                  ))}
                </TextField>
              ) : (
                <TextField label="State" value={meterForm.state} slotProps={{ htmlInput: { readOnly: true } }} />
              )}
              <TextField label="Service Address" value={meterForm.serviceAddress} onChange={(event) => updateMeterForm("serviceAddress", event.target.value)} />
              <datalist id="meter-zip-options">
                {(meterZipMatches.data?.data ?? []).map((zip) => (
                  <option key={`${zip.id}-${zip.city}`} value={zip.code}>{zip.city}, {zip.state}</option>
                ))}
              </datalist>
            </div>
            {!viewedCompany ? (
              <Autocomplete
                options={companies.data?.data ?? []}
                value={companies.data?.data.find((company) => Number(company.id) === meterForm.companyId) ?? null}
                onChange={(_event, company) => updateMeterForm("companyId", company ? Number(company.id) : 0)}
                inputValue={meterCompanySearch}
                onInputChange={(_event, value) => setMeterCompanySearch(value)}
                getOptionLabel={(company) => company.companyName ?? ""}
                isOptionEqualToValue={(option, value) => String(option.id) === String(value.id)}
                renderOption={(props, company) => {
                  // MUI keys options by label; add the id so companies with the same name stay distinct.
                  const { key, ...optionProps } = props as typeof props & { key?: string };
                  return (
                    <li {...optionProps} key={`${key ?? ""}-${company.id}`}>
                      <span>{company.companyName}</span>
                      {company.parentCompanyName ? <small className="meter-company-option-parent">&nbsp;· {company.parentCompanyName}</small> : null}
                    </li>
                  );
                }}
                loading={companies.isLoading}
                loadingText="Loading companies..."
                noOptionsText={(
                  <div className="meter-company-not-found">
                    <span>{meterCompanySearch.trim() ? `No company found for "${meterCompanySearch.trim()}".` : "No companies available."}</span>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<Plus size={16} />}
                      // Keep the input from blurring before the click registers.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => openCreateCompanyForMeter(meterCompanySearch)}
                    >
                      Add New Company
                    </Button>
                  </div>
                )}
                renderInput={(params) => <TextField {...params} label="Company" placeholder="Search company" />}
              />
            ) : null}
            <div className="meter-form-row">
              <MeterSelect
                label="Product"
                value={meterForm.productId}
                options={meterLookups.data?.products ?? []}
                onChange={updateMeterProduct}
                placeholder="Select Product"
              />
              <MeterSelect
                label="Utility"
                value={meterForm.utilityId}
                options={meterLookups.data?.utilities ?? []}
                onChange={updateMeterUtility}
                placeholder="Select Utility"
              />
              <MeterSelect
                label="Rate"
                value={meterForm.rate}
                options={(meterLookups.data?.rates ?? []).filter((rate) => String(rate.utilityId ?? "") === String(meterForm.utilityId))}
                onChange={(value) => updateMeterForm("rate", value)}
                disabled={!meterForm.utilityId}
              />
            </div>

            <div className="meter-form-row meter-form-row-four">
              <TextField label="Utility Account Name" value={meterForm.utilityAccountName} onChange={(event) => updateMeterForm("utilityAccountName", event.target.value)} />
              <TextField
                label="Account Number"
                inputRef={accountNumberInput}
                onBlur={() => void checkMeterDuplicate("accountNumber")}
                required={Boolean(selectedMeterUtility?.accountNumberRequired)}
                value={accountNumberDisabled ? "NO" : meterForm.accountNumber}
                onChange={(event) => updateMeterForm("accountNumber", event.target.value.replace(/[^a-zA-Z0-9]/g, ""))}
                disabled={accountNumberDisabled}
                helperText={accountNumberDisabled ? "Not used for this utility" : selectedMeterUtility?.accountNumberSize ? `Exactly ${selectedMeterUtility.accountNumberSize} numeric digits; spaces and special characters are removed` : "Spaces and special characters are removed"}
              />
              <TextField
                label="Service Ref/POD"
                inputRef={serviceRefInput}
                onBlur={() => void checkMeterDuplicate("serviceRefPod")}
                required={Boolean(selectedMeterUtility?.serviceRefRequired)}
                value={serviceRefDisabled ? "NO" : meterForm.serviceRefPod}
                onChange={(event) => updateMeterForm("serviceRefPod", event.target.value)}
                disabled={serviceRefDisabled}
                helperText={serviceRefDisabled ? "Not used for this utility" : selectedMeterUtility?.serviceRefSize ? `Exactly ${selectedMeterUtility.serviceRefSize} numeric digits; separators are ignored` : ""}
              />
              <div className="meter-box-with-add">
                <TextField label="Meter" value={meterForm.meter} onChange={(event) => updateMeterForm("meter", event.target.value)} />
                {!extraMeters.length && meterForm.meter.trim() && meterFormMode === "create" ? (
                  <Tooltip title="add another meter"><Button size="small" variant="outlined" className="meter-add-button" aria-label="Add another meter" onClick={addExtraMeter}>+</Button></Tooltip>
                ) : null}
              </div>
              <TextField label="Name Key" value={meterForm.nameKey} onChange={(event) => updateMeterForm("nameKey", event.target.value)} />
            </div>
            {extraMeters.map((row, index) => (
              <div className="meter-form-row meter-extra-row" key={row.key}>
                <TextField label="Service Ref/POD" value={serviceRefDisabled ? "NO" : row.serviceRefPod} disabled={serviceRefDisabled}
                  required={Boolean(selectedMeterUtility?.serviceRefRequired)} onChange={(event) => updateExtraMeter(row.key, { serviceRefPod: event.target.value })} />
                <MeterSelect label="Rate" value={row.rate} options={(meterLookups.data?.rates ?? []).filter((rate) => String(rate.utilityId ?? "") === String(meterForm.utilityId))}
                  onChange={(value) => updateExtraMeter(row.key, { rate: value })} disabled={!meterForm.utilityId} />
                <div className="meter-box-with-add">
                  <TextField label="Meter" value={row.meter} onChange={(event) => updateExtraMeter(row.key, { meter: event.target.value })} />
                  {index === extraMeters.length - 1 && row.meter.trim() ? (
                    <Tooltip title="add another meter"><Button size="small" variant="outlined" className="meter-add-button" aria-label="Add another meter" onClick={addExtraMeter}>+</Button></Tooltip>
                  ) : null}
                </div>
                <Tooltip title="Remove this meter"><IconButton size="small" aria-label="Remove meter row" onClick={() => setExtraMeters((current) => current.filter((item) => item.key !== row.key))}><Trash2 size={16} /></IconButton></Tooltip>
              </div>
            ))}
            <MeterSelect label="Tax Exempt" value={meterForm.taxExempt} options={meterLookups.data?.taxExempts ?? []} onChange={(value) => updateMeterForm("taxExempt", value)} />
            <TextField label="Cycle/Read Day" value={meterForm.cycleReadDay} onChange={(event) => updateMeterForm("cycleReadDay", event.target.value)} />
            <div className="meter-form-row">
              <TextField label="Demand" value={meterForm.demand} onChange={(event) => updateMeterForm("demand", event.target.value)} />
              <TextField label="Ann. Usage-Dth/kWh" value={meterForm.annualUsage} onChange={(event) => updateMeterForm("annualUsage", event.target.value)} />
              <TextField label="Load Profile" value={meterLoadProfile} slotProps={{ htmlInput: { readOnly: true } }} />
            </div>
            <div className="meter-form-row meter-form-row-five">
              <MeterSelect label="iEnergyBill" value={meterForm.iEnergyBillId} options={meterLookups.data?.iEnergyBills ?? []} onChange={(value) => updateMeterForm("iEnergyBillId", value)} />
              <MeterSelect label="EnergyDashboard" value={meterForm.energyDashboardId} options={meterLookups.data?.energyDashboards ?? []} onChange={(value) => updateMeterForm("energyDashboardId", value)} />
              <MeterSelect label="OnSiteGeneration" value={meterForm.onSiteGenerationId} options={meterLookups.data?.onSiteGenerations ?? []} onChange={(value) => updateMeterForm("onSiteGenerationId", value)} />
              <MeterSelect label="Type" value={meterForm.typeId} options={meterLookups.data?.types ?? []} onChange={(value) => updateMeterForm("typeId", value)} />
              <MeterSelect label="Status" value={meterForm.statusId} options={meterLookups.data?.statuses ?? []} onChange={(value) => updateMeterForm("statusId", value)} />
            </div>
            <FormControlLabel control={<Checkbox checked={meterForm.isActive} onChange={(event) => updateMeterForm("isActive", event.target.checked)} />} label="Active" />
            <RichTextEditor label="Notes" value={meterForm.notes} onChange={(value) => updateMeterForm("notes", value)} />
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelMeterModal} disabled={savingMeter}>Cancel</Button>
          <Button variant="contained" onClick={requestSaveMeter} disabled={savingMeter}>
            {savingMeter ? "Saving..." : meterFormMode === "edit" ? "Update Meter" : "Submit"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={isMeterConfirmOpen} onClose={() => setIsMeterConfirmOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Confirm meters</DialogTitle>
        <DialogContent>
          <p>{meterFormMode === "edit" ? "Update the first meter and add" : "Add"} {extraMeters.length + (meterFormMode === "edit" ? 0 : 1)} meter{extraMeters.length + (meterFormMode === "edit" ? 0 : 1) === 1 ? "" : "s"} with these values?</p>
          <table className="meter-confirm-table">
            <thead><tr><th>#</th><th>Meter</th><th>Service Ref/POD</th><th>Rate</th></tr></thead>
            <tbody>
              {[{ key: 0, meter: meterForm.meter, serviceRefPod: meterForm.serviceRefPod, rate: meterForm.rate }, ...extraMeters].map((row, index) => (
                <tr key={row.key}>
                  <td>{index + 1}</td>
                  <td>{row.meter.trim()}</td>
                  <td>{serviceRefDisabled ? "NO" : row.serviceRefPod.trim() || "—"}</td>
                  <td>{(meterLookups.data?.rates ?? []).find((rate) => Number(rate.id) === row.rate)?.name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setIsMeterConfirmOpen(false)}>Back</Button>
          <Button variant="contained" onClick={() => { setIsMeterConfirmOpen(false); void saveMeter(); }}>Confirm</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={meterDuplicates.length > 0} onClose={() => resolveMeterDuplicate(false)} fullWidth maxWidth="sm">
        <DialogTitle>Duplicate {meterDuplicates[0]?.field === "accountNumber" ? "Account Number" : "Service Ref/POD"}</DialogTitle>
        <DialogContent>
          <p>{meterDuplicates[0]?.field === "accountNumber" ? "Account Number" : "Service Ref/POD"} <strong>{meterDuplicates[0]?.value}</strong> already exists in the database. Do you want to continue using this value?</p>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => resolveMeterDuplicate(false)}>Change Value</Button>
          <Button variant="contained" onClick={() => resolveMeterDuplicate(true)}>Continue</Button>
        </DialogActions>
      </Dialog>

      {meterInvoiceUpload ? <MeterInvoiceUploadDialog files={meterInvoiceUpload.files} meterAccountNumber={meterInvoiceUpload.accountNumber}
        onClose={() => setMeterInvoiceUpload(null)} onSaved={() => void queryClient.invalidateQueries({ queryKey: ["viewed-meter-invoices"] })} /> : null}
      <Dialog open={Boolean(viewedMeter)} onClose={() => setViewedMeter(null)} disableEnforceFocus={Boolean(meterInvoiceUpload)} fullWidth maxWidth="xl" aria-labelledby="meter-view-title" slotProps={{ paper: { className: "company-account-dialog" } }}>
        <DialogContent className="company-account-view">
          {viewedMeter ? (
            <>
              <div className="company-account-header">
                <div>
                  <h1 id="meter-view-title"><Activity size={34} />Meter {viewedMeter.meter || viewedMeter.accountNumber || viewedMeter.id}
                    {/* The product type (electric, gas, water, ...) as an icon beside the heading. */}
                    {(() => {
                      const productIcon = meterProductIcon(viewedMeter.product);
                      if (!productIcon) return null;
                      const ProductIcon = productIcon.Icon;
                      return <Tooltip title={viewedMeter.product?.trim() || "Product"} arrow>
                        <span className={`meter-company-product-icon meter-view-heading-product ${productIcon.className}`} aria-label={viewedMeter.product?.trim() || "Product"}>
                          <ProductIcon aria-hidden="true" />
                        </span>
                      </Tooltip>;
                    })()}
                    {/* Account number in small type, unless the heading already shows it or the utility has none. */}
                    {viewedMeter.meter && viewedMeter.accountNumber && viewedMeter.accountNumberSize !== 0
                      ? <span className="meter-view-heading-account">Account # {viewedMeter.accountNumber}</span> : null}
                  </h1>
                  <p>
                    <button type="button" className="grid-link-button" onClick={() => {
                      if (viewedMeter.companyId == null) return;
                      setViewedMeter(null);
                      navigate(`/companies?companyId=${encodeURIComponent(String(viewedMeter.companyId))}`);
                    }} disabled={viewedMeter.companyId == null}>
                      {viewedMeterCompanyLabel || viewedCompany?.companyName || "Company"}
                    </button>
                    <span> &gt; Meter</span>
                    <span className={`status-badge company-header-status ${viewedMeter.isActive ? "active" : "inactive"}`}>{viewedMeter.isActive ? "Active" : "Inactive"}</span>
                  </p>
                </div>
                <div className="meter-view-actions-column">
                <div className="company-account-actions">
                  <Button variant="outlined" startIcon={<ArrowLeftRight size={16} />} onClick={() => openInvoiceCompare({
                    type: invoiceTypeForProduct(viewedMeter.product), accountNumber: viewedMeter.accountNumber, companyId: viewedMeter.companyId, companyName: viewedMeterCompanyLabel
                  })}>Compare Invoices</Button>
                  <Button variant="outlined" startIcon={<Upload size={16} />} disabled={Boolean(meterInvoiceUpload)} onClick={() => meterInvoiceInput.current?.click()}>Upload Invoices</Button>
                  <input ref={meterInvoiceInput} hidden multiple type="file" accept=".pdf,application/pdf" onChange={(event) => {
                    const selected = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    if (!selected.length) return;
                    const rejected = selected.filter((file) => !isPdfFile(file));
                    setMeterInvoiceUploadError(rejected.length ? `Only PDF files can be uploaded. Not uploaded: ${rejected.map((file) => file.name).join(", ")}` : "");
                    const pdfs = selected.filter(isPdfFile);
                    if (user?.role === "member") {
                      if (rejected.length) window.alert(`Only PDF files can be uploaded. Not a PDF: ${rejected.map((file) => file.name).join(", ")}`);
                      if (pdfs.length && viewedMeter.companyId != null) void submitMemberMeterBills(pdfs, Number(viewedMeter.companyId));
                      return;
                    }
                    if (pdfs.length) setMeterInvoiceUpload({ files: pdfs, accountNumber: viewedMeter.accountNumber });
                  }} />
                  {canEditMeters ? <Button variant="outlined" startIcon={<Pencil size={16} />} onClick={() => { const meter = viewedMeter; setViewedMeter(null); editMeter(meter); }}>Edit Meter</Button> : null}
                  <Button onClick={() => setViewedMeter(null)}>Close</Button>
                </div>
                {(() => {
                  const rate = viewedMeter.rate == null || String(viewedMeter.rate).trim() === "" ? "" : lookupName(viewedMeter.rate, meterLookups.data?.rates);
                  const type = viewedMeter.type?.trim() ?? "";
                  return rate || type ? <p className="meter-view-rate">
                    {rate ? <span>Rate: <strong>{rate}</strong></span> : null}
                    {type ? <span>Type: <strong>{type}</strong></span> : null}
                  </p> : null;
                })()}
                </div>
              </div>
              {meterInvoiceUploadNotice ? <Alert severity="success" onClose={() => setMeterInvoiceUploadNotice("")} sx={{ mb: 2 }}>{meterInvoiceUploadNotice}</Alert> : null}
              {meterInvoiceUploadError ? <Alert severity="error" onClose={() => setMeterInvoiceUploadError("")} sx={{ mb: 2 }}>{meterInvoiceUploadError}</Alert> : null}
              <div className={`company-account-layout contract-account-layout${meterTray ? "" : " company-account-layout-collapsed"}`}>
                <div className="company-account-side">
                  <div className="company-account-tray" role="group" aria-label="Meter details">
                    <Tooltip title={`${meterTray ? "Hide" : "Show"} Meter Information, Address, and Notes`}>
                      <IconButton size="small" aria-label={`${meterTray ? "Hide" : "Show"} Meter Information, Address, and Notes`} aria-expanded={meterTray} aria-controls="meter-tray-info meter-tray-service meter-tray-notes" color={meterTray ? "primary" : "default"} onClick={() => setMeterTray((current) => !current)}>
                        {meterTray ? <PanelLeftClose size={20} /> : <Activity size={20} />}
                      </IconButton>
                    </Tooltip>
                  </div>
                  <section id="meter-tray-info" className="account-card" hidden={!meterTray}>
                    <h2><FileText size={16} />Meter Information</h2>
                    <dl className="account-info-list">
                      <dt>Meter</dt><dd>{viewedMeter.meter ?? "-"}</dd>
                      {viewedMeterCompanyInfo.parentName ? (
                        <>
                          <dt>Parent Company</dt>
                          <dd>
                            <button type="button" className="grid-link-button" onClick={() => {
                              if (viewedMeterCompanyInfo.parentId == null) return;
                              setViewedMeter(null);
                              navigate(`/companies?companyId=${encodeURIComponent(viewedMeterCompanyInfo.parentId)}`);
                            }} disabled={viewedMeterCompanyInfo.parentId == null}>
                              {viewedMeterCompanyInfo.parentName}
                            </button>
                          </dd>
                        </>
                      ) : null}
                      <dt>{viewedMeterCompanyInfo.parentName ? "Subcompany" : "Company"}</dt>
                      <dd>
                        <button type="button" className="grid-link-button" onClick={() => {
                          if (viewedMeter.companyId == null) return;
                          setViewedMeter(null);
                          navigate(`/companies?companyId=${encodeURIComponent(String(viewedMeter.companyId))}`);
                        }} disabled={viewedMeter.companyId == null}>
                          {viewedMeterCompanyInfo.name || viewedCompany?.companyName || "-"}
                        </button>
                      </dd>
                      <dt>Account Name</dt><dd>{viewedMeter.utilityAccountName || "-"}</dd>
                      <dt>Account Number</dt><dd>{viewedMeter.accountNumberSize === 0 ? "NO" : viewedMeter.accountNumber ?? "-"}</dd>
                      <dt>Service Ref/POD</dt><dd>{viewedMeter.serviceRefSize === 0 ? "NO" : viewedMeter.serviceRefPod ?? "-"}</dd>
                      <dt>Name Key</dt><dd>{viewedMeter.nameKey ?? "-"}</dd>
                    </dl>
                  </section>
                  <section id="meter-tray-service" className="account-card" hidden={!meterTray}>
                    <h2><Activity size={16} />Address</h2>
                    <dl className="account-info-list">
                      <dt>Address</dt><dd>{viewedMeter.serviceAddress ?? "-"}</dd>
                      <dt>City / State / Zip</dt><dd>{[viewedMeter.city, viewedMeter.state, viewedMeter.zip].filter(Boolean).join(", ") || "-"}</dd>
                    </dl>
                  </section>
                  <section id="meter-tray-notes" className="account-card notes-card" hidden={!meterTray}>
                    <h2><FileText size={16} />Notes</h2>
                    {viewedMeter.notes?.replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, "").trim() ? <div className="contract-view-notes" dangerouslySetInnerHTML={{ __html: viewedMeter.notes }} /> : <p className="muted">No notes entered for this meter.</p>}
                  </section>
                </div>
                <div className="company-account-main">
                  <div className="meter-overview">
                    <dl className="contract-view-summary meter-overview-summary">
                      <div><dt>Utility</dt><dd>{viewedMeter.utility ?? "-"}</dd></div>
                      <div><dt>Product</dt><dd>{viewedMeter.product ?? "-"}</dd></div>
                      <div><dt>Annual Usage</dt><dd>{viewedMeter.annualUsage ?? "-"}</dd></div>
                      <div><dt>Related Contracts</dt><dd>{viewedMeterContracts.isLoading ? "…" : viewedMeterContracts.isError ? "-" : viewedMeterContracts.data?.total ?? 0}</dd></div>
                      <div><dt>Invoices</dt><dd>{viewedMeterInvoices.isLoading ? "…" : viewedMeterInvoices.isError ? "-" : viewedMeterInvoices.data?.total ?? 0}</dd></div>
                    </dl>
                    {meterCostPoints.length || meterUsagePoints.length ? (
                      <div className="meter-overview-chart">
                        {meterCostPoints.length ? <InvoiceCostLineChart key={`cost-line-${viewedMeter.id}`} points={meterCostPoints} /> : null}
                        {meterUsagePoints.length ? <UsageBarChart key={`usage-bar-${viewedMeter.id}`} points={meterUsagePoints} /> : null}
                      </div>
                    ) : null}
                  </div>
                  <section className="account-data-panel">
                    <div className="account-data-title">
                      <h2>Related Invoice List</h2>
                      <Button size="small" variant="outlined" startIcon={<FileText size={16} />} onClick={() => setIsMeterContractsOpen(true)}>
                        Related Contracts ({viewedMeterContracts.isLoading ? "…" : viewedMeterContracts.isError ? "-" : viewedMeterContracts.data?.total ?? 0})
                      </Button>
                    </div>
                    <p className="contract-view-caption">
                      {meterInvoiceTableLabel ? `${meterInvoiceTableLabel} utility invoices for meter ${viewedMeter.meter ?? ""}` : "Utility invoices for this meter"}
                      {(viewedMeterInvoices.data?.data.length ?? 0) > MAX_METER_INVOICE_ROWS ? ` · showing latest ${MAX_METER_INVOICE_ROWS} of ${viewedMeterInvoices.data?.data.length}` : ""}
                    </p>
                    {viewedMeterInvoices.isLoading ? <p className="contract-view-message muted" role="status">Loading related invoices...</p> : viewedMeterInvoices.isError ? (
                      <Alert severity="error" className="contract-view-message" action={<Button color="inherit" size="small" onClick={() => void viewedMeterInvoices.refetch()}>Retry</Button>}>Unable to load related invoices.</Alert>
                    ) : viewedMeterInvoices.data?.data.length ? (
                      <div className="contract-grid-wrap" style={{ height: meterInvoiceGridHeight(viewedMeterInvoiceRows.length) }}><IntiliGrid key={`invoices-${viewedMeter.id}`} initialPageSize={50} exportFileName="meter-invoices" columns={meterInvoiceColumns} rows={viewedMeterInvoiceRows} onRowClick={setViewedInvoice} /></div>
                    ) : (
                      <div className="contract-view-empty">
                        <FileText size={28} aria-hidden="true" />
                        <strong>No invoices</strong>
                        <p>{!viewedMeterInvoices.data?.table
                          ? `Product "${viewedMeter.product ?? "-"}" has no invoice table (Power, Gas or Water).`
                          : !viewedMeter.meter?.trim()
                            ? "This meter has no meter number, so no invoices can be matched."
                            : `No ${meterInvoiceTableLabel} invoices found for this meter number.`}</p>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={isMeterContractsOpen && Boolean(viewedMeter)} onClose={() => setIsMeterContractsOpen(false)} fullWidth maxWidth="lg" aria-labelledby="meter-contracts-title">
        <DialogTitle id="meter-contracts-title">Related Contracts{viewedMeter ? ` · Meter ${viewedMeter.meter || viewedMeter.accountNumber || viewedMeter.id}` : ""}</DialogTitle>
        <DialogContent>
          <p className="contract-view-caption">Contracts linked to this meter</p>
          {viewedMeterContracts.isLoading ? <p className="contract-view-message muted" role="status">Loading related contracts...</p> : viewedMeterContracts.isError ? (
            <Alert severity="error" className="contract-view-message" action={<Button color="inherit" size="small" onClick={() => void viewedMeterContracts.refetch()}>Retry</Button>}>Unable to load related contracts.</Alert>
          ) : viewedMeterContracts.data?.data.length ? (
            <div className="contract-grid-wrap"><IntiliGrid key={`meter-contracts-${viewedMeter?.id}`} exportFileName="meter-contracts" columns={contractColumns} rows={viewedMeterContracts.data.data} onRowClick={viewContract} /></div>
          ) : <div className="contract-view-empty"><FileText size={28} aria-hidden="true" /><strong>No linked contracts</strong><p>Contracts assigned to this meter will appear here.</p></div>}
        </DialogContent>
        <DialogActions><Button onClick={() => setIsMeterContractsOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      {viewedInvoice && viewedMeter ? (
        <InvoiceViewDialog
          invoice={viewedInvoice}
          invoices={viewedMeterInvoices.data?.data ?? []}
          meterLabel={viewedMeter.meter || viewedMeter.accountNumber || String(viewedMeter.id)}
          tableLabel={meterInvoiceTableLabel}
          companyId={viewedMeter.companyId}
          companyName={viewedMeter.companyName}
          productFolder={utilityBillsFolderForProduct(viewedMeterInvoices.data?.product ?? viewedMeter.product)}
          onClose={() => setViewedInvoice(null)}
        />
      ) : null}

      {isDashboardView && user?.role !== "member" ? (
      <div className="content-grid">
        <section className="panel">
          <h2>Pipeline by stage</h2>
          {pipeline.isLoading ? <p>Loading pipeline...</p> : null}
          {pipeline.isError ? <p className="muted">Connect the API and seed data to load live reporting.</p> : null}
          {pipeline.data?.data?.map((item: { stage: string; _count: { id: number }; _sum: { amount: string } }) => (
            <div className="report-row" key={item.stage}>
              <span>{item.stage}</span>
              <strong>{item._count.id} deals</strong>
            </div>
          ))}
        </section>
        <section className="panel">
          <h2>Recent activity</h2>
          <p className="muted">Audit log events will appear here as CRM actions are recorded.</p>
        </section>
      </div>
      ) : null}
    </section>
  );
}

function CompanyListWindow({ title, listName, onClose, children }: { title: string; listName: "Meter" | "Contract" | "Member"; onClose: () => void; children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [blocked, setBlocked] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  function openWindow() {
    const popup = window.open("", "", `popup=yes,width=${window.screen.availWidth},height=${window.screen.availHeight},left=0,top=0`);
    if (!popup) {
      setBlocked(true);
      return;
    }
    popupRef.current = popup;
    popup.document.title = title;
    const root = popup.document.createElement("div");
    root.className = "company-meter-window";
    popup.document.body.appendChild(root);
    setTarget(root);
    setBlocked(false);
    popup.focus();
  }

  useEffect(() => {
    openWindow();
    return () => { popupRef.current?.close(); };
  }, []);

  useEffect(() => {
    if (!target) return;
    const popup = target.ownerDocument.defaultView;
    if (!popup) return;
    // Mirror both stylesheet links and runtime styles (including MUI styles).
    const copiedStyles: Node[] = [];
    const syncStyles = () => {
      copiedStyles.splice(0).forEach((node) => node.parentNode?.removeChild(node));
      document.head.querySelectorAll("style, link[rel='stylesheet']").forEach((source) => {
        const copy = source.cloneNode(true) as HTMLElement;
        if (source instanceof HTMLStyleElement && source.sheet) {
          try { copy.textContent = Array.from(source.sheet.cssRules).map((rule) => rule.cssText).join("\n"); } catch { /* Keep the original style text. */ }
        }
        popup.document.head.appendChild(copy);
        copiedStyles.push(copy);
      });
    };
    syncStyles();
    const observer = new MutationObserver(syncStyles);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true });
    const timer = window.setInterval(() => {
      if (popup.closed) closeRef.current();
    }, 500);
    const closePopup = () => popup.close();
    window.addEventListener("pagehide", closePopup);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("pagehide", closePopup);
      copiedStyles.forEach((node) => node.parentNode?.removeChild(node));
    };
  }, [target]);

  return <>
    {target ? createPortal(
      <div className="company-meter-window-layout" onClickCapture={(event) => {
        // List actions open the existing edit/view dialogs in the company window.
        if ((event.target as HTMLElement).closest(".grid-action-buttons, .member-row-actions, .member-title-actions button")) window.focus();
      }}>{children}</div>, target) : null}
    <Dialog open={blocked} onClose={onClose}>
      <DialogTitle>Open {listName} List</DialogTitle>
      <DialogContent>The browser blocked the {listName.toLowerCase()} window. Click below to open it.</DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" onClick={openWindow}>Open {listName} Window</Button>
      </DialogActions>
    </Dialog>
  </>;
}

interface ContractListPanelProps {
  onRowClick: (contract: ContractRow) => void;
  columns: GridColumn<ContractRow>[];
  contracts: ContractRow[];
  isLoading: boolean;
  isError: boolean;
  error: string;
  availabilityNotice?: string;
  onAdd: () => void;
  onExpand?: () => void;
}

export function CompanyDocumentsPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedFileId = searchParams.get("fileId") ?? "";
  const selectedFileName = searchParams.get("fileName") ?? "";
  // Optional folder path ("UtilityBills/Power") to look in before searching every folder.
  const selectedFolderPath = searchParams.get("folder") ?? "";
  const [showDocuments, setShowDocuments] = useState(!selectedFileId && !selectedFileName);
  useEffect(() => {
    setShowDocuments(!selectedFileId && !selectedFileName);
  }, [selectedFileId, selectedFileName]);
  const [pdfUrl, setPdfUrl] = useState("");
  const companyDocuments = useQuery({
    queryKey: ["company-documents", companyId],
    queryFn: async () => (await api.get(`/reports/tbl-companies/${companyId}/documents`)).data as CompanyDocumentsResponse,
    enabled: Boolean(companyId),
    retry: false
  });
  const selectedFile = useQuery({
    queryKey: ["sharepoint-file-content", selectedFileId],
    queryFn: async () => (await api.get(`/reports/sharepoint-files/${encodeURIComponent(selectedFileId)}/content`, { responseType: "blob" })).data as Blob,
    enabled: Boolean(selectedFileId),
    retry: false
  });

  useEffect(() => {
    if (selectedFileId || !selectedFileName || !companyDocuments.data?.tree.length) return;
    const folder = selectedFolderPath ? findFolderByPath(companyDocuments.data.tree, selectedFolderPath) : null;
    const matchingFile = (folder?.children && findDocumentByName(folder.children, selectedFileName))
      ?? findDocumentByName(companyDocuments.data.tree, selectedFileName);
    if (matchingFile) setSearchParams({ fileId: matchingFile.id, fileName: matchingFile.name }, { replace: true });
  }, [companyDocuments.data, selectedFileId, selectedFileName, selectedFolderPath, setSearchParams]);

  useEffect(() => {
    if (!selectedFile.data) {
      setPdfUrl("");
      return;
    }

    const objectUrl = URL.createObjectURL(selectedFile.data);
    setPdfUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [selectedFile.data]);

  // An opened document always starts at the top of the page.
  useEffect(() => {
    if (selectedFileId) window.scrollTo({ top: 0 });
  }, [selectedFileId]);

  function selectFile(node: DocumentNode) {
    setShowDocuments(false);
    setSearchParams({ fileId: node.id, fileName: node.name });
  }

  const visibleDocumentTree = companyDocuments.data?.tree ?? [];

  return (
    <section className="page document-viewer-page">
      <header className="document-company-heading">
        {companyDocuments.data?.company ? (
          <h1>
            <Link to={`/companies?companyId=${encodeURIComponent(String(companyDocuments.data.company.id))}`}>
              <Building2 size={28} aria-hidden="true" />
              {companyDocuments.data.company.companyName || "Company"}
            </Link>
          </h1>
        ) : null}
      </header>
      <div className={`document-viewer-shell${showDocuments ? "" : " documents-hidden"}`}>
        <div className="company-account-side">
          <div className="company-account-tray" role="group" aria-label="Company documents">
            <Tooltip title={`${showDocuments ? "Hide" : "Show"} Documents`}>
              <IconButton
                size="small"
                aria-label={`${showDocuments ? "Hide" : "Show"} Documents`}
                aria-expanded={showDocuments}
                aria-controls="document-folder-section"
                color={showDocuments ? "primary" : "default"}
                onClick={() => setShowDocuments((current) => !current)}
              >
                {showDocuments ? <PanelLeftClose size={20} /> : <Folder size={20} />}
              </IconButton>
            </Tooltip>
          </div>
        <aside id="document-folder-section" className="document-viewer-tree" hidden={!showDocuments}>
          <div className="document-viewer-title">
            <h2>Documents</h2>
            <Tooltip title={selectedFileName.length > 20 ? selectedFileName : ""} followCursor>
              <span>{shortenFileName(selectedFileName) || "Select a PDF"}</span>
            </Tooltip>
          </div>
          {companyDocuments.isLoading ? <p className="muted">Loading documents...</p> : null}
          {companyDocuments.isError ? <p className="error">Unable to load documents.</p> : null}
          {companyDocuments.data?.skipped ? <p className="muted">SharePoint is not configured.</p> : null}
          {!companyDocuments.isLoading && !companyDocuments.isError && !companyDocuments.data?.skipped ? (
            <DocumentTree nodes={visibleDocumentTree} onFileClick={selectFile} selectedFileId={selectedFileId} />
          ) : null}
        </aside>
        </div>
        <main className="document-pdf-panel">
          {selectedFileName ? (
            <div className="focused-document-header">
              <Button size="small" startIcon={<Folder size={16} />} onClick={() => { setSearchParams({}); setShowDocuments(true); }}>Back to Documents</Button>
              <strong title={selectedFileName}>{selectedFileName}</strong>
            </div>
          ) : null}
          {selectedFile.isLoading ? <p className="muted document-viewer-message">Loading PDF...</p> : null}
          {selectedFile.isError ? <p className="error document-viewer-message">Unable to load PDF.</p> : null}
          {pdfUrl ? (
            <iframe title={selectedFileName || "PDF viewer"} src={pdfUrl} />
          ) : !selectedFile.isLoading && !selectedFile.isError ? (
            <div className="document-empty-viewer">
              <FileText size={40} />
              <p>Select a PDF from the document tree.</p>
            </div>
          ) : null}
        </main>
      </div>
    </section>
  );
}

function CompanyDocumentsPreview({ nodes, companyId }: { nodes: DocumentNode[]; companyId: string | number }) {
  const navigate = useNavigate();
  const previewTree = limitDocumentTree(nodes, 2);

  function openDocumentViewer() {
    navigate(`/companies/${encodeURIComponent(String(companyId))}/documents`);
  }

  if (!previewTree.length) return <p className="muted">No documents found.</p>;

  return (
    <div className="company-documents-preview">
      <DocumentTree nodes={previewTree} companyId={companyId} expandAll />
      <Button className="company-documents-more" size="small" onClick={() => openDocumentViewer()}>
        More
      </Button>
    </div>
  );
}

function limitDocumentTree(nodes: DocumentNode[], maximumFiles: number): DocumentNode[] {
  let remainingFiles = maximumFiles;

  function visit(items: DocumentNode[]): DocumentNode[] {
    const result: DocumentNode[] = [];
    for (const node of items) {
      if (remainingFiles <= 0) break;
      if (node.type === "file") {
        result.push(node);
        remainingFiles -= 1;
        continue;
      }

      const children = visit(node.children ?? []);
      if (children.length) result.push({ ...node, children });
    }
    return result;
  }

  return visit(nodes);
}

function DocumentTree({
  nodes,
  level = 0,
  companyId,
  onFileClick,
  selectedFileId,
  expandAll = false
}: {
  nodes: DocumentNode[];
  level?: number;
  companyId?: string | number;
  onFileClick?: (node: DocumentNode) => void;
  selectedFileId?: string;
  expandAll?: boolean;
}) {
  if (!nodes.length) return <p className="muted">No documents found.</p>;

  return (
    <ul className="document-tree">
      {nodes.map((node) => (
        <DocumentTreeNode key={node.id} node={node} level={level} companyId={companyId} onFileClick={onFileClick} selectedFileId={selectedFileId} expandAll={expandAll} />
      ))}
    </ul>
  );
}

function DocumentTreeNode({
  node,
  level,
  companyId,
  onFileClick,
  selectedFileId,
  expandAll
}: {
  node: DocumentNode;
  level: number;
  companyId?: string | number;
  onFileClick?: (node: DocumentNode) => void;
  selectedFileId?: string;
  expandAll: boolean;
}) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(expandAll || level === 0);
  const isFolder = node.type === "folder";
  const fileExtension = node.name.includes(".") ? node.name.split(".").pop()?.toLowerCase() ?? "" : "";
  const displayedFileName = shortenFileName(node.name);
  const openFile = () => {
    if (onFileClick) {
      onFileClick(node);
      return;
    }

    if (companyId) {
      navigate(`/companies/${companyId}/documents?fileId=${encodeURIComponent(node.id)}&fileName=${encodeURIComponent(node.name)}`);
    }
  };
  const isSelected = Boolean(selectedFileId && selectedFileId === node.id);

  return (
    <li>
      <div className={`document-node ${isFolder ? "folder" : "file"}`}>
        {isFolder ? (
          <button
            type="button"
            className="document-folder-button"
            onClick={() => setIsOpen((current) => !current)}
            aria-expanded={isOpen}
          >
            {isOpen ? <FolderOpen size={15} /> : <Folder size={15} />}
            <span>{node.name}</span>
          </button>
        ) : (
          <Tooltip title={node.name.length > 20 ? node.name : ""} followCursor>
            <button type="button" className={`document-file-button ${isSelected ? "selected" : ""} ${fileExtension ? `file-${fileExtension}` : ""}`} onClick={openFile}>
              <FileText size={14} />
              <span>{displayedFileName}</span>
            </button>
          </Tooltip>
        )}
      </div>
      {isFolder && isOpen && node.children?.length ? (
        <DocumentTree nodes={node.children} level={level + 1} companyId={companyId} onFileClick={onFileClick} selectedFileId={selectedFileId} expandAll={expandAll} />
      ) : null}
    </li>
  );
}

function ContractListPanel({ columns, contracts, isLoading, isError, error, availabilityNotice, onAdd, onExpand, onRowClick }: ContractListPanelProps) {
  return (
    <section className="account-data-panel">
      <div className="account-data-title">
        <h2>Contract List</h2>
        <div className="account-data-actions">
          {onExpand && contracts.length > 0 ? (
            <Button size="small" variant="outlined" onClick={onExpand}>Open Contract List</Button>
          ) : null}
          {/*  <IconButton size="small" aria-label="Search contracts">
            <Search size={17} />
          </IconButton> */}
          <Tooltip title="Add new contract">
            <span>
              <Button size="small" variant="contained" onClick={onAdd} startIcon={<Plus size={16} />}>Add New Contract</Button>
            </span>
          </Tooltip>
          {/*  <IconButton size="small" aria-label="Choose contract columns">
            <Columns3 size={17} />
          </IconButton>
          <span>Columns</span> */}
        </div>
      </div>
      {availabilityNotice ? <Alert severity="error" className="contract-panel-message">{availabilityNotice}</Alert> : null}
      {error ? <p className="error contract-panel-message">{error}</p> : null}
      {isError ? <p className="error contract-panel-message">Unable to load contracts.</p> : null}
      {isLoading ? <p className="muted contract-panel-message">Loading contracts...</p> : null}
      <div className="contract-grid-wrap">

        <IntiliGrid checkboxSelection exportFileName="contracts" columns={columns} rows={contracts} onRowClick={onRowClick} />

      </div>
    </section>
  );
}

type SubcompanyRow = TblCompanyRow & { level: number };

const subcompanyColumns: GridColumn<SubcompanyRow>[] = [
  {
    field: "companyStatus",
    headerName: "Status",
    minWidth: 110,
    renderCell: ({ row }) => {
      const status = effectiveCompanyStatus(row);
      return <span className="status-badge" style={companyStatusColor(status)}>{status}</span>;
    }
  },
  {
    field: "companyName",
    headerName: "Subcompany",
    minWidth: 240,
    flex: 1,
    // Deeper levels are indented under their own parent.
    renderCell: ({ row }) => <span style={{ paddingLeft: (row.level - 1) * 16 }}>{row.level > 1 ? "↳ " : ""}{row.companyName ?? "-"}</span>
  },
  { field: "customerId", headerName: "Customer ID", width: 140 },
  { field: "parentCompanyName", headerName: "Parent Company", minWidth: 200 },
  { field: "city", headerName: "City", width: 140 },
  { field: "state", headerName: "State", width: 100 },
  { field: "phoneNumber", headerName: "Phone", width: 150 }
];
// No default sort, so each subcompany stays listed under its parent.
const subcompanyTreeOrder: GridSortModel<SubcompanyRow> = [];

function SubcompanyListPanel({ subcompanies, isLoading, isError, onRowClick }: {
  subcompanies: SubcompanyRow[];
  isLoading: boolean;
  isError: boolean;
  onRowClick: (company: TblCompanyRow) => void;
}) {
  return (
    <section className="account-data-panel" aria-label="Subcompany List">
      <div className="account-data-title">
        <h2>Subcompany List ({subcompanies.length})</h2>
      </div>
      {isError ? <p className="error contract-panel-message">Unable to load subcompanies.</p> : null}
      {isLoading ? <p className="muted contract-panel-message">Loading subcompanies...</p> : null}
      {!isLoading && !isError && !subcompanies.length ? <p className="muted contract-panel-message">This company has no subcompanies.</p> : (
        <div className="contract-grid-wrap">
          <IntiliGrid exportFileName="subcompanies" columns={subcompanyColumns} rows={subcompanies} onRowClick={onRowClick} initialSortModel={subcompanyTreeOrder} />
        </div>
      )}
    </section>
  );
}

interface MeterListPanelProps {
  onRowClick: (meter: MeterRow) => void;
  columns: GridColumn<MeterRow>[];
  meters: MeterRow[];
  isLoading: boolean;
  isError: boolean;
  error: string;
  onAdd: () => void;
  onAddMore: () => void;
  onExpand?: () => void;
}

/** Folder at a "/"-separated path such as "UtilityBills/Power"; names compare without case or spaces. */
function findFolderByPath(nodes: DocumentNode[], path: string): DocumentNode | null {
  const normalize = (name: string) => name.replace(/\s+/g, "").toLowerCase();
  let current: DocumentNode | null = null;
  let level = nodes;
  for (const part of path.split("/").map(normalize).filter(Boolean)) {
    current = level.find((node) => node.type === "folder" && normalize(node.name) === part) ?? null;
    if (!current) return null;
    level = current.children ?? [];
  }
  return current;
}

/** UtilityBills subfolder that holds a product's bills (Electric → Power, Natural Gas → Gas). */
function utilityBillsFolderForProduct(product: string | null | undefined) {
  const name = (product ?? "").toLowerCase();
  if (/solar/.test(name)) return "Solar";
  if (/power|electric/.test(name)) return "Power";
  if (/gas/.test(name)) return "Gas";
  if (/sewer/.test(name)) return "Sewer";
  if (/water/.test(name)) return "Water";
  return "";
}

function findDocumentByName(nodes: DocumentNode[], fileName: string): DocumentNode | null {
  const normalizedName = fileName.trim().toLowerCase();
  for (const node of nodes) {
    if (node.type === "file" && node.name.trim().toLowerCase() === normalizedName) return node;
    const match = node.children ? findDocumentByName(node.children, fileName) : null;
    if (match) return match;
  }
  return null;
}

function MeterListPanel({ columns, meters, isLoading, isError, error, onAdd, onAddMore, onExpand, onRowClick }: MeterListPanelProps) {
  return (
    <section className="account-data-panel">
      <div className="account-data-title">
        <h2>Meter List</h2>
        <div className="account-data-actions">
          {onExpand && meters.length > 0 ? (
            <Button size="small" variant="outlined" onClick={onExpand}>Open Meter List</Button>
          ) : null}
          {/*  <IconButton size="small" aria-label="Search meters">
            <Search size={17} />
          </IconButton> */}
          <Tooltip title="Add new meter">
            <span>
              <Button size="small" variant="contained" onClick={onAdd} startIcon={<Plus size={16} />}>Add New Meter</Button>
            </span>
          </Tooltip>
          <Tooltip title="Add multiple meters to this company">
            <span>
              <Button size="small" variant="outlined" onClick={onAddMore} startIcon={<Upload size={16} />}>Add More Meters</Button>
            </span>
          </Tooltip>
          {/* <IconButton size="small" aria-label="Choose meter columns">
            <Columns3 size={17} />
          </IconButton>
          <span>Columns</span> */}
        </div>
      </div>
      {error ? <p className="error contract-panel-message">{error}</p> : null}
      {isError ? <p className="error contract-panel-message">Unable to load meters.</p> : null}
      {isLoading ? <p className="muted contract-panel-message">Loading meters...</p> : null}
      <div className="contract-grid-wrap">
        <IntiliGrid checkboxSelection exportFileName="meters" columns={columns} rows={meters} onRowClick={onRowClick} />
      </div>
    </section>
  );
}

interface MeterSelectProps {
  label: string;
  value: number;
  options: LookupOption[];
  onChange: (value: number) => void;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
}

function MeterSelect({ label, value, options, onChange, disabled = false, placeholder, required = false }: MeterSelectProps) {
  return (
    <TextField select required={required} label={label} value={value} onChange={(event) => onChange(Number(event.target.value))} disabled={disabled}>
      <MenuItem value={0}>{placeholder ?? `Select ${label}`}</MenuItem>
      {options.map((option) => <MenuItem key={option.id} value={Number(option.id)}>{option.name}</MenuItem>)}
    </TextField>
  );
}

type ContractStatusName = "Active" | "Inactive" | "Drop Requested";
const CONTRACT_STATUS_OPTIONS: ContractStatusName[] = ["Active", "Inactive", "Drop Requested"];

function contractStatusOf(contract: Pick<ContractRow, "status" | "isActive" | "dropRequested">): ContractStatusName {
  if (contract.status) return contract.status;
  if (contract.isActive === false) return "Inactive";
  return contract.dropRequested ? "Drop Requested" : "Active";
}

function contractStatusClass(status: ContractStatusName) {
  return status === "Active" ? "active" : status === "Inactive" ? "inactive" : "drop-requested";
}

interface ContractForm {
  status: ContractStatusName;
  companyId: number;
  brokerId: number;
  supplierId: number;
  swingId: number;
  passThroughId: number;
  billTypeId: number;
  productId: number;
  meterIds: number[];
  rate: string;
  fee: string;
  startDate: string;
  endDate: string;
  cFile: string;
  contractFile: ContractFilePayload | null;
  notes: string;
  isActive: boolean;
}

interface ContractFilePayload {
  name: string;
  contentType: string;
  contentBase64: string;
}

function emptyContractForm(): ContractForm {
  return {
    companyId: 0,
    brokerId: 0,
    supplierId: 0,
    swingId: 0,
    passThroughId: 0,
    billTypeId: 0,
    productId: 0,
    meterIds: [],
    rate: "",
    fee: "",
    startDate: "",
    endDate: "",
    cFile: "",
    contractFile: null,
    notes: "",
    status: "Active",
    isActive: true
  };
}

function contractToForm(contract: ContractRow): ContractForm {
  return {
    companyId: Number(contract.companyId ?? 0),
    brokerId: Number(contract.brokerId ?? 0),
    supplierId: Number(contract.supplierId ?? 0),
    swingId: Number(contract.swingId ?? 0),
    passThroughId: Number(contract.passThroughId ?? 0),
    billTypeId: Number(contract.billTypeId ?? 0),
    productId: 0,
    meterIds: [],
    rate: contract.rate === null || contract.rate === undefined ? "" : String(contract.rate),
    fee: contract.fee === null || contract.fee === undefined ? "" : String(contract.fee),
    startDate: dateInputValue(contract.startDate),
    endDate: dateInputValue(contract.endDate),
    cFile: contract.cFile ?? "",
    contractFile: null,
    notes: contract.notes ?? "",
    status: contractStatusOf(contract),
    isActive: Boolean(contract.isActive)
  };
}

/** Bill details ExtractPDF passes to Add New Meter; names are resolved to lookup ids here. */
type ExtractedMeterPrefill = Partial<Omit<MeterForm, "productId">> & { productName?: string };

interface ExtraMeter { key: number; serviceRefPod: string; rate: number; meter: string }

interface MeterForm {
  companyId: number;
  utilityAccountName: string;
  accountNumber: string;
  serviceRefPod: string;
  nameKey: string;
  meter: string;
  serviceAddress: string;
  city: string;
  state: string;
  zip: string;
  taxExempt: number;
  cycleReadDay: string;
  rate: number;
  demand: string;
  annualUsage: string;
  loadProfile: string;
  iEnergyBillId: number;
  energyDashboardId: number;
  onSiteGenerationId: number;
  typeId: number;
  productId: number;
  utilityId: number;
  statusId: number;
  notes: string;
  isActive: boolean;
}

function emptyMeterForm(): MeterForm {
  return {
    companyId: 0,
    utilityAccountName: "",
    accountNumber: "",
    serviceRefPod: "",
    nameKey: "",
    meter: "",
    serviceAddress: "",
    city: "",
    state: "",
    zip: "",
    taxExempt: 0,
    cycleReadDay: "",
    rate: 0,
    demand: "",
    annualUsage: "",
    loadProfile: "",
    iEnergyBillId: 0,
    energyDashboardId: 0,
    onSiteGenerationId: 0,
    typeId: 0,
    productId: 0,
    utilityId: 0,
    statusId: 0,
    notes: "",
    isActive: true
  };
}

function meterToForm(meter: MeterRow): MeterForm {
  return {
    companyId: Number(meter.companyId ?? 0),
    utilityAccountName: meter.utilityAccountName ?? "",
    accountNumber: meter.accountNumber ?? "",
    serviceRefPod: meter.serviceRefPod ?? "",
    nameKey: meter.nameKey ?? "",
    meter: meter.meter ?? "",
    serviceAddress: meter.serviceAddress ?? "",
    city: meter.city ?? "",
    state: meter.state ?? "",
    zip: meter.zip ?? "",
    taxExempt: Number(meter.taxExempt ?? 0),
    cycleReadDay: meter.cycleReadDay ?? "",
    rate: Number(meter.rate ?? 0),
    demand: meter.demand ?? "",
    annualUsage: meter.annualUsage ?? "",
    loadProfile: meter.loadProfile ?? "",
    iEnergyBillId: Number(meter.iEnergyBill ?? 0),
    energyDashboardId: Number(meter.energyDashboard ?? 0),
    onSiteGenerationId: Number(meter.onSiteGeneration ?? 0),
    typeId: Number(meter.typeId ?? 0),
    productId: Number(meter.productId ?? 0),
    utilityId: Number(meter.utilityId ?? 0),
    statusId: Number(meter.statusId ?? 0),
    notes: meter.notes ?? "",
    isActive: Boolean(meter.isActive)
  };
}

function dateInputValue(value: unknown) {
  if (!value) return "";
  return new Date(String(value)).toISOString().slice(0, 10);
}

function calculateContractMonths(startValue: string, endValue: string) {
  if (!startValue || !endValue) return null;
  const start = new Date(`${startValue}T00:00:00`);
  const end = new Date(`${endValue}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return null;
  return (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
}

function calculateContractRowMonths(startValue: string | null | undefined, endValue: string | null | undefined) {
  if (!startValue || !endValue) return null;
  const start = new Date(startValue);
  const end = new Date(endValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return null;
  return (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
}

function isContractEndingSoon(contract: ContractRow, currentDate = new Date()) {
  if (contract.isActive === false || !contract.endDate) return false;
  const endDate = new Date(contract.endDate);
  if (Number.isNaN(endDate.getTime())) return false;
  const today = new Date(currentDate);
  today.setHours(0, 0, 0, 0);
  const thirdMonthEnd = new Date(currentDate.getFullYear(), currentDate.getMonth() + 3, 1);
  return endDate >= today && endDate < thirdMonthEnd;
}

function isContractEnded(contract: ContractRow, currentDate = new Date()) {
  if (!contract.endDate) return false;
  const endDate = new Date(contract.endDate);
  if (Number.isNaN(endDate.getTime())) return false;
  const today = new Date(currentDate);
  today.setHours(0, 0, 0, 0);
  return endDate < today;
}

function MeterTrendChart({ meters }: { meters: MeterRow[] }) {
  const points = meters.flatMap((meter) => {
    const timestamp = meter.createdAt ? Date.parse(meter.createdAt) : Number.NaN;
    const demand = Number(String(meter.demand ?? "").replace(/,/g, ""));
    if (!Number.isFinite(timestamp) || !Number.isFinite(demand)) return [];
    return [{
      company: meter.companyName?.trim() || "Company not set",
      date: new Date(timestamp).toISOString().slice(0, 10),
      demand
    }];
  });
  if (!points.length) return <p className="muted meter-trend-empty">No dated meter demand data is available.</p>;

  const demandByCompany = new Map<string, number>();
  for (const point of points) demandByCompany.set(point.company, (demandByCompany.get(point.company) ?? 0) + point.demand);
  const companies = Array.from(demandByCompany.entries()).sort((left, right) => right[1] - left[1]);
  const totalDemand = companies.reduce((total, [, demand]) => total + demand, 0);
  if (totalDemand <= 0) return <p className="muted meter-trend-empty">No positive meter demand data is available.</p>;
  const dates = points.map((point) => point.date).sort();
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  const palette = ["#0f5da8", "#0ab39c", "#f06548", "#405189", "#f7b84b", "#8b5cf6", "#ec4899", "#0891b2"];
  const centerX = 130;
  const centerY = 98;
  const radius = 78;
  let cumulativeDemand = 0;
  const pointAtAngle = (angle: number) => {
    const radians = angle * Math.PI / 180;
    return { x: centerX + radius * Math.cos(radians), y: centerY + radius * Math.sin(radians) };
  };

  return (
    <div className="meter-trend-chart-wrap meter-pie-chart-wrap">
      <svg className="meter-trend-chart meter-pie-chart" viewBox="0 0 260 196" role="img" aria-label="Pie chart of meter demand by company">
        {companies.map(([company, demand], companyIndex) => {
          const startAngle = cumulativeDemand / totalDemand * 360 - 90;
          cumulativeDemand += demand;
          const endAngle = cumulativeDemand / totalDemand * 360 - 90;
          const start = pointAtAngle(startAngle);
          const end = pointAtAngle(endAngle >= startAngle + 360 ? endAngle - 0.001 : endAngle);
          const largeArc = endAngle - startAngle > 180 ? 1 : 0;
          const color = palette[companyIndex % palette.length];
          return (
            <path
              key={company}
              className="meter-pie-slice"
              style={{ animationDelay: `${companyIndex * 80}ms` }}
              d={`M ${centerX} ${centerY} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`}
              fill={color}
            >
              <title>{`${company} — Demand: ${demand.toLocaleString()} (${(demand / totalDemand * 100).toFixed(1)}%) — ${formatDate(firstDate)} to ${formatDate(lastDate)}`}</title>
            </path>
          );
        })}
        <circle cx={centerX} cy={centerY} r="2.5" fill="#fff" />
      </svg>
      <div className="meter-pie-date-range">Total demand: {totalDemand.toLocaleString()} · {formatDate(firstDate)} – {formatDate(lastDate)}</div>
    </div>
  );
}

function calculateMeterLoadProfile(demandValue: string, annualUsageValue: string) {
  const demandText = demandValue.trim().replace(/,/g, "");
  const annualUsageText = annualUsageValue.trim().replace(/,/g, "");
  if (!demandText && !annualUsageText) return "";
  const demand = demandText ? Number(demandText) : 0;
  const annualUsage = annualUsageText ? Number(annualUsageText) : 0;
  if (!Number.isFinite(demand) || !Number.isFinite(annualUsage)) return "";
  return String(Number((demand + annualUsage).toFixed(6)));
}

/**
 * Formats a date as MM/dd/yyyy. SQL `date` values (e.g. contract Start/End)
 * arrive as UTC midnight; their calendar day is kept as stored instead of being
 * shifted into the browser's time zone, which would show the previous day in
 * the Americas.
 */
function formatDate(value: unknown) {
  if (!value) return "-";
  const text = String(value);
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(text);
  if (dateOnly) return `${dateOnly[2]}/${dateOnly[3]}/${dateOnly[1]}`;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return "-";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()}`;
}

const CONTRACT_TIME_ZONE = "America/New_York";
const easternZoneName = new Intl.DateTimeFormat("en-US", { timeZone: CONTRACT_TIME_ZONE, timeZoneName: "short" });

/**
 * Contract dates are SQL `date` values, sent as UTC midnight. Converting that
 * instant to New York time would show the previous day, so the calendar date
 * is kept as stored and labelled with the Eastern zone in effect on that day
 * (EST in winter, EDT in summer).
 */
function formatEasternDate(value: unknown): { date: string; zone: string } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Noon UTC is the same calendar day in New York and clear of the 2 AM DST switch.
  const noon = new Date(Date.UTC(year, month - 1, day, 12));
  const zone = easternZoneName.formatToParts(noon).find((part) => part.type === "timeZoneName")?.value ?? "ET";
  return { date: `${match[2]}/${match[3]}/${match[1]}`, zone };
}

function EasternDate({ value }: { value: unknown }) {
  const formatted = formatEasternDate(value);
  if (!formatted) return <>-</>;
  return (
    <time dateTime={String(value).slice(0, 10)} title={`${formatted.zone === "EDT" ? "Eastern Daylight Time" : "Eastern Standard Time"} (${CONTRACT_TIME_ZONE})`}>
      {formatted.date} <span className="contract-date-zone">{formatted.zone}</span>
    </time>
  );
}

interface NewCompanyForm {
  companyStatusId: number;
  organizationId: number;
  parentCompanyId: number;
  companyName: string;
  legalEntityName: string;
  mailingAddress: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  email: string;
  phoneNumber: string;
  taxId: string;
  url: string;
  notes: string;
  isActive: boolean;
}

interface BulkCompanyResult {
  total: number;
  imported: number;
  failed: number;
  errors: Array<{ row: number; companyName: string; error: string }>;
}

interface BulkMeterResult {
  total: number;
  imported: number;
  failed: number;
  errors: Array<{ row: number; meter: string; error: string }>;
}

function parseBulkCompanies(worksheet: XLSX.WorkSheet, companies: TblCompanyRow[] = []): NewCompanyForm[] {
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: "" });
  const companiesByName = new Map<string, TblCompanyRow>();
  companies.forEach((company) => {
    const normalizedName = company.companyName?.trim().toLowerCase();
    if (normalizedName && !companiesByName.has(normalizedName)) companiesByName.set(normalizedName, company);
  });

  return rows.map((source, index) => {
    const row = new Map(Object.entries(source).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ""), value]));
    const value = (...keys: string[]) => keys.map((key) => row.get(key)).find((item) => item !== undefined);
    const text = (...keys: string[]) => String(value(...keys) ?? "").trim();
    const activeValue = text("active", "isactive").toLowerCase();
    const organizationValue = Number(value("organizationid", "orgid"));
    const parentCompanyValue = Number(value("parentcompanyid", "parentid"));
    const parentCompanyName = text("parentcompany", "parentcompanyname");
    const parentCompany = parentCompanyName ? companiesByName.get(parentCompanyName.toLowerCase()) : undefined;
    if (parentCompanyName && !parentCompany && !(Number.isInteger(parentCompanyValue) && parentCompanyValue > 0)) {
      throw new Error(`Row ${index + 2}: Parent company "${parentCompanyName}" was not found. Choose a value from the template dropdown.`);
    }
    const phoneNumber = formatCompanyPhone(text("phonenumber", "phone"));
    if (!/^\d{3}-\d{3}-\d{4}$/.test(phoneNumber)) {
      const rowNumber = typeof source.__rowNum__ === "number" ? source.__rowNum__ + 1 : index + 2;
      throw new Error(`Row ${rowNumber}: Phone number must contain 10 digits in xxx-xxx-xxxx format.`);
    }

    return {
      organizationId: Number.isInteger(organizationValue) && organizationValue > 0 ? organizationValue : 1,
      parentCompanyId: Number.isInteger(parentCompanyValue) && parentCompanyValue > 0
        ? parentCompanyValue
        : Number(parentCompany?.id ?? 0),
      companyName: text("companyname", "company"),
      legalEntityName: text("legalentityname", "legalname"),
      mailingAddress: text("mailingaddress", "address"),
      city: text("city"),
      state: text("state"),
      country: text("country"),
      postalCode: text("postalcode", "zipcode", "zip"),
      email: text("email"),
      phoneNumber,
      taxId: text("taxid"),
      url: text("url", "website"),
      notes: text("notes"),
      companyStatusId: 0,
      isActive: activeValue ? !["false", "no", "0", "inactive"].includes(activeValue) : true
    };
  });
}

function parseBulkMeters(worksheet: XLSX.WorkSheet, companyId: number, lookups?: MeterLookups): MeterForm[] {
  const rows = XLSX.utils
    .sheet_to_json<Record<string, unknown>>(worksheet, { defval: "" })
    .filter(hasMeterInputData);
  return rows.map((source, index) => {
    const worksheetRowIndex = source.__rowNum__;
    const rowNumber = typeof worksheetRowIndex === "number" ? worksheetRowIndex + 1 : index + 2;
    const row = new Map(Object.entries(source).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ""), value]));
    const value = (...keys: string[]) => keys.map((key) => row.get(key)).find((item) => item !== undefined);
    const text = (...keys: string[]) => String(value(...keys) ?? "").trim();
    const lookupId = (label: string, options: LookupOption[] | undefined, ...keys: string[]) => {
      const rawValue = text(...keys);
      if (!rawValue) return 0;
      const numericValue = Number(rawValue);
      if (Number.isInteger(numericValue) && numericValue > 0) {
        if (!options || options.some((option) => Number(option.id) === numericValue)) return numericValue;
        throw new Error(`Row ${rowNumber}: Unknown ${label} ID "${rawValue}". Use a value from the template reference sheets.`);
      }
      const normalizedValue = rawValue.toLowerCase();
      const match = options?.find((option) => String(option.name ?? "").trim().toLowerCase() === normalizedValue);
      if (match) return Number(match.id);
      throw new Error(`Row ${rowNumber}: Unknown ${label} "${rawValue}". Use a name or ID from the template reference sheets.`);
    };
    const accountNumber = text("accountnumber", "account");
    const meter = text("meter", "meternumber");
    if (!accountNumber && !meter) {
      throw new Error(`Row ${rowNumber}: Account Number or Meter is required.`);
    }
    const demand = text("demand");
    const annualUsage = text("annualusage", "annusagedthkwh", "usage");
    const activeValue = text("active", "isactive").toLowerCase();
    const utilityId = lookupId("Utility", lookups?.utilities, "utility", "utilityid");
    const utilityRates = lookups?.rates.filter((rate) => String(rate.utilityId ?? "") === String(utilityId));
    const rate = lookupId("Rate for the selected Utility", utilityRates, "rate", "rateid");

    return {
      companyId,
      utilityAccountName: text("utilityaccountname"),
      accountNumber,
      serviceRefPod: text("servicerefpod", "serviceref", "pod"),
      nameKey: text("namekey"),
      meter,
      serviceAddress: text("serviceaddress", "address"),
      city: text("city"),
      state: text("state"),
      zip: text("zip", "zipcode", "postalcode"),
      taxExempt: lookupId("Tax Exempt", lookups?.taxExempts, "taxexempt", "taxexemptid"),
      cycleReadDay: text("cyclereadday", "cycleday", "readday"),
      rate,
      demand,
      annualUsage,
      loadProfile: text("loadprofile") || calculateMeterLoadProfile(demand, annualUsage),
      iEnergyBillId: lookupId("iEnergyBill", lookups?.iEnergyBills, "ienergybill", "ienergybillid"),
      energyDashboardId: lookupId("EnergyDashboard", lookups?.energyDashboards, "energydashboard", "energydashboardid"),
      onSiteGenerationId: lookupId("OnSiteGeneration", lookups?.onSiteGenerations, "onsitegeneration", "onsitegenerationid"),
      typeId: lookupId("Type", lookups?.types, "type", "typeid"),
      productId: lookupId("Product", lookups?.products, "product", "productid"),
      utilityId,
      statusId: lookupId("Status", lookups?.statuses, "status", "statusid"),
      notes: text("notes", "note"),
      isActive: activeValue ? !["false", "no", "0", "inactive"].includes(activeValue) : true
    };
  });
}

function emptyCompanyForm(): NewCompanyForm {
  return {
    companyStatusId: 0,
    organizationId: 1,
    parentCompanyId: 0,
    companyName: "",
    legalEntityName: "",
    mailingAddress: "",
    city: "",
    state: "",
    country: "",
    postalCode: "",
    email: "",
    phoneNumber: "",
    taxId: "",
    url: "",
    notes: "",
    isActive: true
  };
}

function companyToForm(company: TblCompanyRow): NewCompanyForm {
  return {
    companyStatusId: Number(company.companyStatusId ?? 0),
    organizationId: Number(company.organizationId ?? 1),
    parentCompanyId: Number(company.parentCompanyId ?? 0),
    companyName: company.companyName ?? "",
    legalEntityName: company.legalEntityName ?? "",
    mailingAddress: company.mailingAddress ?? "",
    city: company.city ?? "",
    state: company.state ?? "",
    country: company.country ?? "",
    postalCode: company.postalCode ?? "",
    email: company.email ?? "",
    phoneNumber: formatCompanyPhone(company.phoneNumber ?? ""),
    taxId: company.taxId ?? "",
    url: company.url ?? "",
    notes: company.notes ?? "",
    isActive: Boolean(company.isActive)
  };
}

function companyApiError(error: unknown) {
  return isAxiosError<{ error?: string; details?: { issues?: { message: string }[] } }>(error)
    ? error.response?.data.details?.issues?.[0]?.message ?? error.response?.data.error
    : undefined;
}

function billProcessingError(error: unknown) {
  if (!isAxiosError<{ error?: string | { message?: string }; details?: { issues?: { message: string }[] } }>(error)) return undefined;
  const apiError = error.response?.data.error;
  return error.response?.data.details?.issues?.[0]?.message
    ?? (typeof apiError === "string" ? apiError : apiError?.message);
}

function billFieldLabel(field: string) {
  return field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (letter) => letter.toUpperCase());
}

function formatBillValue(value: unknown): string {
  if (value == null || value === "") return "Not found";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length ? value.map(formatBillValue).join(", ") : "Not found";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item != null && item !== "");
    return entries.length ? entries.map(([key, item]) => `${billFieldLabel(key)}: ${formatBillValue(item)}`).join(" · ") : "Not found";
  }
  return String(value);
}

/** Why a file is not a PDF (name, type and the %PDF- header are all checked); null when it is one. */
async function pdfFileProblem(file: File): Promise<string | null> {
  const message = `"${file.name}" is not a PDF. Only PDF bill files can be uploaded.`;
  if (!isPdfFile(file)) return message;
  const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  return String.fromCharCode(...header) === "%PDF-" ? null : message;
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Unable to read the selected file."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.readAsDataURL(file);
  });
}

interface BillExtractionResult {
  fileName: string;
  pageCount: number;
  bill: Record<string, unknown>;
  extraction: {
    status: string;
    issues?: Array<{ field: string; code?: string; message: string }>;
  };
  text: string;
}

interface TblCompanyRow {
  companyStatusId?: number | null;
  companyStatus?: string | null;
  id: string | number;
  organizationId?: string | number;
  parentCompanyId?: string | number | null;
  parentCompanyName?: string | null;
  companyType?: "Company" | "Subcompany";
  customerId?: string;
  companyName?: string;
  legalEntityName?: string;
  mailingAddress?: string;
  city?: string;
  state?: string;
  country?: string;
  postalCode?: string;
  email?: string;
  phoneNumber?: string;
  taxId?: string;
  url?: string;
  notes?: string;
  companyFolderId?: string | null;
  contractFolderId?: string | null;
  utilityBillsFolderId?: string | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

function richTextToPlainText(value: string) {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .trim();
}

function RichTextEditor({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && editor.innerHTML !== value && document.activeElement !== editor) editor.innerHTML = value;
  }, [value]);

  function applyFormat(command: "bold" | "italic" | "underline" | "insertUnorderedList") {
    editorRef.current?.focus();
    document.execCommand(command);
    onChange(editorRef.current?.innerHTML ?? "");
  }

  return (
    <div className="company-notes-editor">
      <label>{label}</label>
      <div className="rich-text-toolbar" aria-label="Text formatting">
        <Button size="small" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormat("bold")}><strong>B</strong></Button>
        <Button size="small" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormat("italic")}><em>I</em></Button>
        <Button size="small" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormat("underline")}><u>U</u></Button>
        <Button size="small" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormat("insertUnorderedList")}>List</Button>
      </div>
      <div
        ref={editorRef}
        className="rich-text-input"
        contentEditable
        role="textbox"
        aria-label={label}
        aria-multiline="true"
        suppressContentEditableWarning
        onInput={(event) => onChange(event.currentTarget.innerHTML)}
      />
    </div>
  );
}

interface LookupOption {
  accountNumberRequired?: boolean | null;
  serviceRefRequired?: boolean | null;
  id: string | number;
  name?: string;
  accountNumberSize?: number | null;
  serviceRefSize?: number | null;
}

function lookupName(value: unknown, options?: LookupOption[]) {
  if (value === null || value === undefined || value === "") return "";
  return options?.find((option) => String(option.id) === String(value))?.name ?? String(value);
}

interface ZipDetailOption {
  id: string | number;
  code: string;
  city: string;
  state: string;
  stateName: string;
}

function shortenFileName(fileName: string, maximumLength = 20) {
  if (fileName.length <= maximumLength) return fileName;
  return `${fileName.slice(0, maximumLength - 3)}...`;
}

const MAX_METER_INVOICE_ROWS = 50;

/** Box height that fits every invoice row on the page: header 48px, rows 44px each, plus toolbar, footer and scrollbar. */
const meterInvoiceGridHeight = (rows: number) => Math.max(250, 180 + 44 * Math.min(rows, MAX_METER_INVOICE_ROWS));

/** PDF document icon: a page with a folded corner and a red "PDF" label. */
function PdfIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="#ffffff" stroke="#9e9d97" strokeWidth="1.2" />
      <path d="M14 2v5h5" fill="#e5e4df" stroke="#9e9d97" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="1.5" y="11" width="15" height="8" rx="1.5" fill="#d32f2f" />
      <text x="9" y="17.1" textAnchor="middle" fontSize="6" fontWeight="700" fontFamily="Arial, Helvetica, sans-serif" fill="#ffffff">PDF</text>
    </svg>
  );
}

/** Meter view → Related Invoice List row click: every column of the selected invoice, with an optional side-by-side compare. */
function InvoiceViewDialog({ invoice, invoices, meterLabel, tableLabel, companyId, companyName, productFolder, onClose }: {
  invoice: MeterInvoiceRow;
  invoices: MeterInvoiceRow[];
  meterLabel: string;
  tableLabel: string;
  companyId: string | number | null | undefined;
  companyName?: string | null;
  productFolder: string | null | undefined;
  onClose: () => void;
}) {
  const entries = Object.entries(invoice).filter(([key]) => key !== "id");
  const find = (name: string) => entries.find(([key]) => normalizeInvoiceKey(key) === name)?.[1];
  const check = billCheck(find("totalnewcharges"), find("balanceforward"), find("totalinvoicecost"), find("miscellaneouscharges"));
  const documentTitle = String(find("documenttitle") ?? "").trim();
  const documentHref = documentTitle && companyId != null ? (() => {
    const params = new URLSearchParams({ fileName: documentTitle });
    if (productFolder) params.set("folder", `UtilityBills/${productFolder}`);
    return `/companies/${encodeURIComponent(String(companyId))}/documents?${params.toString()}`;
  })() : null;
  const sections = INVOICE_SECTIONS.map((section) => ({ title: section.title, fields: [] as Array<[string, unknown]> }));
  for (const [key, value] of entries) {
    const index = INVOICE_SECTIONS.findIndex((section) => section.match(normalizeInvoiceKey(key), value));
    sections[index].fields.push([key, value]);
  }
  const statementDate = find("statementdate");
  const totalCost = find("totalinvoicecost");

  // Compare: other invoices of this meter, newest first. Defaults to the previous statement.
  const others = useMemo(() => invoices.filter((row) => row.id !== invoice.id)
    .sort((a, b) => invoiceStatementKey(b).localeCompare(invoiceStatementKey(a))), [invoices, invoice.id]);
  const currentDate = invoiceStatementKey(invoice);
  const previousInvoice = others.find((row) => invoiceStatementKey(row) < currentDate) ?? null;
  const lastYearInvoice = (() => {
    const match = /^(\d{4})-(\d{2})/.exec(currentDate);
    if (!match) return null;
    const target = `${Number(match[1]) - 1}-${match[2]}`;
    return others.find((row) => invoiceStatementKey(row).startsWith(target)) ?? null;
  })();
  const [compareId, setCompareId] = useState<string | null>(null);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  useEffect(() => { setCompareId(null); }, [invoice.id]);
  const compared = compareId ? others.find((row) => row.id === compareId) ?? null : null;
  const startCompare = () => setCompareId((previousInvoice ?? others[0])?.id ?? null);
  const comparedCheck = compared ? billCheck(
    Object.entries(compared).find(([key]) => normalizeInvoiceKey(key) === "totalnewcharges")?.[1],
    Object.entries(compared).find(([key]) => normalizeInvoiceKey(key) === "balanceforward")?.[1],
    Object.entries(compared).find(([key]) => normalizeInvoiceKey(key) === "totalinvoicecost")?.[1],
    Object.entries(compared).find(([key]) => normalizeInvoiceKey(key) === "miscellaneouscharges")?.[1]
  ) : null;
  const displayValue = (key: string, value: unknown, rowCheck: ReturnType<typeof billCheck>) =>
    normalizeInvoiceKey(key) === "billcheck" && rowCheck ? rowCheck.text : formatInvoiceValue(value);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg" aria-labelledby="invoice-view-title" slotProps={{ paper: { className: "company-account-dialog" } }}>
      <DialogContent className="company-account-view">
        <div className="company-account-header">
          <div>
            <h1 id="invoice-view-title"><FileText size={34} />Invoice {String(find("invoiceid") ?? invoice.id)}</h1>
            <p><span>{tableLabel ? `${tableLabel} invoice` : "Utility invoice"} &gt; Meter {meterLabel}</span></p>
          </div>
          <div className="company-account-actions">
            {documentHref ? (
              <Button variant="outlined" startIcon={<PdfIcon size={18} />} href={documentHref} target="_blank" rel="noreferrer">Open PDF</Button>
            ) : null}
            {companyId != null ? (
              <Button variant="outlined" startIcon={<Activity size={16} />} href={`/companies/${encodeURIComponent(String(companyId))}/activities?${new URLSearchParams({ source: "invoice", company: companyName ?? "", account: String(find("accountnumber") ?? ""), meter: String(find("meter") ?? "") }).toString()}`} target="_blank" rel="noreferrer">Add Note</Button>
            ) : null}
            <Tooltip title={others.length ? "" : "No other invoices for this meter"}>
              <span>
                <Button
                  variant={compared ? "contained" : "outlined"}
                  startIcon={<ArrowLeftRight size={16} />}
                  disabled={!others.length}
                  aria-pressed={Boolean(compared)}
                  onClick={() => (compared ? setCompareId(null) : startCompare())}
                >
                  {compared ? "Exit Compare" : "Compare"}
                </Button>
              </span>
            </Tooltip>
            <Button onClick={onClose}>Close</Button>
          </div>
        </div>
        {compared ? (
          <div className="invoice-compare-bar">
            <TextField
              select size="small" label="Compare with" value={compared.id}
              onChange={(event) => setCompareId(event.target.value)}
              sx={{ minWidth: 320 }}
            >
              {others.map((row) => <MenuItem key={row.id} value={row.id}>{invoiceOptionLabel(row)}</MenuItem>)}
            </TextField>
            <Button size="small" disabled={!previousInvoice || previousInvoice.id === compared.id} onClick={() => previousInvoice && setCompareId(previousInvoice.id)}>Previous statement</Button>
            <Button size="small" disabled={!lastYearInvoice || lastYearInvoice.id === compared.id} onClick={() => lastYearInvoice && setCompareId(lastYearInvoice.id)}>Same month last year</Button>
            <FormControlLabel
              className="invoice-compare-toggle"
              control={<Checkbox size="small" checked={differencesOnly} onChange={(event) => setDifferencesOnly(event.target.checked)} />}
              label="Differences only"
            />
          </div>
        ) : null}
        <dl className="contract-view-summary">
          <div><dt>Statement Date</dt><dd>{formatInvoiceValue(statementDate)}</dd></div>
          <div><dt>Total Invoice Cost</dt><dd>{formatInvoiceValue(totalCost)}</dd></div>
          <div><dt>New Charges + Balance Fwd</dt><dd>{check ? <span className={`bill-check-cell invoice-view-check ${check.matches ? "bill-check-match" : "bill-check-mismatch"}`}>{check.text}</span> : "-"}</dd></div>
          <div><dt>Bill Check</dt><dd>{check ? (check.matches ? "Matches" : "Mismatch") : "-"}</dd></div>
        </dl>
        {compared ? (
          <div className="invoice-compare-sections">
            {sections.map((section) => {
              const rows = section.fields.map(([key, value]) => {
                const other = compared[key];
                const left = displayValue(key, value, check);
                const right = displayValue(key, other, comparedCheck);
                const a = invoiceNumber(normalizeInvoiceKey(key), value);
                const b = invoiceNumber(normalizeInvoiceKey(key), other);
                const delta = a !== null && b !== null ? a - b : null;
                return { key, left, right, delta, percent: delta !== null && b ? delta / Math.abs(b) : null, same: left === right };
              }).filter((row) => !differencesOnly || !row.same);
              if (!rows.length) return null;
              return (
                <section key={section.title} className="account-card">
                  <h2>{section.title}</h2>
                  <table className="invoice-compare-table">
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">This invoice<small>{formatInvoiceValue(statementDate)}</small></th>
                        <th scope="col">Compared<small>{formatInvoiceValue(compared[Object.keys(compared).find((name) => normalizeInvoiceKey(name) === "statementdate") ?? ""])}</small></th>
                        <th scope="col">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.key} className={row.same ? "same" : "changed"}>
                          <th scope="row">{row.key.replace(/_/g, " ")}</th>
                          <td>{row.left}</td>
                          <td>{row.right}</td>
                          <td className={row.delta ? (row.delta > 0 ? "up" : "down") : undefined}>
                            {row.delta !== null
                              ? row.delta === 0 ? "No change" : <>{invoiceChangeFormat.format(row.delta)}{row.percent !== null ? <small> ({invoicePercentFormat.format(row.percent)})</small> : null}</>
                              : row.same ? "—" : "Changed"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              );
            })}
          </div>
        ) : (
        <div className="invoice-view-sections">
          {sections.filter((section) => section.fields.length).map((section) => (
            <section key={section.title} className="account-card">
              <h2>{section.title}</h2>
              <dl className="account-info-list invoice-view-list">
                {section.fields.map(([key, value]) => (
                  <div key={key} className="invoice-view-field">
                    <dt>{key.replace(/_/g, " ")}</dt>
                    <dd>{normalizeInvoiceKey(key) === "billcheck" && check ? check.text : formatInvoiceValue(value)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
        )}
      </DialogContent>
    </Dialog>
  );
}


interface MeterInvoicesResponse {
  table: string | null;
  product: string | null;
  meter: string | null;
  total: number;
  /** Columns chosen in Organization → invoiceServiceColumns; null shows every column. */
  visibleColumns?: string[] | null;
  data: Array<Record<string, unknown>>;
}

function formatContractAmount(value: unknown) {
  if (value === null || value === undefined || String(value).trim() === "") return "-";
  // Preserve the API decimal text so small rates/fees are never rounded to 0.
  return String(value).trim();
}

interface USStateOption {
  id: string | number;
  name: string;
  code: string;
}

interface MeterLookups {
  iEnergyBills: LookupOption[];
  energyDashboards: LookupOption[];
  onSiteGenerations: LookupOption[];
  types: LookupOption[];
  products: LookupOption[];
  utilities: LookupOption[];
  statuses: LookupOption[];
  taxExempts: LookupOption[];
  rates: Array<LookupOption & { utilityId?: string | number | null }>;
}

interface CompanyDocumentsResponse {
  company: { id: string | number; companyName?: string | null };
  skipped: boolean;
  tree: DocumentNode[];
}

interface DocumentNode {
  id: string;
  name: string;
  type: "folder" | "file";
  webUrl?: string;
  downloadUrl?: string;
  children?: DocumentNode[];
}

interface ContractRow {
  id: string | number;
  contractId?: string;
  name?: string;
  companyId?: string | number | null;
  companyName?: string | null;
  brokerId?: string | number | null;
  broker?: string | null;
  supplierId?: string | number | null;
  supplier?: string | null;
  swingId?: string | number | null;
  swing?: string | null;
  passThroughId?: string | number | null;
  passThrough?: string | null;
  billTypeId?: string | number | null;
  billType?: string | null;
  rate?: string | number | null;
  fee?: string | number | null;
  startDate?: string | null;
  endDate?: string | null;
  months?: string | number | null;
  cFile?: string | null;
  isActive?: boolean;
  dropRequested?: boolean;
  status?: ContractStatusName;
  createdAt?: string;
  updatedAt?: string;
  onDate?: string | null;
  notes?: string | null;
}

interface MeterRow {
  id: string | number;
  companyId?: string | number | null;
  companyName?: string | null;
  parentCompanyId?: string | number | null;
  parentCompanyName?: string | null;
  utilityAccountName?: string | null;
  masterAccountNumber?: boolean | number | null;
  masterAccountNumberType?: "Account Number" | "Service Ref/POD ID" | "BOTH" | null;
  masterServiceRefPodId?: boolean | number | null;
  accountNumber?: string | null;
  serviceRefPod?: string | null;
  nameKey?: string | null;
  meter?: string | null;
  serviceAddress?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  taxExempt?: string | number | null;
  cycleReadDay?: string | null;
  rate?: string | number | null;
  demand?: string | null;
  annualUsage?: string | null;
  loadProfile?: string | null;
  iEnergyBill?: string | number | null;
  energyDashboard?: string | number | null;
  onSiteGeneration?: string | null;
  statusId?: string | number | null;
  status?: string | null;
  notes?: string | null;
  typeId?: string | number | null;
  type?: string | null;
  productId?: string | number | null;
  product?: string | null;
  utilityId?: string | number | null;
  utility?: string | null;
  accountNumberSize?: number | null;
  serviceRefSize?: number | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

function meterProductIcon(product: string | null | undefined) {
  const normalizedProduct = product?.trim().toLowerCase() ?? "";
  if (normalizedProduct.includes("gas") && /power|electric/.test(normalizedProduct)) {
    return { Icon: Zap, className: "gas-power" };
  }
  if (normalizedProduct.includes("sewer")) return { Icon: Waves, className: "sewer" };
  if (normalizedProduct.includes("gas")) return { Icon: Flame, className: "gas" };
  if (normalizedProduct.includes("water")) return { Icon: Droplet, className: "water" };
  if (/power|electric/.test(normalizedProduct)) return { Icon: Zap, className: "electric" };
  if (normalizedProduct.includes("solar")) return { Icon: Sun, className: "solar" };
  return null;
}
