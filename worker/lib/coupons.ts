import type { Env } from "../env.d.ts";
import { capacityFor, getSessionById } from "./db.ts";
import { recomputeSessionStatus, type BookingResult } from "./bookings.ts";
import { getLateBookingGraceMinutes, getSettingNumber } from "./settings.ts";
import { endOfLocalDayIso } from "./packages.ts";
import { dateOnlyInTz } from "./holidays.ts";

export interface BirthdayCoupon {
  id: number;
  user_id: number;
  issued_at: string;
  expires_at: string;
  status: "active" | "used" | "expired";
  actual_user_id: number | null;
  used_at: string | null;
  used_booking_id: number | null;
  birthday_year: number | null;
}

/** A coupon as listed to its owner or the admin: who it was used for, and on which class. */
export interface BirthdayCouponListItem extends BirthdayCoupon {
  used_by_name: string | null;
  used_for_guest: number; // 1 = used for someone without an account
  used_class_name: string | null;
  used_class_start: string | null;
}

/** Section 16: birthday coupons, single use. They're valid until the last day of the month they're
 * issued in (studio time), i.e. the birth month, plus `birthday_coupon_extra_months` if the admin
 * allows extra time, unless the admin gives a date (YYYY-MM-DD).
 * `birthdayYear` marks the coupon as that year's birthday coupon; returns null if the member
 * already has one for that year. */
export async function issueBirthdayCoupon(
  env: Env,
  userId: number,
  opts: { expiresOn?: string | null; birthdayYear?: number | null } = {}
): Promise<BirthdayCoupon | null> {
  let lastDate = opts.expiresOn ?? null;
  if (!lastDate) {
    let extra = 0;
    try {
      extra = Math.max(0, Math.floor(await getSettingNumber(env, "birthday_coupon_extra_months")));
    } catch {
      // setting missing: birth month only
    }
    const [y, m] = dateOnlyInTz(new Date().toISOString(), env.TIMEZONE).split("-").map(Number);
    // Day 0 of the following month = the last day of month m + extra.
    lastDate = new Date(Date.UTC(y, m + extra, 0)).toISOString().slice(0, 10);
  }
  const row = await env.DB.prepare(
    `INSERT OR IGNORE INTO birthday_coupons (user_id, expires_at, status, birthday_year)
     VALUES (?, ?, 'active', ?) RETURNING *`
  )
    .bind(userId, endOfLocalDayIso(lastDate, env.TIMEZONE), opts.birthdayYear ?? null)
    .first<BirthdayCoupon>();
  return row ?? null;
}

/** Admin changes an unused coupon's last valid day (YYYY-MM-DD, studio time). */
export async function setBirthdayCouponExpiry(env: Env, id: number, lastDate: string): Promise<BirthdayCoupon | null> {
  const expiresAt = endOfLocalDayIso(lastDate, env.TIMEZONE);
  const status = new Date(expiresAt).getTime() > Date.now() ? "active" : "expired";
  const row = await env.DB.prepare(
    "UPDATE birthday_coupons SET expires_at = ?, status = ? WHERE id = ? AND status != 'used' RETURNING *"
  )
    .bind(expiresAt, status, id)
    .first<BirthdayCoupon>();
  return row ?? null;
}

/** Cron: unused coupons past their expiry become "expired". */
export async function expireBirthdayCoupons(env: Env): Promise<number> {
  const result = await env.DB.prepare(
    "UPDATE birthday_coupons SET status = 'expired' WHERE status = 'active' AND expires_at < ?"
  )
    .bind(new Date().toISOString())
    .run();
  return result.meta.changes ?? 0;
}

export async function listBirthdayCouponsForUser(env: Env, userId: number): Promise<BirthdayCouponListItem[]> {
  const { results } = await env.DB.prepare(
    `SELECT bc.*, COALESCE(NULLIF(TRIM(au.nickname), ''), au.display_name) AS used_by_name,
            CASE WHEN au.guest_of_user_id IS NOT NULL THEN 1 ELSE 0 END AS used_for_guest,
            ct.name AS used_class_name, cs.start_time AS used_class_start
     FROM birthday_coupons bc
     LEFT JOIN users au ON au.id = bc.actual_user_id
     LEFT JOIN bookings b ON b.id = bc.used_booking_id
     LEFT JOIN class_sessions cs ON cs.id = b.class_session_id
     LEFT JOIN class_types ct ON ct.id = cs.class_type_id
     WHERE bc.user_id = ? ORDER BY bc.issued_at DESC`
  )
    .bind(userId)
    .all<BirthdayCouponListItem>();
  return results;
}

/** Coupons the member can book with right now. */
export async function listUsableBirthdayCoupons(env: Env, userId: number): Promise<BirthdayCoupon[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM birthday_coupons WHERE user_id = ? AND status = 'active' AND expires_at > ? ORDER BY expires_at ASC"
  )
    .bind(userId, new Date().toISOString())
    .all<BirthdayCoupon>();
  return results;
}

export async function getBirthdayCoupon(env: Env, id: number): Promise<BirthdayCoupon | null> {
  const row = await env.DB.prepare("SELECT * FROM birthday_coupons WHERE id = ?").bind(id).first<BirthdayCoupon>();
  return row ?? null;
}

/** Whether `userId` brought this booking's attendee with their birthday coupon (so they may see and
 * cancel it like their own). */
export async function isCouponOwnerOfBooking(env: Env, birthdayCouponId: number | null, userId: number): Promise<boolean> {
  if (!birthdayCouponId) return false;
  const coupon = await getBirthdayCoupon(env, birthdayCouponId);
  return coupon?.user_id === userId;
}

const BOOK_WITH_COUPON_SQL = `
  INSERT INTO bookings (user_id, class_session_id, birthday_coupon_id, status, added_by_user_id)
  SELECT ?, ?, ?, 'confirmed', ?
  WHERE NOT EXISTS (
    SELECT 1 FROM bookings WHERE user_id = ? AND class_session_id = ? AND status = 'confirmed'
  ) AND (
    SELECT COUNT(*) FROM bookings WHERE class_session_id = ? AND status IN ('confirmed', 'attended')
  ) < (
    SELECT COALESCE(cs.capacity_override, ct.capacity)
    FROM class_sessions cs JOIN class_types ct ON ct.id = cs.class_type_id
    WHERE cs.id = ?
  )
`;

/** Who a coupon booking is for: the coupon's owner, a friend without an account (just a name), or,
 * for the admin only, an existing member. */
export type CouponAttendee = { kind: "self" } | { kind: "guest"; name: string } | { kind: "member"; userId: number };

export const GUEST_NAME_MAX = 60;

/** Books a class using a birthday coupon (section 16). The coupon must belong to the requesting
 * member (the admin can use anyone's). A friend without an account gets a walk-in record holding
 * only their name, linked to the member who brought them, so they show up in class lists like
 * anyone else; the admin can merge it into their LINE account if they sign up later. */
export async function bookWithBirthdayCoupon(
  env: Env,
  params: {
    classSessionId: number;
    birthdayCouponId: number;
    attendee: CouponAttendee;
    requestingUserId: number;
    isAdmin: boolean;
  }
): Promise<BookingResult<{ id: number }>> {
  const coupon = await getBirthdayCoupon(env, params.birthdayCouponId);
  if (!coupon) return { ok: false, status: 404, error: "Coupon not found" };
  if (!params.isAdmin && coupon.user_id !== params.requestingUserId) {
    return { ok: false, status: 403, error: "This coupon belongs to a different member" };
  }
  if (params.attendee.kind === "member" && !params.isAdmin) {
    return { ok: false, status: 403, error: "Only the studio can book a coupon for another member" };
  }
  const guestName = params.attendee.kind === "guest" ? params.attendee.name.trim().replace(/\s+/g, " ") : "";
  if (params.attendee.kind === "guest" && (!guestName || guestName.length > GUEST_NAME_MAX)) {
    return { ok: false, status: 400, error: `Please enter your friend's name (up to ${GUEST_NAME_MAX} characters)` };
  }
  if (coupon.status !== "active") return { ok: false, status: 400, error: `Coupon is ${coupon.status}` };
  if (new Date(coupon.expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 400, error: "Coupon has expired" };
  }

  const session = await getSessionById(env, params.classSessionId);
  if (!session || session.status === "cancelled_by_studio") {
    return { ok: false, status: 404, error: "Class not available" };
  }
  const graceMinutes = await getLateBookingGraceMinutes(env);
  if (new Date(session.start_time).getTime() + graceMinutes * 60_000 <= Date.now()) {
    return { ok: false, status: 400, error: `Booking closes ${graceMinutes} minutes after the class starts` };
  }
  const bookingWindowDays = await getSettingNumber(env, "booking_window_days");
  if (new Date(session.start_time).getTime() > Date.now() + bookingWindowDays * 24 * 60 * 60 * 1000) {
    return { ok: false, status: 400, error: `Classes can only be booked up to ${bookingWindowDays} days in advance` };
  }
  if (new Date(session.start_time).getTime() > new Date(coupon.expires_at).getTime()) {
    return { ok: false, status: 400, error: "This coupon can only be used for classes before it expires" };
  }
  if (session.booked_count >= capacityFor(session)) {
    return { ok: false, status: 409, error: "Class is full. Join the waitlist instead." };
  }

  let attendeeUserId: number;
  let createdGuestId: number | null = null;
  if (params.attendee.kind === "self") attendeeUserId = coupon.user_id;
  else if (params.attendee.kind === "member") {
    const member = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(params.attendee.userId).first();
    if (!member) return { ok: false, status: 404, error: "Member not found" };
    attendeeUserId = params.attendee.userId;
  } else {
    const guest = await env.DB.prepare(
      "INSERT INTO users (display_name, role, guest_of_user_id) VALUES (?, 'customer', ?) RETURNING id"
    )
      .bind(guestName, coupon.user_id)
      .first<{ id: number }>();
    if (!guest) throw new Error("Failed to create guest record");
    attendeeUserId = createdGuestId = guest.id;
  }
  const removeGuest = async () => {
    if (createdGuestId) await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(createdGuestId).run();
  };

  const addedBy = params.isAdmin && params.requestingUserId !== coupon.user_id ? params.requestingUserId : null;
  const insert = await env.DB.prepare(BOOK_WITH_COUPON_SQL)
    .bind(
      attendeeUserId,
      params.classSessionId,
      coupon.id,
      addedBy,
      attendeeUserId,
      params.classSessionId,
      params.classSessionId,
      params.classSessionId
    )
    .run();
  if (insert.meta.changes === 0) {
    await removeGuest();
    const already = await env.DB.prepare(
      "SELECT 1 FROM bookings WHERE user_id = ? AND class_session_id = ? AND status = 'confirmed'"
    )
      .bind(attendeeUserId, params.classSessionId)
      .first();
    if (already) return { ok: false, status: 409, error: "Already booked into this class" };
    return { ok: false, status: 409, error: "Class is full. Join the waitlist instead." };
  }
  const bookingId = insert.meta.last_row_id;

  const claim = await env.DB.prepare(
    "UPDATE birthday_coupons SET status = 'used', actual_user_id = ?, used_at = datetime('now'), used_booking_id = ? WHERE id = ? AND status = 'active'"
  )
    .bind(attendeeUserId, bookingId, coupon.id)
    .run();
  if (claim.meta.changes === 0) {
    await env.DB.prepare("DELETE FROM bookings WHERE id = ?").bind(bookingId).run();
    await removeGuest();
    return { ok: false, status: 409, error: "Coupon was already used" };
  }

  await recomputeSessionStatus(env, params.classSessionId);

  return { ok: true, data: { id: bookingId } };
}

// -- Shared coupon pool membership (section 14) --

export async function addSharedCouponMember(env: Env, memberPackageId: number, userId: number): Promise<void> {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO shared_coupon_members (member_package_id, user_id) VALUES (?, ?)"
  )
    .bind(memberPackageId, userId)
    .run();
}

export async function removeSharedCouponMember(env: Env, memberPackageId: number, userId: number): Promise<void> {
  await env.DB.prepare("DELETE FROM shared_coupon_members WHERE member_package_id = ? AND user_id = ?")
    .bind(memberPackageId, userId)
    .run();
}

export interface SharedCouponMember {
  user_id: number;
  display_name: string;
  added_at: string;
}

export async function listSharedCouponMembers(env: Env, memberPackageId: number): Promise<SharedCouponMember[]> {
  const { results } = await env.DB.prepare(
    `SELECT scm.user_id, u.display_name, scm.added_at FROM shared_coupon_members scm
     JOIN users u ON u.id = scm.user_id WHERE scm.member_package_id = ? ORDER BY scm.added_at ASC`
  )
    .bind(memberPackageId)
    .all<SharedCouponMember>();
  return results;
}

export interface SharedCouponUsage {
  booking_id: number;
  user_id: number;
  display_name: string;
  class_name: string;
  start_time: string;
  status: string;
  created_at: string;
}

/** Per-member usage breakdown of a shared pool: who used how many credits (section 14). */
export async function listSharedCouponUsage(env: Env, memberPackageId: number): Promise<SharedCouponUsage[]> {
  const { results } = await env.DB.prepare(
    `SELECT b.id AS booking_id, b.user_id, u.display_name, ct.name AS class_name, cs.start_time, b.status, b.created_at
     FROM bookings b
     JOIN users u ON u.id = b.user_id
     JOIN class_sessions cs ON cs.id = b.class_session_id
     JOIN class_types ct ON ct.id = cs.class_type_id
     WHERE b.member_package_id = ?
     ORDER BY b.created_at DESC`
  )
    .bind(memberPackageId)
    .all<SharedCouponUsage>();
  return results;
}
