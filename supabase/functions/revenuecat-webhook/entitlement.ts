// Turns RevenueCat's GET /v1/subscribers/{id} answer into the profile
// columns Shepherd keeps. Pure, so it can be unit tested.

export type SubscriberResponse = {
  subscriber?: {
    entitlements?: Record<string, {
      expires_date?: string | null;
      grace_period_expires_date?: string | null;
      product_identifier?: string | null;
    }>;
    subscriptions?: Record<string, {
      expires_date?: string | null;
      period_type?: string | null;
      unsubscribe_detected_at?: string | null;
      billing_issues_detected_at?: string | null;
      grace_period_expires_date?: string | null;
      refunded_at?: string | null;
    }>;
  };
};

export type EntitlementRow = {
  entitlement_active: boolean;
  entitlement_expires_at: string | null;
  entitlement_product: string | null;
  entitlement_period: string | null;
  entitlement_will_renew: boolean | null;
  entitlement_billing_issue: boolean;
};

const NONE: EntitlementRow = {
  entitlement_active: false,
  entitlement_expires_at: null,
  entitlement_product: null,
  entitlement_period: null,
  entitlement_will_renew: null,
  entitlement_billing_issue: false,
};

const later = (a?: string | null, b?: string | null) => {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
};

export function entitlementFromSubscriber(
  body: SubscriberResponse,
  entitlementId: string,
  now: Date = new Date(),
): EntitlementRow {
  const ent = body.subscriber?.entitlements?.[entitlementId];
  if (!ent) return NONE;

  // A billing-retry grace period keeps access until it ends.
  const expires = ent.expires_date === null || ent.expires_date === undefined
    ? null // lifetime or promotional entitlement with no end date
    : later(ent.expires_date, ent.grace_period_expires_date);
  const active = expires === null || Date.parse(expires) > now.getTime();

  const product = ent.product_identifier ?? null;
  const sub = product ? body.subscriber?.subscriptions?.[product] : undefined;
  return {
    entitlement_active: active,
    entitlement_expires_at: expires,
    entitlement_product: product,
    entitlement_period: sub?.period_type ?? null,
    entitlement_will_renew: sub ? !sub.unsubscribe_detected_at && !sub.refunded_at && active : null,
    entitlement_billing_issue: !!sub?.billing_issues_detected_at && active,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shepherd user ids (Supabase auth ids) named in a webhook event. */
export function userIdsFromEvent(event: Record<string, unknown> | undefined): string[] {
  if (!event) return [];
  const ids: unknown[] = [event.app_user_id, event.original_app_user_id];
  for (const key of ['aliases', 'transferred_from', 'transferred_to']) {
    const v = event[key];
    if (Array.isArray(v)) ids.push(...v);
  }
  return [...new Set(ids.filter((v): v is string => typeof v === 'string' && UUID.test(v)).map((v) => v.toLowerCase()))];
}

// Pasted secrets often pick up a trailing newline, spaces or quotes.
const tidy = (s: string) => s.trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim();

/** Constant-time compare for the webhook's Authorization header ("x" or "Bearer x"). */
export function sameSecret(given: string, expected: string): boolean {
  const b = new TextEncoder().encode(tidy(expected));
  if (!b.length) return false;
  const a = new TextEncoder().encode(tidy(given));
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}
