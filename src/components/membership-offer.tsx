import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { makeStyles, radius, spacing, useColors } from '@/constants/theme';
import { links } from '@/lib/legal';
import { buy, getPlans, isStillProcessing, purchasesAvailable, restore, type Plan } from '@/lib/purchases';
import { useMembership } from '@/providers/membership';

// Membership offer (paywall). Used by the membership screen (Settings, and when
// a member without access taps Refuge, "Ask intercessors" or "Share to Wall")
// and as the last step of sign-up.
// Prices and the free month come from the store, never hard-coded, so they
// match what Apple / Google charge in each country.
const BENEFITS = [
  'Refuge: Scripture and a prayer for what you are facing, any time',
  'Ask brothers and sisters to pray for you, anonymously',
  'Share testimonies and answered prayers on the Wall',
];

export function MembershipOffer({ step, onClose: close }: { step?: string; onClose: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const { hasAccess, server, refresh } = useMembership();
  const [plans, setPlans] = useState<Plan[] | null>(purchasesAvailable ? null : []);
  const [selected, setSelected] = useState<'monthly' | 'annual'>('annual');
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();

  useEffect(() => {
    if (!purchasesAvailable) return;
    getPlans()
      .then(setPlans)
      .catch(() => {
        setPlans([]);
        setError('Could not load plans from the store. Please try again later.');
      });
  }, []);

  const plan = plans?.find((p) => p.kind === selected) ?? plans?.[0];
  const monthly = plans?.find((p) => p.kind === 'monthly');
  const annual = plans?.find((p) => p.kind === 'annual');
  const saving =
    monthly && annual && monthly.pkg.product.price > 0
      ? Math.round((1 - annual.pkg.product.price / (monthly.pkg.product.price * 12)) * 100)
      : null;

  async function onBuy() {
    if (!plan) return;
    setBusy('buy');
    setError(undefined);
    setNote(undefined);
    try {
      const outcome = await buy(plan);
      await refresh();
      if (outcome === 'purchased') close();
    } catch (e) {
      if (isStillProcessing(e)) {
        setNote(
          'This is taking longer than usual. If you finished the purchase, your membership will show up shortly. If it doesn’t, tap Restore purchases instead of buying again.',
        );
        await refresh();
      } else {
        setError((e as Error)?.message ?? 'The purchase did not go through. Please try again.');
      }
    } finally {
      setBusy(null);
    }
  }

  async function onRestore() {
    setBusy('restore');
    setError(undefined);
    setNote(undefined);
    try {
      const found = await restore();
      await refresh();
      if (found) close();
      else setNote(`No membership was found for this ${Platform.OS === 'ios' ? 'Apple ID' : 'Google account'}.`);
    } catch {
      setError('Could not restore purchases. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  const store = Platform.OS === 'ios' ? 'Apple ID' : 'Google Play account';
  const cta = plan?.trial ? `Start ${plan.trial.replace(' free', '')} free` : 'Become a member';

  return (
    <Screen
      footer={
        <View style={{ gap: spacing.sm }}>
          {plans && plans.length > 0 ? (
            <Button label={cta} onPress={onBuy} loading={busy === 'buy'} disabled={!!busy || !plan} />
          ) : null}
          <Button label="Not now" variant="ghost" onPress={close} />
        </View>
      }>
      <Small muted>{step ?? 'SHEPHERD MEMBERSHIP'}</Small>
      <Title>Carry each other’s burdens</Title>
      <Body muted>Galatians 6:2. Your membership keeps Shepherd running for everyone who needs prayer.</Body>
      {step && plan?.trial ? <Body>{`Begin with ${plan.trial}. Cancel any time before it ends and you pay nothing.`}</Body> : null}

      {hasAccess && server?.enforced ? (
        <Card>
          <Body>You are already a member. Thank you.</Body>
        </Card>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        {BENEFITS.map((b) => (
          <Body key={b}>• {b}</Body>
        ))}
        <Small muted>Praying for others in the Prayer Room and reading the Wall are always free.</Small>
      </View>

      {plans === null ? (
        <ActivityIndicator color={colors.accent} />
      ) : plans.length === 0 ? (
        <Card>
          <Body muted>
            {purchasesAvailable
              ? 'Plans are not available right now. Please try again later.'
              : 'Memberships are not available in this version of the app yet.'}
          </Body>
        </Card>
      ) : (
        <View style={{ gap: spacing.sm }} accessibilityRole="radiogroup">
          {plans.map((p) => (
            <PlanCard
              key={p.kind}
              plan={p}
              selected={plan?.kind === p.kind}
              badge={p.kind === 'annual' && saving && saving > 0 ? `Save ${saving}%` : undefined}
              onPress={() => setSelected(p.kind)}
            />
          ))}
        </View>
      )}

      <ErrorText>{error}</ErrorText>
      {note ? <Small muted>{note}</Small> : null}

      {plan ? (
        <Small muted>
          {plan.trial
            ? `${plan.trial}, then ${plan.price} per ${plan.kind === 'annual' ? 'year' : 'month'}. `
            : `${plan.price} per ${plan.kind === 'annual' ? 'year' : 'month'}. `}
          Payment is charged to your {store}
          {plan.trial ? ' when the free month ends' : ' when you confirm'}. Your membership renews automatically unless you cancel at
          least 24 hours before the end of the current period. You can cancel any time in your {store} settings.
        </Small>
      ) : null}

      <View style={styles.links}>
        {purchasesAvailable ? (
          <Pressable accessibilityRole="button" onPress={onRestore} disabled={!!busy}>
            <Small style={{ color: colors.accent }}>{busy === 'restore' ? 'Restoring…' : 'Restore purchases'}</Small>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(links.terms)}>
          <Small style={{ color: colors.accent }}>Terms of Use</Small>
        </Pressable>
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(links.privacy)}>
          <Small style={{ color: colors.accent }}>Privacy Policy</Small>
        </Pressable>
      </View>
    </Screen>
  );
}

function PlanCard({ plan, selected, badge, onPress }: { plan: Plan; selected: boolean; badge?: string; onPress: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const per = plan.kind === 'annual' ? 'year' : 'month';
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${plan.kind === 'annual' ? 'Yearly' : 'Monthly'}, ${plan.price} per ${per}${plan.trial ? `, ${plan.trial}` : ''}`}
      onPress={onPress}
      style={[styles.plan, selected && styles.planSelected]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Heading style={{ fontSize: 17 }}>{plan.kind === 'annual' ? 'Yearly' : 'Monthly'}</Heading>
        {/* Apple wants the price that is billed to stand out more than the free month. */}
        <Body>{`${plan.price}/${per}`}</Body>
        {plan.trial ? <Small muted>{`After ${plan.trial}`}</Small> : null}
      </View>
      {badge ? (
        <View style={styles.badge}>
          <Small style={{ color: colors.accentText, fontWeight: '600' }}>{badge}</Small>
        </View>
      ) : null}
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  plan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  planSelected: { borderColor: colors.accent, borderWidth: 2 },
  badge: { backgroundColor: colors.accent, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg, justifyContent: 'center' },
}));
