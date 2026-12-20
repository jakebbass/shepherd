import { assertEquals } from 'jsr:@std/assert@1';

import { entitlementFromSubscriber, sameSecret, type SubscriberResponse, userIdsFromEvent } from './entitlement.ts';

const now = new Date('2027-01-15T00:00:00Z');
const sub = (ent: Record<string, unknown> | undefined, subs: Record<string, unknown> = {}) =>
  ({ subscriber: { entitlements: ent ? { member: ent } : {}, subscriptions: subs } }) as SubscriberResponse;

Deno.test('no entitlement: no access', () => {
  assertEquals(entitlementFromSubscriber(sub(undefined), 'member', now).entitlement_active, false);
});

Deno.test('trial in progress', () => {
  const r = entitlementFromSubscriber(
    sub({ expires_date: '2027-02-01T00:00:00Z', product_identifier: 'shepherd_monthly' }, {
      shepherd_monthly: { period_type: 'trial', expires_date: '2027-02-01T00:00:00Z' },
    }),
    'member',
    now,
  );
  assertEquals(r, {
    entitlement_active: true,
    entitlement_expires_at: '2027-02-01T00:00:00Z',
    entitlement_product: 'shepherd_monthly',
    entitlement_period: 'trial',
    entitlement_will_renew: true,
    entitlement_billing_issue: false,
  });
});

Deno.test('cancelled but not yet expired keeps access, will not renew', () => {
  const r = entitlementFromSubscriber(
    sub({ expires_date: '2027-06-01T00:00:00Z', product_identifier: 'shepherd_annual' }, {
      shepherd_annual: { period_type: 'normal', unsubscribe_detected_at: '2027-01-10T00:00:00Z' },
    }),
    'member',
    now,
  );
  assertEquals([r.entitlement_active, r.entitlement_will_renew], [true, false]);
});

Deno.test('expired: no access', () => {
  const r = entitlementFromSubscriber(sub({ expires_date: '2027-01-01T00:00:00Z', product_identifier: 'x' }), 'member', now);
  assertEquals(r.entitlement_active, false);
});

Deno.test('billing grace period extends access', () => {
  const r = entitlementFromSubscriber(
    sub({ expires_date: '2027-01-10T00:00:00Z', grace_period_expires_date: '2027-01-20T00:00:00Z', product_identifier: 'm' }, {
      m: { billing_issues_detected_at: '2027-01-10T00:00:00Z' },
    }),
    'member',
    now,
  );
  assertEquals([r.entitlement_active, r.entitlement_expires_at, r.entitlement_billing_issue], [true, '2027-01-20T00:00:00Z', true]);
});

Deno.test('lifetime / promotional entitlement with no end date', () => {
  const r = entitlementFromSubscriber(sub({ expires_date: null, product_identifier: 'rc_promo_member_lifetime' }), 'member', now);
  assertEquals([r.entitlement_active, r.entitlement_expires_at], [true, null]);
});

Deno.test('only Shepherd user ids are taken from an event', () => {
  const id = '0F2B6A3C-1111-4222-8333-944445555666';
  assertEquals(
    userIdsFromEvent({
      app_user_id: id,
      original_app_user_id: '$RCAnonymousID:abc',
      aliases: [id, '$RCAnonymousID:abc'],
      transferred_from: ['$RCAnonymousID:x'],
      transferred_to: ['11111111-2222-4333-8444-555555555555'],
    }),
    [id.toLowerCase(), '11111111-2222-4333-8444-555555555555'],
  );
  assertEquals(userIdsFromEvent(undefined), []);
});

Deno.test('webhook secret check', () => {
  assertEquals(sameSecret('s3cret', 's3cret'), true);
  assertEquals(sameSecret('Bearer s3cret', 's3cret'), true);
  assertEquals(sameSecret('s3cre', 's3cret'), false);
  assertEquals(sameSecret('anything', ''), false);
  assertEquals(sameSecret('s3cret', 's3cret\n'), true);
  assertEquals(sameSecret(' "s3cret" ', 'Bearer s3cret'), true);
  assertEquals(sameSecret('', '   '), false);
});
