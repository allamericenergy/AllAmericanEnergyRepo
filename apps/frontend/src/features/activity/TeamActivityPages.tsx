import { Alert, Button, Checkbox, MenuItem, TextField } from "@mui/material";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { CalendarClock, CheckCircle2, MessageSquareText, Reply } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuthStore } from "../auth/authStore";
import { MeterInvoiceUploadDialog } from "../dashboard/MeterInvoiceUploadDialog";

interface TeamMember {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: "superadmin" | "admin" | "member" | "user";
  designation?: string | null;
}

interface ActivityReply {
  id: string;
  content: string;
  createdAt: string;
  user: TeamMember;
}

interface CompanyActivity {
  id: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  status: "note" | "open" | "completed";
  priority: string;
  createdAt: string;
  companyId?: string | null;
  companyName?: string | null;
  assignee?: TeamMember | null;
  createdBy?: TeamMember | null;
  replies?: ActivityReply[];
}

function teamName(member: TeamMember) {
  return `${member.firstName} ${member.lastName}`.trim() || member.email;
}

function requestError(error: unknown) {
  if (!isAxiosError(error)) return null;
  const data = error.response?.data as { error?: string } | undefined;
  return data?.error ?? null;
}

function ActivityItem({
  activity,
  showCompany = false,
  onToggle,
  onReply
}: {
  activity: CompanyActivity;
  showCompany?: boolean;
  onToggle: (activity: CompanyActivity) => Promise<void>;
  onReply: (activityId: string, content: string) => Promise<boolean>;
}) {
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const isNote = activity.status === "note";

  async function sendReply() {
    if (!reply.trim()) return;
    setSending(true);
    const sent = await onReply(activity.id, reply.trim());
    if (sent) setReply("");
    setSending(false);
  }

  return (
    <article className={`company-activity-card ${activity.status} ${isNote ? "" : `priority-${activity.priority}`}`}>
      <div className="activity-card-icon">{isNote ? <MessageSquareText size={20} /> : activity.status === "completed" ? <CheckCircle2 size={20} /> : <CalendarClock size={20} />}</div>
      <div className="activity-card-content">
        <div className="activity-card-heading"><strong>{activity.title}</strong><span>{isNote ? "Note" : activity.priority}</span></div>
        {showCompany ? <div className="activity-company-name">{activity.companyName}</div> : null}
        <p>{activity.description}</p>
        <small>
          Tagged by {activity.createdBy ? `${teamName(activity.createdBy)} (${activity.createdBy.role})` : "another user"}
          {activity.assignee ? ` for ${teamName(activity.assignee)}` : ""}
          {activity.dueDate ? ` · Due ${new Date(activity.dueDate).toLocaleDateString()}` : ""}
        </small>
        {activity.replies?.length ? (
          <div className="activity-replies">
            {activity.replies.map((item) => (
              <div className="activity-reply" key={item.id}>
                <strong>{teamName(item.user)}</strong>
                <span>{item.content}</span>
                <small>{new Date(item.createdAt).toLocaleString()}</small>
              </div>
            ))}
          </div>
        ) : null}
        <div className="activity-reply-editor">
          <TextField size="small" label="Reply" value={reply} onChange={(event) => setReply(event.target.value)} multiline maxRows={4} />
          <Button size="small" variant="outlined" startIcon={<Reply size={15} />} disabled={sending || !reply.trim()} onClick={() => void sendReply()}>{sending ? "Sending..." : "Reply"}</Button>
        </div>
      </div>
      {!isNote ? <Checkbox checked={activity.status === "completed"} aria-label="Mark to-do completed" onChange={() => void onToggle(activity)} /> : null}
    </article>
  );
}

function ActivityFeed({
  items,
  emptyMessage,
  showCompany,
  onToggle,
  onReply
}: {
  items: CompanyActivity[];
  emptyMessage: string;
  showCompany?: boolean;
  onToggle: (activity: CompanyActivity) => Promise<void>;
  onReply: (activityId: string, content: string) => Promise<boolean>;
}) {
  if (!items.length) return <p className="muted">{emptyMessage}</p>;
  return <div className="company-activity-list">{items.map((activity) => <ActivityItem key={activity.id} activity={activity} showCompany={showCompany} onToggle={onToggle} onReply={onReply} />)}</div>;
}

interface MemberBillUpload {
  id: string; companyId: number; companyName: string | null; fileName: string; sharePointItemId: string;
  uploadedByName: string; uploadedByEmail: string; uploadedOn: string;
}

/** SuperAdmin to-do: bills members uploaded. Upload extracts the bill and inserts it into the account's invoices. */
function MemberBillUploadsTodo() {
  const queryClient = useQueryClient();
  const uploads = useQuery({
    queryKey: ["member-bill-uploads"],
    queryFn: async () => (await api.get("/reports/member-bill-uploads")).data as { data: MemberBillUpload[] },
    retry: false
  });
  const [loadingId, setLoadingId] = useState("");
  const [error, setError] = useState("");
  const [active, setActive] = useState<{ files: File[]; uploads: Map<File, MemberBillUpload> } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const rows = uploads.data?.data ?? [];
  const selectedRows = rows.filter((row) => selected.includes(row.id));
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;

  async function openUploads(list: MemberBillUpload[]) {
    if (!list.length) return;
    setError("");
    setLoadingId(list.length === 1 ? list[0].id : "multiple");
    try {
      const results = await Promise.allSettled(list.map(async (upload) => {
        const response = await api.get(`/reports/sharepoint-files/${encodeURIComponent(upload.sharePointItemId)}/content`, { responseType: "blob" });
        return { upload, file: new File([response.data as Blob], upload.fileName, { type: "application/pdf" }) };
      }));
      const loaded = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      const failed = results.length - loaded.length;
      if (failed) setError(`Unable to open ${failed} of ${results.length} file(s) from SharePoint.`);
      if (loaded.length) setActive({ files: loaded.map((entry) => entry.file), uploads: new Map(loaded.map((entry) => [entry.file, entry.upload])) });
    } finally {
      setLoadingId("");
    }
  }

  async function markProcessed(upload: MemberBillUpload) {
    try {
      await api.post(`/reports/member-bill-uploads/${upload.id}/processed`, {});
      setSelected((current) => current.filter((id) => id !== upload.id));
      await queryClient.invalidateQueries({ queryKey: ["member-bill-uploads"] });
      await queryClient.invalidateQueries({ queryKey: ["activity-unread-counts"] });
    } catch (processError) {
      setError(requestError(processError) ?? "The invoice was saved, but the upload could not be marked processed.");
    }
  }

  return (
    <section className="panel activity-list-panel">
      <div className="member-upload-heading">
        <h2>Member bill uploads</h2>
        {rows.length ? <Button size="small" variant="contained" disabled={!selectedRows.length || Boolean(loadingId) || Boolean(active)} onClick={() => void openUploads(selectedRows)}>
          {loadingId === "multiple" ? "Opening..." : `Upload selected (${selectedRows.length})`}
        </Button> : null}
      </div>
      {error ? <Alert severity="error" onClose={() => setError("")}>{error}</Alert> : null}
      {uploads.isError ? <Alert severity="error">{requestError(uploads.error) ?? "Unable to load member bill uploads."}</Alert> : null}
      {!rows.length && !uploads.isLoading ? <p className="muted">No member bills are waiting to be processed.</p> : null}
      {rows.length ? (
        <div className="member-upload-table-wrap">
          <table className="member-upload-table">
            <thead><tr><th><Checkbox size="small" checked={allSelected} indeterminate={Boolean(selectedRows.length) && !allSelected} aria-label="Select all uploads"
                onChange={() => setSelected(allSelected ? [] : rows.map((row) => row.id))} /></th><th>File name</th><th>Company</th><th>Uploaded by</th><th>Email</th><th>Uploaded date</th><th /></tr></thead>
            <tbody>
              {rows.map((upload) => (
                <tr key={upload.id}>
                  <td><Checkbox size="small" checked={selected.includes(upload.id)} aria-label={`Select ${upload.fileName}`}
                    onChange={() => setSelected((current) => current.includes(upload.id) ? current.filter((id) => id !== upload.id) : [...current, upload.id])} /></td>
                  <td>{upload.fileName}</td>
                  <td>{upload.companyName ?? "-"}</td>
                  <td>{upload.uploadedByName}</td>
                  <td>{upload.uploadedByEmail}</td>
                  <td>{new Date(upload.uploadedOn).toLocaleString()}</td>
                  <td><Button size="small" variant="contained" disabled={Boolean(loadingId) || Boolean(active)} onClick={() => void openUploads([upload])}>{loadingId === upload.id ? "Opening..." : "Upload"}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {active ? <MeterInvoiceUploadDialog files={active.files} meterAccountNumber={null} anyMeter
        onClose={() => setActive(null)}
        onSaved={(file) => { const upload = file ? active.uploads.get(file) : undefined; if (upload) void markProcessed(upload); }} /> : null}
    </section>
  );
}

export function MyActivityPage() {
  const isSuperAdmin = useAuthStore((state) => state.user?.role) === "superadmin";
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const activities = useQuery({
    queryKey: ["my-company-activities"],
    queryFn: async () => (await api.get("/reports/my-company-activities")).data as {
      data: CompanyActivity[];
      counts: { todos: number; notes: number; total: number };
    },
    retry: false
  });
  const todos = (activities.data?.data ?? []).filter((activity) => activity.status !== "note");
  const notes = (activities.data?.data ?? []).filter((activity) => activity.status === "note");

  useEffect(() => {
    void api.post("/reports/activity-notifications/read", {})
      .then(() => queryClient.invalidateQueries({ queryKey: ["activity-unread-counts"] }))
      .catch(() => undefined);
  }, [queryClient]);

  async function toggleCompleted(activity: CompanyActivity) {
    setError("");
    try {
      await api.patch(`/reports/company-activities/${activity.id}`, { status: activity.status === "completed" ? "open" : "completed" });
      await activities.refetch();
    } catch (updateError) {
      setError(requestError(updateError) ?? "Unable to update the to-do.");
    }
  }

  async function replyToActivity(activityId: string, content: string) {
    setError("");
    try {
      await api.post(`/reports/company-activities/${activityId}/replies`, { content });
      await activities.refetch();
      return true;
    } catch (replyError) {
      setError(requestError(replyError) ?? "Unable to send the reply.");
      return false;
    }
  }

  return (
    <section className="page company-activity-page">
      <div className="page-title">
        <div><span className="eyebrow">Tagged activity</span><h1>Activity</h1></div>
      </div>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {activities.isError ? <Alert severity="error">{requestError(activities.error) ?? "Unable to load your activities."}</Alert> : null}
      {activities.isLoading ? <p className="muted">Loading activities...</p> : null}
      {isSuperAdmin ? <MemberBillUploadsTodo /> : null}
      <div className="assigned-activity-sections">
        <section className="panel activity-list-panel">
          <h2>To-do</h2>
          <ActivityFeed items={todos} emptyMessage="No to-dos have been assigned to you." showCompany onToggle={toggleCompleted} onReply={replyToActivity} />
        </section>
        <section className="panel activity-list-panel">
          <h2>Notes</h2>
          <ActivityFeed items={notes} emptyMessage="No notes have been tagged to you." showCompany onToggle={toggleCompleted} onReply={replyToActivity} />
        </section>
      </div>
    </section>
  );
}

export function CompanyActivityPage() {
  const { companyId = "" } = useParams<{ companyId: string }>();
  // Opened from a Related Invoice List row: Note only, tagged to a Super Admin, with the invoice's company, account number and meter as the text.
  const [searchParams] = useSearchParams();
  const fromInvoice = searchParams.get("source") === "invoice";
  const [type, setType] = useState<"note" | "todo">(fromInvoice ? "note" : "todo");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("medium");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const team = useQuery({ queryKey: ["team-members"], queryFn: async () => (await api.get("/reports/team-members")).data as { data: TeamMember[] }, retry: false });
  const activities = useQuery({
    queryKey: ["company-activities", companyId],
    queryFn: async () => (await api.get(`/reports/tbl-companies/${companyId}/activities`)).data as { company: { id: string | number; companyName?: string | null }; data: CompanyActivity[] },
    enabled: Boolean(companyId),
    retry: false
  });

  // Members can only tag a Super Admin, who is preselected; other roles see the whole team.
  const isMember = useAuthStore((state) => state.user?.role) === "member";
  const teamOptions = (team.data?.data ?? []).filter((member) => !isMember || member.role === "superadmin");
  useEffect(() => {
    if (isMember && !assigneeId && teamOptions.length) setAssigneeId(teamOptions[0].id);
  }, [isMember, assigneeId, teamOptions]);
  const [invoiceTextSet, setInvoiceTextSet] = useState(false);
  useEffect(() => {
    if (!fromInvoice || invoiceTextSet) return;
    const company = activities.data?.company.companyName || searchParams.get("company") || "";
    if (!activities.data && !searchParams.get("company")) return;
    setDescription(`Company: ${company}\nAccount Number: ${searchParams.get("account") ?? ""}\nMeter: ${searchParams.get("meter") ?? ""}\n`);
    setInvoiceTextSet(true);
  }, [fromInvoice, invoiceTextSet, activities.data, searchParams]);

  useEffect(() => {
    if (!companyId) return;
    void api.post("/reports/activity-notifications/read", { companyId })
      .then(() => queryClient.invalidateQueries({ queryKey: ["activity-unread-counts"] }))
      .catch(() => undefined);
  }, [companyId, queryClient]);

  async function addActivity() {
    if (!title.trim() || !description.trim() || !assigneeId) return setError("Enter a title and details, then tag a team member.");
    setSaving(true);
    setError("");
    try {
      await api.post(`/reports/tbl-companies/${companyId}/activities`, { type, title: title.trim(), description: description.trim(), assigneeId, dueDate: type === "todo" ? dueDate || undefined : undefined, priority });
      setTitle(""); setDescription(fromInvoice ? `Company: ${activities.data?.company.companyName || searchParams.get("company") || ""}\nAccount Number: ${searchParams.get("account") ?? ""}\nMeter: ${searchParams.get("meter") ?? ""}\n` : ""); setDueDate("");
      await activities.refetch();
    } catch (saveError) {
      setError(requestError(saveError) ?? "Unable to add the activity.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleCompleted(activity: CompanyActivity) {
    setError("");
    try {
      await api.patch(`/reports/company-activities/${activity.id}`, { status: activity.status === "completed" ? "open" : "completed" });
      await activities.refetch();
    } catch (updateError) {
      setError(requestError(updateError) ?? "Unable to update the to-do.");
    }
  }

  async function replyToActivity(activityId: string, content: string) {
    setError("");
    try {
      await api.post(`/reports/company-activities/${activityId}/replies`, { content });
      await activities.refetch();
      return true;
    } catch (replyError) {
      setError(requestError(replyError) ?? "Unable to send the reply.");
      return false;
    }
  }

  return (
    <section className="page company-activity-page">
      <div className="page-title"><div><span className="eyebrow">Company activity</span><h1>{activities.data?.company.companyName || "Company"}</h1></div></div>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {activities.isError ? <Alert severity="error">{requestError(activities.error) ?? "Unable to load company activities."}</Alert> : null}
      <div className="company-activity-layout">
        <section className="panel activity-editor-panel">
          <h2>Add activity</h2>
          <TextField select label="Activity type" value={type} onChange={(event) => setType(event.target.value as "note" | "todo")}>{fromInvoice ? null : <MenuItem value="todo">To-do</MenuItem>}<MenuItem value="note">Note</MenuItem></TextField>
          <TextField label="Title" required value={title} onChange={(event) => setTitle(event.target.value)} />
          <TextField select label="Tag team member" required value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            {teamOptions.map((member) => <MenuItem key={member.id} value={member.id}>{teamName(member)} ({member.role})</MenuItem>)}
          </TextField>
          {type === "todo" ? <><TextField label="Due date" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} slotProps={{ inputLabel: { shrink: true } }} /><TextField select label="Priority" value={priority} onChange={(event) => setPriority(event.target.value)}>{["low", "medium", "high", "urgent"].map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}</TextField></> : null}
          <TextField label={type === "todo" ? "What needs to be done?" : "Notes"} required multiline minRows={5} value={description} onChange={(event) => setDescription(event.target.value)} />
          <Button variant="contained" disabled={saving || team.isLoading} onClick={() => void addActivity()}>{saving ? "Saving..." : "Add activity"}</Button>
        </section>
        <section className="panel activity-list-panel">
          <h2>Activity</h2>
          {activities.isLoading ? <p className="muted">Loading activities...</p> : null}
          <ActivityFeed items={activities.data?.data ?? []} emptyMessage="No activity has been added for this company." onToggle={toggleCompleted} onReply={replyToActivity} />
        </section>
      </div>
    </section>
  );
}
