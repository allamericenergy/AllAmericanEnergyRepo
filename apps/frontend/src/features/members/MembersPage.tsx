import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, TextField, Tooltip } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Eye, Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { IntiliGrid, type GridColumn } from "@intiligrid";
import { useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuthStore } from "../auth/authStore";

interface MembersPageProps {
  companyId?: string | number;
  companyIds?: Array<string | number>;
  companyLabels?: Record<string, string>;
  canAdd?: boolean;
  compact?: boolean;
  onExpand?: () => void;
  statusFilter?: "active" | "inactive";
}

interface MemberRow {
  id: string | number;
  fullName?: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  loginEmail?: string | null;
  password?: string | null;
  phone?: string | null;
  companyId?: string | number | null;
  company?: string | null;
  companyName?: string | null;
  department?: string | null;
  designation?: string | null;
  notes?: string | null;
  role?: string | null;
  roleName?: string | null;
  isActive?: boolean | number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  __actions?: never;
}

interface MemberForm {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  department: string;
  designation: string;
  memberType: "admin" | "member" | "user";
  notes: string;
  password: string;
}

interface CreatedMember { loginEmail?: string; emailSent?: boolean; temporaryPassword?: string; email: string }
const isEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

const memberColumns: GridColumn<MemberRow>[] = [
  { field: "fullName", headerName: "Name", minWidth: 190, flex: 1 },
  { field: "email", headerName: "Email", minWidth: 220, flex: 1 },
  { field: "loginEmail", headerName: "Login ID", minWidth: 250, flex: 1 },
  { field: "phone", headerName: "Phone", width: 150 },
  { field: "companyName", headerName: "Company", minWidth: 180 },
  { field: "roleName", headerName: "Member Type", width: 130 },
  { field: "department", headerName: "Department", minWidth: 160 },
  { field: "designation", headerName: "Role", minWidth: 160 },
  {
    field: "isActive",
    headerName: "Status",
    width: 120,
    renderCell: ({ value }) => <span className={`status-badge ${value ? "active" : "inactive"}`}>{value ? "Active" : "Inactive"}</span>
  }
];

function emptyMemberForm(): MemberForm {
  return { firstName: "", lastName: "", email: "", phone: "", company: "", department: "", designation: "", memberType: "member", notes: "", password: "" };
}

/** The API returns at most 500 members per request, so fetch every page. */
async function fetchAllMembers(companyId: string | number | undefined) {
  const data: MemberRow[] = [];
  let total = 0;
  do {
    const page = (await api.get("/reports/members", { params: { companyId, take: 500, skip: data.length } })).data as { total: number; data: MemberRow[] };
    total = page.total;
    if (!page.data.length) break;
    data.push(...page.data);
  } while (data.length < total);
  return { total, data };
}

export function MembersPage(props: MembersPageProps) {
  const user = useAuthStore((state) => state.user);
  const canAdd = props.canAdd ?? (user?.role === "superadmin" || user?.role === "admin");
  const [searchParams] = useSearchParams();
  const requestedStatus = searchParams.get("memberStatus")?.toLowerCase();
  const statusFilter = requestedStatus === "active" || requestedStatus === "inactive" ? requestedStatus : undefined;

  return (
    <section className="page">
      <MembersPanel {...props} canAdd={canAdd} statusFilter={statusFilter} />
    </section>
  );
}

export function MembersPanel({ companyId, companyIds, companyLabels, canAdd = false, compact = false, onExpand, statusFilter }: MembersPageProps) {
  const user = useAuthStore((state) => state.user);
  const canAssignMemberType = user?.role === "superadmin" || user?.role === "admin";
  const canCreateAdmin = user?.role === "superadmin";
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [editingMember, setEditingMember] = useState<MemberRow | null>(null);
  const [viewingMember, setViewingMember] = useState<MemberRow | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<MemberRow[]>([]);
  const [selectedMembers, setSelectedMembers] = useState<MemberRow[]>([]);
  const [gridKey, setGridKey] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [createdMember, setCreatedMember] = useState<CreatedMember | null>(null);
  const [updateNotice, setUpdateNotice] = useState<{ email: string; sent: boolean; associated?: boolean } | null>(null);
  const [createMode, setCreateMode] = useState<"new" | "existing">("new");
  const [existingMemberId, setExistingMemberId] = useState("");
  const [form, setForm] = useState<MemberForm>(emptyMemberForm());
  const members = useQuery({
    queryKey: ["members", companyId ?? "all", companyIds?.map(String).join(",") ?? "", user?.id],
    queryFn: () => fetchAllMembers(companyId ?? (companyIds?.length === 1 ? companyIds[0] : undefined)),
    retry: false
  });
  const existingMembers = useQuery({
    queryKey: ["members", "association-options", user?.id],
    queryFn: () => fetchAllMembers(undefined),
    enabled: Boolean(companyId && formOpen && formMode === "create"),
    retry: false
  });

  // A company-scoped response also contains members inherited from parent
  // companies. Keep those rows instead of filtering them back out by ID.
  const companyScopedRows = !companyId && companyIds?.length && companyIds.length > 1
    ? (members.data?.data ?? []).filter((member) => companyIds.includes(String(member.companyId)))
    : members.data?.data ?? [];
  const visibleRows = statusFilter
    ? companyScopedRows.filter((member) => statusFilter === "active" ? Boolean(member.isActive) : !member.isActive)
    : companyScopedRows;
  const rows = visibleRows.map((member, index) => ({
    ...memberRow(member, index),
    companyName: companyLabels?.[String(member.companyId)] ?? member.companyName
  }));
  const associatedMemberIds = new Set(rows.map((member) => String(member.id)));
  const availableExistingMembers = (existingMembers.data?.data ?? [])
    .filter((member) => !associatedMemberIds.has(String(member.id)))
    .map(memberRow)
    .sort((left, right) => (left.fullName ?? "").localeCompare(right.fullName ?? ""));
  const columns: GridColumn<MemberRow>[] = [
    ...memberColumns,
    ...(user?.role === "superadmin" ? [{ field: "password", headerName: "Temporary Password", minWidth: 220, renderCell: ({ row }) => row.password || "Not available" } satisfies GridColumn<MemberRow>] : []),
    {
      field: "__actions",
      headerName: "Actions",
      width: 150,
      sortable: false,
      pinned: "right",
      renderCell: ({ row }) => (
        <div className="member-row-actions" onClick={(event) => event.stopPropagation()}>
          <Tooltip title="View member"><IconButton size="small" aria-label="View member" onClick={() => setViewingMember(row)}><Eye size={17} /></IconButton></Tooltip>
          {canAdd ? (
            <>
              <Tooltip title="Edit member"><IconButton size="small" aria-label="Edit member" onClick={() => openEdit(row)}><Pencil size={17} /></IconButton></Tooltip>
              <Tooltip title="Delete member"><IconButton size="small" color="error" aria-label="Delete member" onClick={() => setDeleteTargets([row])}><Trash2 size={17} /></IconButton></Tooltip>
            </>
          ) : null}
        </div>
      )
    }
  ];

  function updateMember<K extends keyof MemberForm>(field: K, value: MemberForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function openCreate() {
    setError("");
    setCreatedMember(null);
    setUpdateNotice(null);
    setFormMode("create");
    setCreateMode("new");
    setExistingMemberId("");
    setEditingMember(null);
    setForm(emptyMemberForm());
    setFormOpen(true);
  }

  function openEdit(member: MemberRow) {
    setError("");
    setFormMode("edit");
    setEditingMember(member);
    setForm({
      firstName: member.firstName ?? "",
      lastName: member.lastName ?? "",
      email: member.email ?? "",
      phone: member.phone ?? "",
      company: member.company ?? "",
      department: member.department ?? "",
      designation: member.designation ?? "",
      memberType: member.role === "admin" ? "admin" : member.role === "user" ? "user" : "member",
      notes: member.notes ?? "",
      password: ""
    });
    setFormOpen(true);
  }

  async function saveMember() {
    setError("");
    if (formMode === "create" && companyId && createMode === "existing") {
      const existingMember = availableExistingMembers.find((member) => String(member.id) === existingMemberId);
      if (!existingMember) {
        setError("Select an existing member to associate with this company.");
        return;
      }
      setIsSaving(true);
      try {
        const response = await api.patch(`/reports/members/${encodeURIComponent(String(existingMember.id))}`, {
          firstName: existingMember.firstName ?? "",
          lastName: existingMember.lastName ?? "",
          email: existingMember.email ?? "",
          phone: existingMember.phone ?? "",
          companyId: Number(companyId),
          company: "",
          department: existingMember.department ?? "",
          designation: existingMember.designation ?? "",
          notes: existingMember.notes ?? "",
          password: ""
        }) as { data: { emailSent?: boolean } };
        setUpdateNotice({ email: existingMember.email ?? "", sent: Boolean(response.data.emailSent), associated: true });
        await refreshMembers();
        await existingMembers.refetch();
        setFormOpen(false);
        setExistingMemberId("");
      } catch (saveError) {
        setError(memberError(saveError) ?? "Unable to associate the selected member with this company.");
      } finally {
        setIsSaving(false);
      }
      return;
    }
    if (!isEmail(form.email)) {
      setError("Enter a valid email address.");
      return;
    }
    setIsSaving(true);
    const payload = {
      ...form,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      companyId: formMode === "create" && companyId ? Number(companyId) : undefined,
      company: form.company.trim(),
      department: form.department.trim(),
      designation: form.designation.trim(),
      memberType: canAssignMemberType ? form.memberType : undefined
    };
    try {
      if (formMode === "edit" && editingMember) {
        const response = await api.patch(`/reports/members/${encodeURIComponent(String(editingMember.id))}`, payload) as { data: { emailSent?: boolean } };
        setUpdateNotice({ email: payload.email, sent: Boolean(response.data.emailSent) });
      } else {
        const response = await api.post("/reports/members", payload) as { data: Omit<CreatedMember, "email"> };
        setCreatedMember({ ...response.data, email: payload.email });
      }
      await refreshMembers();
      setFormOpen(false);
      setForm(emptyMemberForm());
    } catch (saveError) {
      setError(memberError(saveError) ?? "Unable to save member. Check required fields and try again.");
    } finally {
      setIsSaving(false);
    }
  }

  async function updateSelectedStatus(isActive: boolean) {
    if (!selectedMembers.length) return;
    setError("");
    setIsSaving(true);
    try {
      await api.patch("/reports/members/bulk-status", { ids: selectedMembers.map((member) => String(member.id)), isActive });
      await refreshMembers();
    } catch (statusError) {
      setError(memberError(statusError) ?? `Unable to ${isActive ? "activate" : "inactivate"} selected members.`);
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteMembers() {
    if (!deleteTargets.length) return;
    setError("");
    setIsSaving(true);
    try {
      if (deleteTargets.length === 1) {
        await api.delete(`/reports/members/${encodeURIComponent(String(deleteTargets[0].id))}`);
      } else {
        await api.delete("/reports/members/bulk", { data: { ids: deleteTargets.map((member) => String(member.id)) } });
      }
      setDeleteTargets([]);
      await refreshMembers();
    } catch (deleteError) {
      setError(memberError(deleteError) ?? "Unable to delete selected members.");
      setDeleteTargets([]);
    } finally {
      setIsSaving(false);
    }
  }

  async function refreshMembers() {
    await members.refetch();
    setSelectedMembers([]);
    setGridKey((current) => current + 1);
  }

  const formValid = form.firstName.trim() && form.lastName.trim() && isEmail(form.email)
    && (!form.password || form.password.length >= 12);

  return (
    <>
      <section className={compact ? "account-data-panel" : "panel companies-panel"}>
        <div className={compact ? "account-data-title" : "panel-title-row"}>
          <h2>Members{statusFilter ? ` — ${statusFilter === "active" ? "Active" : "Inactive"}` : ""}</h2>
          <div className={compact ? "account-data-actions member-title-actions" : "panel-title-actions member-title-actions"}>
            {onExpand && rows.length > 0 ? (
              <Button variant="outlined" size={compact ? "small" : "medium"} onClick={onExpand}>Open Member List</Button>
            ) : null}
            {canAdd && selectedMembers.length ? (
              <>
                <Button variant="outlined" color="success" size={compact ? "small" : "medium"} startIcon={<Power size={16} />} onClick={() => void updateSelectedStatus(true)} disabled={isSaving}>Activate</Button>
                <Button variant="outlined" color="warning" size={compact ? "small" : "medium"} startIcon={<PowerOff size={16} />} onClick={() => void updateSelectedStatus(false)} disabled={isSaving}>Inactivate</Button>
                <Button variant="outlined" color="error" size={compact ? "small" : "medium"} startIcon={<Trash2 size={16} />} onClick={() => setDeleteTargets(selectedMembers)} disabled={isSaving}>Delete Selected</Button>
              </>
            ) : null}
            {canAdd ? <Button variant="contained" size={compact ? "small" : "medium"} onClick={openCreate} startIcon={<Plus size={16} />}>Add New Member</Button> : null}
          </div>
        </div>
        {error ? <p className="error">{error}</p> : null}
        {updateNotice ? <Alert severity={updateNotice.sent ? "success" : "warning"} onClose={() => setUpdateNotice(null)}>
          {updateNotice.associated ? "Member associated with the company" : "Member updated"}{updateNotice.sent ? `. The details were emailed to ${updateNotice.email}.` : `, but the email to ${updateNotice.email} could not be sent.`}
        </Alert> : null}
        {createdMember ? <Alert severity={createdMember.emailSent ? "success" : "warning"} onClose={() => setCreatedMember(null)}>
          Member created. Login ID: <strong>{createdMember.loginEmail}</strong>.{" "}
          {createdMember.emailSent
            ? <>The login details and temporary password were emailed to {createdMember.email}.</>
            : <>The email to {createdMember.email} could not be sent. Give the member this temporary password: <strong>{createdMember.temporaryPassword}</strong></>}
        </Alert> : null}
        {members.isError ? <p className="error">{memberError(members.error) ?? "Unable to load members."}</p> : null}
        {members.isLoading ? <p className="muted">Loading members...</p> : null}
        <div className={compact ? "contract-grid-wrap members-grid-wrap" : "members-grid-wrap"}>
          <IntiliGrid key={gridKey} initialPageSize={100} exportFileName="members" checkboxSelection columns={columns} rows={rows} onSelectionChange={(_ids, selectedRows) => setSelectedMembers(selectedRows)} />
        </div>
      </section>

      <Dialog open={formOpen} onClose={() => !isSaving && setFormOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{formMode === "edit" ? "Edit Member" : "Add New Member"}</DialogTitle>
        <DialogContent>
          {error ? <p className="error">{error}</p> : null}
          {formMode === "create" && companyId ? (
            <TextField
              select
              fullWidth
              margin="normal"
              label="Add member"
              value={createMode}
              onChange={(event) => {
                setCreateMode(event.target.value as "new" | "existing");
                setError("");
              }}
            >
              <MenuItem value="new">Create a new member</MenuItem>
              <MenuItem value="existing">Associate an existing member</MenuItem>
            </TextField>
          ) : null}
          {formMode === "create" && companyId && createMode === "existing" ? (
            <TextField
              select
              fullWidth
              margin="normal"
              label="Existing member"
              value={existingMemberId}
              disabled={existingMembers.isLoading}
              helperText={existingMembers.isLoading ? "Loading existing members..." : availableExistingMembers.length ? "Selecting a member will move their company association to this company." : "No unassociated members are available."}
              onChange={(event) => setExistingMemberId(event.target.value)}
            >
              {availableExistingMembers.map((member) => (
                <MenuItem key={member.id} value={String(member.id)}>
                  {member.fullName} ({member.email ?? member.loginEmail ?? "No email"}){member.companyName ? ` — ${member.companyName}` : ""}
                </MenuItem>
              ))}
            </TextField>
          ) : (
          <div className="company-form-grid">
            <TextField label="First name" required value={form.firstName} onChange={(event) => updateMember("firstName", event.target.value)} />
            <TextField label="Last name" required value={form.lastName} onChange={(event) => updateMember("lastName", event.target.value)} />
            <TextField label="Email" type="email" required placeholder="name@example.com" value={form.email} error={Boolean(form.email.trim()) && !isEmail(form.email)} helperText={formMode === "create" ? "Login details are sent here. The login ID (name@allamerican.energy) is created automatically." : !form.email.trim() || isEmail(form.email) ? "" : "Enter a valid email address."} onChange={(event) => updateMember("email", event.target.value)} />
            <TextField label="Phone" value={form.phone} onChange={(event) => updateMember("phone", event.target.value)} />
            {!companyId ? <TextField label="Company" value={form.company} onChange={(event) => updateMember("company", event.target.value)} /> : null}
            <TextField label="Department" value={form.department} onChange={(event) => updateMember("department", event.target.value)} />
            <TextField label="Role" value={form.designation} onChange={(event) => updateMember("designation", event.target.value)} />
            {canAssignMemberType ? (
              <TextField
                select
                required
                label="Member Type"
                value={form.memberType}
                helperText={canCreateAdmin ? "Select the account type." : "Admins can create Member or User accounts."}
                onChange={(event) => updateMember("memberType", event.target.value as MemberForm["memberType"])}
              >
                {canCreateAdmin ? <MenuItem value="admin">Admin</MenuItem> : null}
                <MenuItem value="member">Member</MenuItem>
                <MenuItem value="user">User</MenuItem>
              </TextField>
            ) : null}
            {formMode === "edit" ? <TextField label="New password" type="password" value={form.password} helperText="Leave blank to keep the current password; minimum 12 characters when changed." onChange={(event) => updateMember("password", event.target.value)} /> : null}
            <RichTextEditor label="Notes" value={form.notes} onChange={(value) => updateMember("notes", value)} />
          </div>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFormOpen(false)} disabled={isSaving}>Cancel</Button>
          <Button variant="contained" onClick={() => void saveMember()} disabled={isSaving || (formMode === "create" && companyId && createMode === "existing" ? !existingMemberId : !formValid)}>{isSaving ? "Saving..." : formMode === "edit" ? "Update Member" : createMode === "existing" ? "Associate Member" : "Save Member"}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewingMember)} onClose={() => setViewingMember(null)} fullWidth maxWidth="sm">
        <DialogTitle>Member Details</DialogTitle>
        <DialogContent>
          {viewingMember ? (
            <dl className="company-detail-list">
              <dt>Name</dt><dd>{viewingMember.fullName ?? "-"}</dd>
              <dt>Email</dt><dd>{viewingMember.email ?? "-"}</dd>
              <dt>Login ID</dt><dd>{viewingMember.loginEmail ?? "-"}</dd>
              <dt>Phone</dt><dd>{viewingMember.phone ?? "-"}</dd>
              <dt>Company</dt><dd>{viewingMember.companyName ?? "-"}</dd>
              <dt>Department</dt><dd>{viewingMember.department ?? "-"}</dd>
              <dt>Role</dt><dd>{viewingMember.designation ?? "-"}</dd>
              <dt>Member Type</dt><dd>{viewingMember.roleName ?? "-"}</dd>
              <dt>Status</dt><dd>{viewingMember.isActive ? "Active" : "Inactive"}</dd>
              <dt>Notes</dt><dd>{viewingMember.notes ? <div dangerouslySetInnerHTML={{ __html: viewingMember.notes }} /> : "-"}</dd>
            </dl>
          ) : null}
        </DialogContent>
        <DialogActions><Button onClick={() => setViewingMember(null)}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={Boolean(deleteTargets.length)} onClose={() => !isSaving && setDeleteTargets([])} fullWidth maxWidth="xs">
        <DialogTitle>Delete {deleteTargets.length > 1 ? "Members" : "Member"}?</DialogTitle>
        <DialogContent>This permanently deletes {deleteTargets.length > 1 ? `${deleteTargets.length} selected members` : "the selected member"}.</DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTargets([])} disabled={isSaving}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => void deleteMembers()} disabled={isSaving}>{isSaving ? "Deleting..." : "Delete"}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function memberRow(member: MemberRow, index: number): MemberRow {
  return {
    ...member,
    id: member.id ?? member.email ?? `member-${index}`,
    fullName: [member.firstName, member.lastName].filter(Boolean).join(" ") || "-",
    roleName: member.roleName ?? (member.role === "admin" ? "Admin" : member.role === "member" ? "Member" : "User")
  };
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

function memberError(error: unknown) {
  return isAxiosError<{ error?: string; details?: { issues?: { message: string }[] } }>(error)
    ? error.response?.data.details?.issues?.[0]?.message ?? error.response?.data.error
    : undefined;
}

