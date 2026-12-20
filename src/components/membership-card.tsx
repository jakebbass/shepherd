import { Platform, Pressable, View } from 'react-native';
import { useState } from 'react';

import { Body, Card, ErrorText, Heading, Small } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import { manageSubscription, purchasesAvailable, restore } from '@/lib/purchases';
import { openMembership, useMembership, type ServerMembership } from '@/providers/membership';

const dayMs = 24 * 60 * 60 * 1000;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / dayMs));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Plan status line(s) for Settings (V1 spec, Screen 6, section 2). */
export function describeMembership(m: ServerMembership | null, storeEntitled: boolean): { title: string; detail?: string } {
  if (!m) return { title: storeEntitled ? 'Member' : 'Membership' };
  const store = Platform.OS === 'ios' ? 'Apple ID' : 'Google Play';
  if (m.entitlement_active) {
    const yearly = /year|annual/i.test(m.product ?? '');
    const ends = m.expires_at ? shortDate(m.expires_at) : null;
    if (m.billing_issue) {
      return {
        title: 'Payment problem',
        detail: `Your last payment didn’t go through. Update your payment method in ${store} settings to keep your membership.`,
      };
    }
    if (m.period === 'trial' && m.expires_at) {
      return {
        title: `1-month free trial, ${plural(daysLeft(m.expires_at), 'day')} remaining`,
        detail: m.will_renew === false ? `Cancelled. Your membership ends on ${ends}.` : `Your paid plan starts on ${ends}.`,
      };
    }
    return {
      title: yearly ? 'Yearly member' : 'Monthly member',
      detail: !ends ? undefined : m.will_renew === false ? `Cancelled. Your membership ends on ${ends}.` : `Renews on ${ends}.`,
    };
  }
  if (storeEntitled) return { title: 'Member', detail: 'Confirming your membership…' };
  if (m.trial_ends_at && Date.parse(m.trial_ends_at) > Date.now()) {
    return { title: `Free month, ${plural(daysLeft(m.trial_ends_at), 'day')} remaining` };
  }
  if (!m.enforced) return { title: 'Founding member', detail: 'Shepherd is free for you during the beta. Thank you for helping us build it.' };
  return { title: 'No active membership', detail: 'Praying for others and reading the Wall stay free.' };
}

export function MembershipCard() {
  const styles = useStyles();
  const { server, storeEntitled, refresh } = useMembership();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const status = describeMembership(server, storeEntitled);
  const subscribed = !!server?.entitlement_active || storeEntitled;

  async function onRestore() {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const found = await restore();
      await refresh();
      setMessage(found ? 'Your membership is restored.' : 'No membership was found for this account.');
    } catch {
      setError('Could not restore purchases. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Heading style={{ fontSize: 17 }}>Membership</Heading>
      <Body>{status.title}</Body>
      {status.detail ? <Small muted>{status.detail}</Small> : null}
      {purchasesAvailable ? (
        <View style={styles.actions}>
          {subscribed ? (
            <Action
              label="Manage subscription"
              onPress={() => manageSubscription().catch(() => setError('Could not open your subscriptions.'))}
            />
          ) : (
            <Action label="See membership plans" onPress={openMembership} />
          )}
          <Action label={busy ? 'Restoring…' : 'Restore purchases'} onPress={onRestore} disabled={busy} />
        </View>
      ) : null}
      {message ? <Small muted>{message}</Small> : null}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

function Action({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const colors = useColors();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled} style={{ paddingVertical: spacing.xs }}>
      <Small style={{ color: colors.accent }}>{label}</Small>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg },
}));
