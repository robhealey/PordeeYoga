import type { Env } from "../env.d.ts";
import { endOfLocalDayIso, type PackageRow } from "./packages.ts";

/** Who may buy a members-only package (one with `requires_package_ids`), e.g. 1 Month (Renewal):
 * a member holding one of the listed packages can buy it on or before that package's expiry. An
 * admin override can allow a member (optionally until a date) or block them, whatever they hold. */
export interface PurchaseEligibility {
  eligible: boolean;
  /** Last moment the member may buy (UTC ISO); null = no deadline. Only meaningful when eligible. */
  deadline: string | null;
  /** Expiry of the member's latest qualifying package, even if it has passed. */
  qualifyingExpiresAt: string | null;
  override: { allowed: boolean; eligibleUntil: string | null } | null;
}

export function requiredPackageIds(pkg: Pick<PackageRow, "requires_package_ids">): number[] {
  if (!pkg.requires_package_ids) return [];
  try {
    const ids = JSON.parse(pkg.requires_package_ids);
    return Array.isArray(ids) ? ids.filter((n) => Number.isInteger(n)) : [];
  } catch {
    return [];
  }
}

export function isMembersOnly(pkg: Pick<PackageRow, "requires_package_ids">): boolean {
  return requiredPackageIds(pkg).length > 0;
}

export async function purchaseEligibility(
  env: Env,
  pkg: PackageRow,
  userId: number | null,
  now = new Date()
): Promise<PurchaseEligibility> {
  const required = requiredPackageIds(pkg);
  if (required.length === 0) return { eligible: true, deadline: null, qualifyingExpiresAt: null, override: null };
  if (userId == null) return { eligible: false, deadline: null, qualifyingExpiresAt: null, override: null };

  const [held, ov] = await Promise.all([
    env.DB.prepare(
      `SELECT MAX(expires_at) AS expires_at FROM member_packages
       WHERE user_id = ? AND status IN ('active', 'expired') AND expires_at IS NOT NULL
         AND package_id IN (SELECT value FROM json_each(?))`
    )
      .bind(userId, JSON.stringify(required))
      .first<{ expires_at: string | null }>(),
    env.DB.prepare("SELECT allowed, eligible_until FROM package_eligibility_overrides WHERE user_id = ? AND package_id = ?")
      .bind(userId, pkg.id)
      .first<{ allowed: number; eligible_until: string | null }>(),
  ]);

  const qualifyingExpiresAt = held?.expires_at ?? null;
  const override = ov ? { allowed: !!ov.allowed, eligibleUntil: ov.eligible_until } : null;
  const base = { qualifyingExpiresAt, override };

  if (override && !override.allowed) return { ...base, eligible: false, deadline: null };

  const t = now.getTime();
  const fromPackage = qualifyingExpiresAt && new Date(qualifyingExpiresAt).getTime() >= t ? qualifyingExpiresAt : null;
  if (override?.allowed) {
    if (!override.eligibleUntil) return { ...base, eligible: true, deadline: null };
    const until = endOfLocalDayIso(override.eligibleUntil, env.TIMEZONE);
    if (new Date(until).getTime() >= t) {
      const deadline = fromPackage && fromPackage > until ? fromPackage : until;
      return { ...base, eligible: true, deadline };
    }
  }
  return { ...base, eligible: fromPackage != null, deadline: fromPackage };
}
