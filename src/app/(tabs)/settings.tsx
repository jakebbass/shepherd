import * as Notifications from 'expo-notifications';
import { router, useFocusEffect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, Switch, View } from 'react-native';

import { MembershipCard } from '@/components/membership-card';
import { Body, Button, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import { links } from '@/lib/legal';
import { setAvailableToPray } from '@/lib/pings';
import { registerPushToken } from '@/lib/push';
import { supabase } from '@/lib/supabase';
import { useSession, type Profile } from '@/providers/session';

type NotifyKey = 'is_available_to_pray' | 'notify_request_updates' | 'notify_moderation';

export default function SettingsScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { session, profile, hasHealthConsent, refresh, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const isModerator = profile?.role === 'moderator' || profile?.role === 'admin';

  // Notifications: optimistic switches, saved to the profile; the server
  // (claim_push_batch) skips any push the member has turned off.
  const [pending, setPending] = useState<Partial<Pick<Profile, NotifyKey>>>({});
  const [notifyError, setNotifyError] = useState<string>();
  const [pushOff, setPushOff] = useState(false);
  const notifyValue = (key: NotifyKey) => pending[key] ?? profile?.[key] ?? false;

  useFocusEffect(
    useCallback(() => {
      Notifications.getPermissionsAsync()
        .then((p) => setPushOff(!p.granted))
        .catch(() => {});
    }, []),
  );

  async function toggleNotify(key: NotifyKey, next: boolean) {
    const userId = session?.user.id;
    if (!userId) return;
    setPending((p) => ({ ...p, [key]: next }));
    setNotifyError(undefined);
    try {
      if (next) {
        // Make sure this phone can actually receive what they just turned on.
        const token = await registerPushToken(userId).catch(() => null);
        setPushOff(!token);
      }
      if (key === 'is_available_to_pray') {
        await setAvailableToPray(userId, next);
      } else {
        const { error: e } = await supabase.from('profiles').update({ [key]: next }).eq('id', userId);
        if (e) throw e;
      }
      await refresh();
    } catch {
      setNotifyError('Could not save that change. Please try again.');
    } finally {
      setPending((p) => {
        const { [key]: _done, ...rest } = p;
        return rest;
      });
    }
  }

  function toggleHealthConsent(next: boolean) {
    if (next) return router.push('/health-consent');
    Alert.alert(
      'Withdraw permission?',
      'Refuge will stop collecting anything you share. You can also delete what you shared in Refuge, including the prayers you received and your requests to intercessors. Deleting can’t be undone.',
      [
        { text: 'Withdraw and delete history', style: 'destructive', onPress: () => withdraw(true) },
        { text: 'Withdraw only', onPress: () => withdraw(false) },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  }

  async function withdraw(deleteHistory: boolean) {
    setBusy(true);
    setError(undefined);
    const { error: e } = await supabase.rpc('withdraw_health_consent');
    if (e) setError('Could not withdraw. Please try again.');
    else if (deleteHistory && session) {
      // Saved prayers are copies, so they don't go when the requests do.
      const userId = session.user.id;
      const [saved, requests] = await Promise.all([
        supabase.from('saved_prayers').delete().eq('user_id', userId),
        supabase.from('prayer_requests').delete().eq('requester_id', userId),
      ]);
      if (saved.error || requests.error) {
        setError('Permission withdrawn, but your history could not be deleted. Please write to ' + links.supportEmail + '.');
      }
    }
    await refresh();
    setBusy(false);
  }

  return (
    <Screen edges={['top']}>
      <Small muted>SETTINGS</Small>

      <Card>
        <Heading style={{ fontSize: 17 }}>Account</Heading>
        <Body>{profile?.first_name}{profile?.last_initial ? ` ${profile.last_initial}.` : ''}</Body>
        <Small muted>{session?.user.email ?? 'Signed in'}</Small>
      </Card>

      <MembershipCard />

      <Card>
        <Heading style={{ fontSize: 17 }}>Notifications</Heading>
        <ToggleRow
          label="Prayer pings"
          detail="Be asked to pray when a brother or sister needs it. Same as Available to Pray in the Prayer Room."
          value={notifyValue('is_available_to_pray')}
          disabled={'is_available_to_pray' in pending}
          onChange={(v) => toggleNotify('is_available_to_pray', v)}
        />
        <ToggleRow
          label="Updates on my prayer requests"
          detail="When someone commits to pray, when they have prayed, or if no one was free."
          value={notifyValue('notify_request_updates')}
          disabled={'notify_request_updates' in pending}
          onChange={(v) => toggleNotify('notify_request_updates', v)}
        />
        {isModerator ? (
          <ToggleRow
            label="Moderation alerts"
            detail="New Wall reports and reminders at 12 and 20 hours. Reports need a decision within 24 hours."
            value={notifyValue('notify_moderation')}
            disabled={'notify_moderation' in pending}
            onChange={(v) => toggleNotify('notify_moderation', v)}
          />
        ) : null}
        {pushOff ? (
          <Pressable onPress={() => Linking.openSettings()} accessibilityRole="link">
            <Small style={{ color: colors.accent }}>
              Notifications are off for Shepherd in your phone’s settings, so none of these can reach you. Tap to turn
              them on.
            </Small>
          </Pressable>
        ) : null}
        <Small muted>Notices about your own Wall posts always appear in the app.</Small>
        <ErrorText>{notifyError}</ErrorText>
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

      {isModerator ? (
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

      <Card>
        <Heading style={{ fontSize: 17 }}>About the Scriptures</Heading>
        <Small muted>
          Scripture is from the World English Bible (public domain). Verses on The Wall were chosen by subject starting
          from topic votes by OpenBible.info, used under a CC-BY license and edited by Shepherd.
        </Small>
        <LinkRow label="OpenBible.info topics" url="https://www.openbible.info/topics" />
        <LinkRow label="About the CC-BY license" url="https://creativecommons.org/licenses/by/4.0/" />
      </Card>

      <Button
        label="Sign out"
        variant="secondary"
        onPress={() => signOut().catch((e) => setError(e?.message ?? 'Could not sign out.'))}
      />
      <Button label="Delete account" variant="ghost" onPress={() => router.push('/delete-account')} />
    </Screen>
  );
}

function ToggleRow({
  label,
  detail,
  value,
  disabled,
  onChange,
}: {
  label: string;
  detail: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Body>{label}</Body>
        <Small muted>{detail}</Small>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.accent, false: colors.border }}
      />
    </View>
  );
}

function NavRow({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.row, { minHeight: 44 }]}>
      <Body style={{ flex: 1 }}>{label}</Body>
      <Small muted>›</Small>
    </Pressable>
  );
}

function LinkRow({ label, url }: { label: string; url: string }) {
  const colors = useColors();
  return (
    <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(url)} style={{ paddingVertical: spacing.xs }}>
      <Small style={{ color: colors.accent }}>{label}</Small>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
}));
