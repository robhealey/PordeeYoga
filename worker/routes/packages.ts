import { Hono } from "hono";
import type { AppEnv } from "../types.ts";
import { attachUser, requireUser } from "../middleware/auth.ts";
import {
  countMemberPurchases,
  createPendingMemberPackage,
  getPackage,
  hasUsedOneTimePackage,
  isPurchasable,
  listActivePackages,
  listMemberPackagesForUser,
  listUsablePackagesForUser,
} from "../lib/packages.ts";
import {
  activateAndMaybeCombine,
  assertCombinePurchaseAllowed,
  describeRenewalOptions,
} from "../lib/renewals.ts";
import { computeExpiry } from "../lib/packages.ts";
import { getSettingNumber } from "../lib/settings.ts";
import { listBirthdayCouponsForUser } from "../lib/coupons.ts";
import { pushToOwners } from "../lib/line.ts";
import { isMembersOnly, purchaseEligibility } from "../lib/packageEligibility.ts";
import { birthdayPriceCents, birthdayPriceFor, getBirthdayDiscount, isInBirthMonth } from "../lib/birthday.ts";

const packages = new Hono<AppEnv>();

packages.use("*", attachUser);

packages.get("/", async (c) => {
  const userId = c.get("user")?.id ?? null;
  const rows = await listActivePackages(c.env);
  // Members in their birth month see the birthday price on packages marked for the discount.
  const discount = userId != null && (await isInBirthMonth(c.env, userId)) ? await getBirthdayDiscount(c.env) : null;
  // Members-only packages (e.g. 1 Month (Renewal)) are hidden from anyone not currently eligible.
  const visible = await Promise.all(
    rows.map(async (pkg) => {
      // How many this member has bought, only needed for packages with a per-member limit.
      const purchased_count = pkg.max_per_member && userId != null ? await countMemberPurchases(c.env, userId, pkg.id) : 0;
      const birthday_price_cents = birthdayPriceCents(pkg, discount);
      if (!isMembersOnly(pkg)) return { ...pkg, members_only: false, buy_by: null, purchased_count, birthday_price_cents };
      const e = await purchaseEligibility(c.env, pkg, userId);
      return e.eligible ? { ...pkg, members_only: true, buy_by: e.deadline, purchased_count, birthday_price_cents } : null;
    })
  );
  return c.json({ packages: visible.filter((p) => p != null) });
});

packages.get("/mine", requireUser, async (c) => {
  const user = c.get("user")!;
  const rows = await listMemberPackagesForUser(c.env, user.id);
  const windowMonths = await getSettingNumber(c.env, "renewal_combine_activation_window_months");
  const decorated = await Promise.all(
    rows.map(async (mp) => {
      const renewal = mp.user_id === user.id ? await describeRenewalOptions(c.env, mp) : null;
      // For a new package bought to roll over an old one: the date it must be activated by.
      let combineActivateBy: string | null = null;
      if (mp.combined_from_member_package_id && (mp.status === "pending_payment" || mp.status === "paid_not_activated")) {
        const old = await c.env.DB.prepare("SELECT expires_at FROM member_packages WHERE id = ?")
          .bind(mp.combined_from_member_package_id)
          .first<{ expires_at: string | null }>();
        if (old?.expires_at) combineActivateBy = computeExpiry(old.expires_at, windowMonths, "month");
      }
      return { ...mp, renewal, combine_activate_by: combineActivateBy };
    })
  );
  return c.json({ memberPackages: decorated });
});

packages.get("/usable", requireUser, async (c) => {
  const user = c.get("user")!;
  const rows = await listUsablePackagesForUser(c.env, user.id);
  return c.json({ memberPackages: rows });
});

packages.get("/coupons/birthday", requireUser, async (c) => {
  const user = c.get("user")!;
  const rows = await listBirthdayCouponsForUser(c.env, user.id);
  return c.json({ coupons: rows });
});

packages.post("/purchase", requireUser, async (c) => {
  const user = c.get("user")!;
  const body = await c.req.json<{
    packageId: number;
    trialFullName?: string;
    trialPhone?: string;
    renewOldMemberPackageId?: number;
    note?: string;
  }>();
  if (!Number.isInteger(body.packageId)) return c.json({ error: "packageId is required" }, 400);

  const pkg = await getPackage(c.env, body.packageId);
  if (!pkg || pkg.deleted_at) return c.json({ error: "Package not found" }, 404);
  if (pkg.sale_starts_at && new Date(pkg.sale_starts_at) > new Date() && pkg.active) {
    return c.json({ error: "This package isn't on sale yet" }, 409);
  }
  if (!isPurchasable(pkg)) return c.json({ error: "This package is no longer available for purchase" }, 410);
  if (!(await purchaseEligibility(c.env, pkg, user.id)).eligible) {
    return c.json(
      { error: `${pkg.name} is only available to current members, on or before their package's expiry date` },
      403
    );
  }

  if (pkg.max_per_member && (await countMemberPurchases(c.env, user.id, pkg.id)) >= pkg.max_per_member) {
    // An unpaid checkout for it still counts until it's paid or lapses: send them back to finish it
    // rather than refusing outright.
    const unpaid = await c.env.DB.prepare(
      `SELECT * FROM member_packages
       WHERE user_id = ? AND package_id = ? AND status = 'pending_payment'
         AND combined_from_member_package_id IS ?
       ORDER BY purchased_at DESC LIMIT 1`
    )
      .bind(user.id, pkg.id, body.renewOldMemberPackageId ?? null)
      .first();
    if (unpaid) return c.json({ memberPackage: unpaid }, 200);
    return c.json(
      { error: `${pkg.name} is limited to ${pkg.max_per_member} per member, and you've already bought ${pkg.max_per_member === 1 ? "it" : pkg.max_per_member}` },
      409
    );
  }

  if (pkg.one_time_per_person) {
    const fullName = body.trialFullName ?? user.display_name;
    const phone = body.trialPhone;
    if (!phone) return c.json({ error: "A phone number is required to check trial eligibility" }, 400);
    if (await hasUsedOneTimePackage(c.env, pkg.id, fullName, phone)) {
      return c.json({ error: "This name and phone number has already used a trial class" }, 409);
    }
    await c.env.DB.prepare("UPDATE users SET phone = COALESCE(phone, ?) WHERE id = ?").bind(phone, user.id).run();
  }

  if (body.renewOldMemberPackageId) {
    const check = await assertCombinePurchaseAllowed(c.env, body.renewOldMemberPackageId);
    if (!check.ok) return c.json({ error: check.error }, 400);
    const old = await c.env.DB.prepare("SELECT user_id FROM member_packages WHERE id = ?")
      .bind(body.renewOldMemberPackageId)
      .first<{ user_id: number }>();
    if (!old || old.user_id !== user.id) return c.json({ error: "Not your package" }, 403);
  }

  const birthdayPrice = await birthdayPriceFor(c.env, pkg, user.id);
  const memberPackage = await createPendingMemberPackage(c.env, user.id, pkg, body.renewOldMemberPackageId, body.note, birthdayPrice);
  return c.json({ memberPackage }, 201);
});

/** Member edits the note on one of their own packages. */
packages.patch("/:id/note", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid package id" }, 400);
  const { note } = await c.req.json<{ note?: string }>();
  const row = await c.env.DB.prepare("UPDATE member_packages SET note = ? WHERE id = ? AND user_id = ? RETURNING id, note")
    .bind(note?.trim().slice(0, 100) || null, id, user.id)
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json({ memberPackage: row });
});

/** Section 17, option 1 step 2: activate a purchased package, combining with an old
 * package's remaining credits if it was purchased as a renewal and the window still holds. */
packages.post("/:id/activate", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid package id" }, 400);

  const mp = await c.env.DB.prepare("SELECT user_id FROM member_packages WHERE id = ?")
    .bind(id)
    .first<{ user_id: number }>();
  if (!mp) return c.json({ error: "Not found" }, 404);
  if (mp.user_id !== user.id) return c.json({ error: "Not your package" }, 403);

  const result = await activateAndMaybeCombine(c.env, id, "member");
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400 | 404);
  return c.json(result.data);
});

/** No live bank integration yet — this just pings the studio's LINE so a human can check
 * their PromptPay app and confirm the payment manually (see admin mark-paid endpoints). */
packages.post("/:id/notify-paid", requireUser, async (c) => {
  const user = c.get("user")!;
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "Invalid package id" }, 400);

  const mp = await c.env.DB.prepare(
    `SELECT mp.user_id, mp.status, mp.price_paid_cents, mp.currency, p.name AS package_name
     FROM member_packages mp JOIN packages p ON p.id = mp.package_id WHERE mp.id = ?`
  )
    .bind(id)
    .first<{ user_id: number; status: string; price_paid_cents: number; currency: string; package_name: string }>();
  if (!mp) return c.json({ error: "Not found" }, 404);
  if (mp.user_id !== user.id) return c.json({ error: "Not your package" }, 403);
  if (mp.status !== "pending_payment") return c.json({ error: `Already ${mp.status}` }, 409);

  await pushToOwners(
    c.env,
    `💰 ${user.display_name} says they've paid ${(mp.price_paid_cents / 100).toFixed(0)} ${mp.currency} for ${mp.package_name} via PromptPay. Check Admin > Packages to confirm and activate.`
  );
  return c.json({ ok: true });
});

export default packages;
