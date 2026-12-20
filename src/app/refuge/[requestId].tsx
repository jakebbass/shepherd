import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, Share, Text, View } from 'react-native';

import { Body, Button, Card, ErrorText, Heading, Screen, Small } from '@/components/ui';
import { makeStyles, spacing, useColors } from '@/constants/theme';
import { type Delivery, isPrayerSaved, loadDelivery, savePrayer } from '@/lib/refuge';
import { useSession } from '@/providers/session';

// V1 spec, Screen 3: Prayer & Scripture Delivery.
export default function DeliveryScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const { session } = useSession();
  const [delivery, setDelivery] = useState<Delivery | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!requestId) return;
    Promise.all([loadDelivery(requestId), isPrayerSaved(requestId)])
      .then(([d, s]) => {
        setDelivery(d);
        setSaved(s);
      })
      .catch(() => setDelivery(null));
  }, [requestId]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/refuge'));

  const save = async () => {
    if (!delivery || !session) return;
    setSaving(true);
    setError(null);
    try {
      await savePrayer(session.user.id, delivery);
      setSaved(true);
    } catch {
      setError("We couldn't save this prayer. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <View style={styles.header}>
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={12}>
        <Ionicons name="close" size={28} color={colors.text} />
      </Pressable>
      {delivery && !delivery.crisis_flag ? (
        <Pressable
          onPress={save}
          disabled={saved || saving}
          accessibilityRole="button"
          accessibilityLabel={saved ? 'Saved to My Prayers' : 'Save to My Prayers'}
          hitSlop={12}>
          <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={24} color={colors.accent} />
        </Pressable>
      ) : null}
    </View>
  );

  if (delivery === undefined) {
    return (
      <Screen scroll={false}>
        {header}
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.xxl }} />
      </Screen>
    );
  }
  if (delivery === null) {
    return (
      <Screen scroll={false}>
        {header}
        <Body muted>We couldn&apos;t find this prayer. It may have been deleted.</Body>
      </Screen>
    );
  }

  // Decided by Jake 2026-12-18: a crisis-flagged burden gets 911/988 only, no
  // Scripture or prayer, and is never sent to intercessors.
  if (delivery.crisis_flag) {
    return (
      <Screen>
        {header}
        <CrisisCard />
      </Screen>
    );
  }

  const canPing = delivery.status === 'delivered';

  return (
    <Screen
      footer={
        <>
          {canPing ? (
            <Button
              label="Ping Intercessors for Real-Time Prayer"
              onPress={() => router.push(`/ping/${delivery.id}` as Href)}
            />
          ) : null}
          {delivery.status !== 'delivered' ? (
            <Button label="See who is praying" variant="secondary" onPress={() => router.push(`/ping/${delivery.id}` as Href)} />
          ) : null}
          <Button
            label="Share to Wall as Testimony"
            variant="secondary"
            onPress={() => router.push({ pathname: '/wall/new', params: { sourceRequestId: delivery.id } })}
          />
          <Button
            label={saved ? 'Saved to My Prayers' : 'Amen / Save to My Prayers'}
            variant="secondary"
            onPress={save}
            loading={saving}
            disabled={saved}
          />
          <ErrorText>{error}</ErrorText>
        </>
      }>
      {header}

      <Heading>Scripture</Heading>
      {delivery.scriptures.map((s) => (
        <Card key={s.reference}>
          <Text style={styles.scripture} selectable>
            {s.content}
          </Text>
          <View style={styles.citeRow}>
            <Small style={{ color: colors.accent, fontWeight: '600' }}>{s.reference} (WEB)</Small>
            <Pressable
              onPress={() => Share.share({ message: `${s.content}\n\n${s.reference} (WEB)` })}
              accessibilityRole="button"
              accessibilityLabel={`Share or copy ${s.reference}`}
              hitSlop={12}>
              <Ionicons name="share-outline" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
        </Card>
      ))}

      <Heading>Prayer</Heading>
      <Card>
        <Text style={styles.prayer} selectable>
          {delivery.prayer_text}
        </Text>
      </Card>
    </Screen>
  );
}

function CrisisCard() {
  const styles = useStyles();
  return (
    <Card style={styles.crisis}>
      <Heading>You don&apos;t have to carry this alone</Heading>
      <Body>
        If you are in danger or thinking about ending your life, please reach out right now. Help is free and
        available 24 hours a day.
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

const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: undefined });

const useStyles = makeStyles((colors) => ({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  scripture: { fontFamily: serif, fontSize: 17, lineHeight: 28, color: colors.text, textAlign: 'justify' },
  prayer: { fontFamily: serif, fontSize: 17, lineHeight: 28, color: colors.text, textAlign: 'justify' },
  citeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  crisis: { borderWidth: 1, borderColor: colors.danger, gap: spacing.md },
}));
