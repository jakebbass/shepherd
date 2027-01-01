import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small, Title } from '@/components/ui';
import { makeStyles, radius, spacing, useColors } from '@/constants/theme';
import { deleteMyAccount, usesApple } from '@/lib/account';
import { SignInCancelled } from '@/lib/auth';
import { useSession } from '@/providers/session';

// In-app account deletion (App Store Review Guideline 5.1.1(v)). Reached from
// Settings, and from the closed-account screen for banned members.
export default function DeleteAccountScreen() {
  const { session, profile } = useSession();
  const banned = profile?.status === 'banned';
  // Moderation spec: removing posts is the default.
  const [keepPosts, setKeepPosts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  function confirm() {
    Alert.alert(
      'Delete your account?',
      'This cannot be undone. Your account and everything listed here will be deleted for good.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete for good', style: 'destructive', onPress: run },
      ],
    );
  }

  async function run() {
    if (!session) return;
    setBusy(true);
    setError(undefined);
    try {
      await deleteMyAccount(session.user, keepPosts && !banned);
      // Signed out now: the root layout shows the sign-in screen.
    } catch (e) {
      if (!(e instanceof SignInCancelled)) setError((e as Error)?.message ?? 'Something went wrong. Please try again.');
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Delete my account" variant="danger" loading={busy} onPress={confirm} />
          <Button label="Cancel" variant="ghost" disabled={busy} onPress={() => router.back()} />
        </>
      }>
      <Small muted>ACCOUNT</Small>
      <Title>Delete your account</Title>

      <Card>
        <Heading style={{ fontSize: 17 }}>What will be deleted</Heading>
        <Bullet>Your sign-in, name and settings</Bullet>
        <Bullet>Everything you shared in Refuge: your words, any voice notes, prayers and saved prayers</Bullet>
        <Bullet>Your prayer requests and the pings you received</Bullet>
        <Bullet>Your health-data permission record, Amens, blocks and notices</Bullet>
        <Body>
          This does not cancel a paid membership. Cancel it in your App Store or Google Play subscriptions, or you will
          keep being charged.
        </Body>
        <Small muted>
          Records of moderation decisions are kept for up to 12 months to keep the community safe, with no link to you.
        </Small>
      </Card>

      {banned ? (
        <Card>
          <Body>Your Wall posts were already removed when your account was closed.</Body>
        </Card>
      ) : (
        <Card>
          <Heading style={{ fontSize: 17 }}>Your Wall posts</Heading>
          <Choice
            selected={!keepPosts}
            onPress={() => setKeepPosts(false)}
            title="Remove my posts"
            detail="Every testimony and post you shared on the Wall is deleted."
          />
          <Choice
            selected={keepPosts}
            onPress={() => setKeepPosts(true)}
            title="Keep my testimonies, fully anonymous"
            detail={'Your live posts stay up to encourage others, shown as "A brother or sister in Christ" with no name and no link to you. You will not be able to edit or delete them later.'}
          />
        </Card>
      )}

      {session && usesApple(session.user) ? (
        <Small muted>Apple will ask you to confirm, so Shepherd can be disconnected from your Apple ID.</Small>
      ) : null}
    </Screen>
  );
}

function Bullet({ children }: { children: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <Body muted>•</Body>
      <Body style={{ flex: 1 }}>{children}</Body>
    </View>
  );
}

function Choice({ selected, onPress, title, detail }: { selected: boolean; onPress: () => void; title: string; detail: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && { borderColor: colors.accent }]}>
      <View style={[styles.radio, selected && { borderColor: colors.accent }]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Body>{title}</Body>
        <Small muted>{detail}</Small>
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  choice: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
}));
