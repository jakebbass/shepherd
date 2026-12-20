import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, Switch, TextInput, View } from 'react-native';

import { ChipRow, ChipWrap } from '@/components/wall/chips';
import { Body, Button, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { makeStyles, radius, spacing, type, useColors } from '@/constants/theme';
import { links } from '@/lib/legal';
import {
  CATEGORIES,
  createPost,
  getTopics,
  type PostResult,
  type Topic,
  untilLabel,
  type WallCategory,
  WallPostError,
} from '@/lib/wall';
import { openMembership, useMembership } from '@/providers/membership';
import { useSession } from '@/providers/session';

const MAX_WORDS = 300;
const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

// Share to Wall composer (V1 spec Screen 1 FAB, moderation spec S6). The
// `wall-post` Edge Function runs the pre-post check; this screen only shows
// what it decided. Refuge's "Share to Wall" opens it with sourceRequestId.
export default function NewPostScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { sourceRequestId } = useLocalSearchParams<{ sourceRequestId?: string }>();
  const { profile } = useSession();
  const { refresh: refreshMembership } = useMembership();
  const [category, setCategory] = useState<WallCategory>('testimony');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [topic, setTopic] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [showName, setShowName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PostResult | null>(null);

  useEffect(() => {
    getTopics().then(setTopics).catch(() => {});
  }, []);

  const words = countWords(text);
  const tooLong = words > MAX_WORDS;
  // Topics help members find testimonies about the struggle they're in
  // (GUESS: offered on Testimony and Answered Prayer, not on Scripture).
  const topicApplies = category !== 'scripture';
  const nameLabel = profile?.first_name
    ? `${profile.first_name}${profile.last_initial ? ` ${profile.last_initial.toUpperCase()}.` : ''}`
    : null;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await createPost({
        category,
        body: text,
        topic: topicApplies ? topic : null,
        display_mode: showName && nameLabel ? 'first_name' : 'anonymous',
        source_request_id: sourceRequestId ?? null,
      });
      if (r.status === 'live') close();
      else setResult(r);
    } catch (e) {
      const err = e instanceof WallPostError ? e : new WallPostError('server_error', 'Something went wrong. Please try again.');
      if (err.code === 'subscription_required') {
        setError(err.message);
        refreshMembership();
        openMembership();
      } else if (err.code === 'wall_post_limit' && err.extra.next_post_at) {
        setError(
          `To keep The Wall calm and intentional, members can post up to 2 times daily. You can post again ${untilLabel(err.extra.next_post_at)}.`,
        );
      } else {
        setError(err.message); // refusals say what to remove; the text stays for editing
      }
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <View style={styles.header}>
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
        <Ionicons name="close" size={28} color={colors.text} />
      </Pressable>
      <Heading>Share to Wall</Heading>
      <View style={{ width: 28 }} />
    </View>
  );

  if (result) {
    return (
      <Screen footer={<Button label="Done" onPress={close} />}>
        {header}
        <Card>
          <Body>Thanks for sharing. A moderator will look at this before it goes on The Wall, usually within a day.</Body>
        </Card>
        {result.crisis ? <CareCard /> : null}
      </Screen>
    );
  }

  return (
    <Screen
      footer={
        <>
          <ErrorText>{error}</ErrorText>
          <Button label="Share" onPress={share} loading={busy} disabled={text.trim().length < 3 || tooLong} />
        </>
      }>
      {header}

      <Small muted>WHAT ARE YOU SHARING?</Small>
      <ChipRow label="Category" options={CATEGORIES} value={category} onChange={setCategory} />

      <TextInput
        value={text}
        onChangeText={(t) => {
          setText(t);
          if (error) setError(null);
        }}
        multiline
        autoFocus
        maxLength={2400}
        placeholder={
          category === 'scripture'
            ? 'A verse that is speaking to you, and why...'
            : category === 'answered_prayer'
              ? 'What did you pray for, and how did God answer?'
              : 'What has God done in your life?'
        }
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        accessibilityLabel="Your post"
        style={styles.input}
      />
      <View style={styles.metaRow}>
        <Pressable accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(links.guidelines)}>
          <Small style={{ color: colors.accent }}>Posts follow our Community Guidelines.</Small>
        </Pressable>
        <Small style={{ color: tooLong ? colors.danger : colors.textMuted }}>
          {words}/{MAX_WORDS} words
        </Small>
      </View>

      {topicApplies && topics.length ? (
        <View style={{ gap: spacing.sm }}>
          <Small muted>TOPIC (OPTIONAL)</Small>
          <Small muted>Helps someone walking through the same thing find your story.</Small>
          <ChipWrap options={topics.map((t) => ({ value: t.slug, label: t.label }))} value={topic} onChange={setTopic} />
        </View>
      ) : null}

      {nameLabel ? (
        <View style={styles.nameRow}>
          <View style={{ flex: 1 }}>
            <Body>Show my name</Body>
            <Small muted>{showName ? `Shown as "${nameLabel}"` : 'Shown as "A brother or sister in Christ"'}</Small>
          </View>
          <Switch
            accessibilityLabel="Show my first name on this post"
            value={showName}
            onValueChange={setShowName}
            trackColor={{ true: colors.accent, false: colors.border }}
          />
        </View>
      ) : null}
    </Screen>
  );
}

// Shown when the post may mention self-harm (spec S6): care, not a violation.
function CareCard() {
  const colors = useColors();
  return (
    <Card style={{ borderWidth: 1, borderColor: colors.danger, gap: spacing.md }}>
      <Body>
        If you are in danger or thinking about harming yourself, please reach out right now. Help is free and available
        24 hours a day.
      </Body>
      <Button label="Call 911" variant="danger" onPress={() => Linking.openURL('tel:911')} />
      <Button label="Call or text 988" onPress={() => Linking.openURL('tel:988')} />
      <Button
        label="Text 988 instead"
        variant="secondary"
        onPress={() => Linking.openURL(Platform.OS === 'ios' ? 'sms:988' : 'smsto:988')}
      />
    </Card>
  );
}

const useStyles = makeStyles((colors) => ({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  input: {
    ...type.body,
    fontSize: 17,
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 180,
    textAlignVertical: 'top',
  },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
}));
