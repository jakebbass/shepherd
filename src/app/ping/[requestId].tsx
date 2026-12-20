import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Linking, View } from 'react-native';

import { Body, Button, Card, ErrorText, Field, Screen, Small, Title } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import {
  cancelIntercessorRequest,
  requestIntercessors,
  SUMMARY_MAX,
  useMyRequest,
  type MyRequest,
} from '@/lib/pings';
import { openMembership, useMembership } from '@/providers/membership';

// V1 spec, Screen 4: the requester's real-time ping tracker. Opened from the
// Refuge delivery screen ("Ping Intercessors") with the new request's id, and
// from the requester's push notifications.
export default function PingTrackerScreen() {
  const colors = useColors();
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const { request, loading, error, reload } = useMyRequest(requestId);

  const done = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (loading) {
    return (
      <Screen>
        <ActivityIndicator color={colors.accent} />
      </Screen>
    );
  }
  if (!request) {
    return (
      <Screen footer={<Button label="Done" variant="secondary" onPress={done} />}>
        <Title>Request not found</Title>
        <ErrorText>{error ? 'Could not load your request. Check your connection.' : undefined}</ErrorText>
      </Screen>
    );
  }
  if (request.crisis_flag) return <CrisisOnly onDone={done} />;
  if (request.status === 'delivered') return <ReviewAndSend request={request} onSent={reload} onCancel={done} />;
  return <Tracker request={request} onDone={done} />;
}

// Decided 2026-12-12: crisis-flagged requests get 911/988 only, never intercessors.
function CrisisOnly({ onDone }: { onDone: () => void }) {
  return (
    <Screen footer={<Button label="Done" variant="secondary" onPress={onDone} />}>
      <Small muted>YOU MATTER</Small>
      <Title>Please reach out for help now</Title>
      <Card>
        <Body>
          If you are in immediate danger or thinking about harming yourself, call 911 or text 988 right now. Trained
          people are ready to help you, any time of day.
        </Body>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Call 911" variant="danger" style={{ flex: 1 }} onPress={() => Linking.openURL('tel:911')} />
          <Button label="Text 988" style={{ flex: 1 }} onPress={() => Linking.openURL('sms:988')} />
        </View>
      </Card>
    </Screen>
  );
}

function ReviewAndSend({ request, onSent, onCancel }: { request: MyRequest; onSent: () => void; onCancel: () => void }) {
  const [summary, setSummary] = useState(request.share_summary ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const trimmed = summary.trim();
  const { requireAccess, refresh: refreshMembership } = useMembership();

  async function send() {
    if (!requireAccess()) return;
    setSending(true);
    setError(undefined);
    try {
      await requestIntercessors(request.id, trimmed);
      onSent(); // reload flips this screen to the tracker
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Something went wrong. Please try again.';
      setError(message);
      setSending(false);
      if (message.includes('membership')) {
        refreshMembership();
        openMembership();
      }
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button
            label="Send anonymously"
            loading={sending}
            disabled={trimmed.length === 0 || trimmed.length > SUMMARY_MAX}
            onPress={send}
          />
          <Button label="Not now" variant="ghost" onPress={onCancel} />
        </>
      }>
      <Small muted>ASK INTERCESSORS</Small>
      <Title>What should they pray for?</Title>
      <Body muted>
        3 to 5 available members will see only this, from “a brother or sister in Christ.” Take out names, places or
        anything that could identify you or someone else.
      </Body>
      <Field
        label="Shared with intercessors"
        value={summary}
        onChangeText={setSummary}
        multiline
        maxLength={SUMMARY_MAX}
        style={{ minHeight: 120, textAlignVertical: 'top' }}
      />
      <Small muted style={{ textAlign: 'right' }}>
        {trimmed.length}/{SUMMARY_MAX}
      </Small>
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}

function Tracker({ request, onDone }: { request: MyRequest; onDone: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();
  const { status, accepted_count: accepted, prayed_count: prayed, batch_count: batches } = request;

  let title: string;
  let line: string;
  if (status === 'pinging') {
    title = accepted > 0 ? 'Someone is praying for you' : 'Pinging available intercessors…';
    line =
      accepted > 0
        ? `${accepted} intercessor${accepted === 1 ? ' has' : 's have'} committed to pray for you right now.`
        : batches > 1
          ? 'Rolling over to a fresh group of intercessors…'
          : 'Asking 3 to 5 brothers and sisters to pray with you.';
  } else if (status === 'covered') {
    title = 'You are not alone';
    line = `${accepted} intercessor${accepted === 1 ? ' has' : 's have'} committed to pray for you right now.`;
  } else if (status === 'unanswered') {
    title = 'No one was free just now';
    line =
      'No intercessors were available this time. “This is the boldness which we have toward him, that if we ask anything according to his will, he listens to us.” (1 John 5:14, WEB)';
  } else {
    title = 'Request stopped';
    line = 'Intercessors are no longer being asked.';
  }

  async function stop() {
    setStopping(true);
    setError(undefined);
    try {
      await cancelIntercessorRequest(request.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  }

  return (
    <Screen
      footer={
        <>
          <Button label={status === 'pinging' ? 'Return to Home' : 'Done'} onPress={onDone} />
          {status === 'pinging' && accepted === 0 ? (
            <Button label="Stop asking" variant="ghost" loading={stopping} onPress={stop} />
          ) : null}
        </>
      }>
      <View style={styles.center}>
        {status === 'pinging' && accepted === 0 ? (
          <PulsingRing />
        ) : (
          <Ionicons
            name={status === 'covered' || accepted > 0 ? 'checkmark-circle' : 'heart-outline'}
            size={96}
            color={colors.accent}
          />
        )}
        <Title style={{ textAlign: 'center' }}>{title}</Title>
        <Body style={{ textAlign: 'center' }}>{line}</Body>
        {prayed > 0 ? (
          <Body style={{ textAlign: 'center', color: colors.accent }}>
            {prayed === 1 ? 'A brother or sister in Christ has prayed for you.' : `${prayed} people have prayed for you.`}
          </Body>
        ) : null}
        <Small muted style={{ textAlign: 'center' }}>
          Your request was sent anonymously as “A brother or sister in Christ.”
        </Small>
        {status === 'pinging' ? (
          <Small muted style={{ textAlign: 'center' }}>
            You can leave this screen. We will keep asking and let you know.
          </Small>
        ) : null}
        <ErrorText>{error}</ErrorText>
      </View>
    </Screen>
  );
}

function PulsingRing() {
  const colors = useColors();
  const styles = useStyles();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.3] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] });
  return (
    <View style={styles.ringWrap} accessibilityLabel="Searching for intercessors">
      <Animated.View style={[styles.ring, { transform: [{ scale }], opacity }]} />
      <Ionicons name="people-outline" size={40} color={colors.accent} />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  ringWrap: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center' },
  ring: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 3,
    borderColor: colors.accent,
  },
}));
