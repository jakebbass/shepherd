import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Switch, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { colors, spacing } from '@/constants/theme';
import { links } from '@/lib/legal';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/providers/session';

export default function SettingsScreen() {
  const { session, profile, hasHealthConsent, refresh, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  function toggleHealthConsent(next: boolean) {
    if (next) return router.push('/health-consent');
    Alert.alert(
      'Withdraw permission?',
      'Refuge will stop collecting anything you share. Your past prayers stay in your account until you delete them or your account.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            setError(undefined);
            const { error: e } = await supabase.rpc('withdraw_health_consent');
            if (e) setError('Could not withdraw. Please try again.');
            await refresh();
            setBusy(false);
          },
        },
      ],
    );
  }

  return (
    <Screen edges={['top']}>
      <Small muted>SETTINGS</Small>

      <Card>
        <Heading style={{ fontSize: 17 }}>Account</Heading>
        <Body>{profile?.first_name}{profile?.last_initial ? ` ${profile.last_initial}.` : ''}</Body>
        <Small muted>{session?.user.email ?? 'Signed in'}</Small>
      </Card>

      <Card>
        <Heading style={{ fontSize: 17 }}>Privacy</Heading>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Body>Health data for Refuge</Body>
            <Small muted>
              {hasHealthConsent ? 'You have given permission. You can withdraw it at any time.' : 'Off. Refuge asks before collecting anything.'}
            </Small>
          </View>
          <Switch
            accessibilityLabel="Health data permission for Refuge"
            value={hasHealthConsent}
            disabled={busy}
            onValueChange={toggleHealthConsent}
            trackColor={{ true: colors.accent, false: colors.border }}
          />
        </View>
        <ErrorText>{error}</ErrorText>
        <NavRow label="Blocked authors" onPress={() => router.push('/blocked-authors')} />
        <LinkRow label="Consumer Health Data Privacy Policy" url={links.healthPrivacy} />
        <LinkRow label="Privacy Policy" url={links.privacy} />
        <LinkRow label="Terms of Service" url={links.terms} />
        <LinkRow label="Community Guidelines" url={links.guidelines} />
      </Card>

      {profile?.role === 'moderator' || profile?.role === 'admin' ? (
        <Card>
          <Heading style={{ fontSize: 17 }}>Moderation</Heading>
          <NavRow label="Review reported and held posts" onPress={() => router.push('/moderation')} />
        </Card>
      ) : null}

      <Card>
        <Heading style={{ fontSize: 17 }}>Help now</Heading>
        <Small muted>If you are in danger or thinking about harming yourself, reach out right now.</Small>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Call 911" variant="danger" style={{ flex: 1 }} onPress={() => Linking.openURL('tel:911')} />
          <Button label="Text 988" variant="secondary" style={{ flex: 1 }} onPress={() => Linking.openURL('sms:988')} />
        </View>
        <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`mailto:${links.supportEmail}`)}>
          <Small style={{ color: colors.accent }}>Contact support: {links.supportEmail}</Small>
        </Pressable>
      </Card>

      <Button
        label="Sign out"
        variant="secondary"
        onPress={() => signOut().catch((e) => setError(e?.message ?? 'Could not sign out.'))}
      />
      <Small muted style={{ textAlign: 'center' }}>Notifications, availability, subscription and account deletion arrive in later steps.</Small>
    </Screen>
  );
}

function NavRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.row, { minHeight: 44 }]}>
      <Body style={{ flex: 1 }}>{label}</Body>
      <Small muted>›</Small>
    </Pressable>
  );
}

function LinkRow({ label, url }: { label: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(url)} style={{ paddingVertical: spacing.xs }}>
      <Small style={{ color: colors.accent }}>{label}</Small>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
});
