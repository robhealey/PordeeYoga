import { Hono } from "hono";
import type { AppEnv } from "../types.ts";
import { attachUser, requireAdmin } from "../middleware/auth.ts";
import {
  studioCancel,
  markAttended,
  markNoShow,
  cancelBooking,
  recomputeSessionStatus,
  adminCreateBooking,
  adminRemoveBooking,
} from "../lib/bookings.ts";
import {
  addHoliday,
  dateOnlyInTz,
  getHoliday,
  listHolidays,
  removeHoliday,
  updateHoliday,
} from "../lib/holidays.ts";
import { getAllSettings, setSetting, type SettingKey } from "../lib/settings.ts";
import {
  activateMemberPackage,
  assignPackageNumber,
  computeExpiry,
  createPendingMemberPackage,
  endOfLocalDayIso,
  getMemberPackage,
  getPackage,
  remainingCredits,
  setActivationDeadline,
  validityExpiry,
} from "../lib/packages.ts";
import {
  activateAndMaybeCombine,
} from "../lib/renewals.ts";
import {
  addSharedCouponMember,
  bookWithBirthdayCoupon,
  getBirthdayCoupon,
  issueBirthdayCoupon,
  listBirthdayCouponsForUser,
  setBirthdayCouponExpiry,
  listSharedCouponMembers,
  listSharedCouponUsage,
  removeSharedCouponMember,
} from "../lib/coupons.ts";
import { listWaitlistForSession } from "../lib/waitlist.ts";
import { getLineMessageQuota, pushLineMessage } from "../lib/line.ts";
import { listUpcomingExpiryReminders } from "../lib/expiryReminders.ts";
import { formatDateForMessage } from "../lib/dateFormat.ts";
import { isMembersOnly, purchaseEligibility } from "../lib/packageEligibility.ts";
import type { PackageRow } from "../lib/packages.ts";
import { CLASS_LEVELS, type ClassLevel } from "../lib/db.ts";
import { localYearMonth } from "../lib/birthday.ts";

const admin = new Hono<AppEnv>();

const isPositiveInt = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1;

admin.use("*", attachUser, requireAdmin);

/** LINE messages used / allowed this month, for the counter in the admin header. */
admin.get("/line-quota", async (c) => {
  return c.json({ quota: await getLineMessageQuota(c.env) });
});

/** Package expiry reminders: the most recent ones sent, and those due over the next two weeks. */
admin.get("/expiry-reminders", async (c) => {
  const { results: sent } = await c.env.DB.prepare(
    `SELECT r.id, r.member_package_id, r.kind, r.expiry_date, r.sent_at,
            u.display_name AS user_name, p.name AS package_name
     FROM package_expiry_reminders r
     JOIN member_packages mp ON mp.id = r.member_package_id
     JOIN users u ON u.id = mp.user_id
     JOIN packages p ON p.id = mp.package_id
     ORDER BY r.sent_at DESC, r.id DESC
     LIMIT 200`
  ).all();
  return c.json({ sent, upcoming: await listUpcomingExpiryReminders(c.env, 14) });
});

// -- Class types (section 3) ---------------------------------------------------

admin.get("/class-types", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM class_types ORDER BY active DESC, name ASC").all();
  return c.json({ classTypes: results });
});

admin.post("/class-types", async (c) => {
  const body = await c.req.json<{
    name: string;
    description?: string;
    durationMinutes: number;
    capacity: number;
    priceCents: number;
    currency?: string;
    minConfirmCount?: number;
    minConfirmValueCents?: number | null;
    level?: ClassLevel;
  }>();
  if (!body.name || !body.durationMinutes || !body.capacity || body.priceCents == null) {
    return c.json({ error: "name, durationMinutes, capacity, priceCents are required" }, 400);
  }
  if (body.level != null && !CLASS_LEVELS.includes(body.level)) return c.json({ error: "Invalid level" }, 400);
  const row = await c.env.DB.prepare(
    `INSERT INTO class_types (name, description, duration_minutes, capacity, price_cents, currency, min_confirm_count, min_confirm_value_cents, level)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      body.name,
      body.description ?? null,
      body.durationMinutes,
      body.capacity,
      body.priceCents,
      body.currency ?? "THB",
      body.minConfirmCount ?? 2,
      body.minConfirmValueCents ?? null,
      body.level ?? "beginner_to_all_levels"
    )
    .first();
  return c.json({ classType: row }, 201);
});

admin.patch("/class-types/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<Record<string, unknown>>();
  const fieldMap: Record<string, string> = {
    name: "name",
    description: "description",
    durationMinutes: "duration_minutes",
    capacity: "capacity",
    priceCents: "price_cents",
    currency: "currency",
    active: "active",
    minConfirmCount: "min_confirm_count",
    minConfirmValueCents: "min_confirm_value_cents",
    level: "level",
  };
  if ("level" in body && !CLASS_LEVELS.includes(body.level as ClassLevel)) return c.json({ error: "Invalid level" }, 400);
  if ("minConfirmCount" in body && !isPositiveInt(body.minConfirmCount)) {
    return c.json({ error: "Minimum members must be a whole number of at least 1" }, 400);
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(fieldMap)) {
    if (key in body) {
      sets.push(`${column} = ?`);
      values.push(body[key]);
    }
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  values.push(id);
  const row = await c.env.DB.prepare(`UPDATE class_types SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  if ("minConfirmCount" in body) {
    // A lower minimum can confirm upcoming classes that already have enough bookings.
    const { results: upcoming } = await c.env.DB.prepare(
      "SELECT id FROM class_sessions WHERE class_type_id = ? AND status = 'scheduled' AND start_time > datetime('now')"
    )
      .bind(id)
      .all<{ id: number }>();
    for (const s of upcoming) await recomputeSessionStatus(c.env, s.id);
  }
  return c.json({ classType: row });
});

// -- Class sessions (sections 4, 9, 12) -----------------------------------------

admin.get("/class-sessions", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT cs.*, cs.level AS level_override, COALESCE(cs.level, ct.level) AS level,
            ct.name AS class_name, ct.capacity AS class_capacity, ct.min_confirm_count, i.name AS instructor_name,
            (SELECT COUNT(*) FROM bookings b WHERE b.class_session_id = cs.id AND b.status IN ('confirmed', 'attended')) AS booked_count
     FROM class_sessions cs
     JOIN class_types ct ON ct.id = cs.class_type_id
     LEFT JOIN instructors i ON i.id = cs.instructor_id
     ORDER BY cs.start_time DESC`
  ).all();
  return c.json({ sessions: results });
});

/** Testing helper: wipes all class sessions, bookings and waitlist entries, and gives package credits
 * and birthday coupons back, so the schedule can be re-imported from scratch. Users, packages,
 * member packages, payments, class types and instructors are left alone. */
admin.post("/reset-schedule-data", async (c) => {
  const body = await c.req.json<{ confirm?: string }>().catch(() => ({}) as { confirm?: string });
  if (body.confirm !== "DELETE") return c.json({ error: 'Send {"confirm":"DELETE"} to proceed' }, 400);
  const results = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM waitlist_entries"),
    c.env.DB.prepare("UPDATE birthday_coupons SET status = 'active', used_at = NULL, used_booking_id = NULL, actual_user_id = NULL WHERE status = 'used'"),
    c.env.DB.prepare("DELETE FROM bookings"),
    c.env.DB.prepare("DELETE FROM class_sessions"),
    c.env.DB.prepare("UPDATE member_packages SET credits_used = 0"),
  ]);
  return c.json({ ok: true, deletedBookings: results[2].meta.changes, deletedSessions: results[3].meta.changes });
});

interface ParsedScheduleSession {
  className: string;
  instructorName: string | null;
  dayOfWeek: string | null; // "monday".."sunday", if the image shows a recurring weekly timetable
  date: string | null; // YYYY-MM-DD, if the image shows specific dated sessions instead
  time: string | null; // HH:MM, 24h
  endTime?: string | null;
  durationMinutes: number | null;
  level?: string | null;
}

/** Section 4 assist: admin uploads a photo of a printed/whiteboard schedule; a vision model
 * pulls out instructor names and a best-effort session list for the admin to review and edit
 * before anything is actually created (see POST /class-sessions above for the real write path). */
admin.post("/schedule-import/parse", async (c) => {
  const body = await c.req.json<{ imageBase64: string }>();
  if (!body.imageBase64) return c.json({ error: "imageBase64 is required" }, 400);

  let bytes: Uint8Array;
  try {
    const binary = atob(body.imageBase64.replace(/^data:[^,]+,/, ""));
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    return c.json({ error: "imageBase64 could not be decoded" }, 400);
  }

  const prompt = `You are reading a yoga studio's class schedule from a photo (a printed timetable, a whiteboard, or a poster).
Extract every teacher name and every class session you can find. Respond with ONLY minified JSON, no prose, no markdown fences, matching exactly this shape:
{"instructors":["Name", ...],"sessions":[{"className":"...","instructorName":"Name or null","dayOfWeek":"monday|tuesday|wednesday|thursday|friday|saturday|sunday or null","date":"YYYY-MM-DD or null","time":"start time exactly as printed, e.g. 9.00 or 18.40","endTime":"end time exactly as printed, e.g. 10.00, or null","durationMinutes":number or null,"level":"basic|all_levels|beginner_to_all_levels or null"}]}
Every class on the image has a printed time range like "9.00 - 10.00" (dots or colons, 24h clock) directly above the class name: always copy it into "time" and "endTime", never leave them null when a time is visible. Read each day's column top to bottom and include every class in it. Use "dayOfWeek" when the schedule is a recurring weekly grid (e.g. a column headed "Monday"). Use "date" instead only if the image shows specific calendar dates. Many schedules print a level marker next to each class, e.g. "(B)", "(A)" or "(B/A)", explained in a legend: (B) or Basic means "basic", (A) or All Levels means "all_levels", and (B/A) or Beginner to All Levels means "beginner_to_all_levels". Copy each class's own marker into "level"; use null if a class has none. If duration isn't stated, estimate from the time range shown, else use null. If you truly cannot read the image, return {"instructors":[],"sessions":[]}.`;

  const mediaMatch = body.imageBase64.match(/^data:([^;,]+);base64,/);
  const mediaType = mediaMatch?.[1] ?? "image/jpeg";
  const rawBase64 = body.imageBase64.replace(/^data:[^,]+,/, "");

  let response: unknown;
  let modelUsed: string;
  try {
    if (c.env.ANTHROPIC_API_KEY) {
      modelUsed = "Claude Sonnet 5";
      // Best accuracy: Claude reads dense posters far better than the free Workers AI models.
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "x-api-key": c.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "claude-sonnet-5",
          max_tokens: 4096,
          messages: [
            {
              role: "user",
              content: [
                { type: "image", source: { type: "base64", media_type: mediaType, data: rawBase64 } },
                { type: "text", text: prompt },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { content?: { type: string; text?: string }[] };
      response = data.content?.find((p) => p.type === "text")?.text ?? "";
    } else {
      modelUsed = "Llama 4 Scout (Workers AI)";
      const result = (await c.env.AI.run("@cf/meta/llama-4-scout-17b-16e-instruct" as keyof AiModels, {
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:${mediaType};base64,${rawBase64}` } },
            ],
          },
        ],
        max_tokens: 4096,
      } as never)) as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
      response = result.response ?? result.choices?.[0]?.message?.content;
    }
  } catch (err) {
    console.error("schedule-import AI parse failed", err);
    return c.json({ error: "Could not read that image" }, 502);
  }

  // The model usually returns `response` already parsed as an object when the prompt asks for
  // JSON, but falls back to a plain string (sometimes wrapped in prose/markdown) — handle both.
  let parsed: { instructors?: string[]; sessions?: ParsedScheduleSession[] };
  if (response && typeof response === "object") {
    parsed = response as { instructors?: string[]; sessions?: ParsedScheduleSession[] };
  } else {
    const raw = typeof response === "string" ? response : "";
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return c.json({ error: "Could not extract a schedule from that image", raw }, 502);
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      return c.json({ error: "Could not extract a schedule from that image", raw }, 502);
    }
  }

  // The model sometimes emits the literal string "null" instead of a JSON null for empty fields.
  function cleanNullish<T extends string | number | null | undefined>(v: T): T | null {
    return typeof v === "string" && v.trim().toLowerCase() === "null" ? null : v ?? null;
  }

  /** Accepts "9.00", "9:00", "9.00 - 10.00", "18.40", "9am" etc; returns zero-padded "HH:MM" or null. */
  function toHHMM(v: unknown): string | null {
    if (typeof v !== "string") return null;
    const m = v.match(/(\d{1,2})\s*[.:h]?\s*(\d{2})?\s*(am|pm)?/i);
    if (!m) return null;
    let h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    const ap = m[3]?.toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  /** Normalises the model's level (or a raw marker like "B/A") to one of CLASS_LEVELS, else null. */
  function toLevel(v: unknown): ClassLevel | null {
    if (typeof v !== "string") return null;
    const l = v.toLowerCase().replace(/[()\s_-]/g, "");
    if (CLASS_LEVELS.includes(v as ClassLevel)) return v as ClassLevel;
    if (l === "b/a" || l === "a/b" || l.includes("both") || (l.startsWith("beginner") && l.includes("all"))) return "beginner_to_all_levels";
    if (l === "a" || l.includes("all") || l.startsWith("adv")) return "all_levels";
    if (l === "b" || l.startsWith("basic") || l.startsWith("beginner")) return "basic";
    return null;
  }
  const toMinutes = (t: string | null) => (t ? parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3), 10) : null);

  return c.json({
    model: modelUsed,
    instructors: parsed.instructors ?? [],
    sessions: (parsed.sessions ?? []).map((s) => {
      // If the model returned a whole range in `time` ("9.00 - 10.00"), split it.
      const rangeParts = typeof s.time === "string" ? s.time.split(/\s*[-–—]\s*|\s+to\s+/i) : [];
      const time = toHHMM(rangeParts[0] ?? s.time);
      const end = toHHMM(cleanNullish(s.endTime) ?? rangeParts[1]);
      const start = toMinutes(time);
      const endMin = toMinutes(end);
      const derived = start !== null && endMin !== null && endMin > start ? endMin - start : null;
      return {
        className: s.className,
        instructorName: cleanNullish(s.instructorName),
        dayOfWeek: cleanNullish(s.dayOfWeek),
        date: cleanNullish(s.date),
        time,
        durationMinutes: derived ?? cleanNullish(s.durationMinutes),
        level: toLevel(cleanNullish(s.level)),
      };
    }),
  });
});

admin.post("/class-sessions", async (c) => {
  const body = await c.req.json<{
    classTypeId: number;
    instructorId?: number | null;
    startTime: string;
    endTime: string;
    capacityOverride?: number | null;
    minCapacityOverride?: number | null;
    level?: ClassLevel | null;
  }>();
  if (!body.classTypeId || !body.startTime || !body.endTime) {
    return c.json({ error: "classTypeId, startTime, endTime are required" }, 400);
  }
  if (body.level != null && !CLASS_LEVELS.includes(body.level)) return c.json({ error: "Invalid level" }, 400);
  if (body.minCapacityOverride != null && !isPositiveInt(body.minCapacityOverride)) {
    return c.json({ error: "Minimum members must be a whole number of at least 1" }, 400);
  }
  const row = await c.env.DB.prepare(
    `INSERT INTO class_sessions (class_type_id, instructor_id, start_time, end_time, capacity_override, min_capacity_override, level)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      body.classTypeId,
      body.instructorId ?? null,
      body.startTime,
      body.endTime,
      body.capacityOverride ?? null,
      body.minCapacityOverride ?? null,
      body.level ?? null
    )
    .first();
  return c.json({ session: row }, 201);
});

admin.patch("/class-sessions/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<Record<string, unknown>>();
  const fieldMap: Record<string, string> = {
    classTypeId: "class_type_id",
    instructorId: "instructor_id",
    startTime: "start_time",
    endTime: "end_time",
    capacityOverride: "capacity_override",
    minCapacityOverride: "min_capacity_override",
    level: "level",
  };
  if (body.level != null && !CLASS_LEVELS.includes(body.level as ClassLevel)) return c.json({ error: "Invalid level" }, 400);
  if (body.minCapacityOverride != null && !isPositiveInt(body.minCapacityOverride)) {
    return c.json({ error: "Minimum members must be a whole number of at least 1" }, 400);
  }
  if ("classTypeId" in body) {
    const exists = await c.env.DB.prepare("SELECT id FROM class_types WHERE id = ?").bind(Number(body.classTypeId)).first();
    if (!exists) return c.json({ error: "Unknown class type" }, 400);
  }
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(fieldMap)) {
    if (key in body) {
      sets.push(`${column} = ?`);
      values.push(body[key]);
    }
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  values.push(id);
  const row = await c.env.DB.prepare(`UPDATE class_sessions SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  await recomputeSessionStatus(c.env, id, {
    allowDowngrade: "minCapacityOverride" in body || "capacityOverride" in body || "classTypeId" in body,
  });
  return c.json({ session: row });
});

/** Section 9: force-confirm a class (e.g. Easy Yoga) even below the normal threshold. */
admin.post("/class-sessions/:id/open-manually", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await c.env.DB.prepare(
    "UPDATE class_sessions SET opened_manually = 1, status = CASE WHEN status = 'scheduled' THEN 'confirmed' ELSE status END WHERE id = ? RETURNING *"
  )
    .bind(id)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ session: row });
});

/** Section 12: studio cancels a class; every confirmed booking is auto-refunded. */
admin.post("/class-sessions/:id/cancel", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ reason?: string; notify?: boolean }>().catch((): { reason?: string; notify?: boolean } => ({}));
  const user = c.get("user")!;
  const result = await studioCancel(c.env, { classSessionId: id, adminUserId: user.id, reason: body.reason, notify: body.notify });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data);
});

admin.get("/class-sessions/:id/bookings", async (c) => {
  const id = Number(c.req.param("id"));
  const { results } = await c.env.DB.prepare(
    `SELECT b.*, COALESCE(NULLIF(TRIM(u.nickname), ''), u.display_name) AS user_name, u.phone, p.name AS package_name, ab.display_name AS added_by_name
     FROM bookings b JOIN users u ON u.id = b.user_id
     LEFT JOIN users ab ON ab.id = b.added_by_user_id
     LEFT JOIN member_packages mp ON mp.id = b.member_package_id
     LEFT JOIN packages p ON p.id = mp.package_id
     WHERE b.class_session_id = ? ORDER BY b.created_at ASC`
  )
    .bind(id)
    .all();
  return c.json({ bookings: results });
});

/** Daily summary: every class on one studio-local day, each with its full roster. */
admin.get("/day-summary", async (c) => {
  const date = c.req.query("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ error: "date must be YYYY-MM-DD" }, 400);
  // Widen the UTC window by a day each side, then keep only sessions on `date` in the studio timezone.
  const dayMs = new Date(`${date}T00:00:00Z`).getTime();
  const windowStart = new Date(dayMs - 24 * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(dayMs + 48 * 60 * 60 * 1000).toISOString();
  const { results: sessionRows } = await c.env.DB.prepare(
    `SELECT cs.id, cs.start_time, cs.end_time, cs.status, cs.cancellation_reason,
            COALESCE(cs.level, ct.level) AS level, ct.name AS class_name,
            COALESCE(cs.capacity_override, ct.capacity) AS capacity, i.name AS instructor_name
     FROM class_sessions cs
     JOIN class_types ct ON ct.id = cs.class_type_id
     LEFT JOIN instructors i ON i.id = cs.instructor_id
     WHERE cs.start_time BETWEEN ? AND ?
     ORDER BY cs.start_time ASC`
  )
    .bind(windowStart, windowEnd)
    .all<{ id: number; start_time: string }>();
  const sessions = sessionRows.filter((s) => dateOnlyInTz(s.start_time, c.env.TIMEZONE) === date);
  if (sessions.length === 0) return c.json({ date, sessions: [] });

  const ids = sessions.map((s) => s.id);
  const { results: bookingRows } = await c.env.DB.prepare(
    `SELECT b.id, b.class_session_id, b.status, b.created_at, b.added_retroactively,
            COALESCE(NULLIF(TRIM(u.nickname), ''), u.display_name) AS user_name, u.phone, p.name AS package_name, ab.display_name AS added_by_name
     FROM bookings b JOIN users u ON u.id = b.user_id
     LEFT JOIN users ab ON ab.id = b.added_by_user_id
     LEFT JOIN member_packages mp ON mp.id = b.member_package_id
     LEFT JOIN packages p ON p.id = mp.package_id
     WHERE b.class_session_id IN (${ids.map(() => "?").join(",")})
     ORDER BY user_name COLLATE NOCASE ASC`
  )
    .bind(...ids)
    .all<{ class_session_id: number }>();
  return c.json({
    date,
    sessions: sessions.map((s) => ({ ...s, bookings: bookingRows.filter((b) => b.class_session_id === s.id) })),
  });
});

admin.get("/class-sessions/:id/waitlist", async (c) => {
  const id = Number(c.req.param("id"));
  const entries = await listWaitlistForSession(c.env, id);
  return c.json({ entries });
});

// -- Booking actions (section 10) ------------------------------------------------

admin.post("/bookings/:id/no-show", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await markNoShow(c.env, id);
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data);
});

admin.post("/bookings/:id/attended", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await markAttended(c.env, id);
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data ?? { ok: true });
});

/** Deletes a booking entered by mistake and refunds what it cost the member. */
admin.delete("/bookings/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await adminRemoveBooking(c.env, id);
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404 | 409);
  return c.json(result.data);
});

admin.post("/bookings/:id/cancel", async (c) => {
  const id = Number(c.req.param("id"));
  const user = c.get("user")!;
  const result = await cancelBooking(c.env, { bookingId: id, actingUserId: user.id, isAdmin: true });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404);
  return c.json(result.data);
});

// -- Instructors ------------------------------------------------------------------

admin.get("/instructors", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT i.*, u.display_name AS user_name, u.line_user_id IS NOT NULL AS has_line,
            (SELECT COUNT(*) FROM class_sessions cs
              WHERE cs.instructor_id = i.id AND cs.status != 'cancelled_by_studio' AND cs.start_time > datetime('now')) AS upcoming_count
     FROM instructors i LEFT JOIN users u ON u.id = i.user_id ORDER BY i.name ASC`
  ).all();
  return c.json({ instructors: results });
});

/** Links an instructor to a member account, so they get LINE messages about their classes. */
admin.patch("/instructors/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ userId?: number | null; name?: string }>();
  const sets: string[] = [];
  const values: unknown[] = [];
  if ("userId" in body) {
    if (body.userId !== null && !Number.isInteger(body.userId)) return c.json({ error: "userId must be a member id or null" }, 400);
    sets.push("user_id = ?");
    values.push(body.userId);
  }
  if (body.name?.trim()) {
    sets.push("name = ?");
    values.push(body.name.trim());
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  const row = await c.env.DB.prepare(`UPDATE instructors SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values, id)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ instructor: row });
});

/** Removes an instructor. Their classes (past and upcoming) stay, but are left with no instructor. */
admin.delete("/instructors/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const [, del] = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE class_sessions SET instructor_id = NULL WHERE instructor_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM instructors WHERE id = ?").bind(id),
  ]);
  if (!del.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});

admin.post("/instructors", async (c) => {
  const body = await c.req.json<{ name: string; bio?: string; photoUrl?: string }>();
  if (!body.name) return c.json({ error: "name is required" }, 400);
  const row = await c.env.DB.prepare("INSERT INTO instructors (name, bio, photo_url) VALUES (?, ?, ?) RETURNING *")
    .bind(body.name, body.bio ?? null, body.photoUrl ?? null)
    .first();
  return c.json({ instructor: row }, 201);
});

// -- Members (section 2) -----------------------------------------------------------

/** Admin-editable member profile fields (request key -> users column). */
const MEMBER_PROFILE_FIELDS: Record<string, string> = {
  nickname: "nickname",
  firstName: "first_name",
  lastName: "last_name",
  phone: "phone",
  emergencyContactName: "emergency_contact_name",
  emergencyContactPhone: "emergency_contact_phone",
  birthMonth: "birth_month",
  birthYear: "birth_year",
  notes: "notes",
};

/** Trims text fields to null-when-empty and checks the birth month/year. */
function cleanMemberProfile(body: Record<string, unknown>): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const values: Record<string, unknown> = {};
  for (const key of Object.keys(MEMBER_PROFILE_FIELDS)) {
    if (!(key in body)) continue;
    const v = body[key];
    if (key === "birthMonth" || key === "birthYear") {
      if (v == null || v === "") {
        values[key] = null;
        continue;
      }
      const n = Number(v);
      const thisYear = new Date().getUTCFullYear();
      if (key === "birthMonth" && !(Number.isInteger(n) && n >= 1 && n <= 12)) return { ok: false, error: "Birth month must be 1–12" };
      if (key === "birthYear" && !(Number.isInteger(n) && n >= 1900 && n <= thisYear)) return { ok: false, error: `Birth year must be between 1900 and ${thisYear}` };
      values[key] = n;
    } else {
      if (v != null && typeof v !== "string") return { ok: false, error: `${key} must be text` };
      values[key] = typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null;
    }
  }
  return { ok: true, values };
}

const MEMBER_LIST_COLUMNS = "id, line_user_id, display_name, nickname, first_name, last_name, phone, role, created_at, guest_of_user_id";

/** Admin list status of a member's package situation, most useful one first. */
type MemberPackageStatus = "active" | "expiring" | "pending_activation" | "pending_payment" | "expired" | "none";

const EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

/** SQLite datetime('now') values have no zone marker; they are UTC. */
function parseDbTime(v: string): number {
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(" ", "T") + "Z");
}

interface MemberPackageSummaryRow {
  user_id: number;
  package_name: string;
  status: string;
  credits_total: number | null;
  credits_used: number;
  activated_at: string | null;
  expires_at: string | null;
  purchased_at: string;
}

/** Picks the package that best describes where a member stands (usable now > waiting to start >
 * awaiting payment > lapsed) and how it should be labelled in the admin member list. */
function summarisePackages(rows: MemberPackageSummaryRow[], now: number) {
  const ranked = rows
    .map((mp) => {
      const expires = mp.expires_at ? parseDbTime(mp.expires_at) : null;
      const usedUp = mp.credits_total != null && mp.credits_used >= mp.credits_total;
      let status: MemberPackageStatus;
      if (mp.status === "pending_payment") status = "pending_payment";
      else if (mp.status === "paid_not_activated" || (mp.status === "active" && !mp.activated_at)) status = "pending_activation";
      else if (mp.status === "active" && !usedUp && (expires == null || expires > now))
        status = expires != null && expires - now <= EXPIRING_SOON_MS ? "expiring" : "active";
      else status = "expired";
      return { mp, status, expires };
    })
    .sort((a, b) => {
      const order: MemberPackageStatus[] = ["expiring", "active", "pending_activation", "pending_payment", "expired"];
      const d = order.indexOf(a.status) - order.indexOf(b.status);
      if (d) return d;
      // Among usable packages show the one ending soonest; among lapsed ones the most recent.
      const ea = a.expires ?? Infinity;
      const eb = b.expires ?? Infinity;
      return a.status === "expired" ? eb - ea : ea - eb;
    });
  const best = ranked[0];
  if (!best) return { package_status: "none" as const, package_name: null, credits_remaining: null, credits_total: null, package_expires_at: null };
  return {
    package_status: best.status,
    package_name: best.mp.package_name,
    credits_total: best.mp.credits_total,
    credits_remaining: best.mp.credits_total == null ? null : Math.max(0, best.mp.credits_total - best.mp.credits_used),
    package_expires_at: best.mp.expires_at,
  };
}

admin.get("/members", async (c) => {
  if (c.req.query("summary") === "1") return c.json({ members: await memberSummaries(c.env.DB) });
  const search = c.req.query("search");
  const like = `%${search}%`;
  const query = search
    ? c.env.DB.prepare(
        `SELECT ${MEMBER_LIST_COLUMNS} FROM users
         WHERE display_name LIKE ?1 OR phone LIKE ?1 OR nickname LIKE ?1 OR first_name LIKE ?1 OR last_name LIKE ?1
            OR (first_name || ' ' || last_name) LIKE ?1
         ORDER BY display_name ASC LIMIT 100`
      ).bind(like)
    : c.env.DB.prepare(`SELECT ${MEMBER_LIST_COLUMNS} FROM users ORDER BY created_at DESC LIMIT 100`);
  const { results } = await query.all();
  return c.json({ members: results });
});

/** Full roster with package standing and last attendance, for the admin Members table. */
async function memberSummaries(db: D1Database) {
  const [users, pkgs, attended] = await Promise.all([
    db.prepare(`SELECT ${MEMBER_LIST_COLUMNS} FROM users ORDER BY created_at DESC`).all<Record<string, unknown> & { id: number }>(),
    db
      .prepare(
        `SELECT mp.user_id, p.name AS package_name, mp.status, mp.credits_total, mp.credits_used,
                mp.activated_at, mp.expires_at, mp.purchased_at
         FROM member_packages mp JOIN packages p ON p.id = mp.package_id
         WHERE mp.status IN ('pending_payment', 'paid_not_activated', 'active', 'expired')`
      )
      .all<MemberPackageSummaryRow>(),
    db
      .prepare(
        `SELECT b.user_id, MAX(cs.start_time) AS last_attended_at
         FROM bookings b JOIN class_sessions cs ON cs.id = b.class_session_id
         WHERE b.status = 'attended' GROUP BY b.user_id`
      )
      .all<{ user_id: number; last_attended_at: string }>(),
  ]);
  const byUser = new Map<number, MemberPackageSummaryRow[]>();
  for (const mp of pkgs.results) {
    const list = byUser.get(mp.user_id) ?? [];
    list.push(mp);
    byUser.set(mp.user_id, list);
  }
  const lastAttended = new Map(attended.results.map((r) => [r.user_id, r.last_attended_at]));
  const now = Date.now();
  return users.results.map((u) => ({
    ...u,
    ...summarisePackages(byUser.get(u.id) ?? [], now),
    last_attended_at: lastAttended.get(u.id) ?? null,
  }));
}

admin.post("/members", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  if (typeof body.displayName !== "string" || !body.displayName.trim()) return c.json({ error: "displayName is required" }, 400);
  const profile = cleanMemberProfile(body);
  if (!profile.ok) return c.json({ error: profile.error }, 400);
  const keys = Object.keys(profile.values);
  const row = await c.env.DB.prepare(
    `INSERT INTO users (display_name, role${keys.map((k) => `, ${MEMBER_PROFILE_FIELDS[k]}`).join("")})
     VALUES (?, 'customer'${keys.map(() => ", ?").join("")}) RETURNING *`
  )
    .bind(body.displayName.trim(), ...keys.map((k) => profile.values[k]))
    .first();
  return c.json({ member: row }, 201);
});

const MERGE_FILL_COLUMNS = Object.values(MEMBER_PROFILE_FIELDS).filter((col) => col !== "notes");

/** Merges a walk-in member (created by an admin, no LINE login) into the real account of the same
 * person who has since signed in with LINE. Everything the walk-in owns (packages, bookings,
 * waitlist, coupons) moves to the LINE account, then the walk-in record is deleted. */
admin.post("/members/merge", async (c) => {
  const body = await c.req.json<{ sourceId: number; targetId: number }>();
  const sourceId = Number(body.sourceId);
  const targetId = Number(body.targetId);
  if (!sourceId || !targetId || sourceId === targetId) return c.json({ error: "Pick two different members" }, 400);

  type U = { id: number; line_user_id: string | null; display_name: string; notes: string | null; role: string } & Record<string, unknown>;
  const [source, target] = await Promise.all([
    c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(sourceId).first<U>(),
    c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(targetId).first<U>(),
  ]);
  if (!source || !target) return c.json({ error: "Member not found" }, 404);
  if (source.line_user_id) return c.json({ error: "The walk-in member already has a LINE login — only walk-ins can be merged away" }, 400);
  if (!target.line_user_id) return c.json({ error: "Merge target must be an account that has signed in with LINE" }, 400);
  if (source.role !== "customer") return c.json({ error: "Only customer walk-ins can be merged" }, 400);

  const note = `Merged from walk-in "${source.display_name}" (#${source.id}) on ${new Date().toISOString().slice(0, 10)}`;
  const notes = [target.notes, source.notes, note].filter(Boolean).join("\n");
  const db = c.env.DB;
  const results = await db.batch([
    db.prepare("UPDATE OR IGNORE bookings SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE member_packages SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE OR IGNORE shared_coupon_members SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE birthday_coupons SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE birthday_coupons SET actual_user_id = ? WHERE actual_user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE waitlist_entries SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE expiry_extensions SET admin_user_id = ? WHERE admin_user_id = ?").bind(targetId, sourceId),
    db.prepare("UPDATE instructors SET user_id = ? WHERE user_id = ?").bind(targetId, sourceId),
    // Profile fields: keep the LINE account's own values, fill any gaps from the walk-in.
    db.prepare(
      `UPDATE users SET ${MERGE_FILL_COLUMNS.map((col) => `${col} = COALESCE(${col}, ?)`).join(", ")}, notes = ? WHERE id = ?`
    ).bind(...MERGE_FILL_COLUMNS.map((col) => source[col] ?? null), notes, targetId),
    // Any rows left pointing at the walk-in (e.g. a duplicate booking for the same class) cascade away here.
    db.prepare("DELETE FROM users WHERE id = ?").bind(sourceId),
  ]);
  return c.json({ ok: true, movedBookings: results[0].meta.changes, movedPackages: results[1].meta.changes });
});

admin.get("/members/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const member = await c.env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!member) return c.json({ error: "Not found" }, 404);

  const { results: memberPackages } = await c.env.DB.prepare(
    `SELECT mp.*, p.name AS package_name FROM member_packages mp JOIN packages p ON p.id = mp.package_id
     WHERE mp.user_id = ? ORDER BY mp.purchased_at DESC`
  )
    .bind(id)
    .all();
  const { results: bookingHistory } = await c.env.DB.prepare(
    `SELECT b.id, b.status, b.created_at, b.added_retroactively, ab.display_name AS added_by_name,
            ct.name AS class_name, cs.start_time
     FROM bookings b JOIN class_sessions cs ON cs.id = b.class_session_id JOIN class_types ct ON ct.id = cs.class_type_id
     LEFT JOIN users ab ON ab.id = b.added_by_user_id
     WHERE b.user_id = ? ORDER BY cs.start_time DESC LIMIT 100`
  )
    .bind(id)
    .all();
  const birthdayCoupons = await listBirthdayCouponsForUser(c.env, id);
  const { results: renewalHistory } = await c.env.DB.prepare(
    `SELECT pr.* FROM package_renewals pr
     JOIN member_packages mp ON mp.id = pr.old_member_package_id
     WHERE mp.user_id = ? ORDER BY pr.created_at DESC`
  )
    .bind(id)
    .all();
  const { results: expiryExtensions } = await c.env.DB.prepare(
    `SELECT ee.*, a.display_name AS admin_name FROM expiry_extensions ee
     JOIN member_packages mp ON mp.id = ee.member_package_id
     LEFT JOIN users a ON a.id = ee.admin_user_id
     WHERE mp.user_id = ? ORDER BY ee.created_at DESC`
  )
    .bind(id)
    .all();
  const stats = await c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM bookings WHERE user_id = ?1) AS total_bookings,
       (SELECT COUNT(*) FROM bookings WHERE user_id = ?1 AND created_at >= datetime('now', '-30 days')) AS bookings_last_30_days
    `
  )
    .bind(id)
    .first<{ total_bookings: number; bookings_last_30_days: number }>();

  const { results: catalog } = await c.env.DB.prepare(
    "SELECT * FROM packages WHERE deleted_at IS NULL AND requires_package_ids IS NOT NULL ORDER BY sort_order"
  ).all<PackageRow>();
  const packageEligibility = await Promise.all(
    catalog.filter(isMembersOnly).map(async (pkg) => ({
      packageId: pkg.id,
      packageName: pkg.name,
      ...(await purchaseEligibility(c.env, pkg, id)),
    }))
  );

  return c.json({
    member,
    memberPackages,
    packageEligibility,
    bookingHistory,
    birthdayCoupons,
    renewalHistory,
    expiryExtensions,
    stats: { totalBookings: stats?.total_bookings ?? 0, bookingsLast30Days: stats?.bookings_last_30_days ?? 0 },
  });
});

/** Admin override of members-only package eligibility: allow (optionally until a date) or block. */
admin.put("/members/:id/package-eligibility/:packageId", async (c) => {
  const userId = Number(c.req.param("id"));
  const packageId = Number(c.req.param("packageId"));
  const body = await c.req.json<{ allowed?: boolean; eligibleUntil?: string | null }>();
  if (typeof body.allowed !== "boolean") return c.json({ error: "allowed (true/false) is required" }, 400);
  const until = body.allowed ? body.eligibleUntil || null : null;
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return c.json({ error: "eligibleUntil must be YYYY-MM-DD" }, 400);
  const exists = await c.env.DB.prepare(
    "SELECT (SELECT 1 FROM users WHERE id = ?) AS u, (SELECT 1 FROM packages WHERE id = ?) AS p"
  )
    .bind(userId, packageId)
    .first<{ u: number | null; p: number | null }>();
  if (!exists?.u || !exists?.p) return c.json({ error: "Not found" }, 404);
  await c.env.DB.prepare(
    `INSERT INTO package_eligibility_overrides (user_id, package_id, allowed, eligible_until, admin_user_id)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, package_id) DO UPDATE SET
       allowed = excluded.allowed, eligible_until = excluded.eligible_until,
       admin_user_id = excluded.admin_user_id, created_at = datetime('now')`
  )
    .bind(userId, packageId, body.allowed ? 1 : 0, until, c.get("user")?.id ?? null)
    .run();
  return c.json({ ok: true });
});

/** Back to the automatic rule (holds a qualifying package that hasn't expired yet). */
admin.delete("/members/:id/package-eligibility/:packageId", async (c) => {
  await c.env.DB.prepare("DELETE FROM package_eligibility_overrides WHERE user_id = ? AND package_id = ?")
    .bind(Number(c.req.param("id")), Number(c.req.param("packageId")))
    .run();
  return c.json({ ok: true });
});

admin.patch("/members/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<Record<string, unknown>>();
  const profile = cleanMemberProfile(body);
  if (!profile.ok) return c.json({ error: profile.error }, 400);
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(profile.values)) {
    sets.push(`${MEMBER_PROFILE_FIELDS[key]} = ?`);
    values.push(value);
  }
  if ("displayName" in body) {
    if (typeof body.displayName !== "string" || !body.displayName.trim()) return c.json({ error: "Name is required" }, 400);
    sets.push("display_name = ?");
    values.push(body.displayName.trim());
  }
  if ("role" in body) {
    sets.push("role = ?");
    values.push(body.role);
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  values.push(id);
  const row = await c.env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ member: row });
});

/** Admin manually adds a member to a class — including classes already in the past, to backfill
 * attendance history, or full classes (admin override). Optionally deducts a credit from one of
 * the member's packages; leaving `memberPackageId` out books them without touching any package. */
admin.post("/members/:id/bookings", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    classSessionId: number;
    memberPackageId?: number | null;
    status?: "confirmed" | "attended" | "no_show";
  }>();
  if (!Number.isInteger(body.classSessionId)) return c.json({ error: "classSessionId is required" }, 400);
  const status = body.status ?? "confirmed";
  if (!["confirmed", "attended", "no_show"].includes(status)) return c.json({ error: "Invalid status" }, 400);

  const result = await adminCreateBooking(c.env, {
    userId: id,
    classSessionId: body.classSessionId,
    memberPackageId: body.memberPackageId ?? null,
    status,
    adminUserId: c.get("user")!.id,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404 | 409);
  return c.json(result.data, 201);
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Section 16: admin issues a birthday coupon to a member. Optional `expiresOn` (YYYY-MM-DD, last
 * valid day) overrides the usual validity. Issued during the member's birth month, it counts as this
 * year's birthday coupon, so the automatic issue won't give them another. */
admin.post("/members/:id/birthday-coupon", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ expiresOn?: string | null }>().catch(() => ({}) as { expiresOn?: string | null });
  if (body.expiresOn && !DATE_RE.test(body.expiresOn)) return c.json({ error: "expiresOn must be a YYYY-MM-DD date" }, 400);
  const member = await c.env.DB.prepare("SELECT birth_month FROM users WHERE id = ?").bind(id).first<{ birth_month: number | null }>();
  if (!member) return c.json({ error: "Not found" }, 404);
  const { year, month } = localYearMonth(c.env);
  const expiresOn = body.expiresOn || null;
  const coupon =
    (member.birth_month === month ? await issueBirthdayCoupon(c.env, id, { expiresOn, birthdayYear: year }) : null) ??
    (await issueBirthdayCoupon(c.env, id, { expiresOn }));
  return c.json({ coupon }, 201);
});

/** Admin changes an unused coupon's last valid day (YYYY-MM-DD). */
admin.patch("/birthday-coupons/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const { expiresOn } = await c.req.json<{ expiresOn?: string }>();
  if (!expiresOn || !DATE_RE.test(expiresOn)) return c.json({ error: "expiresOn must be a YYYY-MM-DD date" }, 400);
  const coupon = await setBirthdayCouponExpiry(c.env, id, expiresOn);
  if (!coupon) return c.json({ error: "Coupon not found, or already used" }, 404);
  return c.json({ coupon });
});

/** Admin removes a coupon issued by mistake. Used coupons stay, as the class booking refers to them. */
admin.delete("/birthday-coupons/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await c.env.DB.prepare("DELETE FROM birthday_coupons WHERE id = ? AND status != 'used'").bind(id).run();
  if (!result.meta.changes) return c.json({ error: "Coupon not found, or already used" }, 404);
  return c.json({ ok: true });
});

/** Admin books a class with a member's coupon: for the member, or for a friend by name (no account needed). */
admin.post("/birthday-coupons/:id/book", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ classSessionId: number; guestName?: string | null }>();
  if (!Number.isInteger(body.classSessionId)) return c.json({ error: "classSessionId is required" }, 400);
  const coupon = await getBirthdayCoupon(c.env, id);
  if (!coupon) return c.json({ error: "Coupon not found" }, 404);
  const result = await bookWithBirthdayCoupon(c.env, {
    classSessionId: body.classSessionId,
    birthdayCouponId: id,
    attendee: body.guestName != null && body.guestName.trim() ? { kind: "guest", name: body.guestName } : { kind: "self" },
    requestingUserId: c.get("user")!.id,
    isAdmin: true,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 403 | 404 | 409);
  return c.json({ booking: result.data }, 201);
});

// -- Package catalog (section 3) --------------------------------------------------

admin.get("/packages", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM packages WHERE deleted_at IS NULL ORDER BY sort_order ASC"
  ).all();
  return c.json({ packages: results });
});

/** Admin enters the sale deadline as Thailand wall-clock time ("YYYY-MM-DDTHH:mm", GMT+7). */
function parseBangkokDateTime(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v == null || v === "") return { ok: true, value: null };
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return { ok: false };
  const d = new Date(`${v}:00+07:00`);
  return Number.isNaN(d.getTime()) ? { ok: false } : { ok: true, value: d.toISOString() };
}

/** Packages whose holders may buy a members-only package; empty/null = open to everyone. */
function parseRequiresPackageIds(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v == null) return { ok: true, value: null };
  if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n) && n > 0)) return { ok: false };
  return { ok: true, value: v.length ? JSON.stringify([...new Set(v)]) : null };
}

/** Max purchases per member: a positive whole number, or empty/null for no limit. */
function parseMaxPerMember(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v == null || v === "") return { ok: true, value: null };
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? { ok: true, value: n } : { ok: false };
}

admin.post("/packages", async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  if (!body.name || body.priceCents == null) return c.json({ error: "name and priceCents are required" }, 400);
  const saleEndsAt = parseBangkokDateTime(body.saleEndsAt);
  if (!saleEndsAt.ok) return c.json({ error: "saleEndsAt must be YYYY-MM-DDTHH:mm (Thailand time)" }, 400);
  const saleStartsAt = parseBangkokDateTime(body.saleStartsAt);
  if (!saleStartsAt.ok) return c.json({ error: "saleStartsAt must be YYYY-MM-DDTHH:mm (Thailand time)" }, 400);
  if (saleStartsAt.value && saleEndsAt.value && saleStartsAt.value >= saleEndsAt.value) {
    return c.json({ error: "Sale end must be after sale start" }, 400);
  }
  const requires = parseRequiresPackageIds(body.requiresPackageIds);
  if (!requires.ok) return c.json({ error: "requiresPackageIds must be a list of package ids" }, 400);
  const maxPerMember = parseMaxPerMember(body.maxPerMember);
  if (!maxPerMember.ok) return c.json({ error: "maxPerMember must be a whole number of 1 or more" }, 400);
  const row = await c.env.DB.prepare(
    `INSERT INTO packages
       (name, price_cents, currency, credits, validity_value, validity_unit, eligible_class_type_ids,
        eligible_days, max_bookings_per_day, renewable, shared, one_time_per_person, active, sort_order, sale_ends_at,
        requires_package_ids, sale_starts_at, max_per_member, birthday_discount)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      body.name,
      body.priceCents,
      body.currency ?? "THB",
      body.credits ?? null,
      body.validityValue ?? null,
      body.validityUnit ?? "month",
      body.eligibleClassTypeIds ? JSON.stringify(body.eligibleClassTypeIds) : null,
      body.eligibleDays ? JSON.stringify(body.eligibleDays) : null,
      body.maxBookingsPerDay ?? null,
      body.renewable ? 1 : 0,
      body.shared ? 1 : 0,
      body.oneTimePerPerson ? 1 : 0,
      body.active === false ? 0 : 1,
      body.sortOrder ?? 0,
      saleEndsAt.value,
      requires.value,
      saleStartsAt.value,
      maxPerMember.value,
      body.birthdayDiscount ? 1 : 0
    )
    .first();
  return c.json({ package: row }, 201);
});

admin.patch("/packages/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<Record<string, unknown>>();
  const fieldMap: Record<string, string> = {
    name: "name",
    priceCents: "price_cents",
    currency: "currency",
    credits: "credits",
    validityValue: "validity_value",
    validityUnit: "validity_unit",
    maxBookingsPerDay: "max_bookings_per_day",
    renewable: "renewable",
    shared: "shared",
    oneTimePerPerson: "one_time_per_person",
    birthdayDiscount: "birthday_discount",
    active: "active",
    sortOrder: "sort_order",
  };
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(fieldMap)) {
    if (key in body) {
      sets.push(`${column} = ?`);
      values.push(body[key]);
    }
  }
  if ("eligibleClassTypeIds" in body) {
    sets.push("eligible_class_type_ids = ?");
    values.push(body.eligibleClassTypeIds ? JSON.stringify(body.eligibleClassTypeIds) : null);
  }
  if ("eligibleDays" in body) {
    sets.push("eligible_days = ?");
    values.push(body.eligibleDays ? JSON.stringify(body.eligibleDays) : null);
  }
  if ("saleEndsAt" in body) {
    const saleEndsAt = parseBangkokDateTime(body.saleEndsAt);
    if (!saleEndsAt.ok) return c.json({ error: "saleEndsAt must be YYYY-MM-DDTHH:mm (Thailand time)" }, 400);
    sets.push("sale_ends_at = ?");
    values.push(saleEndsAt.value);
  }
  if ("saleStartsAt" in body) {
    const saleStartsAt = parseBangkokDateTime(body.saleStartsAt);
    if (!saleStartsAt.ok) return c.json({ error: "saleStartsAt must be YYYY-MM-DDTHH:mm (Thailand time)" }, 400);
    sets.push("sale_starts_at = ?");
    values.push(saleStartsAt.value);
  }
  if ("requiresPackageIds" in body) {
    const requires = parseRequiresPackageIds(body.requiresPackageIds);
    if (!requires.ok) return c.json({ error: "requiresPackageIds must be a list of package ids" }, 400);
    sets.push("requires_package_ids = ?");
    values.push(requires.value);
  }
  if ("maxPerMember" in body) {
    const maxPerMember = parseMaxPerMember(body.maxPerMember);
    if (!maxPerMember.ok) return c.json({ error: "maxPerMember must be a whole number of 1 or more" }, 400);
    sets.push("max_per_member = ?");
    values.push(maxPerMember.value);
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  values.push(id);
  const row = await c.env.DB.prepare(`UPDATE packages SET ${sets.join(", ")} WHERE id = ? AND deleted_at IS NULL RETURNING *`)
    .bind(...values)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ package: row });
});

/** Soft delete: the package leaves the catalog and can't be bought, but the row stays so members who
 * own it keep using it until it expires and their history still shows its name. */
admin.delete("/packages/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const r = await c.env.DB.prepare(
    "UPDATE packages SET deleted_at = ?, active = 0 WHERE id = ? AND deleted_at IS NULL"
  )
    .bind(new Date().toISOString(), id)
    .run();
  if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true });
});

// -- Member packages: manual grants, expiry extensions, renewals (sections 3, 13, 17-18) --

admin.get("/member-packages", async (c) => {
  const userId = c.req.query("userId");
  const status = c.req.query("status");
  const clauses: string[] = [];
  const values: unknown[] = [];
  if (userId) {
    clauses.push("mp.user_id = ?");
    values.push(Number(userId));
  }
  if (status) {
    clauses.push("mp.status = ?");
    values.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const { results } = await c.env.DB.prepare(
    `SELECT mp.*, p.name AS package_name, u.display_name AS user_name
     FROM member_packages mp JOIN packages p ON p.id = mp.package_id JOIN users u ON u.id = mp.user_id
     ${where} ORDER BY mp.purchased_at DESC LIMIT 200`
  )
    .bind(...values)
    .all();
  return c.json({ memberPackages: results });
});

/** A date-only value is stored as midday studio time so it never shifts a day in any timezone. */
function middayInTz(date: string, timeZone: string): string {
  return new Date(new Date(endOfLocalDayIso(date, timeZone)).getTime() - 12 * 3_600_000 + 1000).toISOString();
}

/** Admin manually grants a package to a member (walk-in / cash / comp), marked paid immediately. */
admin.post("/member-packages", async (c) => {
  const body = await c.req.json<{
    userId: number;
    packageId: number;
    markPaid?: boolean;
    note?: string;
    paidAt?: string;
    activationDeadline?: string;
    startDate?: string | null; // YYYY-MM-DD; null = not started until their first booking; omitted = today
  }>();
  if (body.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate)) {
    return c.json({ error: "startDate must be a YYYY-MM-DD date" }, 400);
  }
  if (!Number.isInteger(body.userId) || !Number.isInteger(body.packageId)) {
    return c.json({ error: "userId and packageId are required" }, 400);
  }
  if (body.paidAt && !/^\d{4}-\d{2}-\d{2}$/.test(body.paidAt)) {
    return c.json({ error: "paidAt must be a YYYY-MM-DD date" }, 400);
  }
  const pkg = await getPackage(c.env, body.packageId);
  if (!pkg || pkg.deleted_at) return c.json({ error: "Package not found" }, 404);

  const mp = await createPendingMemberPackage(c.env, body.userId, pkg, undefined, body.note);
  if (body.activationDeadline) {
    const r = await setActivationDeadline(c.env, mp.id, body.activationDeadline);
    if (!r.ok) {
      await c.env.DB.prepare("DELETE FROM member_packages WHERE id = ?").bind(mp.id).run();
      return c.json({ error: r.error }, r.status);
    }
  }
  if (body.markPaid !== false) {
    const paidAt = body.paidAt || dateOnlyInTz(new Date().toISOString(), c.env.TIMEZONE);
    await c.env.DB.prepare(
      "INSERT INTO payments (member_package_id, provider, amount_cents, currency, status, paid_at, updated_at) VALUES (?, 'cash', ?, ?, 'succeeded', ?, datetime('now'))"
    )
      .bind(mp.id, pkg.price_cents, pkg.currency, paidAt)
      .run();
    // Purchased = the day they paid, independent of when the package starts. Set before activating,
    // since activation assigns the package number from the purchase year.
    await c.env.DB.prepare("UPDATE member_packages SET purchased_at = ? WHERE id = ?")
      .bind(middayInTz(paidAt, c.env.TIMEZONE), mp.id)
      .run();
    await activateMemberPackage(c.env, mp.id);
    // An activation deadline already governs the start; otherwise honour the chosen start date.
    if (!body.activationDeadline && "startDate" in body) {
      const startedAt = body.startDate ? middayInTz(body.startDate, c.env.TIMEZONE) : null;
      const current = await getMemberPackage(c.env, mp.id);
      await c.env.DB.prepare("UPDATE member_packages SET activated_at = ?, expires_at = ? WHERE id = ?")
        .bind(startedAt, startedAt ? validityExpiry(pkg, startedAt, c.env.TIMEZONE, current?.extension_days ?? 0) : null, mp.id)
        .run();
    }
  }
  const fresh = await getMemberPackage(c.env, mp.id);
  return c.json({ memberPackage: fresh }, 201);
});

/** Admin adjusts a member's package: total/used classes, expiry, status, purchase and start dates.
 * `creditsTotal: null` = unlimited. `purchasedAt`/`activatedAt` are studio-local YYYY-MM-DD dates. */
admin.patch("/member-packages/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{
    creditsTotal?: number | null;
    creditsUsed?: number;
    expiresAt?: string | null;
    status?: string;
    purchasedAt?: string;
    activatedAt?: string | null; // null = not started yet; the clock starts at their first booking
  }>();
  const sets: string[] = [];
  const values: unknown[] = [];
  const middayIso = (date: string) => middayInTz(date, c.env.TIMEZONE);
  const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v).getTime());
  if ("purchasedAt" in body) {
    if (!body.purchasedAt) return c.json({ error: "Purchased date is required" }, 400);
    if (!isDate(body.purchasedAt)) return c.json({ error: "Purchased date must be a YYYY-MM-DD date" }, 400);
    sets.push("purchased_at = ?");
    values.push(middayIso(body.purchasedAt));
  }
  if ("activatedAt" in body) {
    if (body.activatedAt !== null && !isDate(body.activatedAt)) return c.json({ error: "Start date must be a YYYY-MM-DD date" }, 400);
    sets.push("activated_at = ?");
    values.push(body.activatedAt === null ? null : middayIso(body.activatedAt));
  }
  if ("creditsTotal" in body) {
    if (body.creditsTotal !== null && (!Number.isInteger(body.creditsTotal) || body.creditsTotal! < 0)) {
      return c.json({ error: "creditsTotal must be a whole number, or empty for unlimited" }, 400);
    }
    sets.push("credits_total = ?");
    values.push(body.creditsTotal);
  }
  if ("creditsUsed" in body) {
    if (!Number.isInteger(body.creditsUsed) || body.creditsUsed! < 0) return c.json({ error: "creditsUsed must be a whole number" }, 400);
    sets.push("credits_used = ?");
    values.push(body.creditsUsed);
  }
  if ("expiresAt" in body) {
    if (body.expiresAt !== null && isNaN(new Date(body.expiresAt as string).getTime())) return c.json({ error: "Invalid expiry date" }, 400);
    sets.push("expires_at = ?");
    values.push(body.expiresAt ? new Date(body.expiresAt).toISOString() : null);
  }
  if ("status" in body) {
    if (!["active", "expired", "cancelled"].includes(body.status ?? "")) return c.json({ error: "Invalid status" }, 400);
    sets.push("status = ?");
    values.push(body.status);
  }
  if (sets.length === 0) return c.json({ error: "No fields to update" }, 400);
  values.push(id);
  const row = await c.env.DB.prepare(`UPDATE member_packages SET ${sets.join(", ")} WHERE id = ? RETURNING *`)
    .bind(...values)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  // An unpaid package that admin forces to active/expired counts as purchased: give it a number.
  if (body.status === "active" || body.status === "expired") {
    await assignPackageNumber(c.env, id);
    return c.json({ memberPackage: await getMemberPackage(c.env, id) });
  }
  return c.json({ memberPackage: row });
});

/** Removes a package from a member. If anything still depends on it (bookings, waitlist, renewals,
 * paid payments) the record is kept but marked cancelled so history and accounting stay intact. */
admin.delete("/member-packages/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const dep = await c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM bookings WHERE member_package_id = ?1)
     + (SELECT COUNT(*) FROM waitlist_entries WHERE member_package_id = ?1)
     + (SELECT COUNT(*) FROM package_renewals WHERE old_member_package_id = ?1 OR new_member_package_id = ?1)
     + (SELECT COUNT(*) FROM expiry_extensions WHERE member_package_id = ?1)
     + (SELECT COUNT(*) FROM member_packages WHERE renewed_into_member_package_id = ?1 OR combined_from_member_package_id = ?1)
     + (SELECT COUNT(*) FROM payments WHERE member_package_id = ?1 AND status = 'succeeded') AS n`
  )
    .bind(id)
    .first<{ n: number }>();
  if ((dep?.n ?? 0) > 0) {
    const r = await c.env.DB.prepare("UPDATE member_packages SET status = 'cancelled' WHERE id = ?").bind(id).run();
    if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true, deleted: false, cancelled: true });
  }
  const r = await c.env.DB.prepare("DELETE FROM member_packages WHERE id = ?").bind(id).run();
  if (!r.meta.changes) return c.json({ error: "Not found" }, 404);
  return c.json({ ok: true, deleted: true, cancelled: false });
});

admin.patch("/member-packages/:id/note", async (c) => {
  const id = Number(c.req.param("id"));
  const { note } = await c.req.json<{ note?: string }>();
  const row = await c.env.DB.prepare("UPDATE member_packages SET note = ? WHERE id = ? RETURNING id, note")
    .bind(note?.trim().slice(0, 100) || null, id)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ memberPackage: row });
});

/** Sets/clears the date by which the member must start using the package. */
admin.patch("/member-packages/:id/activation-deadline", async (c) => {
  const id = Number(c.req.param("id"));
  const { activationDeadline } = await c.req.json<{ activationDeadline?: string | null }>();
  const r = await setActivationDeadline(c.env, id, activationDeadline || null);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ memberPackage: r.memberPackage });
});

admin.get("/member-packages/expiry-extension-flags", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT mp.*, p.name AS package_name, u.display_name AS user_name
     FROM member_packages mp JOIN packages p ON p.id = mp.package_id JOIN users u ON u.id = mp.user_id
     WHERE mp.expiry_extension_flagged_at IS NOT NULL AND mp.status = 'active'
     ORDER BY mp.expiry_extension_flagged_at ASC`
  ).all();
  return c.json({ flagged: results });
});

/** Section 13: admin manually extends expiry after 2 studio-cancelled classes on this package. */
admin.post("/member-packages/:id/extend-expiry", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ newExpiresAt: string; reason?: string }>();
  if (!body.newExpiresAt) return c.json({ error: "newExpiresAt is required" }, 400);
  const user = c.get("user")!;

  const mp = await getMemberPackage(c.env, id);
  if (!mp) return c.json({ error: "Not found" }, 404);

  await c.env.DB.prepare(
    "INSERT INTO expiry_extensions (member_package_id, old_expires_at, new_expires_at, reason, admin_user_id) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(id, mp.expires_at, body.newExpiresAt, body.reason ?? null, user.id)
    .run();
  const row = await c.env.DB.prepare(
    "UPDATE member_packages SET expires_at = ?, expiry_extension_flagged_at = NULL WHERE id = ? RETURNING *"
  )
    .bind(body.newExpiresAt, id)
    .first();
  return c.json({ memberPackage: row });
});

/** Admin extends a member's package by a number of days, with a reason (e.g. illness, injury,
 * travel). Extending an expired package past today makes it active again. */
admin.post("/member-packages/:id/extend", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ days?: number; reason?: string }>();
  const days = Number(body.days);
  const reason = body.reason?.trim().slice(0, 500);
  if (!Number.isInteger(days) || days < 1 || days > 365) return c.json({ error: "days must be a whole number from 1 to 365" }, 400);
  if (!reason) return c.json({ error: "A reason is required" }, 400);

  const mp = await getMemberPackage(c.env, id);
  if (!mp) return c.json({ error: "Not found" }, 404);
  if (mp.status !== "active" && mp.status !== "expired") return c.json({ error: `Can't extend a ${mp.status} package` }, 409);
  if (!mp.expires_at) return c.json({ error: "This package doesn't expire, so there's nothing to extend" }, 409);

  const newExpiresAt = computeExpiry(mp.expires_at, days, "day");
  const reactivate = mp.status === "expired" && newExpiresAt > new Date().toISOString();
  const [, updated] = await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO expiry_extensions (member_package_id, old_expires_at, new_expires_at, days, reason, admin_user_id) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(id, mp.expires_at, newExpiresAt, days, reason, c.get("user")!.id),
    c.env.DB.prepare(
      `UPDATE member_packages SET expires_at = ?, extension_days = extension_days + ?${reactivate ? ", status = 'active'" : ""}
       WHERE id = ? RETURNING *`
    ).bind(newExpiresAt, days, id),
  ]);
  return c.json({ memberPackage: updated.results[0] });
});

admin.get("/member-packages/:id/renewals", async (c) => {
  const id = Number(c.req.param("id"));
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM package_renewals WHERE old_member_package_id = ? OR new_member_package_id = ? ORDER BY created_at DESC"
  )
    .bind(id, id)
    .all();
  return c.json({ renewals: results });
});

/** Unified queue of manual-PromptPay payments awaiting a human to confirm (no bank API yet). */
admin.get("/pending-payments", async (c) => {
  const { results: packageRows } = await c.env.DB.prepare(
    `SELECT mp.id, u.display_name AS user_name, p.name AS description, mp.price_paid_cents AS amount_cents,
            mp.currency, mp.purchased_at AS created_at
     FROM member_packages mp JOIN users u ON u.id = mp.user_id JOIN packages p ON p.id = mp.package_id
     WHERE mp.status = 'pending_payment' ORDER BY mp.purchased_at ASC`
  ).all<{ id: number; user_name: string; description: string; amount_cents: number; currency: string; created_at: string }>();

  return c.json({
    pending: [
      ...packageRows.map((r) => ({ kind: "package" as const, ...r })),
    ].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  });
});

/** Confirms a member-initiated PromptPay payment manually (no live bank integration yet):
 * admin checks their banking app, then activates the package here. `paidAt` is the date the
 * transfer actually happened, which may be earlier than today. */
admin.post("/member-packages/:id/mark-paid", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req
    .json<{ paidAt?: string; activationDeadline?: string }>()
    .catch(() => ({}) as { paidAt?: string; activationDeadline?: string });
  if (body.paidAt && !/^\d{4}-\d{2}-\d{2}$/.test(body.paidAt)) {
    return c.json({ error: "paidAt must be a YYYY-MM-DD date" }, 400);
  }
  const mp = await getMemberPackage(c.env, id);
  if (!mp) return c.json({ error: "Not found" }, 404);
  if (mp.status !== "pending_payment") return c.json({ error: `Already ${mp.status}` }, 409);

  if (body.activationDeadline) {
    const r = await setActivationDeadline(c.env, id, body.activationDeadline);
    if (!r.ok) return c.json({ error: r.error }, r.status);
  }

  const paidAt = body.paidAt || dateOnlyInTz(new Date().toISOString(), c.env.TIMEZONE);
  await c.env.DB.prepare(
    "INSERT INTO payments (member_package_id, provider, amount_cents, currency, status, paid_at, updated_at) VALUES (?, 'promptpay_manual', ?, ?, 'succeeded', ?, datetime('now'))"
  )
    .bind(id, mp.price_paid_cents, mp.currency, paidAt)
    .run();
  await activateMemberPackage(c.env, id);

  const user = await c.env.DB.prepare("SELECT line_user_id FROM users WHERE id = ?")
    .bind(mp.user_id)
    .first<{ line_user_id: string | null }>();
  if (user?.line_user_id) {
    const fresh = await getMemberPackage(c.env, id);
    await pushLineMessage(
      c.env,
      user.line_user_id,
      fresh?.activation_deadline && !fresh.activated_at
        ? `✅ Payment confirmed — your package is ready! Please start using it by ${formatDateForMessage(fresh.activation_deadline)}.`
        : "✅ Payment confirmed — your package is now active!"
    );
  }

  const fresh = await getMemberPackage(c.env, id);
  return c.json({ memberPackage: fresh });
});

admin.post("/member-packages/:id/activate", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await activateAndMaybeCombine(c.env, id, "admin");
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data);
});

// -- Shared coupon pools (section 14) ---------------------------------------------

admin.get("/member-packages/:id/shared-members", async (c) => {
  const id = Number(c.req.param("id"));
  const members = await listSharedCouponMembers(c.env, id);
  return c.json({ members });
});

admin.post("/member-packages/:id/shared-members", async (c) => {
  const id = Number(c.req.param("id"));
  const { userId } = await c.req.json<{ userId: number }>();
  if (!Number.isInteger(userId)) return c.json({ error: "userId is required" }, 400);
  await addSharedCouponMember(c.env, id, userId);
  return c.json({ ok: true }, 201);
});

admin.delete("/member-packages/:id/shared-members/:userId", async (c) => {
  const id = Number(c.req.param("id"));
  const userId = Number(c.req.param("userId"));
  await removeSharedCouponMember(c.env, id, userId);
  return c.json({ ok: true });
});

admin.get("/member-packages/:id/shared-usage", async (c) => {
  const id = Number(c.req.param("id"));
  const usage = await listSharedCouponUsage(c.env, id);
  return c.json({ usage });
});

// -- Holiday calendar (section 8) ------------------------------------------------

admin.get("/holidays", async (c) => {
  const holidays = await listHolidays(c.env);
  return c.json({ holidays });
});

admin.post("/holidays", async (c) => {
  const body = await c.req.json<{ date: string; name: string; type?: "public" | "special" }>();
  if (!body.date || !body.name) return c.json({ error: "date and name are required" }, 400);
  const holiday = await addHoliday(c.env, body.date, body.name, body.type ?? "public");
  return c.json({ holiday }, 201);
});

admin.patch("/holidays/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.json<{ date?: string; name?: string; type?: "public" | "special" }>();
  const holiday = await updateHoliday(c.env, id, body);
  if (!holiday) return c.json({ error: "Not found" }, 404);
  return c.json({ holiday });
});

admin.delete("/holidays/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!(await getHoliday(c.env, id))) return c.json({ error: "Not found" }, 404);
  await removeHoliday(c.env, id);
  return c.json({ ok: true });
});

// -- Configurable business-rule settings (section 1) ------------------------------

/** Checks the settings that have a fixed set of valid values; returns an error message or null. */
function invalidSetting(body: Record<string, unknown>): string | null {
  const num = (k: string) => Number(body[k]);
  if ("birthday_coupon_auto_issue" in body && !["0", "1"].includes(String(body.birthday_coupon_auto_issue))) {
    return "birthday_coupon_auto_issue must be 0 or 1";
  }
  if ("birthday_discount_type" in body && !["percent", "amount"].includes(String(body.birthday_discount_type))) {
    return "birthday_discount_type must be percent or amount";
  }
  if ("birthday_discount_value" in body) {
    const v = num("birthday_discount_value");
    if (!Number.isFinite(v) || v < 0) return "Birthday discount must be 0 or more";
    const type = String(body.birthday_discount_type ?? "percent");
    if (type === "percent" && v > 100) return "A percentage discount can't be more than 100";
  }
  if ("birthday_coupon_validity_months" in body) {
    const v = num("birthday_coupon_validity_months");
    if (!Number.isInteger(v) || v < 1) return "Birthday coupon validity must be a whole number of months, 1 or more";
  }
  return null;
}

admin.get("/settings", async (c) => {
  const settings = await getAllSettings(c.env);
  return c.json({ settings });
});

admin.patch("/settings", async (c) => {
  const body = await c.req.json<Record<string, string>>();
  const invalid = invalidSetting(body);
  if (invalid) return c.json({ error: invalid }, 400);
  for (const [key, value] of Object.entries(body)) {
    await setSetting(c.env, key as SettingKey, String(value));
  }
  const settings = await getAllSettings(c.env);
  return c.json({ settings });
});

// -- Read-only rollups ---------------------------------------------------------

admin.get("/bookings", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.status, b.created_at, b.added_retroactively, ab.display_name AS added_by_name,
            COALESCE(NULLIF(TRIM(u.nickname), ''), u.display_name) AS user_name, ct.name AS class_name, cs.start_time
     FROM bookings b
     JOIN users u ON u.id = b.user_id
     LEFT JOIN users ab ON ab.id = b.added_by_user_id
     JOIN class_sessions cs ON cs.id = b.class_session_id
     JOIN class_types ct ON ct.id = cs.class_type_id
     ORDER BY b.created_at DESC LIMIT 200`
  ).all();
  return c.json({ bookings: results });
});

admin.get("/payments", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, u.display_name AS user_name,
            mp_pkg.name AS package_name, renewal_mp.user_id AS renewal_user_id
     FROM payments p
     LEFT JOIN member_packages mp ON mp.id = p.member_package_id
     LEFT JOIN packages mp_pkg ON mp_pkg.id = mp.package_id
     LEFT JOIN package_renewals pr ON pr.id = p.package_renewal_id
     LEFT JOIN member_packages renewal_mp ON renewal_mp.id = pr.old_member_package_id
     LEFT JOIN users u ON u.id = COALESCE(mp.user_id, renewal_mp.user_id)
     ORDER BY p.created_at DESC LIMIT 200`
  ).all();
  return c.json({ payments: results });
});

export default admin;
