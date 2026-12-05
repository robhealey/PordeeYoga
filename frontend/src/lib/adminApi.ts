import type { ClassLevel } from "./api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/admin${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? res.statusText);
  return body as T;
}

export interface ClassTypeRow {
  id: number;
  name: string;
  description: string | null;
  duration_minutes: number;
  capacity: number;
  price_cents: number;
  currency: string;
  active: number;
  min_confirm_count: number;
  min_confirm_value_cents: number | null;
  level: ClassLevel;
}

export interface InstructorRow {
  id: number;
  name: string;
  bio: string | null;
  user_id: number | null;
  user_name?: string | null;
  has_line?: number | null;
  upcoming_count?: number;
}

export interface SessionRow {
  id: number;
  class_type_id: number;
  instructor_id: number | null;
  start_time: string;
  end_time: string;
  min_capacity_override: number | null;
  capacity_override: number | null;
  status: string;
  opened_manually: number;
  cancellation_reason: string | null;
  level: ClassLevel; // effective level
  level_override: ClassLevel | null; // null = class type default
  class_name: string;
  class_capacity: number;
  min_confirm_count: number; // class type's minimum; min_capacity_override wins when set
  instructor_name: string | null;
  booked_count: number;
}

/** Who added a booking by hand, and whether it was after the class started. */
export interface BookingAddedInfo {
  status: string;
  created_at: string;
  added_retroactively: number;
  added_by_name: string | null;
}

export interface AdminBookingRow extends BookingAddedInfo {
  id: number;
  user_name: string;
  class_name: string;
  start_time: string;
}

export interface SessionBookingRow extends BookingAddedInfo {
  id: number;
  user_name: string;
  phone: string | null;
  package_name: string | null;
  credit_refunded: number;
}

export interface DaySummaryBooking extends BookingAddedInfo {
  id: number;
  class_session_id: number;
  user_name: string;
  phone: string | null;
  package_name: string | null;
}

export interface DaySummarySession {
  id: number;
  start_time: string;
  end_time: string;
  status: string;
  cancellation_reason: string | null;
  level: ClassLevel;
  class_name: string;
  capacity: number;
  instructor_name: string | null;
  bookings: DaySummaryBooking[];
}

const BOOKING_STATUS_LABELS: Record<string, string> = {
  confirmed: "Confirmed",
  attended: "Attended",
  no_show: "No-show",
  cancelled_by_member: "Cancelled by member",
  late_cancelled: "Late cancelled",
  cancelled_by_studio: "Cancelled by studio",
};

/** Admin-facing status, e.g. "Attended – Added Retroactively". */
export function adminBookingStatusLabel(b: BookingAddedInfo): string {
  const label = BOOKING_STATUS_LABELS[b.status] ?? b.status;
  return b.added_retroactively ? `${label} – Added Retroactively` : label;
}

/** "Added by Jane on 12/11/2026, 14:05" for retroactive bookings; null otherwise. */
export function bookingAddedByText(b: BookingAddedInfo, formatDateTime: (iso: string) => string): string | null {
  if (!b.added_retroactively) return null;
  // created_at is SQLite UTC "YYYY-MM-DD HH:MM:SS"
  const when = formatDateTime(`${b.created_at.replace(" ", "T")}Z`);
  return b.added_by_name ? `Added by ${b.added_by_name} on ${when}` : `Added on ${when}`;
}

export interface AdminPaymentRow {
  id: number;
  status: string;
  amount_cents: number;
  currency: string;
  created_at: string;
  paid_at: string | null;
  user_name: string | null;
  package_name: string | null;
}

export interface MemberRow {
  id: number;
  line_user_id: string | null;
  display_name: string; // LINE name; refreshed at every login
  nickname: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null; // contact phone
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  birth_month?: number | null; // 1–12
  birth_year?: number | null;
  notes?: string | null;
  role: string;
  created_at: string;
  guest_of_user_id?: number | null; // a friend brought with a member's birthday coupon (no account)
}

/** Where a member stands package-wise in the admin member list. */
export type MemberPackageStatus = "active" | "expiring" | "pending_activation" | "pending_payment" | "expired" | "none";

export interface MemberSummaryRow extends MemberRow {
  package_status: MemberPackageStatus;
  package_name: string | null;
  credits_total: number | null; // null = unlimited (or no package)
  credits_remaining: number | null;
  package_expires_at: string | null;
  last_attended_at: string | null;
}

export interface MemberDetail {
  member: MemberRow;
  memberPackages: MemberPackageRow[];
  packageEligibility: PackageEligibilityRow[];
  bookingHistory: (BookingAddedInfo & { id: number; class_name: string; start_time: string })[];
  birthdayCoupons: AdminBirthdayCoupon[];
  renewalHistory: unknown[];
  expiryExtensions: ExpiryExtensionRow[];
  stats: { totalBookings: number; bookingsLast30Days: number };
}

export interface AdminBirthdayCoupon {
  id: number;
  status: "active" | "used" | "expired";
  issued_at: string;
  expires_at: string;
  birthday_year: number | null; // the birthday it was issued for; null = an extra coupon
  used_by_name: string | null;
  used_for_guest: number;
  used_class_name: string | null;
  used_class_start: string | null;
}

/** A member's standing for one members-only package (e.g. 1 Month (Renewal)). */
export interface PackageEligibilityRow {
  packageId: number;
  packageName: string;
  eligible: boolean;
  deadline: string | null; // UTC ISO; null = no deadline
  qualifyingExpiresAt: string | null; // expiry of their latest qualifying package
  override: { allowed: boolean; eligibleUntil: string | null } | null;
}

export interface ExpiryExtensionRow {
  id: number;
  member_package_id: number;
  old_expires_at: string;
  new_expires_at: string;
  days: number | null;
  reason: string | null;
  admin_name: string | null;
  created_at: string;
}

export interface PackageCatalogRow {
  id: number;
  name: string;
  price_cents: number;
  currency: string;
  credits: number | null;
  validity_value: number | null;
  validity_unit: "day" | "month" | null;
  eligible_class_type_ids: string | null;
  eligible_days: string | null;
  max_bookings_per_day: number | null;
  renewable: number;
  shared: number;
  one_time_per_person: number;
  max_per_member: number | null; // purchases allowed per member; null = no limit
  birthday_discount: number; // 1 = birthday discount applies in the member's birth month
  active: number;
  sort_order: number;
  sale_starts_at: string | null; // UTC ISO
  sale_ends_at: string | null; // UTC ISO
  requires_package_ids: string | null; // JSON array; members-only package
}

export interface MemberPackageRow {
  id: number;
  user_id: number;
  package_id: number;
  package_name: string;
  note?: string | null;
  user_name?: string;
  credits_total: number | null;
  credits_used: number;
  price_paid_cents: number;
  currency: string;
  status: string;
  purchased_at: string;
  activated_at?: string | null;
  expires_at: string | null;
  activation_deadline?: string | null;
  studio_cancelled_class_count: number;
  expiry_extension_flagged_at: string | null;
  package_year?: number | null;
  package_seq?: number | null;
}

/** "2026-03" (three digits from 100 up); null until the package has been paid for. */
export function packageNumber(mp: { package_year?: number | null; package_seq?: number | null }): string | null {
  if (mp.package_year == null || mp.package_seq == null) return null;
  return `${mp.package_year}-${String(mp.package_seq).padStart(2, "0")}`;
}

export interface PendingPaymentRow {
  kind: "package" | "renewal";
  id: number;
  user_name: string;
  description: string;
  amount_cents: number;
  currency: string;
  created_at: string;
}

export interface HolidayRow {
  id: number;
  date: string;
  name: string;
  type: "public" | "special";
}

export interface ParsedScheduleSession {
  className: string;
  instructorName: string | null;
  dayOfWeek: string | null;
  date: string | null;
  time: string | null;
  durationMinutes: number | null;
  level: ClassLevel | null;
}

export interface WaitlistRow {
  id: number;
  class_session_id: number;
  user_id: number;
  status: string;
  notified_at: string | null;
  notify_expires_at: string | null;
  created_at: string;
}

export type ExpiryReminderKind = "3_days" | "last_day";

export interface SentExpiryReminderRow {
  id: number;
  member_package_id: number;
  kind: ExpiryReminderKind;
  expiry_date: string;
  /** UTC, "YYYY-MM-DD HH:MM:SS" */
  sent_at: string;
  user_name: string;
  package_name: string;
}

export interface UpcomingExpiryReminderRow {
  member_package_id: number;
  user_id: number;
  user_name: string;
  package_name: string;
  kind: ExpiryReminderKind;
  expiry_date: string;
  send_date: string;
  credits_left: number | null;
  skip_reason: "no_line" | "no_classes_left" | null;
}

export const adminApi = {
  expiryReminders: () =>
    request<{ sent: SentExpiryReminderRow[]; upcoming: UpcomingExpiryReminderRow[] }>("/expiry-reminders"),
  lineQuota: () => request<{ quota: { limit: number | null; used: number } | null }>("/line-quota"),
  listClassTypes: () => request<{ classTypes: ClassTypeRow[] }>("/class-types"),
  createClassType: (body: {
    name: string;
    description?: string;
    durationMinutes: number;
    capacity: number;
    priceCents: number;
    currency?: string;
    minConfirmCount?: number;
    minConfirmValueCents?: number | null;
    level?: ClassLevel;
  }) => request<{ classType: ClassTypeRow }>("/class-types", { method: "POST", body: JSON.stringify(body) }),
  updateClassType: (id: number, body: Record<string, unknown>) =>
    request<{ classType: ClassTypeRow }>(`/class-types/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  listInstructors: () => request<{ instructors: InstructorRow[] }>("/instructors"),
  deleteInstructor: (id: number) => request<{ ok: boolean }>(`/instructors/${id}`, { method: "DELETE" }),
  createInstructor: (body: { name: string; bio?: string }) =>
    request<{ instructor: InstructorRow }>("/instructors", { method: "POST", body: JSON.stringify(body) }),
  updateInstructor: (id: number, body: { userId?: number | null; name?: string }) =>
    request<{ instructor: InstructorRow }>(`/instructors/${id}`, { method: "PATCH", body: JSON.stringify(body) }),

  listSessions: () => request<{ sessions: SessionRow[] }>("/class-sessions"),
  createSession: (body: {
    classTypeId: number;
    instructorId?: number | null;
    startTime: string;
    endTime: string;
    capacityOverride?: number | null;
    minCapacityOverride?: number | null;
    level?: ClassLevel | null;
  }) => request<{ session: SessionRow }>("/class-sessions", { method: "POST", body: JSON.stringify(body) }),
  updateSession: (id: number, body: { classTypeId?: number; level?: ClassLevel | null; minCapacityOverride?: number | null }) =>
    request<{ session: SessionRow }>(`/class-sessions/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  resetScheduleData: () =>
    request<{ ok: boolean; deletedBookings: number; deletedSessions: number }>("/reset-schedule-data", {
      method: "POST",
      body: JSON.stringify({ confirm: "DELETE" }),
    }),
  cancelSession: (id: number, reason?: string, notify = true) =>
    request<{ refundedCount: number }>(`/class-sessions/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, notify }),
    }),
  openSessionManually: (id: number) =>
    request<{ session: SessionRow }>(`/class-sessions/${id}/open-manually`, { method: "POST" }),
  sessionBookings: (id: number) => request<{ bookings: SessionBookingRow[] }>(`/class-sessions/${id}/bookings`),
  daySummary: (date: string) => request<{ date: string; sessions: DaySummarySession[] }>(`/day-summary?date=${date}`),
  sessionWaitlist: (id: number) => request<{ entries: WaitlistRow[] }>(`/class-sessions/${id}/waitlist`),
  parseScheduleImage: (imageBase64: string) =>
    request<{ model?: string; instructors: string[]; sessions: ParsedScheduleSession[] }>("/schedule-import/parse", {
      method: "POST",
      body: JSON.stringify({ imageBase64 }),
    }),

  markNoShow: (bookingId: number) => request<{ creditRefunded: boolean }>(`/bookings/${bookingId}/no-show`, { method: "POST" }),
  markAttended: (bookingId: number) => request<{ ok: true }>(`/bookings/${bookingId}/attended`, { method: "POST" }),
  removeBooking: (bookingId: number) =>
    request<{ creditRefunded: boolean; dayRestored: boolean }>(`/bookings/${bookingId}`, { method: "DELETE" }),
  cancelBooking: (bookingId: number) =>
    request<{ status: string; creditRefunded: boolean }>(`/bookings/${bookingId}/cancel`, { method: "POST" }),

  listBookings: () => request<{ bookings: AdminBookingRow[] }>("/bookings"),
  listPayments: () => request<{ payments: AdminPaymentRow[] }>("/payments"),

  listMembers: (search?: string) =>
    request<{ members: MemberRow[] }>(`/members${search ? `?search=${encodeURIComponent(search)}` : ""}`),
  listMemberSummaries: () => request<{ members: MemberSummaryRow[] }>("/members?summary=1"),
  getMember: (id: number) => request<MemberDetail>(`/members/${id}`),
  createMember: (body: { displayName: string; phone?: string; notes?: string }) =>
    request<{ member: MemberRow }>("/members", { method: "POST", body: JSON.stringify(body) }),
  mergeMembers: (sourceId: number, targetId: number) =>
    request<{ ok: boolean; movedBookings: number; movedPackages: number }>("/members/merge", {
      method: "POST",
      body: JSON.stringify({ sourceId, targetId }),
    }),
  updateMember: (id: number, body: Record<string, unknown>) =>
    request<{ member: MemberRow }>(`/members/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  setPackageEligibility: (memberId: number, packageId: number, body: { allowed: boolean; eligibleUntil?: string | null }) =>
    request<{ ok: true }>(`/members/${memberId}/package-eligibility/${packageId}`, { method: "PUT", body: JSON.stringify(body) }),
  clearPackageEligibility: (memberId: number, packageId: number) =>
    request<{ ok: true }>(`/members/${memberId}/package-eligibility/${packageId}`, { method: "DELETE" }),
  issueBirthdayCoupon: (id: number, expiresOn?: string) =>
    request<{ coupon: unknown }>(`/members/${id}/birthday-coupon`, { method: "POST", body: JSON.stringify({ expiresOn: expiresOn || null }) }),
  setBirthdayCouponExpiry: (couponId: number, expiresOn: string) =>
    request<{ coupon: unknown }>(`/birthday-coupons/${couponId}`, { method: "PATCH", body: JSON.stringify({ expiresOn }) }),
  deleteBirthdayCoupon: (couponId: number) => request<{ ok: true }>(`/birthday-coupons/${couponId}`, { method: "DELETE" }),
  /** Book a class with a member's coupon; `guestName` books it for a friend without an account. */
  bookBirthdayCoupon: (couponId: number, classSessionId: number, guestName?: string) =>
    request<{ booking: { id: number } }>(`/birthday-coupons/${couponId}/book`, {
      method: "POST",
      body: JSON.stringify({ classSessionId, guestName: guestName || null }),
    }),
  addMemberBooking: (
    memberId: number,
    body: { classSessionId: number; memberPackageId?: number | null; status?: "confirmed" | "attended" | "no_show" }
  ) => request<{ id: number }>(`/members/${memberId}/bookings`, { method: "POST", body: JSON.stringify(body) }),

  listPackageCatalog: () => request<{ packages: PackageCatalogRow[] }>("/packages"),
  createPackage: (body: Record<string, unknown>) =>
    request<{ package: PackageCatalogRow }>("/packages", { method: "POST", body: JSON.stringify(body) }),
  updatePackage: (id: number, body: Record<string, unknown>) =>
    request<{ package: PackageCatalogRow }>(`/packages/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deletePackage: (id: number) => request<{ ok: true }>(`/packages/${id}`, { method: "DELETE" }),

  listMemberPackages: (params?: { userId?: number; status?: string }) => {
    const q = new URLSearchParams();
    if (params?.userId) q.set("userId", String(params.userId));
    if (params?.status) q.set("status", params.status);
    const qs = q.toString();
    return request<{ memberPackages: MemberPackageRow[] }>(`/member-packages${qs ? `?${qs}` : ""}`);
  },
  updateMemberPackage: (
    id: number,
    body: {
      creditsTotal?: number | null;
      creditsUsed?: number;
      expiresAt?: string | null;
      status?: string;
      purchasedAt?: string;
      activatedAt?: string | null;
    }
  ) => request<{ memberPackage: MemberPackageRow }>(`/member-packages/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteMemberPackage: (id: number) =>
    request<{ ok: boolean; deleted: boolean; cancelled: boolean }>(`/member-packages/${id}`, { method: "DELETE" }),
  updatePackageNote: (id: number, note: string) =>
    request<{ memberPackage: { id: number; note: string | null } }>(`/member-packages/${id}/note`, {
      method: "PATCH",
      body: JSON.stringify({ note }),
    }),
  grantPackage: (
    userId: number,
    packageId: number,
    markPaid = true,
    note?: string,
    paidAt?: string,
    activationDeadline?: string,
    startDate?: string | null // null = starts at their first booking
  ) =>
    request<{ memberPackage: MemberPackageRow }>("/member-packages", {
      method: "POST",
      body: JSON.stringify({ userId, packageId, markPaid, note, paidAt, activationDeadline, startDate }),
    }),
  setActivationDeadline: (id: number, activationDeadline: string | null) =>
    request<{ memberPackage: MemberPackageRow }>(`/member-packages/${id}/activation-deadline`, {
      method: "PATCH",
      body: JSON.stringify({ activationDeadline }),
    }),
  expiryExtensionFlags: () => request<{ flagged: MemberPackageRow[] }>("/member-packages/expiry-extension-flags"),
  extendPackage: (id: number, days: number, reason: string) =>
    request<{ memberPackage: MemberPackageRow }>(`/member-packages/${id}/extend`, {
      method: "POST",
      body: JSON.stringify({ days, reason }),
    }),
  extendExpiry: (id: number, newExpiresAt: string, reason?: string) =>
    request<{ memberPackage: MemberPackageRow }>(`/member-packages/${id}/extend-expiry`, {
      method: "POST",
      body: JSON.stringify({ newExpiresAt, reason }),
    }),

  pendingPayments: () => request<{ pending: PendingPaymentRow[] }>("/pending-payments"),
  markPackagePaid: (id: number, paidAt?: string, activationDeadline?: string) =>
    request<{ memberPackage: MemberPackageRow }>(`/member-packages/${id}/mark-paid`, {
      method: "POST",
      body: JSON.stringify({ paidAt, activationDeadline }),
    }),

  listHolidays: () => request<{ holidays: HolidayRow[] }>("/holidays"),
  createHoliday: (body: { date: string; name: string; type?: "public" | "special" }) =>
    request<{ holiday: HolidayRow }>("/holidays", { method: "POST", body: JSON.stringify(body) }),
  deleteHoliday: (id: number) => request<{ ok: true }>(`/holidays/${id}`, { method: "DELETE" }),

  listSettings: () => request<{ settings: Record<string, string> }>("/settings"),
  updateSettings: (body: Record<string, string>) =>
    request<{ settings: Record<string, string> }>("/settings", { method: "PATCH", body: JSON.stringify(body) }),
};
