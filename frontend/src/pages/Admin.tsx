import { Fragment, useEffect, useState } from "react";
import { PromptModal } from "../components/PromptModal";
import {
  adminApi,
  adminBookingStatusLabel,
  packageNumber,
  bookingAddedByText,
  type AdminBookingRow,
  type AdminPaymentRow,
  type ClassTypeRow,
  type HolidayRow,
  type InstructorRow,
  type AdminBirthdayCoupon,
  type MemberDetail,
  type PackageEligibilityRow,
  type MemberPackageRow,
  type MemberRow,
  type MemberSummaryRow,
  type MemberPackageStatus,
  type PackageCatalogRow,
  type ParsedScheduleSession,
  type PendingPaymentRow,
  type SessionBookingRow,
  type SessionRow,
  type DaySummarySession,
  type WaitlistRow,
  type SentExpiryReminderRow,
  type UpcomingExpiryReminderRow,
} from "../lib/adminApi";
import { formatDate, formatDateOnly, formatDateTime } from "../lib/dateFormat";
import type { ClassLevel } from "../lib/api";

const LEVEL_OPTIONS: { value: ClassLevel; label: string }[] = [
  { value: "basic", label: "Basic" },
  { value: "all_levels", label: "All Levels" },
  { value: "beginner_to_all_levels", label: "Beginner to All Levels" },
];
const LEVEL_SHORT: Record<ClassLevel, string> = { basic: "Basic", all_levels: "All", beginner_to_all_levels: "Beg–All" };

/** Bookings an admin can delete when they were entered by mistake (cancelled ones are already settled). */
const REMOVABLE_BOOKING_STATUSES = ["confirmed", "attended", "no_show"];
const REMOVE_BOOKING_CONFIRM = (who: string) =>
  `Remove this booking for ${who}? Use this to fix a booking entered by mistake (e.g. the wrong class or date).\n\n` +
  "The booking is deleted and the member gets back the class credit (or the day taken off a monthly package for a no-show). " +
  "This cannot be undone.";

type Tab =
  | "sessions"
  | "daily-summary"
  | "class-types"
  | "instructors"
  | "members"
  | "packages"
  | "pending-payments"
  | "flags"
  | "reminders"
  | "holidays"
  | "settings"
  | "bookings"
  | "payments";

const TABS: Tab[] = [
  "sessions",
  "daily-summary",
  "class-types",
  "instructors",
  "members",
  "packages",
  "pending-payments",
  "flags",
  "reminders",
  "holidays",
  "settings",
  "bookings",
  "payments",
];

/** "LINE: 290 / 300 messages left this month", inline beside the page title. */
function LineQuotaNote() {
  const [quota, setQuota] = useState<{ limit: number | null; used: number } | null>(null);
  useEffect(() => {
    adminApi.lineQuota().then((r) => setQuota(r.quota)).catch(() => {});
  }, []);
  if (!quota) return null;
  if (quota.limit == null) {
    return <span className="text-xs text-gray-500">LINE: {quota.used} messages sent this month</span>;
  }
  const left = Math.max(0, quota.limit - quota.used);
  const low = left <= quota.limit * 0.2;
  return (
    <span className={`text-xs ${low ? "text-red-600 font-medium" : "text-gray-500"}`}>
      LINE: {left} / {quota.limit} messages left this month
    </span>
  );
}

export function Admin() {
  const [tab, setTab] = useState<Tab>("sessions");

  return (
    <div>
      <div className="flex items-baseline gap-3 flex-wrap mb-4">
        <h1 className="text-2xl font-semibold">Studio Admin</h1>
        <LineQuotaNote />
      </div>
      <div className="flex gap-2 mb-4 flex-wrap">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-md text-sm ${tab === t ? "bg-sage-500 text-white" : "bg-sage-100"}`}
          >
            {t.replace("-", " ")}
          </button>
        ))}
      </div>
      {tab === "sessions" && <SessionsTab />}
      {tab === "daily-summary" && <DailySummaryTab />}
      {tab === "class-types" && <ClassTypesTab />}
      {tab === "instructors" && <InstructorsTab />}
      {tab === "members" && <MembersTab />}
      {tab === "packages" && <PackageCatalogTab />}
      {tab === "pending-payments" && <PendingPaymentsTab />}
      {tab === "flags" && <ExpiryFlagsTab />}
      {tab === "reminders" && <ExpiryRemindersTab />}
      {tab === "holidays" && <HolidaysTab />}
      {tab === "settings" && <SettingsTab />}
      {tab === "bookings" && <BookingsTab />}
      {tab === "payments" && <PaymentsTab />}
    </div>
  );
}

// -- Class types --------------------------------------------------------------

function ClassTypesTab() {
  const [items, setItems] = useState<ClassTypeRow[]>([]);
  const [form, setForm] = useState({
    name: "",
    durationMinutes: 60,
    capacity: 11,
    priceCents: 50000,
    minConfirmCount: 2,
    level: "beginner_to_all_levels" as ClassLevel,
  });
  const [error, setError] = useState<string | null>(null);

  function load() {
    adminApi.listClassTypes().then((r) => setItems(r.classTypes));
  }
  useEffect(load, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await adminApi.createClassType(form);
      setForm({ name: "", durationMinutes: 60, capacity: 11, priceCents: 50000, minConfirmCount: 2, level: "beginner_to_all_levels" });
      load();
    } catch (e) {
      setError(String(e));
    }
  }

  async function setLevel(ct: ClassTypeRow, level: ClassLevel) {
    await adminApi.updateClassType(ct.id, { level });
    load();
  }

  async function setMinMembers(ct: ClassTypeRow, value: string) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n === ct.min_confirm_count) return load();
    setError(null);
    try {
      await adminApi.updateClassType(ct.id, { minConfirmCount: n });
    } catch (e) {
      setError(String(e));
    }
    load();
  }

  async function toggleActive(ct: ClassTypeRow) {
    await adminApi.updateClassType(ct.id, { active: ct.active ? 0 : 1 });
    load();
  }

  return (
    <div>
      <form onSubmit={(e) => void submit(e)} className="flex flex-wrap gap-3 mb-4 bg-white p-3 rounded-lg border border-sage-200">
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Name
          <input
            required
            placeholder="e.g. Vinyasa Flow"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          />
        </label>
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Duration (minutes)
          <input
            type="number"
            value={form.durationMinutes}
            onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}
            className="w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          />
        </label>
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Capacity (spots)
          <input
            type="number"
            value={form.capacity}
            onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })}
            className="w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          />
        </label>
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Min members to run
          <input
            type="number"
            min={1}
            value={form.minConfirmCount}
            onChange={(e) => setForm({ ...form, minConfirmCount: Number(e.target.value) })}
            className="w-28 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          />
        </label>
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Price (THB)
          <input
            type="number"
            min={0}
            step={1}
            value={form.priceCents / 100}
            onChange={(e) => setForm({ ...form, priceCents: Math.round(Number(e.target.value) * 100) })}
            className="w-28 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          />
        </label>
        <label className="flex flex-col text-xs text-sage-500 gap-1">
          Level
          <select
            value={form.level}
            onChange={(e) => setForm({ ...form, level: e.target.value as ClassLevel })}
            className="border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
          >
            {LEVEL_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <button className="bg-sage-500 text-white px-3 py-1 rounded-md self-end">Add class type</button>
      </form>
      {error && <p className="text-red-600 mb-2">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white rounded-lg overflow-hidden border border-sage-200">
          <thead className="bg-sage-100 text-left">
            <tr>
              <th className="p-2">Name</th>
              <th className="p-2">Minutes</th>
              <th className="p-2">Capacity</th>
              <th className="p-2">Min members</th>
              <th className="p-2">Level</th>
              <th className="p-2">Active</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-t border-sage-100">
                <td className="p-2">{i.name}</td>
                <td className="p-2">{i.duration_minutes}</td>
                <td className="p-2">{i.capacity}</td>
                <td className="p-2">
                  <input
                    key={`${i.id}-${i.min_confirm_count}`}
                    type="number"
                    min={1}
                    defaultValue={i.min_confirm_count}
                    onBlur={(e) => void setMinMembers(i, e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    className="w-16 border border-sage-200 rounded-md px-1 py-0.5"
                  />
                  {i.min_confirm_value_cents != null && ` or ${(i.min_confirm_value_cents / 100).toFixed(0)} THB value`}
                </td>
                <td className="p-2">
                  <select
                    value={i.level}
                    onChange={(e) => void setLevel(i, e.target.value as ClassLevel)}
                    className="border border-sage-200 rounded-md px-1 py-0.5"
                  >
                    {LEVEL_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </td>
                <td className="p-2">{i.active ? "Yes" : "No"}</td>
                <td className="p-2">
                  <button onClick={() => void toggleActive(i)} className="text-sage-600 hover:underline">
                    {i.active ? "Deactivate" : "Activate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// -- Instructors ----------------------------------------------------------------

function InstructorsTab() {
  const [items, setItems] = useState<InstructorRow[]>([]);
  const [name, setName] = useState("");
  const [lineMembers, setLineMembers] = useState<MemberRow[]>([]);
  const [memberSearch, setMemberSearch] = useState("");

  function load() {
    adminApi.listInstructors().then((r) => setItems(r.instructors));
  }
  useEffect(load, []);
  useEffect(() => {
    adminApi.listMembers(memberSearch.trim() || undefined).then((r) => setLineMembers(r.members.filter((m) => m.line_user_id)));
  }, [memberSearch]);

  async function link(i: InstructorRow, userId: string) {
    await adminApi.updateInstructor(i.id, { userId: userId ? Number(userId) : null });
    load();
  }

  async function remove(i: InstructorRow) {
    const warning = i.upcoming_count
      ? `\n\n${i.name} is teaching ${i.upcoming_count} upcoming class${i.upcoming_count === 1 ? "" : "es"}. Those classes will stay on the schedule with no instructor.`
      : "";
    if (!window.confirm(`Delete instructor ${i.name}?${warning}`)) return;
    try {
      await adminApi.deleteInstructor(i.id);
    } catch (e) {
      window.alert(String(e));
    }
    load();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await adminApi.createInstructor({ name });
    setName("");
    load();
  }

  return (
    <div>
      <form onSubmit={(e) => void submit(e)} className="flex gap-2 mb-4 bg-white p-3 rounded-lg border border-sage-200">
        <input
          required
          placeholder="Instructor name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="border border-sage-200 rounded-md px-2 py-1"
        />
        <button className="bg-sage-500 text-white px-3 py-1 rounded-md">Add instructor</button>
      </form>
      <p className="text-sm text-sage-500 mb-2">
        Link each instructor to their LINE account so they're messaged when one of their classes is confirmed or
        cancelled. They need to have logged in to this app with LINE once to appear in the list.
      </p>
      <input
        placeholder="Search members to link…"
        value={memberSearch}
        onChange={(e) => setMemberSearch(e.target.value)}
        className="border border-sage-200 rounded-md px-2 py-1 text-sm mb-2"
      />
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.id} className="bg-white border border-sage-200 rounded-md p-2 flex flex-wrap items-center justify-between gap-2">
            <span>{i.name}</span>
            <label className="text-xs text-sage-500 flex items-center gap-1">
              LINE account
              <select
                value={i.user_id ?? ""}
                onChange={(e) => void link(i, e.target.value)}
                className="border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
              >
                <option value="">Not linked (no notifications)</option>
                {i.user_id && !lineMembers.some((m) => m.id === i.user_id) && (
                  <option value={i.user_id}>{i.user_name ?? `Member #${i.user_id}`}{i.has_line ? "" : " (no LINE)"}</option>
                )}
                {lineMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => void remove(i)} className="text-sm text-red-500 underline">
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// -- Sessions ---------------------------------------------------------------------

function SessionsTab() {
  const [items, setItems] = useState<SessionRow[]>([]);
  const [classTypes, setClassTypes] = useState<ClassTypeRow[]>([]);
  const [instructors, setInstructors] = useState<{ id: number; name: string }[]>([]);
  const [form, setForm] = useState({ classTypeId: "", instructorId: "", startTime: "", endTime: "", level: "", minMembers: "" });
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [roster, setRoster] = useState<SessionBookingRow[]>([]);
  const [cancelTargetId, setCancelTargetId] = useState<number | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistRow[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [instructorFilter, setInstructorFilter] = useState("");
  const [range, setRange] = useState<"upcoming" | "today" | "week" | "past" | "all">("upcoming");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const todayKey = tzDateKey(new Date().toISOString());
  const weekStartKey = toDateKey(mondayOfWeek(todayKey));
  const weekEndKey = toDateKey(addDays(mondayOfWeek(todayKey), 6));
  const q = search.trim().toLowerCase();
  const filtered = items
    .filter((s) => {
      const day = tzDateKey(s.start_time);
      if (dateFrom || dateTo) {
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      } else if (range === "upcoming" && new Date(s.start_time).getTime() < Date.now()) return false;
      else if (range === "past" && new Date(s.start_time).getTime() >= Date.now()) return false;
      else if (range === "today" && day !== todayKey) return false;
      else if (range === "week" && (day < weekStartKey || day > weekEndKey)) return false;
      if (statusFilter && s.status !== statusFilter) return false;
      if (instructorFilter && String(s.instructor_id ?? "") !== instructorFilter) return false;
      if (q && !`${s.class_name} ${s.instructor_name ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      const d = new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
      return range === "past" ? -d : d;
    });
  const filtersActive = !!(q || statusFilter || instructorFilter || dateFrom || dateTo || range !== "upcoming");

  async function resetData() {
    if (!window.confirm("Delete ALL class sessions, bookings and waitlist entries? Users and packages are kept, and package credits are restored. This cannot be undone.")) return;
    const typed = window.prompt('Type DELETE to confirm');
    if (typed !== "DELETE") return;
    try {
      const r = await adminApi.resetScheduleData();
      setExpanded(null);
      setError(null);
      load();
      window.alert(`Cleared ${r.deletedSessions} sessions and ${r.deletedBookings} bookings.`);
    } catch (e) {
      setError(String(e));
    }
  }

  function load() {
    adminApi.listSessions().then((r) => setItems(r.sessions));
    adminApi.listClassTypes().then((r) => setClassTypes(r.classTypes));
    adminApi.listInstructors().then((r) => setInstructors(r.instructors));
  }
  useEffect(load, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await adminApi.createSession({
        classTypeId: Number(form.classTypeId),
        instructorId: form.instructorId ? Number(form.instructorId) : null,
        startTime: new Date(form.startTime).toISOString(),
        endTime: new Date(form.endTime).toISOString(),
        level: (form.level as ClassLevel) || null,
        minCapacityOverride: form.minMembers.trim() === "" ? null : Number(form.minMembers),
      });
      setForm({ classTypeId: "", instructorId: "", startTime: "", endTime: "", level: "", minMembers: "" });
      load();
    } catch (e) {
      setError(String(e));
    }
  }

  async function setSessionClassType(s: SessionRow, classTypeId: number) {
    if (classTypeId === s.class_type_id) return;
    const name = classTypes.find((ct) => ct.id === classTypeId)?.name ?? "this class";
    if (s.booked_count > 0 && !window.confirm(`${s.booked_count} member(s) are booked. Change this class to ${name}? Their bookings will stay.`)) return;
    try {
      await adminApi.updateSession(s.id, { classTypeId });
      setError(null);
    } catch (e) {
      setError(String(e));
    }
    load();
  }

  async function setSessionLevel(id: number, level: string) {
    await adminApi.updateSession(id, { level: (level as ClassLevel) || null });
    load();
  }

  /** Blank = use the class type's minimum. */
  async function setSessionMin(s: SessionRow, value: string) {
    const n = value.trim() === "" ? null : Number(value);
    if (n !== null && (!Number.isInteger(n) || n < 1)) return load();
    if (n === s.min_capacity_override) return;
    await adminApi.updateSession(s.id, { minCapacityOverride: n });
    load();
  }

  async function cancel(id: number, reason: string | undefined, notify: boolean) {
    await adminApi.cancelSession(id, reason, notify);
    load();
  }

  async function openManually(id: number) {
    await adminApi.openSessionManually(id);
    load();
  }

  async function refreshRoster(id: number) {
    const [b, w] = await Promise.all([adminApi.sessionBookings(id), adminApi.sessionWaitlist(id)]);
    setRoster(b.bookings);
    setWaitlist(w.entries);
  }

  async function toggleExpand(id: number) {
    if (expanded === id) {
      setExpanded(null);
      return;
    }
    setExpanded(id);
    await refreshRoster(id);
  }

  async function noShow(bookingId: number, sessionId: number) {
    await adminApi.markNoShow(bookingId);
    await refreshRoster(sessionId);
    load();
  }

  async function attended(bookingId: number, sessionId: number) {
    await adminApi.markAttended(bookingId);
    await refreshRoster(sessionId);
    load();
  }

  async function removeBooking(bookingId: number, sessionId: number, name: string) {
    if (!window.confirm(REMOVE_BOOKING_CONFIRM(name))) return;
    try {
      await adminApi.removeBooking(bookingId);
    } catch (err) {
      window.alert((err as Error).message);
    }
    await refreshRoster(sessionId);
    load();
  }

  return (
    <div>
      <form onSubmit={(e) => void submit(e)} className="flex flex-wrap gap-2 mb-4 bg-white p-3 rounded-lg border border-sage-200">
        <select
          required
          value={form.classTypeId}
          onChange={(e) => setForm({ ...form, classTypeId: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        >
          <option value="">Class type…</option>
          {classTypes.map((ct) => (
            <option key={ct.id} value={ct.id}>
              {ct.name}
            </option>
          ))}
        </select>
        <select
          value={form.instructorId}
          onChange={(e) => setForm({ ...form, instructorId: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        >
          <option value="">No instructor</option>
          {instructors.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        <input
          required
          type="datetime-local"
          value={form.startTime}
          onChange={(e) => setForm({ ...form, startTime: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        />
        <input
          required
          type="datetime-local"
          value={form.endTime}
          onChange={(e) => setForm({ ...form, endTime: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        />
        <select
          value={form.level}
          onChange={(e) => setForm({ ...form, level: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        >
          <option value="">Level: class default</option>
          {LEVEL_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <input
          type="number"
          min={1}
          step={1}
          value={form.minMembers}
          onChange={(e) => setForm({ ...form, minMembers: e.target.value })}
          placeholder={`Min members: ${classTypes.find((ct) => String(ct.id) === form.classTypeId)?.min_confirm_count ?? 2}`}
          title="Minimum members for this session only. Leave blank to use the class type's default."
          className="w-40 border border-sage-200 rounded-md px-2 py-1"
        />
        <button className="bg-sage-500 text-white px-3 py-1 rounded-md">Schedule class</button>
      </form>

      <ScheduleImportPanel classTypes={classTypes} instructors={instructors} onImported={load} />

      {error && <p className="text-red-600 mb-2">{error}</p>}

      <div className="mb-3 bg-white p-3 rounded-lg border border-sage-200 space-y-2">
        <div className="flex flex-wrap gap-2 items-center">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search class or instructor…"
            className="border border-sage-200 rounded-md px-2 py-1 flex-1 min-w-[12rem]"
          />
          <select value={instructorFilter} onChange={(e) => setInstructorFilter(e.target.value)} className="border border-sage-200 rounded-md px-2 py-1">
            <option value="">All instructors</option>
            {instructors.map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="border border-sage-200 rounded-md px-2 py-1">
            <option value="">All statuses</option>
            {["scheduled", "confirmed", "full", "completed", "cancelled_by_studio"].map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2 items-center text-sm">
          {(["upcoming", "today", "week", "past", "all"] as const).map((r) => (
            <button
              key={r}
              onClick={() => { setRange(r); setDateFrom(""); setDateTo(""); }}
              className={`px-2.5 py-1 rounded-full border ${!dateFrom && !dateTo && range === r ? "bg-sage-500 text-white border-sage-500" : "border-sage-200 text-sage-600"}`}
            >
              {r === "week" ? "This week" : r[0].toUpperCase() + r.slice(1)}
            </button>
          ))}
          <span className="text-sage-400 ml-2">From</span>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-sage-200 rounded-md px-2 py-0.5" />
          <span className="text-sage-400">to</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-sage-200 rounded-md px-2 py-0.5" />
          {filtersActive && (
            <button
              onClick={() => { setSearch(""); setStatusFilter(""); setInstructorFilter(""); setRange("upcoming"); setDateFrom(""); setDateTo(""); }}
              className="text-sage-600 underline"
            >
              Clear filters
            </button>
          )}
          <span className="text-sage-400 ml-auto">{filtered.length} of {items.length} sessions</span>
        </div>
        <div className="flex justify-end">
          <button onClick={() => void resetData()} className="text-xs text-red-500 hover:underline">
            Clear all sessions &amp; bookings (testing)
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white rounded-lg overflow-hidden border border-sage-200">
          <thead className="bg-sage-100 text-left">
            <tr>
              <th className="p-2">Start</th>
              <th className="p-2">Class</th>
              <th className="p-2">Level</th>
              <th className="p-2">Instructor</th>
              <th className="p-2">Booked</th>
              <th className="p-2">Min</th>
              <th className="p-2">Status</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><td colSpan={8} className="p-4 text-center text-sage-400">No sessions match these filters.</td></tr>
            )}
            {filtered.map((s) => (
              <Fragment key={s.id}>
                <tr className="border-t border-sage-100 cursor-pointer" onClick={() => void toggleExpand(s.id)}>
                  <td className="p-2 whitespace-nowrap">{formatDateTime(s.start_time)}</td>
                  <td className="p-2" onClick={(e) => e.stopPropagation()}>
                    <select
                      value={s.class_type_id}
                      onChange={(e) => void setSessionClassType(s, Number(e.target.value))}
                      className="border border-sage-200 rounded-md px-1 py-0.5 max-w-[12rem]"
                    >
                      {!classTypes.some((ct) => ct.id === s.class_type_id) && <option value={s.class_type_id}>{s.class_name}</option>}
                      {classTypes.map((ct) => (
                        <option key={ct.id} value={ct.id}>{ct.name}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2" onClick={(e) => e.stopPropagation()}>
                    <select
                      value={s.level_override ?? ""}
                      onChange={(e) => void setSessionLevel(s.id, e.target.value)}
                      className="border border-sage-200 rounded-md px-1 py-0.5"
                    >
                      <option value="">
                        Default ({LEVEL_OPTIONS.find((o) => o.value === classTypes.find((ct) => ct.id === s.class_type_id)?.level)?.label ?? "—"})
                      </option>
                      {LEVEL_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">{s.instructor_name ?? "—"}</td>
                  <td className="p-2">{s.booked_count}</td>
                  <td className="p-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      key={`${s.id}-${s.min_capacity_override ?? ""}`}
                      type="number"
                      min={1}
                      defaultValue={s.min_capacity_override ?? ""}
                      placeholder={String(s.min_confirm_count)}
                      title="Minimum members for this class. Leave blank to use the class type's default."
                      onBlur={(e) => void setSessionMin(s, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      className="w-14 border border-sage-200 rounded-md px-1 py-0.5"
                    />
                  </td>
                  <td className="p-2">{s.status}{s.opened_manually ? " (manual)" : ""}</td>
                  <td className="p-2 space-x-2" onClick={(e) => e.stopPropagation()}>
                    {s.status !== "cancelled_by_studio" && !s.opened_manually && (
                      <button onClick={() => void openManually(s.id)} className="text-sage-600 hover:underline">
                        Open manually
                      </button>
                    )}
                    {s.status !== "cancelled_by_studio" && (
                      <button onClick={() => setCancelTargetId(s.id)} className="text-red-500 hover:underline">
                        Cancel
                      </button>
                    )}
                  </td>
                </tr>
                {expanded === s.id && (
                  <tr key={`${s.id}-detail`} className="border-t border-sage-100 bg-sage-50">
                    <td colSpan={8} className="p-3">
                      <p className="font-medium mb-1">Roster</p>
                      {roster.length === 0 && <p className="text-sage-400">No bookings.</p>}
                      <ul className="space-y-1 mb-3">
                        {roster.map((b) => (
                          <li key={b.id} className="flex justify-between items-center">
                            <span>
                              {b.user_name} {b.phone && `· ${b.phone}`} {b.package_name && `· ${b.package_name}`} — {adminBookingStatusLabel(b)}
                              {bookingAddedByText(b, formatDateTime) && (
                                <span className="text-xs text-sage-400"> ({bookingAddedByText(b, formatDateTime)})</span>
                              )}
                            </span>
                            {REMOVABLE_BOOKING_STATUSES.includes(b.status) && (
                              <span className="space-x-2">
                                {b.status === "confirmed" && (
                                  <button onClick={() => void attended(b.id, s.id)} className="text-sage-600 hover:underline">
                                    Attended
                                  </button>
                                )}
                                {b.status !== "no_show" && (
                                  <button onClick={() => void noShow(b.id, s.id)} className="text-red-500 hover:underline">
                                    No-show
                                  </button>
                                )}
                                <button
                                  onClick={() => void removeBooking(b.id, s.id, b.user_name)}
                                  className="text-sage-500 hover:underline"
                                  title="Delete this booking (entered by mistake) and refund the credit"
                                >
                                  Remove
                                </button>
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p className="font-medium mb-1">Waitlist</p>
                      {waitlist.length === 0 && <p className="text-sage-400">Nobody waiting.</p>}
                      <ul className="space-y-1">
                        {waitlist.map((w) => (
                          <li key={w.id}>
                            user #{w.user_id} — {w.status}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {cancelTargetId != null && (
        <PromptModal
          title="Cancellation reason (optional)"
          placeholder="Reason"
          submitLabel="Cancel session"
          checkbox={{ label: "Send LINE notification to booked members and instructor", defaultChecked: true }}
          onClose={() => setCancelTargetId(null)}
          onSubmit={(value, notify) => {
            const id = cancelTargetId;
            setCancelTargetId(null);
            void cancel(id, value.trim() || undefined, notify);
          }}
        />
      )}

      <WeeklyCalendar sessions={items} onSelect={(id) => void toggleExpand(id)} />
    </div>
  );
}

// -- Daily summary -------------------------------------------------------------

const SUMMARY_GROUPS: { key: string; label: string; statuses: string[]; style: string }[] = [
  { key: "attended", label: "Attended", statuses: ["attended"], style: "bg-sage-100 text-sage-800" },
  { key: "booked", label: "Booked", statuses: ["confirmed"], style: "bg-white border border-sage-200 text-sage-700" },
  { key: "no_show", label: "No-show", statuses: ["no_show"], style: "bg-red-50 text-red-600" },
  {
    key: "cancelled",
    label: "Cancelled",
    statuses: ["cancelled_by_member", "late_cancelled", "cancelled_by_studio"],
    style: "bg-gray-50 text-gray-400 line-through",
  },
];

function shiftDateKey(key: string, days: number): string {
  return toDateKey(addDays(new Date(`${key}T00:00:00Z`), days));
}

function DailySummaryTab() {
  const todayKey = tzDateKey(new Date().toISOString());
  const [date, setDate] = useState(todayKey);
  const [sessions, setSessions] = useState<DaySummarySession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    setSessions(null);
    setError(null);
    adminApi
      .daySummary(date)
      .then((r) => !stale && setSessions(r.sessions))
      .catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [date]);

  const running = (sessions ?? []).filter((s) => s.status !== "cancelled_by_studio");
  const countStatus = (st: string) => running.reduce((n, s) => n + s.bookings.filter((b) => b.status === st).length, 0);
  const totals = {
    classes: running.length,
    attended: countStatus("attended"),
    booked: countStatus("confirmed"),
    noShow: countStatus("no_show"),
  };
  const dayLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4 bg-white p-3 rounded-lg border border-sage-200">
        <button onClick={() => setDate(shiftDateKey(date, -1))} className="px-2.5 py-1 rounded-md bg-sage-100" aria-label="Previous day">
          ←
        </button>
        {/* Native date inputs render in the browser's locale (often mm/dd/yyyy), so show our own
            dd/mm/yyyy text and keep the real input invisible on top just to open the picker. */}
        <span className="relative inline-block">
          <span className="block border border-sage-200 rounded-md px-2 py-1 tabular-nums">{formatDateOnly(date)} 📅</span>
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            onClick={(e) => e.currentTarget.showPicker?.()}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            aria-label="Choose date"
          />
        </span>
        <button onClick={() => setDate(shiftDateKey(date, 1))} className="px-2.5 py-1 rounded-md bg-sage-100" aria-label="Next day">
          →
        </button>
        {date !== todayKey && (
          <button onClick={() => setDate(todayKey)} className="text-sage-600 underline text-sm">
            Today
          </button>
        )}
        <span className="font-medium ml-2">
          {dayLabel} {dayMonthLabel(new Date(`${date}T00:00:00Z`), true)}
        </span>
      </div>

      {error && <p className="text-red-600 mb-2">{error}</p>}
      {sessions === null && !error && <p className="text-sage-400">Loading…</p>}

      {sessions !== null && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
            {[
              { label: "Classes", value: totals.classes },
              { label: "Attended", value: totals.attended },
              { label: "Still booked", value: totals.booked },
              { label: "No-shows", value: totals.noShow },
            ].map((t) => (
              <div key={t.label} className="bg-white rounded-lg border border-sage-200 p-3">
                <p className="text-xs text-sage-500">{t.label}</p>
                <p className="text-2xl font-semibold">{t.value}</p>
              </div>
            ))}
          </div>

          {sessions.length === 0 && (
            <p className="p-4 text-center text-sage-400 bg-white rounded-lg border border-sage-200">No classes on this day.</p>
          )}

          <div className="space-y-3">
            {sessions.map((s) => {
              const cancelled = s.status === "cancelled_by_studio";
              const active = s.bookings.filter((b) => b.status === "confirmed" || b.status === "attended").length;
              return (
                <div key={s.id} className={`bg-white rounded-lg border p-3 ${cancelled ? "border-red-200 opacity-70" : "border-sage-200"}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
                    <span className="font-semibold whitespace-nowrap">
                      {formatDayTime(s.start_time)}–{formatDayTime(s.end_time)}
                    </span>
                    <span className={`font-medium ${cancelled ? "line-through" : ""}`}>{s.class_name}</span>
                    <span className="text-sm text-sage-500">
                      {s.instructor_name ?? "No instructor"} · {LEVEL_SHORT[s.level] ?? s.level}
                    </span>
                    <span className="text-sm text-sage-500 ml-auto">
                      {cancelled ? (
                        <span className="text-red-500">Cancelled{s.cancellation_reason ? ` — ${s.cancellation_reason}` : ""}</span>
                      ) : (
                        `${active} / ${s.capacity} · ${s.status}`
                      )}
                    </span>
                  </div>
                  {s.bookings.length === 0 ? (
                    <p className="text-sm text-sage-400">No bookings.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {SUMMARY_GROUPS.map((g) => {
                        const people = s.bookings.filter((b) => g.statuses.includes(b.status));
                        if (people.length === 0) return null;
                        return (
                          <div key={g.key} className="flex flex-wrap items-center gap-1.5 text-sm">
                            <span className="w-24 shrink-0 text-xs text-sage-500">
                              {g.label} ({people.length})
                            </span>
                            {people.map((b) => (
                              <span
                                key={b.id}
                                className={`px-2 py-0.5 rounded-full ${g.style}`}
                                title={[b.phone, b.package_name, adminBookingStatusLabel(b), bookingAddedByText(b, formatDateTime)]
                                  .filter(Boolean)
                                  .join(" · ")}
                              >
                                {b.user_name}
                                {b.added_retroactively ? " *" : ""}
                              </span>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {sessions.some((s) => s.bookings.some((b) => b.added_retroactively)) && (
            <p className="text-xs text-sage-400 mt-2">* added retroactively by an admin. Hover a name for details.</p>
          )}
        </>
      )}
    </div>
  );
}

// -- Weekly calendar view ----------------------------------------------------------

const STUDIO_TZ = "Asia/Bangkok";
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Studio-local YYYY-MM-DD for a stored timestamp; SQLite's "YYYY-MM-DD HH:MM:SS" defaults are UTC. */
function studioDateKey(ts: string): string {
  return tzDateKey(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ts) ? `${ts.replace(" ", "T")}Z` : ts);
}

function tzDateKey(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: STUDIO_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso)
  );
}

/** Monday (in STUDIO_TZ) of the week containing `dateKey` (a "YYYY-MM-DD" civil date). */
function mondayOfWeek(dateKey: string): Date {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = d.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

function addDays(d: Date, n: number): Date {
  const copy = new Date(d);
  copy.setUTCDate(copy.getUTCDate() + n);
  return copy;
}

function toDateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "18:00" in studio time. */
function formatClockTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: STUDIO_TZ, hour: "2-digit", minute: "2-digit", hour12: false });
}

const BOOKING_STATUS_BADGE: Record<string, { label: string; style: string }> = {
  confirmed: { label: "Booked", style: "bg-sky-50 text-sky-700 border-sky-200" },
  attended: { label: "Attended", style: "bg-sage-100 text-sage-800 border-sage-200" },
  no_show: { label: "No-show", style: "bg-red-50 text-red-700 border-red-200" },
  late_cancelled: { label: "Late cancelled", style: "bg-amber-50 text-amber-800 border-amber-200" },
  cancelled_by_member: { label: "Cancelled by member", style: "bg-gray-50 text-gray-500 border-gray-200" },
  cancelled_by_studio: { label: "Cancelled by studio", style: "bg-gray-50 text-gray-500 border-gray-200" },
};

function BookingStatusBadge({ status }: { status: string }) {
  const badge = BOOKING_STATUS_BADGE[status] ?? { label: status, style: "bg-gray-50 text-gray-600 border-gray-200" };
  return <span className={`inline-block whitespace-nowrap px-2 py-0.5 rounded-full border text-xs font-medium ${badge.style}`}>{badge.label}</span>;
}

function formatDayTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", { timeZone: STUDIO_TZ, hour: "numeric", minute: "2-digit" });
}

/** "21 Sep" (or "21 Sep 2026" with the year), day first — `d` is a UTC-midnight civil-date marker. */
function dayMonthLabel(d: Date, withYear = false): string {
  const day = d.toLocaleDateString("en-US", { timeZone: "UTC", day: "numeric" });
  const month = d.toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });
  const year = withYear ? ` ${d.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric" })}` : "";
  return `${day} ${month}${year}`;
}

const CALENDAR_STATUS_STYLE: Record<string, string> = {
  cancelled_by_studio: "bg-red-50 border-red-200 text-red-500 line-through",
  full: "bg-amber-50 border-amber-200 text-amber-700",
  confirmed: "bg-sage-100 border-sage-300 text-sage-800",
  scheduled: "bg-white border-sage-200 text-sage-700",
  completed: "bg-sage-50 border-sage-100 text-sage-400",
};

function WeeklyCalendar({ sessions, onSelect }: { sessions: SessionRow[]; onSelect: (id: number) => void }) {
  const [weekStart, setWeekStart] = useState(() => mondayOfWeek(tzDateKey(new Date().toISOString())));

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const byDay = new Map<string, SessionRow[]>();
  for (const s of sessions) {
    const key = tzDateKey(s.start_time);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(s);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());
  }

  const rangeLabel = `${dayMonthLabel(weekStart)} – ${dayMonthLabel(addDays(weekStart, 6), true)}`;

  return (
    <div className="mt-8">
      <div className="flex items-center gap-2 mb-3">
        <h2 className="font-medium text-sage-800 flex-1">Weekly calendar</h2>
        <button
          onClick={() => setWeekStart((d) => addDays(d, -7))}
          className="w-8 h-8 flex items-center justify-center rounded-full border border-sage-200 bg-white hover:border-sage-400"
          aria-label="Previous week"
        >
          ‹
        </button>
        <span className="text-sm text-sage-600 w-40 text-center">{rangeLabel}</span>
        <button
          onClick={() => setWeekStart((d) => addDays(d, 7))}
          className="w-8 h-8 flex items-center justify-center rounded-full border border-sage-200 bg-white hover:border-sage-400"
          aria-label="Next week"
        >
          ›
        </button>
        <button
          onClick={() => setWeekStart(mondayOfWeek(tzDateKey(new Date().toISOString())))}
          className="text-sm text-sage-600 underline"
        >
          This week
        </button>
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-7 gap-2 min-w-[700px]">
          {days.map((d) => {
            const key = toDateKey(d);
            const daySessions = byDay.get(key) ?? [];
            const isToday = key === tzDateKey(new Date().toISOString());
            return (
              <div key={key} className={`rounded-lg border p-2 min-h-[8rem] ${isToday ? "border-sage-400 bg-sage-50/50" : "border-sage-200 bg-white"}`}>
                <div className="text-xs font-medium text-sage-500 mb-1">
                  {WEEKDAY_LABELS[(d.getUTCDay() + 6) % 7]}{" "}
                  {dayMonthLabel(d)}
                </div>
                <div className="space-y-1">
                  {daySessions.length === 0 && <p className="text-xs text-sage-300">—</p>}
                  {daySessions.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => onSelect(s.id)}
                      className={`w-full text-left text-xs rounded-md border px-1.5 py-1 hover:shadow-sm ${
                        CALENDAR_STATUS_STYLE[s.status] ?? "bg-white border-sage-200 text-sage-700"
                      }`}
                    >
                      <div className="font-medium">{formatDayTime(s.start_time)} {s.class_name}</div>
                      <div className="text-[11px] opacity-80">
                        {s.instructor_name ?? "—"} · {LEVEL_SHORT[s.level]} · {s.booked_count}/{s.capacity_override ?? s.class_capacity}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// -- Import schedule from a photo (AI-assisted) -----------------------------------

const DAY_INDEX: Record<string, number> = {
  monday: 0,
  tuesday: 1,
  wednesday: 2,
  thursday: 3,
  friday: 4,
  saturday: 5,
  sunday: 6,
};

interface ImportRow extends Omit<ParsedScheduleSession, "level"> {
  include: boolean;
  level: ClassLevel | ""; // "" = use the class type's level
  classTypeId: string;
  instructorName: string;
  time: string;
  durationMinutes: number;
}

function nextMonday(): string {
  const d = new Date();
  const day = d.getDay(); // 0 = Sunday
  const diff = day === 1 ? 0 : ((8 - day) % 7) || 7;
  d.setDate(d.getDate() + (day === 1 ? 0 : diff));
  return d.toISOString().slice(0, 10);
}

function ScheduleImportPanel({
  classTypes,
  instructors,
  onImported,
}: {
  classTypes: ClassTypeRow[];
  instructors: { id: number; name: string }[];
  onImported: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [weekStart, setWeekStart] = useState(nextMonday());
  const [creating, setCreating] = useState(false);

  function matchClassTypeId(name: string): string {
    const norm = (v: string) =>
      v.toLowerCase().replace(/&/g, " and ").replace(/\b(class|yoga)\b/g, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    const target = norm(name);
    if (!target) return "";
    const compact = (v: string) => v.replace(/\s/g, "");
    const scored = classTypes.map((ct) => {
      const n = norm(ct.name);
      let score = 0;
      if (n === target || compact(n) === compact(target)) score = 100;
      else if (n && (compact(n).includes(compact(target)) || compact(target).includes(compact(n)))) score = 60;
      else {
        const a = new Set(n.split(" "));
        const b = target.split(" ");
        const shared = b.filter((w) => a.has(w)).length;
        score = (shared / Math.max(a.size, b.length)) * 50;
      }
      return { ct, score };
    });
    const best = scored.sort((x, y) => y.score - x.score)[0];
    return best && best.score >= 25 ? String(best.ct.id) : "";
  }

  async function handleFile(file: File) {
    setBusy(true);
    setModelUsed(null);
    setError(null);
    setRows([]);
    try {
      const imageBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const { sessions, model } = await adminApi.parseScheduleImage(imageBase64);
      setModelUsed(model ?? null);
      setRows(
        sessions.map((s) => ({
          ...s,
          include: true,
          classTypeId: matchClassTypeId(s.className),
          instructorName: s.instructorName ?? "",
          time: s.time ?? "09:00",
          durationMinutes: s.durationMinutes ?? 60,
          level: s.level ?? "",
        }))
      );
      if (sessions.length === 0) setError("Couldn't find any sessions in that image — try a clearer photo.");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function updateRow(i: number, patch: Partial<ImportRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function createSessions() {
    setCreating(true);
    setError(null);
    try {
      const instructorIdByName = new Map<string, number>(
        instructors.map((i) => [i.name.toLowerCase(), i.id] as const)
      );
      for (const row of rows) {
        if (!row.include || !row.classTypeId) continue;

        let instructorId: number | null = null;
        const name = row.instructorName.trim();
        if (name) {
          const existing = instructorIdByName.get(name.toLowerCase());
          if (existing) {
            instructorId = existing;
          } else {
            const { instructor } = await adminApi.createInstructor({ name });
            instructorIdByName.set(name.toLowerCase(), instructor.id);
            instructorId = instructor.id;
          }
        }

        const validDate = row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && !isNaN(new Date(`${row.date}T00:00:00`).getTime());
        const dateStr = validDate ? (row.date as string) : (() => {
          const base = new Date(`${weekStart}T00:00:00`);
          const dayKey = (row.dayOfWeek ?? "").toLowerCase().match(/[a-z]+/)?.[0] ?? "";
          const offset = DAY_INDEX[dayKey] ?? 0;
          base.setDate(base.getDate() + offset);
          const pad = (n: number) => String(n).padStart(2, "0");
          return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
        })();
        const timeMatch = (row.time ?? "").match(/(\d{1,2})\s*[.:]\s*(\d{2})/);
        const timeStr = timeMatch ? `${timeMatch[1].padStart(2, "0")}:${timeMatch[2]}` : "09:00";
        const start = new Date(`${dateStr}T${timeStr}:00`);
        if (isNaN(start.getTime())) throw new Error(`Invalid date/time for "${row.className}" (${dateStr} ${row.time})`);
        const end = new Date(start.getTime() + row.durationMinutes * 60000);

        // Only store a per-session level when it differs from the class type's own level.
        const typeLevel = classTypes.find((ct) => ct.id === Number(row.classTypeId))?.level;
        await adminApi.createSession({
          classTypeId: Number(row.classTypeId),
          instructorId,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          level: row.level && row.level !== typeLevel ? row.level : null,
        });
      }
      setRows([]);
      setOpen(false);
      onImported();
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mb-4 bg-white p-3 rounded-lg border border-sage-200">
      <button onClick={() => setOpen((o) => !o)} className="text-sm font-medium text-sage-700">
        {open ? "▾" : "▸"} Import schedule from a photo
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-sage-500">
            Upload a photo of a printed timetable or whiteboard — AI will read the teachers and class times so you
            can review and create them as real sessions below.
          </p>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
            }}
            className="text-sm"
          />
          {busy && <p className="text-sm text-sage-500">Reading image…</p>}
          {modelUsed && !busy && <p className="text-xs text-sage-400">Read by: {modelUsed}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}

          {rows.length > 0 && (
            <>
              <div className="flex items-center gap-2 text-sm">
                <label>Week starting (Monday):</label>
                <input
                  type="date"
                  value={weekStart}
                  onChange={(e) => setWeekStart(e.target.value)}
                  className="border border-sage-200 rounded-md px-2 py-1"
                />
                <span className="text-sage-400">— used for rows extracted as a day-of-week (e.g. "Monday")</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-sage-100 text-left">
                    <tr>
                      <th className="p-1"></th>
                      <th className="p-1">Extracted name</th>
                      <th className="p-1">Class type</th>
                      <th className="p-1">Level</th>
                      <th className="p-1">Instructor</th>
                      <th className="p-1">Day/Date</th>
                      <th className="p-1">Time</th>
                      <th className="p-1">Minutes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i} className="border-t border-sage-100">
                        <td className="p-1">
                          <input
                            type="checkbox"
                            checked={row.include}
                            onChange={(e) => updateRow(i, { include: e.target.checked })}
                          />
                        </td>
                        <td className="p-1">{row.className}</td>
                        <td className="p-1">
                          <select
                            value={row.classTypeId}
                            onChange={(e) => updateRow(i, { classTypeId: e.target.value })}
                            className="border border-sage-200 rounded-md px-1 py-0.5"
                          >
                            <option value="">Choose…</option>
                            {classTypes.map((ct) => (
                              <option key={ct.id} value={ct.id}>
                                {ct.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1">
                          <select
                            value={row.level}
                            onChange={(e) => updateRow(i, { level: e.target.value as ClassLevel | "" })}
                            className="border border-sage-200 rounded-md px-1 py-0.5"
                          >
                            <option value="">Class default</option>
                            {LEVEL_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1">
                          <input
                            value={row.instructorName}
                            onChange={(e) => updateRow(i, { instructorName: e.target.value })}
                            placeholder="Instructor"
                            className="w-28 border border-sage-200 rounded-md px-1 py-0.5"
                          />
                        </td>
                        <td className="p-1 text-sage-500">{row.date ?? row.dayOfWeek ?? "—"}</td>
                        <td className="p-1">
                          <input
                            type="time"
                            value={row.time}
                            onChange={(e) => updateRow(i, { time: e.target.value })}
                            className="border border-sage-200 rounded-md px-1 py-0.5"
                          />
                        </td>
                        <td className="p-1">
                          <input
                            type="number"
                            value={row.durationMinutes}
                            onChange={(e) => updateRow(i, { durationMinutes: Number(e.target.value) })}
                            className="w-16 border border-sage-200 rounded-md px-1 py-0.5"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                onClick={() => void createSessions()}
                disabled={creating || rows.every((r) => !r.include || !r.classTypeId)}
                className="bg-sage-500 disabled:bg-sage-200 text-white px-3 py-1.5 rounded-md text-sm"
              >
                {creating ? "Creating…" : `Create ${rows.filter((r) => r.include && r.classTypeId).length} session(s)`}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// -- Members -----------------------------------------------------------------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const EMPTY_MEMBER_FORM = {
  displayName: "",
  nickname: "",
  firstName: "",
  lastName: "",
  phone: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  birthMonth: "",
  birthYear: "",
  notes: "",
};

function memberToForm(m: MemberRow): typeof EMPTY_MEMBER_FORM {
  return {
    displayName: m.display_name,
    nickname: m.nickname ?? "",
    firstName: m.first_name ?? "",
    lastName: m.last_name ?? "",
    phone: m.phone ?? "",
    emergencyContactName: m.emergency_contact_name ?? "",
    emergencyContactPhone: m.emergency_contact_phone ?? "",
    birthMonth: m.birth_month ? String(m.birth_month) : "",
    birthYear: m.birth_year ? String(m.birth_year) : "",
    notes: m.notes ?? "",
  };
}

function MemberProfile({ member: m }: { member: MemberRow }) {
  const birth = m.birth_month
    ? `${MONTH_NAMES[m.birth_month - 1]}${m.birth_year ? ` ${m.birth_year}` : ""}`
    : m.birth_year
      ? String(m.birth_year)
      : null;
  const emergency = [m.emergency_contact_name, m.emergency_contact_phone].filter(Boolean).join(" · ");
  const rows: [string, string | null][] = [
    ["Nickname", m.nickname],
    ["First name", m.first_name],
    ["Last name", m.last_name],
    ["Contact phone", m.phone],
    ["Emergency contact", emergency || null],
    ["Born", birth],
  ];
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-sm mt-1">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-sage-400">{label}</dt>
          <dd className={value ? "text-sage-700" : "text-sage-300"}>{value ?? "—"}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

type MemberFilter = "all" | "active" | "expiring" | "pending_activation" | "no_package" | "new" | "walk_in" | "coupon_guest";
type MemberSortKey = "nickname" | "expires" | "attended";

const NEW_MEMBER_DAYS = 30;

const MEMBER_FILTERS: { key: MemberFilter; label: string; title?: string }[] = [
  { key: "all", label: "All Members" },
  { key: "active", label: "Active Package" },
  { key: "expiring", label: "Expiring Soon", title: "Active package ending within 7 days" },
  { key: "pending_activation", label: "Pending Activation", title: "Paid, but the package hasn't started yet" },
  { key: "no_package", label: "No Active Package", title: "Never bought one, expired, used up, or awaiting payment" },
  { key: "new", label: "New Members", title: `Joined in the last ${NEW_MEMBER_DAYS} days` },
  { key: "walk_in", label: "Walk-in Members", title: "Added by an admin, no LINE login yet" },
  { key: "coupon_guest", label: "Coupon Guests", title: "Friends a member brought with their birthday coupon" },
];

const PACKAGE_STATUS_STYLE: Record<MemberPackageStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "text-emerald-700" },
  expiring: { label: "Expiring soon", className: "text-orange-600 font-medium" },
  pending_activation: { label: "Pending activation", className: "text-sky-700" },
  pending_payment: { label: "Awaiting payment", className: "text-amber-700" },
  expired: { label: "Expired / used up", className: "text-red-600" },
  none: { label: "No package", className: "text-sage-400" },
};

function parseServerTime(v: string): number {
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(" ", "T") + "Z");
}

function memberMatchesFilter(m: MemberSummaryRow, f: MemberFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "active":
      return m.package_status === "active" || m.package_status === "expiring";
    case "expiring":
      return m.package_status === "expiring";
    case "pending_activation":
      return m.package_status === "pending_activation";
    case "no_package":
      return m.package_status === "none" || m.package_status === "expired" || m.package_status === "pending_payment";
    case "new":
      return Date.now() - parseServerTime(m.created_at) <= NEW_MEMBER_DAYS * 24 * 60 * 60 * 1000;
    case "walk_in":
      return !m.line_user_id;
    case "coupon_guest":
      return m.guest_of_user_id != null;
  }
}

function filterMembers(items: MemberSummaryRow[], f: MemberFilter, search: string): MemberSummaryRow[] {
  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  return items.filter((m) => {
    if (!memberMatchesFilter(m, f)) return false;
    if (!q) return true;
    const text = [m.display_name, m.nickname, m.first_name, m.last_name, [m.first_name, m.last_name].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return text.includes(q) || (qDigits.length >= 3 && (m.phone ?? "").replace(/\D/g, "").includes(qDigits));
  });
}

function memberSortName(m: MemberSummaryRow): string {
  return (m.nickname || m.first_name || m.display_name).toLowerCase();
}

/** Members without a date always sort to the bottom, whichever direction. */
function sortMembers(rows: MemberSummaryRow[], sort: { key: MemberSortKey; dir: 1 | -1 }): MemberSummaryRow[] {
  const dateOf = (m: MemberSummaryRow) => {
    const v = sort.key === "expires" ? m.package_expires_at : m.last_attended_at;
    return v ? parseServerTime(v) : null;
  };
  return [...rows].sort((a, b) => {
    if (sort.key === "nickname") return memberSortName(a).localeCompare(memberSortName(b)) * sort.dir;
    const da = dateOf(a);
    const db = dateOf(b);
    if (da == null || db == null) return da == null && db == null ? memberSortName(a).localeCompare(memberSortName(b)) : da == null ? 1 : -1;
    return (da - db) * sort.dir;
  });
}

function MemberListToolbar({
  items,
  filter,
  onFilter,
  search,
  onSearch,
  addOpen,
  onToggleAdd,
}: {
  items: MemberSummaryRow[];
  filter: MemberFilter;
  onFilter: (f: MemberFilter) => void;
  search: string;
  onSearch: (s: string) => void;
  addOpen: boolean;
  onToggleAdd: () => void;
}) {
  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          placeholder="Search by name, nickname or phone…"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="flex-1 min-w-[14rem] max-w-md border border-sage-200 rounded-md px-2 py-1"
        />
        <button
          onClick={onToggleAdd}
          className={`ml-auto px-3 py-1 rounded-md text-sm ${addOpen ? "bg-sage-100 text-sage-700" : "bg-sage-500 text-white"}`}
        >
          + Add Walk-in Member
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {MEMBER_FILTERS.map((f) => {
          const count = items.filter((m) => memberMatchesFilter(m, f.key)).length;
          const on = filter === f.key;
          return (
            <button
              key={f.key}
              title={f.title}
              onClick={() => onFilter(f.key)}
              className={`px-2.5 py-1 rounded-full text-xs border ${on ? "bg-sage-500 text-white border-sage-500" : "bg-white text-sage-700 border-sage-200 hover:border-sage-400"}`}
            >
              {f.label} <span className={on ? "text-sage-100" : "text-sage-400"}>({count})</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MemberTable({
  rows,
  sort,
  onSort,
  onOpen,
}: {
  rows: MemberSummaryRow[];
  sort: { key: MemberSortKey; dir: 1 | -1 };
  onSort: (s: { key: MemberSortKey; dir: 1 | -1 }) => void;
  onOpen: (id: number) => void;
}) {
  function header(label: string, key?: MemberSortKey) {
    if (!key) return <th className="px-2 py-1.5 font-medium">{label}</th>;
    const on = sort.key === key;
    return (
      <th className="px-2 py-1.5 font-medium">
        <button
          onClick={() => onSort({ key, dir: on ? (sort.dir === 1 ? -1 : 1) : key === "nickname" ? 1 : -1 })}
          className={`inline-flex items-center gap-0.5 hover:text-sage-800 ${on ? "text-sage-800" : ""}`}
        >
          {label}
          <span className="text-[10px]">{on ? (sort.dir === 1 ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    );
  }
  return (
    <div className="overflow-x-auto bg-white border border-sage-200 rounded-lg">
      <table className="w-full text-sm">
        <thead className="bg-sage-50 text-left text-xs text-sage-500 whitespace-nowrap">
          <tr>
            {header("Nickname", "nickname")}
            {header("Full Name")}
            {header("LINE Name")}
            {header("Phone")}
            {header("Active Package")}
            {header("Credits Left")}
            {header("Expires", "expires")}
            {header("Package Status")}
            {header("Last Attended", "attended")}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const st = PACKAGE_STATUS_STYLE[m.package_status];
            const hasPkg = m.package_status !== "none";
            const fullName = [m.first_name, m.last_name].filter(Boolean).join(" ");
            return (
              <tr
                key={m.id}
                onClick={() => onOpen(m.id)}
                className="border-t border-sage-100 hover:bg-sage-50 cursor-pointer whitespace-nowrap"
              >
                <td className="px-2 py-1.5 font-medium">{m.nickname || <span className="text-sage-300">—</span>}</td>
                <td className="px-2 py-1.5">{fullName || <span className="text-sage-300">—</span>}</td>
                <td className="px-2 py-1.5 text-sage-600">
                  {m.line_user_id ? m.display_name : <span className="text-amber-600 text-xs">{m.guest_of_user_id != null ? "coupon guest" : "walk-in"}{m.display_name ? ` · ${m.display_name}` : ""}</span>}
                </td>
                <td className="px-2 py-1.5 text-sage-600">{m.phone || <span className="text-sage-300">—</span>}</td>
                <td className="px-2 py-1.5 max-w-[14rem] truncate" title={m.package_name ?? undefined}>
                  {m.package_name ?? <span className="text-sage-300">—</span>}
                </td>
                <td className="px-2 py-1.5">
                  {!hasPkg ? <span className="text-sage-300">—</span> : m.credits_total == null ? "Unlimited" : `${m.credits_remaining} / ${m.credits_total}`}
                </td>
                <td className={`px-2 py-1.5 ${m.package_status === "expiring" ? st.className : ""}`}>
                  {m.package_expires_at ? formatDate(m.package_expires_at) : <span className="text-sage-300">—</span>}
                </td>
                <td className={`px-2 py-1.5 ${st.className}`}>{st.label}</td>
                <td className="px-2 py-1.5 text-sage-600">
                  {m.last_attended_at ? formatDate(m.last_attended_at) : <span className="text-sage-300">—</span>}
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={9} className="px-2 py-6 text-center text-sage-400">
                No members match.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function MembersTab() {
  const [items, setItems] = useState<MemberSummaryRow[]>([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<MemberFilter>("all");
  const [sort, setSort] = useState<{ key: MemberSortKey; dir: 1 | -1 }>({ key: "nickname", dir: 1 });
  const [addOpen, setAddOpen] = useState(false);
  const [detail, setDetail] = useState<MemberDetail | null>(null);
  const [form, setForm] = useState({ displayName: "", phone: "" });
  const [packages, setPackages] = useState<PackageCatalogRow[]>([]);
  const [grantModalOpen, setGrantModalOpen] = useState(false);
  const [grantPackageId, setGrantPackageId] = useState("");
  const [grantNote, setGrantNote] = useState("");
  const [grantPaidAt, setGrantPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [grantActivationDeadline, setGrantActivationDeadline] = useState("");
  const [grantStartDate, setGrantStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [editingMember, setEditingMember] = useState(false);
  const [memberForm, setMemberForm] = useState(EMPTY_MEMBER_FORM);
  const [editingPkgId, setEditingPkgId] = useState<number | null>(null);
  const [pkgForm, setPkgForm] = useState({ total: "", used: "", expires: "", status: "active", activationDeadline: "", purchased: "", started: "" });
  const [extendingPkgId, setExtendingPkgId] = useState<number | null>(null);
  const [extendForm, setExtendForm] = useState({ days: "", reason: "" });
  const [extending, setExtending] = useState(false);
  const [showAllPackages, setShowAllPackages] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [addClassOpen, setAddClassOpen] = useState(false);

  async function saveMember() {
    if (!detail) return;
    setMemberError(null);
    try {
      await adminApi.updateMember(detail.member.id, {
        displayName: memberForm.displayName.trim(),
        nickname: memberForm.nickname,
        firstName: memberForm.firstName,
        lastName: memberForm.lastName,
        phone: memberForm.phone,
        emergencyContactName: memberForm.emergencyContactName,
        emergencyContactPhone: memberForm.emergencyContactPhone,
        birthMonth: memberForm.birthMonth || null,
        birthYear: memberForm.birthYear || null,
        notes: memberForm.notes,
      });
      setEditingMember(false);
      setDetail(await adminApi.getMember(detail.member.id));
      load();
    } catch (e) {
      setMemberError(String(e));
    }
  }

  function startEditPackage(mp: MemberPackageRow) {
    setEditingPkgId(mp.id);
    setPkgForm({
      total: mp.credits_total == null ? "" : String(mp.credits_total),
      used: String(mp.credits_used),
      expires: mp.expires_at ? mp.expires_at.slice(0, 10) : "",
      status: mp.status === "expired" || mp.status === "cancelled" ? mp.status : "active",
      activationDeadline: mp.activation_deadline ?? "",
      purchased: studioDateKey(mp.purchased_at),
      started: mp.activated_at ? studioDateKey(mp.activated_at) : "",
    });
  }

  /** Changing the start date moves the expiry by the same number of days, keeping the validity length.
   * Clearing it means "not started yet": the expiry is worked out again at their first booking. */
  function changeStartDate(value: string) {
    const prev = pkgForm.started;
    let expires = pkgForm.expires;
    if (!value) {
      expires = "";
    } else if (prev && expires) {
      const deltaDays = (Date.parse(value) - Date.parse(prev)) / 86_400_000;
      expires = new Date(Date.parse(expires) + deltaDays * 86_400_000).toISOString().slice(0, 10);
    }
    setPkgForm({ ...pkgForm, started: value, expires });
  }

  async function savePackage(mp: MemberPackageRow) {
    if (!detail) return;
    setMemberError(null);
    try {
      await adminApi.updateMemberPackage(mp.id, {
        creditsTotal: pkgForm.total.trim() === "" ? null : Number(pkgForm.total),
        creditsUsed: Number(pkgForm.used || 0),
        expiresAt: pkgForm.expires ? new Date(`${pkgForm.expires}T23:59:59`).toISOString() : null,
        status: pkgForm.status,
        // Each date is saved on its own; a blank start date means "not started yet".
        ...(pkgForm.purchased !== studioDateKey(mp.purchased_at) ? { purchasedAt: pkgForm.purchased } : {}),
        ...(pkgForm.started !== (mp.activated_at ? studioDateKey(mp.activated_at) : "")
          ? { activatedAt: pkgForm.started || null }
          : {}),
      });
      // Applied after the edit above, since setting a deadline recomputes the expiry.
      if (pkgForm.activationDeadline !== (mp.activation_deadline ?? "")) {
        await adminApi.setActivationDeadline(mp.id, pkgForm.activationDeadline || null);
      }
      setEditingPkgId(null);
      setDetail(await adminApi.getMember(detail.member.id));
    } catch (e) {
      setMemberError(String(e));
    }
  }

  function startExtendPackage(mp: MemberPackageRow) {
    setEditingPkgId(null);
    setExtendingPkgId(mp.id);
    setExtendForm({ days: "", reason: "" });
  }

  async function extendPackage(mp: MemberPackageRow) {
    if (!detail) return;
    setMemberError(null);
    setExtending(true);
    try {
      await adminApi.extendPackage(mp.id, Number(extendForm.days), extendForm.reason.trim());
      setExtendingPkgId(null);
      setDetail(await adminApi.getMember(detail.member.id));
    } catch (e) {
      setMemberError(String(e));
    } finally {
      setExtending(false);
    }
  }

  async function removePackage(mp: MemberPackageRow) {
    if (!detail) return;
    if (!window.confirm(`Remove "${mp.package_name}" from ${detail.member.display_name}?`)) return;
    setMemberError(null);
    try {
      const r = await adminApi.deleteMemberPackage(mp.id);
      if (r.cancelled) window.alert("This package has bookings or payments linked to it, so it was marked cancelled instead of deleted. The member can no longer use it.");
      setDetail(await adminApi.getMember(detail.member.id));
    } catch (e) {
      setMemberError(String(e));
    }
  }
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSearch, setMergeSearch] = useState("");
  const [mergeResults, setMergeResults] = useState<MemberRow[]>([]);
  const [mergeError, setMergeError] = useState<string | null>(null);

  useEffect(() => {
    if (!mergeOpen) return;
    adminApi.listMembers(mergeSearch.trim() || undefined).then((r) => setMergeResults(r.members.filter((m) => m.line_user_id)));
  }, [mergeOpen, mergeSearch]);

  async function mergeInto(target: MemberRow) {
    if (!detail) return;
    const walkIn = detail.member;
    if (!window.confirm(`Merge walk-in "${walkIn.display_name}" into LINE account "${target.display_name}"?\n\nTheir packages, bookings and coupons move to the LINE account and the walk-in record is deleted. This cannot be undone.`)) return;
    setMergeError(null);
    try {
      await adminApi.mergeMembers(walkIn.id, target.id);
      setMergeOpen(false);
      setMergeSearch("");
      load();
      setDetail(await adminApi.getMember(target.id));
    } catch (e) {
      setMergeError(String(e));
    }
  }

  function load() {
    adminApi.listMemberSummaries().then((r) => setItems(r.members));
  }
  useEffect(load, []);
  useEffect(() => {
    adminApi.listPackageCatalog().then((r) => setPackages(r.packages));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await adminApi.createMember(form);
    setForm({ displayName: "", phone: "" });
    setAddOpen(false);
    load();
  }

  async function openDetail(id: number) {
    setMergeOpen(false);
    setMergeError(null);
    setShowAllPackages(false);
    setGrantModalOpen(false);
    setAddClassOpen(false);
    setDetail(await adminApi.getMember(id));
  }

  async function removeMemberBooking(bookingId: number) {
    if (!detail) return;
    if (!window.confirm(REMOVE_BOOKING_CONFIRM(detail.member.display_name))) return;
    setMemberError(null);
    try {
      await adminApi.removeBooking(bookingId);
    } catch (err) {
      setMemberError((err as Error).message);
    }
    setDetail(await adminApi.getMember(detail.member.id));
  }

  function openGrantModal() {
    setGrantPackageId("");
    setGrantNote("");
    setGrantPaidAt(new Date().toISOString().slice(0, 10));
    setGrantActivationDeadline("");
    setGrantStartDate(new Date().toISOString().slice(0, 10));
    setGrantError(null);
    setGrantModalOpen(true);
  }

  async function reloadDetail() {
    if (!detail) return;
    setDetail(await adminApi.getMember(detail.member.id));
  }

  async function grant() {
    if (!detail || !grantPackageId) return;
    setGrantError(null);
    setGranting(true);
    try {
      await adminApi.grantPackage(
        detail.member.id,
        Number(grantPackageId),
        true,
        grantNote.trim() || undefined,
        grantPaidAt,
        grantActivationDeadline || undefined,
        grantActivationDeadline ? undefined : grantStartDate || null
      );
      setGrantModalOpen(false);
      setDetail(await adminApi.getMember(detail.member.id));
      load();
    } catch (e) {
      setGrantError(String(e));
    } finally {
      setGranting(false);
    }
  }

  async function changeRole(role: string) {
    if (!detail) return;
    await adminApi.updateMember(detail.member.id, { role });
    setDetail(await adminApi.getMember(detail.member.id));
    load();
  }

  return (
    <div>
      <MemberListToolbar
        items={items}
        filter={filter}
        onFilter={setFilter}
        search={search}
        onSearch={setSearch}
        addOpen={addOpen}
        onToggleAdd={() => setAddOpen((o) => !o)}
      />
      {addOpen && (
        <form
          onSubmit={(e) => void submit(e)}
          className="flex flex-wrap items-center gap-2 mb-3 bg-white p-3 rounded-lg border border-sage-200 max-w-2xl"
        >
          <input
            required
            autoFocus
            placeholder="Full name"
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            className="border border-sage-200 rounded-md px-2 py-1"
          />
          <input
            placeholder="Phone"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="border border-sage-200 rounded-md px-2 py-1"
          />
          <button className="bg-sage-500 text-white px-3 py-1 rounded-md">Add walk-in member</button>
          <button type="button" onClick={() => setAddOpen(false)} className="text-sm text-sage-600 underline">
            Cancel
          </button>
        </form>
      )}
      <MemberTable rows={sortMembers(filterMembers(items, filter, search), sort)} sort={sort} onSort={setSort} onOpen={(id) => void openDetail(id)} />

      {detail && (
        <div className="fixed inset-0 z-50 bg-white overflow-y-auto">
          <div className="max-w-3xl mx-auto p-4 md:p-6">
            <button onClick={() => setDetail(null)} className="text-sm text-sage-600 underline mb-4">
              ← Back to members
            </button>
            {editingMember ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveMember();
                }}
                className="space-y-2 mb-2"
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["nickname", "Nickname"],
                      ["firstName", "First name"],
                      ["lastName", "Last name"],
                      ["phone", "Contact phone number"],
                      ["emergencyContactName", "Emergency contact name"],
                      ["emergencyContactPhone", "Emergency contact phone number"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block text-xs text-sage-500">
                      {label}
                      <input
                        type={key.toLowerCase().includes("phone") ? "tel" : "text"}
                        maxLength={100}
                        value={memberForm[key]}
                        onChange={(e) => setMemberForm({ ...memberForm, [key]: e.target.value })}
                        className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                      />
                    </label>
                  ))}
                  <label className="block text-xs text-sage-500">
                    Birth month and year
                    <span className="flex gap-2">
                      <select
                        value={memberForm.birthMonth}
                        onChange={(e) => setMemberForm({ ...memberForm, birthMonth: e.target.value })}
                        className="block flex-1 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                      >
                        <option value="">Month</option>
                        {MONTH_NAMES.map((m, i) => (
                          <option key={m} value={String(i + 1)}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        placeholder="Year"
                        min={1900}
                        max={new Date().getFullYear()}
                        value={memberForm.birthYear}
                        onChange={(e) => setMemberForm({ ...memberForm, birthYear: e.target.value })}
                        className="block w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                      />
                    </span>
                  </label>
                  <label className="block text-xs text-sage-500">
                    LINE display name
                    <input
                      required
                      value={memberForm.displayName}
                      onChange={(e) => setMemberForm({ ...memberForm, displayName: e.target.value })}
                      className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                    />
                    {detail.member.line_user_id && <span className="text-sage-400">Updated from LINE each time they log in</span>}
                  </label>
                </div>
                {memberError && <p className="text-red-600 text-sm">{memberError}</p>}
                <textarea placeholder="Notes" value={memberForm.notes} onChange={(e) => setMemberForm({ ...memberForm, notes: e.target.value })} className="w-full border border-sage-200 rounded-md px-2 py-1 text-sm" rows={2} />
                <div className="flex gap-3 text-sm">
                  <button className="bg-sage-500 text-white px-3 py-1 rounded-md">Save</button>
                  <button type="button" onClick={() => setEditingMember(false)} className="text-sage-600 underline">Cancel</button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex items-start gap-2">
                  <h2 className="font-semibold text-2xl flex-1">{detail.member.display_name}</h2>
                  <button
                    onClick={() => {
                      setMemberForm(memberToForm(detail.member));
                      setEditingMember(true);
                    }}
                    className="text-sm text-sage-600 underline"
                  >
                    Edit details
                  </button>
                </div>
                <MemberProfile member={detail.member} />
                {detail.member.notes && <p className="text-sm text-sage-500 italic whitespace-pre-line">{detail.member.notes}</p>}
              </>
            )}

            <div className="grid grid-cols-2 gap-3 mt-3 max-w-sm">
              <div className="bg-sage-50 border border-sage-100 rounded-lg p-3">
                <p className="text-2xl font-semibold text-sage-800">{detail.stats.totalBookings}</p>
                <p className="text-xs text-sage-500">Total classes booked</p>
              </div>
              <div className="bg-sage-50 border border-sage-100 rounded-lg p-3">
                <p className="text-2xl font-semibold text-sage-800">{detail.stats.bookingsLast30Days}</p>
                <p className="text-xs text-sage-500">Booked in last 30 days</p>
              </div>
            </div>

            <div className="text-sm text-sage-500 mt-3 flex items-center gap-2">
              <label htmlFor="member-role">Role:</label>
              <select
                id="member-role"
                value={detail.member.role}
                onChange={(e) => void changeRole(e.target.value)}
                className="border border-sage-200 rounded-md px-2 py-0.5 text-sm"
              >
                <option value="customer">customer</option>
                <option value="instructor">instructor</option>
                <option value="admin">admin</option>
              </select>
            </div>

            {!detail.member.line_user_id && detail.member.role === "customer" && (
              <div className="mt-3 border border-amber-200 bg-amber-50 rounded-md p-2 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-amber-700 flex-1">
                    Walk-in (no LINE login yet)
                    {detail.member.guest_of_user_id != null && " · a friend brought with a member's birthday coupon"}
                  </span>
                  <button onClick={() => setMergeOpen((o) => !o)} className="text-sage-700 underline">
                    {mergeOpen ? "Close" : "Merge into LINE account…"}
                  </button>
                </div>
                {mergeOpen && (
                  <div className="mt-2 space-y-1">
                    <input
                      placeholder="Search the person's LINE account by name or phone…"
                      value={mergeSearch}
                      onChange={(e) => setMergeSearch(e.target.value)}
                      className="w-full border border-sage-200 rounded-md px-2 py-1"
                    />
                    {mergeError && <p className="text-red-600">{mergeError}</p>}
                    <ul className="max-h-40 overflow-y-auto space-y-1">
                      {mergeResults.length === 0 && <li className="text-sage-400">No LINE accounts found.</li>}
                      {mergeResults.map((m) => (
                        <li key={m.id}>
                          <button
                            onClick={() => void mergeInto(m)}
                            className="w-full text-left bg-white border border-sage-200 rounded-md px-2 py-1 hover:border-sage-400"
                          >
                            {m.display_name} <span className="text-sage-400">· joined {formatDate(m.created_at)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex gap-2 items-center flex-wrap">
              <button onClick={openGrantModal} className="text-sm bg-sage-500 text-white px-3 py-1.5 rounded-md">
                Grant package…
              </button>
              <button onClick={() => setAddClassOpen(true)} className="text-sm bg-sage-500 text-white px-3 py-1.5 rounded-md">
                Add to a class…
              </button>
            </div>

            {addClassOpen && (
              <AddClassModal
                member={detail.member}
                memberPackages={detail.memberPackages}
                onClose={() => setAddClassOpen(false)}
                onAdded={async () => {
                  setAddClassOpen(false);
                  await reloadDetail();
                }}
              />
            )}

            {grantModalOpen && (
              <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
                <div className="bg-white rounded-lg p-4 w-full max-w-sm space-y-3">
                  <h3 className="font-medium">Grant package to {detail.member.display_name}</h3>
                  <label className="block text-xs text-sage-500">
                    Package
                    <select
                      autoFocus
                      value={grantPackageId}
                      onChange={(e) => setGrantPackageId(e.target.value)}
                      className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
                    >
                      <option value="">Select a package…</option>
                      {packages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs text-sage-500">
                    Note (optional)
                    <input
                      placeholder="Note"
                      maxLength={100}
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                      className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
                    />
                  </label>
                  <label className="block text-xs text-sage-500">
                    Paid on
                    <input
                      type="date"
                      value={grantPaidAt}
                      onChange={(e) => setGrantPaidAt(e.target.value)}
                      className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
                    />
                  </label>
                  {!grantActivationDeadline && (
                    <label className="block text-xs text-sage-500">
                      Start date
                      <input
                        type="date"
                        value={grantStartDate}
                        onChange={(e) => setGrantStartDate(e.target.value)}
                        className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
                      />
                      <span className="block mt-0.5 text-sage-400">
                        Leave blank if they haven't started yet — the package then starts at their first booking.
                      </span>
                    </label>
                  )}
                  <label className="block text-xs text-sage-500">
                    Activation deadline (optional)
                    <input
                      type="date"
                      value={grantActivationDeadline}
                      onChange={(e) => setGrantActivationDeadline(e.target.value)}
                      className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
                    />
                    <span className="block mt-0.5 text-sage-400">
                      If set, validity starts at their first booking, or on this date if they haven't booked by then.
                    </span>
                  </label>
                  {grantError && <p className="text-red-600 text-sm">{grantError}</p>}
                  <div className="flex justify-end gap-3 pt-1">
                    <button onClick={() => setGrantModalOpen(false)} className="text-sm text-sage-600 underline">
                      Cancel
                    </button>
                    <button
                      onClick={() => void grant()}
                      disabled={!grantPackageId || granting}
                      className="text-sm bg-sage-500 text-white px-3 py-1.5 rounded-md disabled:bg-sage-200"
                    >
                      {granting ? "Granting…" : "Grant (mark paid)"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 mt-4">
              <h3 className="font-medium">Packages</h3>
              <label className="text-xs text-sage-500 flex items-center gap-1">
                <input type="checkbox" checked={showAllPackages} onChange={(e) => setShowAllPackages(e.target.checked)} />
                Show all (incl. old/cancelled)
              </label>
            </div>
            <div className="overflow-x-auto border border-sage-100 rounded-md">
              <table className="w-full text-sm">
                <thead className="bg-sage-50 text-left text-sage-500">
                  <tr>
                    <th className="p-2 font-medium whitespace-nowrap">Package No.</th>
                    <th className="p-2 font-medium">Package</th>
                    <th className="p-2 font-medium">Status</th>
                    <th className="p-2 font-medium">Credits</th>
                    <th className="p-2 font-medium">Purchased</th>
                    <th className="p-2 font-medium">Start Date</th>
                    <th className="p-2 font-medium">Expires</th>
                    <th className="p-2 font-medium">Note</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {detail.memberPackages
                    .filter((mp) => showAllPackages || mp.status === "active")
                    .map((mp) => (
                      <Fragment key={mp.id}>
                        <tr className="border-t border-sage-100 align-top">
                          <td className="p-2 whitespace-nowrap tabular-nums text-sage-600">{packageNumber(mp) ?? "—"}</td>
                          <td className="p-2 font-medium">{mp.package_name}</td>
                          <td className="p-2">
                            {mp.status}
                            {mp.expiry_extension_flagged_at && <span className="text-amber-600"> ⚠ extension flagged</span>}
                          </td>
                          <td className="p-2">{mp.credits_total != null ? `${mp.credits_total - mp.credits_used}/${mp.credits_total}` : "unlimited"}</td>
                          <td className="p-2 text-sage-500">{formatDate(mp.purchased_at)}</td>
                          <td className="p-2 text-sage-500">
                            {mp.activated_at ? formatDate(mp.activated_at) : <span className="text-amber-700">Not Started</span>}
                          </td>
                          <td className="p-2 text-sage-500">
                            {mp.activation_deadline && !mp.activated_at && mp.status === "active" ? (
                              <span className="text-amber-700">start by {formatDate(mp.activation_deadline)}</span>
                            ) : mp.expires_at ? (
                              formatDate(mp.expires_at)
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="p-2 italic text-sage-600">{mp.note || "—"}</td>
                          <td className="p-2 whitespace-nowrap space-x-3">
                            <button
                              onClick={() => {
                                setExtendingPkgId(null);
                                if (editingPkgId === mp.id) setEditingPkgId(null);
                                else startEditPackage(mp);
                              }}
                              className="text-sage-600 underline"
                            >
                              {editingPkgId === mp.id ? "Close" : "Edit"}
                            </button>
                            {(mp.status === "active" || mp.status === "expired") && mp.expires_at && (
                              <button
                                onClick={() => (extendingPkgId === mp.id ? setExtendingPkgId(null) : startExtendPackage(mp))}
                                className="text-sage-600 underline"
                              >
                                {extendingPkgId === mp.id ? "Close" : "Extend"}
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                const v = window.prompt("Package note", mp.note ?? "");
                                if (v === null) return;
                                await adminApi.updatePackageNote(mp.id, v);
                                setDetail(await adminApi.getMember(detail.member.id));
                              }}
                              className="text-sage-600 underline"
                            >
                              Note
                            </button>
                            <button onClick={() => void removePackage(mp)} className="text-red-500 underline">
                              Remove
                            </button>
                          </td>
                        </tr>
                        {detail.expiryExtensions
                          .filter((x) => x.member_package_id === mp.id)
                          .map((x) => (
                            <tr key={`ext-${x.id}`} className="text-xs text-sage-500">
                              <td colSpan={9} className="px-2 pb-1">
                                ↳ Extended {x.days != null ? `+${x.days} day${x.days === 1 ? "" : "s"}` : ""} on {formatDate(x.created_at)}
                                {" "}({formatDate(x.old_expires_at)} → {formatDate(x.new_expires_at)})
                                {x.admin_name && <> by {x.admin_name}</>}
                                {x.reason && <span className="italic"> — {x.reason}</span>}
                              </td>
                            </tr>
                          ))}
                        {extendingPkgId === mp.id && mp.expires_at && (
                          <tr className="border-t border-sage-100 bg-sage-50">
                            <td colSpan={9} className="p-2">
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void extendPackage(mp);
                                }}
                                className="flex flex-wrap gap-2 items-end"
                              >
                                <label className="text-xs text-sage-500">
                                  Extend by (days)
                                  <input
                                    type="number"
                                    min={1}
                                    max={365}
                                    required
                                    value={extendForm.days}
                                    onChange={(e) => setExtendForm({ ...extendForm, days: e.target.value })}
                                    className="block w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                                  />
                                </label>
                                <label className="text-xs text-sage-500 flex-1 min-w-48">
                                  Reason
                                  <input
                                    required
                                    maxLength={500}
                                    placeholder="e.g. injured, away for work"
                                    value={extendForm.reason}
                                    onChange={(e) => setExtendForm({ ...extendForm, reason: e.target.value })}
                                    className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800"
                                  />
                                </label>
                                <button
                                  disabled={extending || !(Number(extendForm.days) >= 1) || !extendForm.reason.trim()}
                                  className="bg-sage-500 text-white px-3 py-1 rounded-md text-sm disabled:bg-sage-200"
                                >
                                  {extending ? "Extending…" : "Extend"}
                                </button>
                                {Number.isInteger(Number(extendForm.days)) && Number(extendForm.days) >= 1 && (
                                  <p className="w-full text-xs text-sage-500">
                                    {mp.activation_deadline && !mp.activated_at
                                      ? `Not started yet: ${extendForm.days} extra day(s) will be added to its validity once it starts.`
                                      : `New expiry: ${formatDate(new Date(new Date(mp.expires_at).getTime() + Number(extendForm.days) * 86_400_000))}`}
                                  </p>
                                )}
                              </form>
                            </td>
                          </tr>
                        )}
                        {editingPkgId === mp.id && (
                          <tr className="border-t border-sage-100 bg-sage-50">
                            <td colSpan={9} className="p-2">
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void savePackage(mp);
                                }}
                                className="flex flex-wrap gap-2 items-end"
                              >
                                <label className="text-xs text-sage-500">
                                  Total classes
                                  <input type="number" min={0} placeholder="unlimited" value={pkgForm.total} onChange={(e) => setPkgForm({ ...pkgForm, total: e.target.value })} className="block w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                </label>
                                <label className="text-xs text-sage-500">
                                  Classes used
                                  <input type="number" min={0} value={pkgForm.used} onChange={(e) => setPkgForm({ ...pkgForm, used: e.target.value })} className="block w-24 border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                </label>
                                <label className="text-xs text-sage-500">
                                  Purchased
                                  <input type="date" required value={pkgForm.purchased} onChange={(e) => setPkgForm({ ...pkgForm, purchased: e.target.value })} className="block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                </label>
                                <label className="text-xs text-sage-500" title="Changing the start date moves the expiry by the same number of days. Leave blank if they haven't started: the package starts at their first booking.">
                                  Start date
                                  <span className="flex gap-1 items-center">
                                    <input type="date" value={pkgForm.started} onChange={(e) => changeStartDate(e.target.value)} className="block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                    {pkgForm.started && (
                                      <button type="button" onClick={() => changeStartDate("")} className="text-sage-600 underline">
                                        clear
                                      </button>
                                    )}
                                  </span>
                                  {!pkgForm.started && <span className="block text-sage-400">Not started — starts at first booking</span>}
                                </label>
                                <label className="text-xs text-sage-500">
                                  Expires
                                  <input type="date" value={pkgForm.expires} onChange={(e) => setPkgForm({ ...pkgForm, expires: e.target.value })} className="block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                </label>
                                <label className="text-xs text-sage-500" title="Date by which the member must start using the package. Validity starts at their first booking, or on this date if unused.">
                                  Activation deadline
                                  <input type="date" value={pkgForm.activationDeadline} onChange={(e) => setPkgForm({ ...pkgForm, activationDeadline: e.target.value })} className="block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800" />
                                </label>
                                <label className="text-xs text-sage-500">
                                  Status
                                  <select value={pkgForm.status} onChange={(e) => setPkgForm({ ...pkgForm, status: e.target.value })} className="block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800">
                                    <option value="active">active</option>
                                    <option value="expired">expired</option>
                                    <option value="cancelled">cancelled</option>
                                  </select>
                                </label>
                                <button className="bg-sage-500 text-white px-3 py-1 rounded-md text-sm">Save</button>
                              </form>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  {detail.memberPackages.filter((mp) => showAllPackages || mp.status === "active").length === 0 && (
                    <tr>
                      <td colSpan={9} className="p-2 text-sage-400">
                        No packages{showAllPackages ? "" : " — try “Show all”"}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {memberError && !editingMember && <p className="text-red-600 text-sm mt-1">{memberError}</p>}

            {detail.packageEligibility.length > 0 && (
              <PackageEligibilityPanel
                memberId={detail.member.id}
                rows={detail.packageEligibility}
                onChange={async () => setDetail(await adminApi.getMember(detail.member.id))}
              />
            )}

            <h3 className="font-medium mt-4">Recent bookings</h3>
            <div className="overflow-x-auto mt-1">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-sage-500">
                    <th className="p-2 font-medium">Class date</th>
                    <th className="p-2 font-medium">Start time</th>
                    <th className="p-2 font-medium">Class</th>
                    <th className="p-2 font-medium">Status</th>
                    <th className="p-2 font-medium">Added by</th>
                    <th className="p-2 font-medium">Date &amp; time added</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {[...detail.bookingHistory]
                    .sort((a, b) => new Date(b.start_time).getTime() - new Date(a.start_time).getTime())
                    .slice(0, 10)
                    .map((b) => (
                      <tr key={b.id} className="border-t border-sage-100 align-top">
                        <td className="p-2 whitespace-nowrap">{formatDate(b.start_time, { timeZone: STUDIO_TZ })}</td>
                        <td className="p-2 whitespace-nowrap">{formatClockTime(b.start_time)}</td>
                        <td className="p-2 font-medium">{b.class_name}</td>
                        <td className="p-2">
                          <BookingStatusBadge status={b.status} />
                          {b.added_retroactively ? (
                            <span className="block mt-1 text-xs text-amber-700">Added retroactively</span>
                          ) : null}
                        </td>
                        <td className="p-2 text-sage-600">{b.added_by_name ?? "Member"}</td>
                        <td className="p-2 whitespace-nowrap text-sage-500">
                          {formatDateTime(`${b.created_at.replace(" ", "T")}Z`, { timeZone: STUDIO_TZ })}
                        </td>
                        <td className="p-2 text-right">
                          {REMOVABLE_BOOKING_STATUSES.includes(b.status) && (
                            <button
                              onClick={() => void removeMemberBooking(b.id)}
                              className="text-xs text-red-500 hover:underline"
                              title="Delete this booking (entered by mistake) and refund the credit"
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  {detail.bookingHistory.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-2 text-sage-400">
                        No bookings yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <BirthdayCouponsPanel member={detail.member} coupons={detail.birthdayCoupons} onChange={() => void reloadDetail()} />
          </div>
        </div>
      )}
    </div>
  );
}

// -- Birthday coupons on the member detail page (section 16) ------------------------

function BirthdayCouponsPanel({
  member,
  coupons,
  onChange,
}: {
  member: MemberRow;
  coupons: AdminBirthdayCoupon[];
  onChange: () => void;
}) {
  const [issuing, setIssuing] = useState(false);
  const [editing, setEditing] = useState<AdminBirthdayCoupon | null>(null);
  const [booking, setBooking] = useState<AdminBirthdayCoupon | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="mt-4">
      <div className="flex items-center gap-3">
        <h3 className="font-medium">Birthday coupons</h3>
        <span className="text-xs text-sage-500">
          {member.birth_month
            ? `Birth month: ${MONTH_NAMES[member.birth_month - 1]} (coupon issued automatically on the 1st, if switched on in Settings)`
            : "No birth month set (edit the member to add it)"}
        </span>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {coupons.length === 0 && <p className="text-sm text-sage-400">None yet.</p>}
      <ul className="text-sm space-y-1 mt-1">
        {coupons.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-2">
            <span className={c.status === "active" ? "text-sage-800" : "text-sage-400"}>
              {c.status === "active" ? "Ready to use" : c.status === "used" ? "Used" : "Expired"}
            </span>
            <span className="text-sage-500">
              {c.birthday_year ? `${c.birthday_year} birthday` : "extra"} · issued {formatDate(c.issued_at)}
              {c.status !== "used" && ` · last day ${formatDate(c.expires_at)}`}
            </span>
            {c.status === "used" && c.used_class_name && c.used_class_start && (
              <span className="text-sage-500">
                · {c.used_class_name}, {formatDateTime(c.used_class_start)}
                {c.used_for_guest ? ` · for friend ${c.used_by_name}` : c.used_by_name ? ` · ${c.used_by_name}` : ""}
              </span>
            )}
            {c.status === "active" && (
              <button onClick={() => setBooking(c)} className="text-sage-600 underline">
                Book a class…
              </button>
            )}
            {c.status !== "used" && (
              <>
                <button onClick={() => setEditing(c)} className="text-sage-600 underline">
                  Change last day
                </button>
                <button
                  onClick={() => {
                    if (confirm("Remove this coupon?")) void run(() => adminApi.deleteBirthdayCoupon(c.id));
                  }}
                  className="text-red-500 underline"
                >
                  Remove
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <button onClick={() => setIssuing(true)} className="mt-2 text-sm text-sage-600 underline">
        Issue birthday coupon…
      </button>

      {issuing && (
        <PromptModal
          title="Issue a birthday coupon: last valid day (leave empty for the end of this month, plus any extra months from Settings)"
          type="date"
          submitLabel="Issue coupon"
          onSubmit={(value) => {
            setIssuing(false);
            void run(() => adminApi.issueBirthdayCoupon(member.id, value || undefined));
          }}
          onClose={() => setIssuing(false)}
        />
      )}
      {editing && (
        <PromptModal
          title={`New last valid day (currently ${formatDate(editing.expires_at)})`}
          type="date"
          required
          onSubmit={(value) => {
            const id = editing.id;
            setEditing(null);
            void run(() => adminApi.setBirthdayCouponExpiry(id, value));
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {booking && (
        <CouponBookModal
          member={member}
          coupon={booking}
          onClose={() => setBooking(null)}
          onBooked={() => {
            setBooking(null);
            onChange();
          }}
        />
      )}
    </div>
  );
}

/** Admin books a class with a member's birthday coupon, for the member or for a friend by name. */
function CouponBookModal({
  member,
  coupon,
  onClose,
  onBooked,
}: {
  member: MemberRow;
  coupon: AdminBirthdayCoupon;
  onClose: () => void;
  onBooked: () => void;
}) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [sessionId, setSessionId] = useState("");
  const [forFriend, setForFriend] = useState(false);
  const [friendName, setFriendName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .listSessions()
      .then((r) => setSessions(r.sessions))
      .catch((e) => setError(String(e)));
  }, []);

  const upcoming = (sessions ?? [])
    .filter((s) => s.status !== "cancelled_by_studio" && new Date(s.start_time).getTime() > Date.now())
    .sort((a, b) => a.start_time.localeCompare(b.start_time))
    .slice(0, 200);

  async function submit() {
    if (!sessionId) return;
    if (forFriend && !friendName.trim()) {
      setError("Enter the friend's name");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await adminApi.bookBirthdayCoupon(coupon.id, Number(sessionId), forFriend ? friendName.trim() : undefined);
      onBooked();
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg p-4 w-full max-w-md space-y-3">
        <h3 className="font-medium">Book a class with {member.display_name}&apos;s birthday coupon</h3>
        <select
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value)}
          className="w-full border border-sage-200 rounded-md px-2 py-1 text-sm"
        >
          <option value="">{sessions ? "Choose a class…" : "Loading classes…"}</option>
          {upcoming.map((s) => (
            <option key={s.id} value={s.id}>
              {formatDateTime(s.start_time)} · {s.class_name}
              {s.instructor_name ? ` · ${s.instructor_name}` : ""}
            </option>
          ))}
        </select>
        <div className="text-sm space-y-1">
          <label className="flex items-center gap-2">
            <input type="radio" checked={!forFriend} onChange={() => setForFriend(false)} />
            For {member.display_name}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={forFriend} onChange={() => setForFriend(true)} />
            For a friend (no account needed)
          </label>
          {forFriend && (
            <input
              value={friendName}
              onChange={(e) => setFriendName(e.target.value)}
              maxLength={60}
              placeholder="Friend's name"
              className="w-full border border-sage-200 rounded-md px-2 py-1"
            />
          )}
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="text-sm px-3 py-1.5 text-sage-600">
            Cancel
          </button>
          <button
            onClick={() => void submit()}
            disabled={!sessionId || submitting}
            className="text-sm bg-sage-500 disabled:bg-sage-200 text-white px-3 py-1.5 rounded-md"
          >
            {submitting ? "Booking…" : "Book"}
          </button>
        </div>
      </div>
    </div>
  );
}

// -- Add a member to a class, including past ones (manual booking / backfill) -----

const ADD_CLASS_RANGES = ["upcoming", "past", "all"] as const;
type AddClassRange = (typeof ADD_CLASS_RANGES)[number];

/** Members-only packages (e.g. 1 Month (Renewal)): can this member buy them, and admin overrides. */
function PackageEligibilityPanel({
  memberId,
  rows,
  onChange,
}: {
  memberId: number;
  rows: PackageEligibilityRow[];
  onChange: () => Promise<void>;
}) {
  const [untilDates, setUntilDates] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(packageId: number, fn: () => Promise<unknown>) {
    setBusy(packageId);
    setError(null);
    try {
      await fn();
      await onChange();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  function status(r: PackageEligibilityRow): string {
    if (r.override && !r.override.allowed) return "Blocked by admin";
    if (r.eligible) {
      const by = r.deadline ? `can buy until ${formatDateTime(r.deadline, { timeZone: STUDIO_TZ })}` : "can buy (no deadline)";
      return r.override ? `${by} — allowed by admin` : by;
    }
    if (r.qualifyingExpiresAt) return `Not eligible — deadline passed (package expired ${formatDate(r.qualifyingExpiresAt, { timeZone: STUDIO_TZ })})`;
    return "Not eligible — no qualifying package";
  }

  return (
    <div className="mt-4">
      <h3 className="font-medium">Members-only packages</h3>
      <ul className="text-sm mt-1 space-y-2">
        {rows.map((r) => (
          <li key={r.packageId} className="border border-sage-100 rounded-md p-2">
            <p>
              <span className="font-medium">{r.packageName}</span>:{" "}
              <span className={r.eligible ? "text-sage-700" : "text-amber-700"}>{status(r)}</span>
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs">
              <input
                type="date"
                value={untilDates[r.packageId] ?? ""}
                onChange={(e) => setUntilDates({ ...untilDates, [r.packageId]: e.target.value })}
                className="border border-sage-200 rounded-md px-2 py-0.5"
                title="Last day they may buy (leave empty for no deadline)"
              />
              <button
                disabled={busy === r.packageId}
                onClick={() =>
                  void run(r.packageId, () =>
                    adminApi.setPackageEligibility(memberId, r.packageId, {
                      allowed: true,
                      eligibleUntil: untilDates[r.packageId] || null,
                    })
                  )
                }
                className="bg-sage-500 disabled:bg-sage-200 text-white px-2 py-0.5 rounded-md"
              >
                Allow{untilDates[r.packageId] ? " until date" : ""}
              </button>
              <button
                disabled={busy === r.packageId}
                onClick={() => void run(r.packageId, () => adminApi.setPackageEligibility(memberId, r.packageId, { allowed: false }))}
                className="text-red-600 underline"
              >
                Block
              </button>
              {r.override && (
                <button
                  disabled={busy === r.packageId}
                  onClick={() => void run(r.packageId, () => adminApi.clearPackageEligibility(memberId, r.packageId))}
                  className="text-sage-600 underline"
                >
                  Reset to automatic
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="text-red-600 text-sm mt-1">{error}</p>}
    </div>
  );
}

function AddClassModal({
  member,
  memberPackages,
  onClose,
  onAdded,
}: {
  member: MemberRow;
  memberPackages: MemberPackageRow[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [range, setRange] = useState<AddClassRange>("upcoming");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const activePackages = memberPackages.filter((mp) => mp.status === "active");
  // Default to the usable package that expires first, so adding a member deducts a credit
  // unless the admin deliberately picks "No package".
  const [packageId, setPackageId] = useState(() => {
    const usable = activePackages
      .filter((mp) => mp.credits_total == null || mp.credits_used < mp.credits_total)
      .sort((a, b) => (a.expires_at ?? "9999").localeCompare(b.expires_at ?? "9999"));
    return usable[0] ? String(usable[0].id) : "";
  });
  const [status, setStatus] = useState<"confirmed" | "attended" | "no_show">("confirmed");
  const [statusTouched, setStatusTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .listSessions()
      .then((r) => setSessions(r.sessions))
      .catch((e) => setLoadError(String(e)));
  }, []);

  const selected = sessions?.find((s) => s.id === selectedId) ?? null;

  useEffect(() => {
    if (!selected || statusTouched) return;
    setStatus(new Date(selected.start_time).getTime() <= Date.now() ? "attended" : "confirmed");
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const todayKey = tzDateKey(new Date().toISOString());
  const q = search.trim().toLowerCase();
  const filtered = (sessions ?? [])
    .filter((s) => {
      if (s.status === "cancelled_by_studio") return false;
      const day = tzDateKey(s.start_time);
      if (dateFrom || dateTo) {
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      } else if (range === "upcoming" && new Date(s.start_time).getTime() < Date.now()) return false;
      else if (range === "past" && new Date(s.start_time).getTime() >= Date.now()) return false;
      if (q && !`${s.class_name} ${s.instructor_name ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      const d = new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
      return range === "past" && !dateFrom && !dateTo ? -d : d;
    })
    .slice(0, 200);

  async function submit() {
    if (!selectedId) return;
    setSubmitting(true);
    setError(null);
    try {
      await adminApi.addMemberBooking(member.id, {
        classSessionId: selectedId,
        memberPackageId: packageId ? Number(packageId) : null,
        status,
      });
      onAdded();
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg p-4 w-full max-w-2xl space-y-3 max-h-[90vh] overflow-y-auto">
        <h3 className="font-medium">Add {member.display_name} to a class</h3>
        <p className="text-xs text-sage-500 -mt-2">
          Includes classes that have already happened — useful for backfilling a booking made outside the app.
        </p>

        <div className="flex flex-wrap gap-2 items-center text-sm">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search class or instructor…"
            className="flex-1 min-w-[10rem] border border-sage-200 rounded-md px-2 py-1"
          />
          {ADD_CLASS_RANGES.map((r) => (
            <button
              key={r}
              onClick={() => {
                setRange(r);
                setDateFrom("");
                setDateTo("");
              }}
              className={`px-2.5 py-1 rounded-full border ${
                !dateFrom && !dateTo && range === r ? "bg-sage-500 text-white border-sage-500" : "border-sage-200 text-sage-600"
              }`}
            >
              {r[0].toUpperCase() + r.slice(1)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 items-center text-sm">
          <span className="text-sage-400">From</span>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-sage-200 rounded-md px-2 py-0.5" />
          <span className="text-sage-400">to</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-sage-200 rounded-md px-2 py-0.5" />
          {(dateFrom || dateTo) && (
            <button onClick={() => { setDateFrom(""); setDateTo(""); }} className="text-sage-600 underline">
              Clear dates
            </button>
          )}
        </div>

        {loadError && <p className="text-red-600 text-sm">{loadError}</p>}
        <div className="border border-sage-100 rounded-md max-h-64 overflow-y-auto divide-y divide-sage-100">
          {sessions === null && <p className="p-3 text-sage-400 text-sm">Loading classes…</p>}
          {sessions !== null && filtered.length === 0 && <p className="p-3 text-sage-400 text-sm">No classes match these filters.</p>}
          {filtered.map((s) => {
            const started = new Date(s.start_time).getTime() <= Date.now();
            return (
              <button
                key={s.id}
                onClick={() => {
                  setSelectedId(s.id);
                  setStatusTouched(false);
                }}
                className={`w-full text-left px-3 py-2 text-sm flex justify-between items-center gap-2 ${
                  selectedId === s.id ? "bg-sage-50" : "hover:bg-sage-50/50"
                }`}
              >
                <span>
                  <span className="font-medium">{s.class_name}</span>
                  {s.instructor_name && <span className="text-sage-400"> · {s.instructor_name}</span>}
                  <span className="block text-xs text-sage-500">
                    {formatDateTime(s.start_time)}
                    {started && <span className="text-sage-400"> · past</span>}
                  </span>
                </span>
                <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full border ${CALENDAR_STATUS_STYLE[s.status] ?? "bg-white border-sage-200 text-sage-700"}`}>
                  {s.booked_count}/{s.capacity_override ?? s.class_capacity}
                </span>
              </button>
            );
          })}
        </div>

        {selected && (
          <div className="border border-sage-200 rounded-md p-3 bg-sage-50 text-sm space-y-2">
            <p className="font-medium text-sage-800">
              {selected.class_name} — {formatDateTime(selected.start_time)}
            </p>
            <label className="block text-xs text-sage-500">
              Package to deduct a credit from
              <select
                value={packageId}
                onChange={(e) => setPackageId(e.target.value)}
                className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
              >
                <option value="">No package (comp / manual)</option>
                {activePackages.map((mp) => (
                  <option key={mp.id} value={mp.id}>
                    {mp.package_name}
                    {mp.credits_total != null ? ` (${mp.credits_total - mp.credits_used}/${mp.credits_total} left)` : " (unlimited)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-sage-500">
              Status
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as typeof status);
                  setStatusTouched(true);
                }}
                className="block w-full border border-sage-200 rounded-md px-2 py-1 text-sm mt-0.5"
              >
                <option value="confirmed">Confirmed (booked, hasn't happened yet)</option>
                <option value="attended">Attended</option>
                <option value="no_show">No-show</option>
              </select>
            </label>
          </div>
        )}

        {error && <p className="text-red-600 text-sm">{error}</p>}
        <div className="flex justify-end gap-3 pt-1">
          <button onClick={onClose} className="text-sm text-sage-600 underline">
            Cancel
          </button>
          <button
            onClick={() => void submit()}
            disabled={!selectedId || submitting}
            className="text-sm bg-sage-500 text-white px-3 py-1.5 rounded-md disabled:bg-sage-200"
          >
            {submitting ? "Adding…" : "Add to class"}
          </button>
        </div>
      </div>
    </div>
  );
}

// -- Package catalog ------------------------------------------------------------

const EMPTY_PACKAGE_FORM = {
  name: "",
  price: "",
  credits: "",
  validityValue: "",
  validityUnit: "month" as "day" | "month",
  maxBookingsPerDay: "",
  weekendOnly: false,
  classTypeIds: [] as number[],
  renewable: false,
  shared: false,
  oneTimePerPerson: false,
  maxPerMember: "", // empty = no limit
  birthdayDiscount: false, // birthday discount applies in the member's birth month
  sortOrder: "0",
  saleStartsAt: "", // Thailand wall-clock "YYYY-MM-DDTHH:mm"; empty = on sale immediately
  saleEndsAt: "", // Thailand wall-clock "YYYY-MM-DDTHH:mm"; empty = no deadline
  requiresPackageIds: [] as number[], // members-only: holders of these can buy until their package expires
};

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

/** UTC ISO -> "YYYY-MM-DDTHH:mm" in Thailand time, for a datetime-local input. */
function toBangkokInput(iso: string): string {
  return new Date(new Date(iso).getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 16);
}

function packageToForm(p: PackageCatalogRow): typeof EMPTY_PACKAGE_FORM {
  return {
    name: p.name,
    price: String(p.price_cents / 100),
    credits: p.credits == null ? "" : String(p.credits),
    validityValue: p.validity_value == null ? "" : String(p.validity_value),
    validityUnit: p.validity_unit ?? "month",
    maxBookingsPerDay: p.max_bookings_per_day == null ? "" : String(p.max_bookings_per_day),
    weekendOnly: !!p.eligible_days,
    classTypeIds: p.eligible_class_type_ids ? (JSON.parse(p.eligible_class_type_ids) as number[]) : [],
    renewable: !!p.renewable,
    shared: !!p.shared,
    oneTimePerPerson: !!p.one_time_per_person,
    maxPerMember: p.max_per_member == null ? "" : String(p.max_per_member),
    birthdayDiscount: !!p.birthday_discount,
    sortOrder: String(p.sort_order ?? 0),
    saleStartsAt: p.sale_starts_at ? toBangkokInput(p.sale_starts_at) : "",
    saleEndsAt: p.sale_ends_at ? toBangkokInput(p.sale_ends_at) : "",
    requiresPackageIds: p.requires_package_ids ? (JSON.parse(p.requires_package_ids) as number[]) : [],
  };
}

function PackageCatalogTab() {
  const [items, setItems] = useState<PackageCatalogRow[]>([]);
  const [classTypes, setClassTypes] = useState<ClassTypeRow[]>([]);
  // null = form closed, "new" = adding, number = editing that package
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_PACKAGE_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function load() {
    adminApi.listPackageCatalog().then((r) => setItems(r.packages));
  }
  useEffect(load, []);
  useEffect(() => {
    adminApi.listClassTypes().then((r) => setClassTypes(r.classTypes));
  }, []);

  async function toggleActive(p: PackageCatalogRow) {
    await adminApi.updatePackage(p.id, { active: p.active ? 0 : 1 });
    load();
  }

  async function remove(p: PackageCatalogRow) {
    if (!confirm(`Remove "${p.name}" from the package list? Members who already bought it can keep using it until it expires.`)) return;
    try {
      await adminApi.deletePackage(p.id);
      if (editing === p.id) setEditing(null);
      load();
    } catch (err) {
      alert(String(err));
    }
  }

  function open(target: PackageCatalogRow | "new") {
    setError(null);
    if (target === "new") {
      setForm(EMPTY_PACKAGE_FORM);
      setEditing("new");
    } else {
      setForm(packageToForm(target));
      setEditing(target.id);
    }
  }

  const optionalInt = (v: string) => (v.trim() === "" ? null : Math.round(Number(v)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const price = Number(form.price);
    if (!form.name.trim() || !Number.isFinite(price) || price < 0) {
      setError("Name and a valid price are required");
      return;
    }
    if (form.saleStartsAt && form.saleEndsAt && form.saleStartsAt >= form.saleEndsAt) {
      setError("Sale end must be after sale start");
      return;
    }
    const maxPerMember = optionalInt(form.maxPerMember);
    if (maxPerMember != null && !(maxPerMember >= 1)) {
      setError("Max per member must be 1 or more (leave it empty for no limit)");
      return;
    }
    const body = {
      name: form.name.trim(),
      priceCents: Math.round(price * 100),
      credits: optionalInt(form.credits),
      validityValue: optionalInt(form.validityValue),
      validityUnit: form.validityUnit,
      maxBookingsPerDay: optionalInt(form.maxBookingsPerDay),
      eligibleDays: form.weekendOnly ? ["sat", "sun", "holiday"] : null,
      eligibleClassTypeIds: form.classTypeIds.length ? form.classTypeIds : null,
      renewable: form.renewable && form.credits.trim() !== "" ? 1 : 0, // unlimited packages have nothing to roll over
      shared: form.shared ? 1 : 0,
      oneTimePerPerson: form.oneTimePerPerson ? 1 : 0,
      maxPerMember: optionalInt(form.maxPerMember),
      birthdayDiscount: form.birthdayDiscount ? 1 : 0,
      sortOrder: optionalInt(form.sortOrder) ?? 0,
      saleStartsAt: form.saleStartsAt || null,
      saleEndsAt: form.saleEndsAt || null,
      requiresPackageIds: form.requiresPackageIds,
    };
    setSaving(true);
    try {
      if (editing === "new") await adminApi.createPackage(body);
      else if (editing != null) await adminApi.updatePackage(editing, body);
      setEditing(null);
      load();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  const input = "block border border-sage-200 rounded-md px-2 py-1 text-sm text-sage-800";

  return (
    <div>
      {editing === null ? (
        <button onClick={() => open("new")} className="mb-4 bg-sage-500 text-white px-3 py-1.5 rounded-md text-sm">
          Add package
        </button>
      ) : (
        <form onSubmit={(e) => void save(e)} className="mb-4 bg-white p-3 rounded-lg border border-sage-200 space-y-3">
          <h3 className="font-medium">{editing === "new" ? "New package" : "Edit package"}</h3>
          <div className="flex flex-wrap gap-3">
            <label className="text-xs text-sage-500">
              Name
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={`${input} w-56`} placeholder="e.g. 10 Classes" />
            </label>
            <label className="text-xs text-sage-500">
              Price (THB)
              <input required type="number" min={0} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className={`${input} w-28`} />
            </label>
            <label className="text-xs text-sage-500">
              Classes
              <input type="number" min={1} value={form.credits} onChange={(e) => setForm({ ...form, credits: e.target.value })} className={`${input} w-24`} placeholder="unlimited" />
            </label>
            <label className="text-xs text-sage-500">
              Valid for
              <span className="flex gap-1">
                <input type="number" min={1} value={form.validityValue} onChange={(e) => setForm({ ...form, validityValue: e.target.value })} className={`${input} w-20`} placeholder="no limit" />
                <select value={form.validityUnit} onChange={(e) => setForm({ ...form, validityUnit: e.target.value as "day" | "month" })} className={input}>
                  <option value="month">months</option>
                  <option value="day">days</option>
                </select>
              </span>
            </label>
            <label className="text-xs text-sage-500">
              Max bookings / day
              <input type="number" min={1} value={form.maxBookingsPerDay} onChange={(e) => setForm({ ...form, maxBookingsPerDay: e.target.value })} className={`${input} w-24`} placeholder="no limit" />
            </label>
            <label className="text-xs text-sage-500">
              Max per member
              <input type="number" min={1} value={form.maxPerMember} onChange={(e) => setForm({ ...form, maxPerMember: e.target.value })} className={`${input} w-24`} placeholder="no limit" />
            </label>
            <label className="text-xs text-sage-500">
              Sort order
              <input type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} className={`${input} w-20`} />
            </label>
            <label className="text-xs text-sage-500">
              Sale starts (Thailand time)
              <span className="flex gap-1 items-center">
                <input type="datetime-local" value={form.saleStartsAt} onChange={(e) => setForm({ ...form, saleStartsAt: e.target.value })} className={input} />
                {form.saleStartsAt && (
                  <button type="button" onClick={() => setForm({ ...form, saleStartsAt: "" })} className="text-sage-600 underline">
                    clear
                  </button>
                )}
              </span>
            </label>
            <label className="text-xs text-sage-500">
              Sale ends (Thailand time)
              <span className="flex gap-1 items-center">
                <input type="datetime-local" value={form.saleEndsAt} onChange={(e) => setForm({ ...form, saleEndsAt: e.target.value })} className={input} />
                {form.saleEndsAt && (
                  <button type="button" onClick={() => setForm({ ...form, saleEndsAt: "" })} className="text-sage-600 underline">
                    clear
                  </button>
                )}
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.weekendOnly} onChange={(e) => setForm({ ...form, weekendOnly: e.target.checked })} />
              Weekends &amp; holidays only
            </label>
            <label
              className={`flex items-center gap-1 ${form.credits.trim() === "" ? "opacity-50" : ""}`}
              title={
                form.credits.trim() === ""
                  ? "Only class-based packages can be renewable: unlimited packages have no remaining classes to roll over"
                  : "Within a week of expiry, holders can buy a new package and roll their remaining classes into it"
              }
            >
              <input
                type="checkbox"
                checked={form.renewable && form.credits.trim() !== ""}
                disabled={form.credits.trim() === ""}
                onChange={(e) => setForm({ ...form, renewable: e.target.checked })}
              />
              Renewable{form.credits.trim() === "" && " (class-based only)"}
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.shared} onChange={(e) => setForm({ ...form, shared: e.target.checked })} />
              Shared (multiple members)
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={form.oneTimePerPerson} onChange={(e) => setForm({ ...form, oneTimePerPerson: e.target.checked })} />
              Trial (one per name &amp; phone)
            </label>
            <label className="flex items-center gap-1" title="Members pay the birthday price (set in Settings) during their birth month">
              <input type="checkbox" checked={form.birthdayDiscount} onChange={(e) => setForm({ ...form, birthdayDiscount: e.target.checked })} />
              Birthday discount
            </label>
          </div>
          {classTypes.length > 0 && (
            <fieldset className="text-sm">
              <legend className="text-xs text-sage-500 mb-1">Valid for class types (none ticked = all)</legend>
              <div className="flex flex-wrap gap-3">
                {classTypes.map((ct) => (
                  <label key={ct.id} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={form.classTypeIds.includes(ct.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          classTypeIds: e.target.checked ? [...form.classTypeIds, ct.id] : form.classTypeIds.filter((id) => id !== ct.id),
                        })
                      }
                    />
                    {ct.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <fieldset className="text-sm">
            <legend className="text-xs text-sage-500 mb-1">
              Members only — who can see and buy this (none ticked = everyone). A member holding one of these can buy it
              up to their package's expiry date; adjust individual members from their member page.
            </legend>
            <div className="flex flex-wrap gap-3">
              {items
                .filter((p) => p.id !== editing)
                .map((p) => (
                  <label key={p.id} className={`flex items-center gap-1 ${p.active ? "" : "text-sage-400"}`}>
                    <input
                      type="checkbox"
                      checked={form.requiresPackageIds.includes(p.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          requiresPackageIds: e.target.checked
                            ? [...form.requiresPackageIds, p.id]
                            : form.requiresPackageIds.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.name}
                  </label>
                ))}
            </div>
            {editing !== "new" && editing != null && (
              <label className="flex items-center gap-1 mt-1">
                <input
                  type="checkbox"
                  checked={form.requiresPackageIds.includes(editing)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      requiresPackageIds: e.target.checked
                        ? [...form.requiresPackageIds, editing]
                        : form.requiresPackageIds.filter((id) => id !== editing),
                    })
                  }
                />
                This package itself (holders can renew again)
              </label>
            )}
          </fieldset>
          {error && <p className="text-red-600 text-sm">{error}</p>}
          <div className="flex gap-3">
            <button disabled={saving} className="bg-sage-500 disabled:bg-sage-200 text-white px-3 py-1.5 rounded-md text-sm">
              {saving ? "Saving…" : editing === "new" ? "Create package" : "Save changes"}
            </button>
            <button type="button" onClick={() => setEditing(null)} className="text-sm text-sage-600 underline">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm bg-white rounded-lg overflow-hidden border border-sage-200">
          <thead className="bg-sage-100 text-left">
            <tr>
              <th className="p-2">Name</th>
              <th className="p-2">Price</th>
              <th className="p-2">Credits</th>
              <th className="p-2">Validity</th>
              <th className="p-2">Renewable</th>
              <th className="p-2">Shared</th>
              <th className="p-2">Limit / member</th>
              <th className="p-2">Active</th>
              <th className="p-2">Sale</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id} className="border-t border-sage-100">
                <td className="p-2">
                  {p.name}
                  {p.requires_package_ids && <span className="ml-2 text-xs text-amber-700">members only</span>}
                  {!!p.birthday_discount && <span className="ml-2 text-xs text-rose-600">🎂 birthday discount</span>}
                </td>
                <td className="p-2">
                  {(p.price_cents / 100).toFixed(2)} {p.currency}
                </td>
                <td className="p-2">{p.credits ?? "Unlimited"}</td>
                <td className="p-2">{p.validity_value ? `${p.validity_value} ${p.validity_unit}` : "—"}</td>
                <td className="p-2">{p.renewable && p.credits != null ? "Yes" : "No"}</td>
                <td className="p-2">{p.shared ? "Yes" : "No"}</td>
                <td className="p-2 whitespace-nowrap">
                  {p.max_per_member ? <span className="text-amber-700">{p.max_per_member}</span> : "No limit"}
                  {!!p.one_time_per_person && <span className="ml-1 text-xs text-sage-500">· trial</span>}
                </td>
                <td className="p-2">{p.active ? "Yes" : "No"}</td>
                <td className="p-2 whitespace-nowrap">
                  {p.sale_starts_at && new Date(p.sale_starts_at) > new Date() && (
                    <span className="block text-amber-700">
                      starts {formatDateTime(p.sale_starts_at, { timeZone: STUDIO_TZ })}
                    </span>
                  )}
                  {p.sale_ends_at ? (
                    <span className={new Date(p.sale_ends_at) <= new Date() ? "text-sage-400" : ""}>
                      {formatDateTime(p.sale_ends_at, { timeZone: STUDIO_TZ })}
                      {new Date(p.sale_ends_at) <= new Date() && " · ended"}
                    </span>
                  ) : p.sale_starts_at && new Date(p.sale_starts_at) > new Date() ? null : (
                    "—"
                  )}
                </td>
                <td className="p-2 whitespace-nowrap space-x-3">
                  <button onClick={() => open(p)} className="text-sage-600 hover:underline">
                    Edit
                  </button>
                  <button onClick={() => void toggleActive(p)} className="text-sage-600 hover:underline">
                    {p.active ? "Deactivate" : "Activate"}
                  </button>
                  <button onClick={() => void remove(p)} className="text-red-600 hover:underline">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// -- Pending manual PromptPay payments (no live bank integration yet) --------------

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function PendingPaymentsTab() {
  const [items, setItems] = useState<PendingPaymentRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [paidAtByKey, setPaidAtByKey] = useState<Record<string, string>>({});
  const [deadlineByKey, setDeadlineByKey] = useState<Record<string, string>>({});

  function load() {
    adminApi.pendingPayments().then((r) => setItems(r.pending));
  }
  useEffect(load, []);

  function paidAtFor(key: string) {
    return paidAtByKey[key] ?? todayDate();
  }

  async function confirm(row: PendingPaymentRow) {
    const key = `${row.kind}-${row.id}`;
    setBusyId(key);
    try {
      await adminApi.markPackagePaid(row.id, paidAtFor(key), deadlineByKey[key] || undefined);
      load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <p className="text-sm text-sage-500 mb-3">
        Members tap "I've paid" after scanning the PromptPay QR — check your banking app for the transfer, then
        confirm here to activate their package. No live bank integration yet, so this step is manual.
      </p>
      {items.length === 0 && <p className="text-sage-400">Nothing waiting on confirmation.</p>}
      <ul className="space-y-2">
        {items.map((row) => {
          const key = `${row.kind}-${row.id}`;
          return (
            <li key={key} className="bg-white border border-sage-200 rounded-lg p-3 flex justify-between items-center">
              <div>
                <p className="font-medium">
                  {row.user_name} — {row.description}
                </p>
                <p className="text-sm text-sage-500">
                  {(row.amount_cents / 100).toFixed(0)} {row.currency} · {formatDateTime(row.created_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-sage-500 flex items-center gap-1">
                  Paid on
                  <input
                    type="date"
                    value={paidAtFor(key)}
                    onChange={(e) => setPaidAtByKey({ ...paidAtByKey, [key]: e.target.value })}
                    className="border border-sage-200 rounded-md px-2 py-1 text-sm"
                  />
                </label>
                <label className="text-xs text-sage-500 flex items-center gap-1" title="Optional: date by which the member must start using the package">
                  Activate by
                  <input
                    type="date"
                    value={deadlineByKey[key] ?? ""}
                    onChange={(e) => setDeadlineByKey({ ...deadlineByKey, [key]: e.target.value })}
                    className="border border-sage-200 rounded-md px-2 py-1 text-sm"
                  />
                </label>
                <button
                  onClick={() => void confirm(row)}
                  disabled={busyId === key}
                  className="text-sm bg-sage-500 text-white px-3 py-1.5 rounded-md disabled:bg-sage-200"
                >
                  {busyId === key ? "Confirming…" : "Mark as Paid"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// -- Expiry-extension flags (section 13) --------------------------------------

function ExpiryFlagsTab() {
  const [items, setItems] = useState<MemberPackageRow[]>([]);
  const [extendTarget, setExtendTarget] = useState<MemberPackageRow | null>(null);

  function load() {
    adminApi.expiryExtensionFlags().then((r) => setItems(r.flagged));
  }
  useEffect(load, []);

  async function extend(mp: MemberPackageRow, newExpiresAt: string) {
    await adminApi.extendExpiry(mp.id, new Date(newExpiresAt).toISOString(), "2+ studio-cancelled classes");
    load();
  }

  return (
    <div>
      <p className="text-sm text-sage-500 mb-3">
        Packages flagged after 2 studio-cancelled classes — review and manually extend expiry.
      </p>
      {items.length === 0 && <p className="text-sage-400">Nothing flagged right now.</p>}
      <ul className="space-y-2">
        {items.map((mp) => (
          <li key={mp.id} className="bg-white border border-amber-200 rounded-lg p-3 flex justify-between items-center">
            <span>
              {mp.user_name} — {mp.package_name} ({mp.studio_cancelled_class_count} studio cancellations)
            </span>
            <button onClick={() => setExtendTarget(mp)} className="text-sm bg-sage-500 text-white px-2 py-1 rounded-md">
              Extend expiry
            </button>
          </li>
        ))}
      </ul>
      {extendTarget && (
        <PromptModal
          title={`New expiry date for ${extendTarget.user_name}`}
          type="date"
          required
          submitLabel="Extend"
          onClose={() => setExtendTarget(null)}
          onSubmit={(value) => {
            const mp = extendTarget;
            setExtendTarget(null);
            void extend(mp, value);
          }}
        />
      )}
    </div>
  );
}

// -- Package expiry reminders ------------------------------------------------

const REMINDER_KIND_LABEL: Record<"3_days" | "last_day", string> = {
  "3_days": "3 days before",
  last_day: "Last day",
};

const SKIP_REASON_LABEL: Record<"no_line" | "no_classes_left", string> = {
  no_line: "Won't send — member has no LINE login",
  no_classes_left: "Won't send — no classes left",
};

function ExpiryRemindersTab() {
  const [sent, setSent] = useState<SentExpiryReminderRow[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingExpiryReminderRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .expiryReminders()
      .then((r) => {
        setSent(r.sent);
        setUpcoming(r.upcoming);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setLoaded(true));
  }, []);

  if (!loaded) return <p className="text-sage-400">Loading…</p>;

  return (
    <div className="space-y-6">
      {error && <p className="text-red-600 text-sm">{error}</p>}
      <section>
        <h2 className="text-lg font-semibold mb-1">Upcoming (next 14 days)</h2>
        <p className="text-sm text-sage-500 mb-3">
          LINE reminders go out from 09:00 Thailand time on the send date. Extending a package moves its reminders to the
          new expiry date.
        </p>
        {upcoming.length === 0 ? (
          <p className="text-sage-400">No reminders due in the next 14 days.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white border border-sage-100 rounded-lg">
              <thead className="text-left text-sage-500">
                <tr>
                  <th className="p-2">Send date</th>
                  <th className="p-2">Member</th>
                  <th className="p-2">Package</th>
                  <th className="p-2">Reminder</th>
                  <th className="p-2">Last valid day</th>
                  <th className="p-2">Classes left</th>
                </tr>
              </thead>
              <tbody>
                {upcoming.map((r) => (
                  <tr
                    key={`${r.member_package_id}:${r.kind}`}
                    className={`border-t border-sage-100 ${r.skip_reason ? "text-gray-400" : ""}`}
                  >
                    <td className="p-2 whitespace-nowrap">{formatDateOnly(r.send_date)}</td>
                    <td className="p-2">{r.user_name}</td>
                    <td className="p-2">{r.package_name}</td>
                    <td className="p-2">
                      {REMINDER_KIND_LABEL[r.kind]}
                      {r.skip_reason && <div className="text-xs text-amber-600">{SKIP_REASON_LABEL[r.skip_reason]}</div>}
                    </td>
                    <td className="p-2 whitespace-nowrap">{formatDateOnly(r.expiry_date)}</td>
                    <td className="p-2">{r.credits_left ?? "Unlimited"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section>
        <h2 className="text-lg font-semibold mb-3">Sent</h2>
        {sent.length === 0 ? (
          <p className="text-sage-400">No reminders sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white border border-sage-100 rounded-lg">
              <thead className="text-left text-sage-500">
                <tr>
                  <th className="p-2">Sent</th>
                  <th className="p-2">Member</th>
                  <th className="p-2">Package</th>
                  <th className="p-2">Reminder</th>
                  <th className="p-2">Last valid day</th>
                </tr>
              </thead>
              <tbody>
                {sent.map((r) => (
                  <tr key={r.id} className="border-t border-sage-100">
                    <td className="p-2 whitespace-nowrap">
                      {formatDateTime(r.sent_at.replace(" ", "T") + "Z", { timeZone: STUDIO_TZ })}
                    </td>
                    <td className="p-2">{r.user_name}</td>
                    <td className="p-2">{r.package_name}</td>
                    <td className="p-2">{REMINDER_KIND_LABEL[r.kind]}</td>
                    <td className="p-2 whitespace-nowrap">{formatDateOnly(r.expiry_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// -- Holidays (section 8) ------------------------------------------------------

function HolidaysTab() {
  const [items, setItems] = useState<HolidayRow[]>([]);
  const [form, setForm] = useState({ date: "", name: "", type: "public" as "public" | "special" });

  function load() {
    adminApi.listHolidays().then((r) => setItems(r.holidays));
  }
  useEffect(load, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await adminApi.createHoliday(form);
    setForm({ date: "", name: "", type: "public" });
    load();
  }

  async function remove(id: number) {
    await adminApi.deleteHoliday(id);
    load();
  }

  return (
    <div>
      <form onSubmit={(e) => void submit(e)} className="flex flex-wrap gap-2 mb-4 bg-white p-3 rounded-lg border border-sage-200">
        <input
          required
          type="date"
          value={form.date}
          onChange={(e) => setForm({ ...form, date: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        />
        <input
          required
          placeholder="Name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="border border-sage-200 rounded-md px-2 py-1"
        />
        <select
          value={form.type}
          onChange={(e) => setForm({ ...form, type: e.target.value as "public" | "special" })}
          className="border border-sage-200 rounded-md px-2 py-1"
        >
          <option value="public">Public holiday</option>
          <option value="special">Special holiday</option>
        </select>
        <button className="bg-sage-500 text-white px-3 py-1 rounded-md">Add holiday</button>
      </form>
      <ul className="space-y-1">
        {items.map((h) => (
          <li key={h.id} className="bg-white border border-sage-200 rounded-md p-2 flex justify-between">
            <span>
              {formatDateOnly(h.date)} — {h.name} ({h.type})
            </span>
            <button onClick={() => void remove(h.id)} className="text-red-500 hover:underline">
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// -- Settings (section 1) -------------------------------------------------------

/** Settings shown in their own Birthday section rather than the generic list. */
const BIRTHDAY_SETTING_KEYS = [
  "birthday_coupon_auto_issue",
  "birthday_coupon_extra_months",
  "birthday_discount_type",
  "birthday_discount_value",
];

function SettingsTab() {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discountedPackages, setDiscountedPackages] = useState<string[] | null>(null);

  function load() {
    adminApi.listSettings().then((r) => setSettings(r.settings));
    adminApi
      .listPackageCatalog()
      .then((r) => setDiscountedPackages(r.packages.filter((p) => p.birthday_discount && p.active).map((p) => p.name)));
  }
  useEffect(load, []);

  async function save() {
    setError(null);
    try {
      setSettings((await adminApi.updateSettings(settings)).settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setError(String(e));
    }
  }

  const set = (key: string, value: string) => setSettings({ ...settings, [key]: value });
  const input = "border border-sage-200 rounded-md px-2 py-1 text-sm";

  return (
    <div className="space-y-4 max-w-lg">
      <div className="bg-white border border-sage-200 rounded-lg p-4">
        <h3 className="font-medium mb-1">🎂 Birthday promotions</h3>
        <p className="text-xs text-sage-500 mb-3">
          Based on the birth month you record on each member&apos;s profile (Members → Edit). Months are counted in Thailand time.
        </p>
        <div className="space-y-3 text-sm">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={settings.birthday_coupon_auto_issue === "1"}
              onChange={(e) => set("birthday_coupon_auto_issue", e.target.checked ? "1" : "0")}
            />
            <span>
              Issue a free-class coupon automatically on the 1st of each member&apos;s birth month (from 9:00), and tell them on LINE.
              <span className="block text-xs text-sage-500">
                One per member per year. A coupon you issue by hand during their birth month counts as that year&apos;s.
              </span>
            </span>
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>
              Coupon valid until the end of the birth month, plus extra months
              <span className="block text-xs text-sage-500">0 = birth month only. You can also change any single coupon&apos;s last day on the member&apos;s page.</span>
            </span>
            <input
              type="number"
              min={0}
              value={settings.birthday_coupon_extra_months ?? ""}
              onChange={(e) => set("birthday_coupon_extra_months", e.target.value)}
              className={`${input} w-24`}
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span>Birthday discount (0 = off)</span>
            <span className="flex gap-1">
              <input
                type="number"
                min={0}
                value={settings.birthday_discount_value ?? ""}
                onChange={(e) => set("birthday_discount_value", e.target.value)}
                className={`${input} w-24`}
              />
              <select
                value={settings.birthday_discount_type ?? "percent"}
                onChange={(e) => set("birthday_discount_type", e.target.value)}
                className={input}
              >
                <option value="percent">% off</option>
                <option value="amount">THB off</option>
              </select>
            </span>
          </div>
          <p className="text-xs text-sage-500">
            Applies during the member&apos;s birth month to packages with &quot;Birthday discount&quot; ticked (Packages tab)
            {discountedPackages == null
              ? "."
              : discountedPackages.length === 0
                ? ": none ticked yet."
                : `: ${discountedPackages.join(", ")}.`}{" "}
            Prices are rounded to whole baht.
          </p>
        </div>
      </div>

      <div className="bg-white border border-sage-200 rounded-lg p-4">
        <p className="text-sm text-sage-500 mb-3">Business-rule settings — changes take effect immediately.</p>
        <div className="space-y-2">
          {Object.entries(settings)
            .filter(([key]) => !BIRTHDAY_SETTING_KEYS.includes(key))
            .map(([key, value]) => (
              <div key={key} className="flex justify-between items-center gap-2">
                <label className="text-sm">{key.replace(/_/g, " ")}</label>
                <input value={value} onChange={(e) => set(key, e.target.value)} className={`w-32 ${input}`} />
              </div>
            ))}
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <button onClick={() => void save()} className="bg-sage-500 text-white px-3 py-1.5 rounded-md text-sm">
        {saved ? "Saved!" : "Save settings"}
      </button>
    </div>
  );
}

// -- Read-only rollups ---------------------------------------------------------

function BookingsTab() {
  const [items, setItems] = useState<AdminBookingRow[]>([]);
  useEffect(() => {
    adminApi.listBookings().then((r) => setItems(r.bookings));
  }, []);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm bg-white rounded-lg overflow-hidden border border-sage-200">
        <thead className="bg-sage-100 text-left">
          <tr>
            <th className="p-2">Customer</th>
            <th className="p-2">Class</th>
            <th className="p-2">Start</th>
            <th className="p-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((b) => (
            <tr key={b.id} className="border-t border-sage-100">
              <td className="p-2">{b.user_name}</td>
              <td className="p-2">{b.class_name}</td>
              <td className="p-2">{formatDateTime(b.start_time)}</td>
              <td className="p-2">
                {adminBookingStatusLabel(b)}
                {bookingAddedByText(b, formatDateTime) && (
                  <div className="text-xs text-sage-400">{bookingAddedByText(b, formatDateTime)}</div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaymentsTab() {
  const [items, setItems] = useState<AdminPaymentRow[]>([]);
  useEffect(() => {
    adminApi.listPayments().then((r) => setItems(r.payments));
  }, []);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm bg-white rounded-lg overflow-hidden border border-sage-200">
        <thead className="bg-sage-100 text-left">
          <tr>
            <th className="p-2">Customer</th>
            <th className="p-2">For</th>
            <th className="p-2">Amount</th>
            <th className="p-2">Status</th>
            <th className="p-2">Paid on</th>
            <th className="p-2">Recorded</th>
          </tr>
        </thead>
        <tbody>
          {items.map((p) => (
            <tr key={p.id} className="border-t border-sage-100">
              <td className="p-2">{p.user_name ?? "—"}</td>
              <td className="p-2">{p.package_name ?? "Package extension"}</td>
              <td className="p-2">
                {(p.amount_cents / 100).toFixed(2)} {p.currency}
              </td>
              <td className="p-2">{p.status}</td>
              <td className="p-2">{p.paid_at ? formatDateOnly(p.paid_at) : formatDate(p.created_at)}</td>
              <td className="p-2">{formatDateTime(p.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
