import type { Env } from "../env.d.ts";
import { dateOnlyInTz } from "./holidays.ts";
import { pushLineMessage } from "./line.ts";
import { formatDateForMessage } from "./dateFormat.ts";
import { issueBirthdayCoupon } from "./coupons.ts";
import { getSetting } from "./settings.ts";
import type { PackageRow } from "./packages.ts";

/** Birthday promotions run off the birth month the admin records on a member's profile. "This month"
 * is always judged in studio time (Thailand). */

/** Coupons and messages go out from this studio-local hour, so nobody is woken at midnight. */
const SEND_FROM_LOCAL_HOUR = 9;

export function localYearMonth(env: Env, now = new Date()): { year: number; month: number } {
  const [y, m] = dateOnlyInTz(now.toISOString(), env.TIMEZONE).split("-").map(Number);
  return { year: y, month: m };
}

function localHour(now: Date, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
}

export async function isInBirthMonth(env: Env, userId: number, now = new Date()): Promise<boolean> {
  const row = await env.DB.prepare("SELECT birth_month FROM users WHERE id = ?").bind(userId).first<{ birth_month: number | null }>();
  return row?.birth_month != null && row.birth_month === localYearMonth(env, now).month;
}

export interface BirthdayDiscount {
  type: "percent" | "amount";
  value: number; // percent (0–100) or baht
}

async function settingOr(env: Env, key: Parameters<typeof getSetting>[1], fallback: string): Promise<string> {
  try {
    return await getSetting(env, key);
  } catch {
    return fallback;
  }
}

/** The configured discount, or null when it's switched off (value 0). */
export async function getBirthdayDiscount(env: Env): Promise<BirthdayDiscount | null> {
  const type = (await settingOr(env, "birthday_discount_type", "percent")) === "amount" ? "amount" : "percent";
  const value = Number(await settingOr(env, "birthday_discount_value", "0"));
  if (!Number.isFinite(value) || value <= 0) return null;
  return { type, value };
}

/** Birthday price for a package marked for the discount, rounded to whole baht; null if the package
 * doesn't take part or there's no discount. */
export function birthdayPriceCents(pkg: Pick<PackageRow, "price_cents" | "birthday_discount">, discount: BirthdayDiscount | null): number | null {
  if (!discount || !pkg.birthday_discount) return null;
  const raw =
    discount.type === "percent"
      ? pkg.price_cents * (1 - Math.min(100, discount.value) / 100)
      : pkg.price_cents - discount.value * 100;
  const price = Math.max(0, Math.round(raw / 100) * 100);
  return price < pkg.price_cents ? price : null;
}

/** The discount that applies to this member buying this package right now, or null. */
export async function birthdayPriceFor(env: Env, pkg: PackageRow, userId: number, now = new Date()): Promise<number | null> {
  if (!pkg.birthday_discount) return null;
  if (!(await isInBirthMonth(env, userId, now))) return null;
  return birthdayPriceCents(pkg, await getBirthdayDiscount(env));
}

export function describeDiscount(d: BirthdayDiscount): string {
  return d.type === "percent" ? `${d.value}% off` : `${d.value} THB off`;
}

/** Cron: on (or after) the 1st of each member's birth month, give them one birthday coupon for that
 * year and tell them on LINE. A coupon the admin already issued during the birth month counts, so
 * nobody gets two. Members without a LINE login still get the coupon, just no message. */
export async function issueDueBirthdayCoupons(env: Env, now = new Date()): Promise<number> {
  if ((await settingOr(env, "birthday_coupon_auto_issue", "0")) !== "1") return 0;
  if (localHour(now, env.TIMEZONE) < SEND_FROM_LOCAL_HOUR) return 0;
  const { year, month } = localYearMonth(env, now);

  const { results } = await env.DB.prepare(
    `SELECT u.id, u.line_user_id FROM users u
     WHERE u.birth_month = ? AND u.guest_of_user_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM birthday_coupons bc WHERE bc.user_id = u.id AND bc.birthday_year = ?)`
  )
    .bind(month, year)
    .all<{ id: number; line_user_id: string | null }>();
  if (results.length === 0) return 0;

  const discount = await getBirthdayDiscount(env);
  const discounted = discount
    ? (
        await env.DB.prepare(
          "SELECT name FROM packages WHERE birthday_discount = 1 AND active = 1 AND deleted_at IS NULL ORDER BY sort_order"
        ).all<{ name: string }>()
      ).results.map((r) => r.name)
    : [];

  let issued = 0;
  for (const u of results) {
    const coupon = await issueBirthdayCoupon(env, u.id, { birthdayYear: year });
    if (!coupon) continue; // another run got there first
    issued++;
    if (!u.line_user_id) continue;
    const until = formatDateForMessage(dateOnlyInTz(coupon.expires_at, env.TIMEZONE));
    let text =
      `🎂 Happy birthday month from ${env.STUDIO_NAME}! Here's a free class coupon for you, valid until ${until}. ` +
      `Use it yourself or bring a friend (they don't need an account): pick "Birthday coupon" when you book a class.`;
    if (discount && discounted.length > 0) {
      text += `\n\nThis month you also get ${describeDiscount(discount)}: ${discounted.join(", ")}.`;
    }
    await pushLineMessage(env, u.line_user_id, text);
  }
  return issued;
}
