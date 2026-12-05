import type { Env } from "../env.d.ts";
import { dateOnlyInTz, isWeekendOrHoliday } from "./holidays.ts";

export interface PackageRow {
  id: number;
  name: string;
  price_cents: number;
  currency: string;
  credits: number | null;
  validity_value: number | null;
  validity_unit: "day" | "month" | null;
  eligible_class_type_ids: string | null; // JSON array
  eligible_days: string | null; // JSON array
  max_bookings_per_day: number | null;
  renewable: number;
  shared: number;
  one_time_per_person: number;
  max_per_member: number | null; // purchases allowed per member (not cancelled); null = no limit
  active: number;
  sale_starts_at: string | null; // UTC ISO; hidden and not purchasable before this
  sale_ends_at: string | null; // UTC ISO; no new purchases after this
  deleted_at: string | null; // soft-deleted from the catalog
  requires_package_ids: string | null; // JSON array; members-only package (see packageEligibility.ts)
  birthday_discount: number; // 1 = members in their birth month get the birthday discount (see birthday.ts)
}

/** Whether new purchases are allowed. Inactive, soft-deleted, not-yet-on-sale or past-deadline
 * packages stay usable for members who already own them; only buying is blocked. */
export function isPurchasable(pkg: PackageRow, now = new Date()): boolean {
  return (
    !!pkg.active &&
    !pkg.deleted_at &&
    (!pkg.sale_starts_at || new Date(pkg.sale_starts_at) <= now) &&
    (!pkg.sale_ends_at || new Date(pkg.sale_ends_at) > now)
  );
}

export interface MemberPackageRow {
  id: number;
  user_id: number;
  package_id: number;
  credits_total: number | null;
  credits_used: number;
  price_paid_cents: number;
  currency: string;
  status: "pending_payment" | "paid_not_activated" | "active" | "expired" | "combined" | "cancelled";
  purchased_at: string;
  activated_at: string | null;
  expires_at: string | null;
  studio_cancelled_class_count: number;
  expiry_extension_flagged_at: string | null;
  renewal_option_used: "combine" | "extend" | null;
  renewed_into_member_package_id: number | null;
  combined_from_member_package_id: number | null;
  note: string | null;
  activation_deadline: string | null; // YYYY-MM-DD, studio-local
  extension_days: number; // total days added by admin extensions
  package_year: number | null; // package number (e.g. 2026-03), set once paid; see assignPackageNumber
  package_seq: number | null;
  birthday_discount_cents: number; // how much the birthday discount took off the price
}

/** Gives a paid package its per-member number (YYYY-NN, year of purchase in studio time, restarting
 * each year). No-op if it already has one, so later edits to the purchased/start date never renumber.
 * The counter table makes sure a number is never issued twice. */
export async function assignPackageNumber(env: Env, memberPackageId: number): Promise<void> {
  const mp = await env.DB.prepare("SELECT user_id, purchased_at, package_seq FROM member_packages WHERE id = ?")
    .bind(memberPackageId)
    .first<{ user_id: number; purchased_at: string; package_seq: number | null }>();
  if (!mp || mp.package_seq != null) return;
  // purchased_at is either SQLite UTC "YYYY-MM-DD HH:MM:SS" or a full ISO string.
  const iso = mp.purchased_at.includes("T") ? mp.purchased_at : `${mp.purchased_at.replace(" ", "T")}Z`;
  const year = Number(dateOnlyInTz(iso, env.TIMEZONE).slice(0, 4));
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO member_package_number_counters (user_id, year, last_seq)
       SELECT ?1, ?2, 1 FROM member_packages WHERE id = ?3 AND package_seq IS NULL
       ON CONFLICT (user_id, year) DO UPDATE SET last_seq = last_seq + 1`
    ).bind(mp.user_id, year, memberPackageId),
    env.DB.prepare(
      `UPDATE member_packages
       SET package_year = ?2,
           package_seq = (SELECT last_seq FROM member_package_number_counters WHERE user_id = ?1 AND year = ?2)
       WHERE id = ?3 AND package_seq IS NULL`
    ).bind(mp.user_id, year, memberPackageId),
  ]);
}

export async function listActivePackages(env: Env): Promise<PackageRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM packages
     WHERE active = 1 AND deleted_at IS NULL
       AND (sale_starts_at IS NULL OR sale_starts_at <= ?1)
       AND (sale_ends_at IS NULL OR sale_ends_at > ?1)
     ORDER BY sort_order ASC`
  )
    .bind(new Date().toISOString())
    .all<PackageRow>();
  return results;
}

export async function getPackage(env: Env, id: number): Promise<PackageRow | null> {
  const row = await env.DB.prepare("SELECT * FROM packages WHERE id = ?").bind(id).first<PackageRow>();
  return row ?? null;
}

export async function getMemberPackage(env: Env, id: number): Promise<MemberPackageRow | null> {
  const row = await env.DB.prepare("SELECT * FROM member_packages WHERE id = ?")
    .bind(id)
    .first<MemberPackageRow>();
  return row ?? null;
}

export interface MemberPackageWithCatalog extends MemberPackageRow {
  package_name: string;
  package_shared: number;
  package_eligible_class_type_ids: string | null;
  package_eligible_days: string | null;
  package_max_bookings_per_day: number | null;
}

const MEMBER_PACKAGE_LIST_SELECT = `
  SELECT mp.*, p.name AS package_name, p.shared AS package_shared,
         p.eligible_class_type_ids AS package_eligible_class_type_ids,
         p.eligible_days AS package_eligible_days,
         p.max_bookings_per_day AS package_max_bookings_per_day
  FROM member_packages mp
  JOIN packages p ON p.id = mp.package_id
`;

/** Packages a member can pick from at booking time: their own active packages, plus any
 * shared pools they've been authorized on (section 6, 14). */
export async function listUsablePackagesForUser(
  env: Env,
  userId: number
): Promise<MemberPackageWithCatalog[]> {
  const { results } = await env.DB.prepare(
    `${MEMBER_PACKAGE_LIST_SELECT}
     WHERE mp.status = 'active'
       AND (mp.expires_at IS NULL OR mp.expires_at > datetime('now'))
       AND (mp.credits_total IS NULL OR mp.credits_used < mp.credits_total)
       AND (
         mp.user_id = ?
         OR mp.id IN (SELECT member_package_id FROM shared_coupon_members WHERE user_id = ?)
       )
     ORDER BY mp.expires_at ASC`
  )
    .bind(userId, userId)
    .all<MemberPackageWithCatalog>();
  return results;
}

export async function getMemberPackageWithCatalog(
  env: Env,
  id: number
): Promise<MemberPackageWithCatalog | null> {
  const row = await env.DB.prepare(`${MEMBER_PACKAGE_LIST_SELECT} WHERE mp.id = ?`)
    .bind(id)
    .first<MemberPackageWithCatalog>();
  return row ?? null;
}

export async function listMemberPackagesForUser(
  env: Env,
  userId: number
): Promise<MemberPackageWithCatalog[]> {
  const { results } = await env.DB.prepare(
    `${MEMBER_PACKAGE_LIST_SELECT} WHERE mp.user_id = ? ORDER BY mp.purchased_at DESC`
  )
    .bind(userId)
    .all<MemberPackageWithCatalog>();
  return results;
}

export function remainingCredits(mp: MemberPackageRow): number | null {
  if (mp.credits_total == null) return null;
  return Math.max(0, mp.credits_total - mp.credits_used);
}

export function computeExpiry(fromIso: string, validityValue: number, validityUnit: "day" | "month"): string {
  const d = new Date(fromIso);
  if (validityUnit === "day") {
    d.setUTCDate(d.getUTCDate() + validityValue);
  } else {
    d.setUTCMonth(d.getUTCMonth() + validityValue);
  }
  return d.toISOString();
}

/** Trial eligibility is checked by name + phone, not LINE user id, so one person can't
 * get repeated trials by logging in with a different LINE account (section 15). */
export async function hasUsedOneTimePackage(
  env: Env,
  packageId: number,
  fullName: string,
  phone: string
): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 FROM member_packages mp
     JOIN users u ON u.id = mp.user_id
     WHERE mp.package_id = ?
       AND mp.status != 'cancelled'
       AND lower(trim(u.display_name)) = lower(trim(?))
       AND u.phone = ?
     LIMIT 1`
  )
    .bind(packageId, fullName, phone)
    .first();
  return row != null;
}

/** Purchases of a package a member has made that count towards its per-member limit: everything
 * except cancelled ones (abandoned checkouts are cancelled by the cron after a few minutes). */
export async function countMemberPurchases(env: Env, userId: number, packageId: number): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM member_packages WHERE user_id = ? AND package_id = ? AND status != 'cancelled'"
  )
    .bind(userId, packageId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function createPendingMemberPackage(
  env: Env,
  userId: number,
  pkg: PackageRow,
  combinedFromMemberPackageId?: number,
  note?: string | null,
  /** Birthday price, when the member gets the birthday discount on this package. */
  birthdayPriceCents?: number | null
): Promise<MemberPackageRow> {
  const price = birthdayPriceCents ?? pkg.price_cents;
  const row = await env.DB.prepare(
    `INSERT INTO member_packages (user_id, package_id, credits_total, price_paid_cents, currency, status, combined_from_member_package_id, note, birthday_discount_cents)
     VALUES (?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?) RETURNING *`
  )
    .bind(userId, pkg.id, pkg.credits, price, pkg.currency, combinedFromMemberPackageId ?? null, note?.trim().slice(0, 100) || null, pkg.price_cents - price)
    .first<MemberPackageRow>();
  if (!row) throw new Error("Failed to create member package");
  if (combinedFromMemberPackageId) {
    await env.DB.prepare("UPDATE member_packages SET renewed_into_member_package_id = ? WHERE id = ?")
      .bind(row.id, combinedFromMemberPackageId)
      .run();
  }
  return row;
}

/** Flips a paid-for purchase out of `pending_payment`. Ordinary packages activate immediately
 * and start their validity clock; packages purchased to combine with an old package (section 17,
 * option 1) instead land in `paid_not_activated` until the member explicitly activates them via
 * `activateAndMaybeCombine`, since that's the moment the 2-month activation window is judged
 * against. Idempotent. */
export async function activateMemberPackage(env: Env, memberPackageId: number): Promise<void> {
  const mp = await getMemberPackage(env, memberPackageId);
  if (!mp || mp.status !== "pending_payment") return;

  // Paid = purchased: this is when the package gets its number (also for renewals and packages
  // bought in advance that won't start yet).
  await assignPackageNumber(env, memberPackageId);

  if (mp.combined_from_member_package_id) {
    await env.DB.prepare("UPDATE member_packages SET status = 'paid_not_activated' WHERE id = ?")
      .bind(memberPackageId)
      .run();
    return;
  }

  const pkg = await getPackage(env, mp.package_id);
  if (!pkg) throw new Error("Package not found");

  if (mp.activation_deadline) {
    // Admin set an activation deadline before payment: the clock waits for first use.
    await env.DB.prepare("UPDATE member_packages SET status = 'active', activated_at = NULL, expires_at = ? WHERE id = ?")
      .bind(provisionalExpiry(pkg, mp.activation_deadline, env.TIMEZONE, mp.extension_days), memberPackageId)
      .run();
    return;
  }

  const activatedAt = new Date().toISOString();
  const expiresAt = validityExpiry(pkg, activatedAt, env.TIMEZONE, mp.extension_days);

  await env.DB.prepare(
    "UPDATE member_packages SET status = 'active', activated_at = ?, expires_at = ? WHERE id = ?"
  )
    .bind(activatedAt, expiresAt, memberPackageId)
    .run();
}

/** The last instant of a studio-local YYYY-MM-DD date, as a UTC ISO string. */
export function endOfLocalDayIso(date: string, timeZone: string): string {
  const guess = new Date(`${date}T23:59:59Z`);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(guess).map((x) => [x.type, x.value])
  );
  const offsetMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - guess.getTime();
  return new Date(guess.getTime() - offsetMs).toISOString();
}

/** Expiry if a package's clock starts at its activation deadline (i.e. it's never used before then). */
export function provisionalExpiry(pkg: PackageRow, activationDeadline: string, timeZone: string, extensionDays = 0): string | null {
  return validityExpiry(pkg, endOfLocalDayIso(activationDeadline, timeZone), timeZone, extensionDays);
}

/** Last studio-local date (YYYY-MM-DD) a package is valid, counting the start date as day one:
 * N months → the day before the same date N months later (12 Nov → 11 Dec); N days → start + N − 1.
 * If the target month is too short for that (e.g. starting 31 Jan), it ends on that month's last day. */
export function packageLastValidDate(startDate: string, validityValue: number, validityUnit: "day" | "month"): string {
  const [y, m, d] = startDate.split("-").map(Number);
  let end: Date;
  if (validityUnit === "day") {
    end = new Date(Date.UTC(y, m - 1, d + validityValue - 1));
  } else {
    const daysInTarget = new Date(Date.UTC(y, m - 1 + validityValue + 1, 0)).getUTCDate();
    // Day 0 rolls back to the previous month's last day (a package starting on the 1st).
    end = new Date(Date.UTC(y, m - 1 + validityValue, Math.min(d - 1, daysInTarget)));
  }
  return end.toISOString().slice(0, 10);
}

/** Expiry of a package whose clock starts at `fromIso`: the end of its last valid studio-local day,
 * plus any admin-granted extension days. */
export function validityExpiry(pkg: PackageRow, fromIso: string, timeZone: string, extensionDays = 0): string | null {
  if (pkg.validity_value == null || !pkg.validity_unit) return null;
  const lastDate = packageLastValidDate(dateOnlyInTz(fromIso, timeZone), pkg.validity_value, pkg.validity_unit);
  return computeExpiry(endOfLocalDayIso(lastDate, timeZone), extensionDays, "day");
}

/** First use of a package that hasn't started yet (it has an activation deadline, or an admin left
 * its start date blank): start the validity clock now (or at the deadline, if that already passed).
 * No-op for packages already started. */
export async function startPackageClockOnFirstUse(env: Env, memberPackageId: number): Promise<void> {
  const mp = await getMemberPackage(env, memberPackageId);
  if (!mp || mp.status !== "active" || mp.activated_at) return;
  const pkg = await getPackage(env, mp.package_id);
  if (!pkg) return;
  const now = new Date().toISOString();
  const deadlineEnd = mp.activation_deadline ? endOfLocalDayIso(mp.activation_deadline, env.TIMEZONE) : null;
  const startedAt = deadlineEnd && deadlineEnd < now ? deadlineEnd : now;
  const expiresAt = validityExpiry(pkg, startedAt, env.TIMEZONE, mp.extension_days);
  await env.DB.prepare(
    "UPDATE member_packages SET activated_at = ?, expires_at = ? WHERE id = ? AND activated_at IS NULL"
  )
    .bind(startedAt, expiresAt, memberPackageId)
    .run();
}

/** Admin sets (or clears, with null) a package's activation deadline. On a package that's already
 * running but hasn't been used yet, this stops its clock until first use / the deadline. Clearing
 * it on a package still waiting to start starts the clock today. */
export async function setActivationDeadline(
  env: Env,
  memberPackageId: number,
  deadline: string | null
): Promise<{ ok: true; memberPackage: MemberPackageRow } | { ok: false; status: 400 | 404 | 409; error: string }> {
  if (deadline !== null && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    return { ok: false, status: 400, error: "activationDeadline must be a YYYY-MM-DD date" };
  }
  const mp = await getMemberPackage(env, memberPackageId);
  if (!mp) return { ok: false, status: 404, error: "Not found" };
  if (mp.status !== "active" && mp.status !== "pending_payment") {
    return { ok: false, status: 409, error: `Can't set an activation deadline on a ${mp.status} package` };
  }
  if (deadline !== null && deadline < dateOnlyInTz(new Date().toISOString(), env.TIMEZONE)) {
    return { ok: false, status: 400, error: "Activation deadline can't be in the past" };
  }
  const pkg = await getPackage(env, mp.package_id);
  if (!pkg) return { ok: false, status: 404, error: "Package not found" };

  if (mp.status === "pending_payment") {
    // Applied when payment is confirmed (activateMemberPackage).
    await env.DB.prepare("UPDATE member_packages SET activation_deadline = ? WHERE id = ?").bind(deadline, mp.id).run();
  } else if (deadline !== null) {
    if (mp.activated_at) {
      const used = await env.DB.prepare("SELECT 1 FROM bookings WHERE member_package_id = ? LIMIT 1").bind(mp.id).first();
      if (used || mp.credits_used > 0) {
        return { ok: false, status: 409, error: "This package has already been used, so its start date can't be deferred" };
      }
    }
    await env.DB.prepare("UPDATE member_packages SET activation_deadline = ?, activated_at = NULL, expires_at = ? WHERE id = ?")
      .bind(deadline, provisionalExpiry(pkg, deadline, env.TIMEZONE, mp.extension_days), mp.id)
      .run();
  } else if (!mp.activated_at && mp.activation_deadline) {
    const now = new Date().toISOString();
    const expiresAt = validityExpiry(pkg, now, env.TIMEZONE, mp.extension_days);
    await env.DB.prepare("UPDATE member_packages SET activation_deadline = NULL, activated_at = ?, expires_at = ? WHERE id = ?")
      .bind(now, expiresAt, mp.id)
      .run();
  } else {
    await env.DB.prepare("UPDATE member_packages SET activation_deadline = NULL WHERE id = ?").bind(mp.id).run();
  }
  return { ok: true, memberPackage: (await getMemberPackage(env, mp.id))! };
}

/** Cron: packages whose activation deadline has passed unused start counting from the deadline.
 * Their expires_at already holds that provisional expiry, so only activated_at needs filling in. */
export async function startPackagesPastActivationDeadline(env: Env): Promise<number> {
  const today = dateOnlyInTz(new Date().toISOString(), env.TIMEZONE);
  const { results } = await env.DB.prepare(
    `SELECT id, activation_deadline FROM member_packages
     WHERE status = 'active' AND activated_at IS NULL AND activation_deadline IS NOT NULL AND activation_deadline < ?`
  )
    .bind(today)
    .all<{ id: number; activation_deadline: string }>();
  for (const r of results) {
    await env.DB.prepare("UPDATE member_packages SET activated_at = ? WHERE id = ? AND activated_at IS NULL")
      .bind(endOfLocalDayIso(r.activation_deadline, env.TIMEZONE), r.id)
      .run();
  }
  return results.length;
}

export interface EligibilityResult {
  eligible: boolean;
  reason?: string;
}

/** Section 6: the system must check the member's chosen package is actually valid for the
 * chosen class (right class type, right day-of-week for Weekend packages). */
export async function checkPackageEligibleForClass(
  env: Env,
  mp: MemberPackageWithCatalog,
  classTypeId: number,
  classStartTime: string
): Promise<EligibilityResult> {
  if (mp.package_eligible_class_type_ids) {
    const ids: number[] = JSON.parse(mp.package_eligible_class_type_ids);
    if (!ids.includes(classTypeId)) {
      return { eligible: false, reason: "This package isn't valid for this class type" };
    }
  }
  if (mp.package_eligible_days) {
    const days: string[] = JSON.parse(mp.package_eligible_days);
    const weekendOrHoliday = await isWeekendOrHoliday(env, classStartTime);
    const requiresWeekend = days.includes("sat") || days.includes("sun") || days.includes("holiday");
    if (requiresWeekend && !weekendOrHoliday) {
      return { eligible: false, reason: "This package can only be used on weekends or public holidays" };
    }
  }
  return { eligible: true };
}

export async function isUserAuthorizedForMemberPackage(
  env: Env,
  memberPackageId: number,
  userId: number
): Promise<boolean> {
  const mp = await getMemberPackage(env, memberPackageId);
  if (!mp) return false;
  if (mp.user_id === userId) return true;
  const row = await env.DB.prepare(
    "SELECT 1 FROM shared_coupon_members WHERE member_package_id = ? AND user_id = ?"
  )
    .bind(memberPackageId, userId)
    .first();
  return row != null;
}

/** Section 7: Monthly-style packages cap active bookings per calendar day, checked live
 * (not a permanent block) so cancelling one frees up the day immediately. SQLite has no
 * timezone-aware date math, so we widen the SQL window to a UTC day either side of the
 * target date and do the exact studio-local-day comparison in JS. */
export async function countActiveBookingsForUserOnDate(
  env: Env,
  userId: number,
  classStartTimeIso: string,
  excludeBookingId?: number,
  memberPackageId?: number
): Promise<number> {
  const target = new Date(classStartTimeIso);
  const windowStart = new Date(target.getTime() - 36 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(target.getTime() + 36 * 60 * 60 * 1000).toISOString();
  const dateOnly = dateOnlyInTz(classStartTimeIso, env.TIMEZONE);

  const { results } = await env.DB.prepare(
    `SELECT b.id, cs.start_time
     FROM bookings b JOIN class_sessions cs ON cs.id = b.class_session_id
     WHERE b.user_id = ? AND b.status IN ('confirmed', 'attended')
       AND (? IS NULL OR b.member_package_id = ?)
       AND cs.start_time BETWEEN ? AND ?`
  )
    .bind(userId, memberPackageId ?? null, memberPackageId ?? null, windowStart, windowEnd)
    .all<{ id: number; start_time: string }>();

  return results.filter(
    (r) => r.id !== excludeBookingId && dateOnlyInTz(r.start_time, env.TIMEZONE) === dateOnly
  ).length;
}
