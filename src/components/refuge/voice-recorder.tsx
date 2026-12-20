import { Ionicons } from '@expo/vector-icons';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { Body, Button, Small } from '@/components/ui';
import { makeStyles, radius, spacing, useColors } from '@/constants/theme';

const MAX_SECONDS = 180; // GUESS: 3 minutes is plenty for a burden, and caps transcription cost

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type Props = {
  /** Called with the finished recording's file URI when the member taps Submit. */
  onSubmit: (uri: string) => void;
  busy?: boolean;
};

// Idle ("Tap to speak your burden...") → Recording (level bars, timer, Stop & Review)
// → Review (playback, Re-record, Submit). V1 spec, Screen 2.
export function VoiceRecorder({ onSubmit, busy }: Props) {
  const colors = useColors();
  const styles = useStyles();
  const [uri, setUri] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [levels, setLevels] = useState<number[]>([]);
  // Fires when recording stops, whether the member tapped Stop or the cap was hit.
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true }, (status) => {
    if (status.isFinished && status.url) setUri(status.url);
  });
  const state = useAudioRecorderState(recorder, 250);

  // Pulse on the idle mic.
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1.08, { duration: 1200 }), -1, true);
  }, [pulse]);
  const pulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  // Last ~24 meter readings for the level bars.
  useEffect(() => {
    if (!state.isRecording) return;
    const id = setInterval(() => {
      const db = recorder.getStatus().metering ?? -60;
      setLevels((l) => [...l.slice(-23), Math.max(0, Math.min(1, (db + 60) / 60))]);
    }, 100);
    return () => clearInterval(id);
  }, [state.isRecording, recorder]);

  const stop = async () => {
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (recorder.uri) setUri(recorder.uri);
  };

  const start = async () => {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setDenied(true);
      return;
    }
    setDenied(false);
    setUri(null);
    setLevels([]);
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record({ forDuration: MAX_SECONDS });
  };

  if (uri) return <Review uri={uri} onRerecord={start} onSubmit={() => onSubmit(uri)} busy={busy} />;

  if (state.isRecording) {
    return (
      <View style={styles.center}>
        <View style={styles.bars} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: 24 }, (_, i) => levels[i] ?? 0).map((l, i) => (
            <View key={i} style={[styles.bar, { height: 6 + l * 54 }]} />
          ))}
        </View>
        <Body accessibilityLiveRegion="polite">{clock(state.durationMillis)}</Body>
        <Small muted>Up to {MAX_SECONDS / 60} minutes</Small>
        <Button label="Stop & Review" onPress={stop} icon={<Ionicons name="stop" size={18} color={colors.accentText} />} />
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <Animated.View style={pulseStyle}>
        <Pressable
          onPress={start}
          accessibilityRole="button"
          accessibilityLabel="Start recording your burden"
          style={({ pressed }) => [styles.mic, pressed && { opacity: 0.85 }]}>
          <Ionicons name="mic" size={48} color={colors.accentText} />
        </Pressable>
      </Animated.View>
      <Body muted>Tap to speak your burden...</Body>
      {denied ? (
        <View style={{ gap: spacing.sm, alignItems: 'center' }}>
          <Small muted style={{ textAlign: 'center' }}>
            Shepherd needs microphone access to record. You can allow it in Settings, or type your burden instead.
          </Small>
          <Button label="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
        </View>
      ) : null}
    </View>
  );
}

function Review({ uri, onRerecord, onSubmit, busy }: { uri: string; onRerecord: () => void; onSubmit: () => void; busy?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const progress = status.duration ? Math.min(1, status.currentTime / status.duration) : 0;

  const toggle = () => {
    if (status.playing) player.pause();
    else {
      if (status.didJustFinish || progress >= 1) player.seekTo(0);
      player.play();
    }
  };

  return (
    <View style={{ gap: spacing.md }}>
      <View style={styles.playRow}>
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityLabel={status.playing ? 'Pause' : 'Play your recording'}
          style={styles.play}>
          <Ionicons name={status.playing ? 'pause' : 'play'} size={22} color={colors.text} />
        </Pressable>
        <View style={styles.track}>
          <View style={[styles.trackFill, { width: `${progress * 100}%` }]} />
        </View>
        <Small muted>{clock((status.duration || 0) * 1000)}</Small>
      </View>
      <Button label="Submit Request" onPress={onSubmit} loading={busy} />
      <Button label="Re-record" variant="secondary" onPress={onRerecord} disabled={busy} />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  mic: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 64 },
  bar: { width: 5, borderRadius: 3, backgroundColor: colors.accent },
  playRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  play: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  track: { flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' },
  trackFill: { height: 6, backgroundColor: colors.accent },
}));
