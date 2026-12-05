import { Hono } from "hono";
import type { AppEnv } from "../types.ts";
import { attachUser, requireUser } from "../middleware/auth.ts";
import { cancelBooking, createBooking, previewCancellation } from "../lib/bookings.ts";
import { bookWithBirthdayCoupon } from "../lib/coupons.ts";

const bookings = new Hono<AppEnv>();

bookings.use("*", attachUser);

bookings.post("/", requireUser, async (c) => {
  const user = c.get("user")!;
  const { classSessionId, memberPackageId } = await c.req.json<{ classSessionId: number; memberPackageId: number }>();
  if (!Number.isInteger(classSessionId) || !Number.isInteger(memberPackageId)) {
    return c.json({ error: "classSessionId and memberPackageId are required" }, 400);
  }

  const result = await createBooking(c.env, { userId: user.id, classSessionId, memberPackageId });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404 | 409);
  return c.json({ booking: result.data }, 201);
});

/** Section 16: book using a birthday coupon, for yourself or for a friend. The friend doesn't need an
 * account: send `guestName` and the booking is made under that name. */
bookings.post("/birthday-coupon", requireUser, async (c) => {
  const user = c.get("user")!;
  const { classSessionId, birthdayCouponId, guestName } = await c.req.json<{
    classSessionId: number;
    birthdayCouponId: number;
    guestName?: string;
  }>();
  if (!Number.isInteger(classSessionId) || !Number.isInteger(birthdayCouponId)) {
    return c.json({ error: "classSessionId and birthdayCouponId are required" }, 400);
  }
  if (guestName != null && typeof guestName !== "string") return c.json({ error: "guestName must be text" }, 400);

  const result = await bookWithBirthdayCoupon(c.env, {
    classSessionId,
    birthdayCouponId,
    attendee: guestName != null ? { kind: "guest", name: guestName } : { kind: "self" },
    requestingUserId: user.id,
    isAdmin: false,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404 | 409);
  return c.json({ booking: result.data }, 201);
});

const BOOKING_LIST_SELECT = `
  SELECT b.id, b.status, b.credit_refunded, b.cancelled_at, b.created_at,
         cs.id AS class_session_id, cs.start_time, cs.end_time,
         ct.name AS class_name,
         mp.id AS member_package_id, p.name AS package_name, mp.note AS package_note,
         bc.id AS birthday_coupon_id,
         CASE WHEN b.user_id != ?1 THEN COALESCE(NULLIF(TRIM(u.nickname), ''), u.display_name) END AS guest_name
  FROM bookings b
  JOIN users u ON u.id = b.user_id
  JOIN class_sessions cs ON cs.id = b.class_session_id
  JOIN class_types ct ON ct.id = cs.class_type_id
  LEFT JOIN member_packages mp ON mp.id = b.member_package_id
  LEFT JOIN packages p ON p.id = mp.package_id
  LEFT JOIN birthday_coupons bc ON bc.id = b.birthday_coupon_id
`;

bookings.get("/me", requireUser, async (c) => {
  const user = c.get("user")!;
  const { results } = await c.env.DB.prepare(
    `${BOOKING_LIST_SELECT} WHERE b.user_id = ?1 OR bc.user_id = ?1 ORDER BY cs.start_time DESC`
  )
    .bind(user.id)
    .all();
  return c.json({ bookings: results });
});

bookings.get("/:id", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid booking id" }, 400);

  const booking = await c.env.DB.prepare(`${BOOKING_LIST_SELECT} WHERE b.id = ?2 AND (b.user_id = ?1 OR bc.user_id = ?1)`)
    .bind(user.id, id)
    .first();
  if (!booking) return c.json({ error: "Not found" }, 404);
  return c.json({ booking });
});

bookings.get("/:id/cancel-preview", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid booking id" }, 400);
  const result = await previewCancellation(c.env, { bookingId: id, actingUserId: user.id });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data);
});

bookings.delete("/:id", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid booking id" }, 400);

  const result = await cancelBooking(c.env, { bookingId: id, actingUserId: user.id, isAdmin: false });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404 | 409);
  return c.json(result.data);
});

export default bookings;
