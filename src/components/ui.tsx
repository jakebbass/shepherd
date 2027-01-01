import type { PropsWithChildren, ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { makeStyles, type Palette, radius, spacing, type, useColors } from '@/constants/theme';

export function Screen({
  children,
  scroll = true,
  footer,
  edges = ['top', 'bottom'],
}: PropsWithChildren<{ scroll?: boolean; footer?: ReactNode; edges?: ('top' | 'bottom')[] }>) {
  const styles = useStyles();
  const body = scroll ? (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.scroll, { flex: 1 }]}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {body}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Title(props: TextProps) {
  const styles = useStyles();
  return <Text accessibilityRole="header" {...props} style={[styles.title, props.style]} />;
}
export function Heading(props: TextProps) {
  const styles = useStyles();
  return <Text accessibilityRole="header" {...props} style={[styles.heading, props.style]} />;
}
export function Body(props: TextProps & { muted?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return <Text {...props} style={[styles.body, props.muted && { color: colors.textMuted }, props.style]} />;
}
export function Small(props: TextProps & { muted?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  return <Text {...props} style={[styles.small, props.muted && { color: colors.textMuted }, props.style]} />;
}
export function ErrorText({ children }: PropsWithChildren) {
  const colors = useColors();
  const styles = useStyles();
  if (!children) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.small, { color: colors.danger }]}>
      {children}
    </Text>
  );
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: ViewStyle;
};

export function Button({ label, onPress, variant = 'primary', loading, disabled, icon, style }: ButtonProps) {
  const colors = useColors();
  const styles = useStyles();
  const off = disabled || loading;
  const v = variantStylesFor(colors)[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [styles.button, v.container, off && { opacity: 0.5 }, pressed && { opacity: 0.8 }, style]}>
      {loading ? (
        <ActivityIndicator color={v.text.color} />
      ) : (
        <View style={styles.buttonInner}>
          {icon}
          <Text style={[styles.buttonText, v.text]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const variantStylesFor = (colors: Palette) => ({
  primary: { container: { backgroundColor: colors.accent }, text: { color: colors.accentText } },
  secondary: {
    container: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    text: { color: colors.text },
  },
  ghost: { container: { backgroundColor: 'transparent' }, text: { color: colors.textMuted } },
  danger: {
    container: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.danger },
    text: { color: colors.danger },
  },
});

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={styles.label}>{label.toUpperCase()}</Text>
      <TextInput
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, props.multiline && styles.inputMultiline, props.style]}
      />
    </View>
  );
}

export function Card({ children, style }: PropsWithChildren<{ style?: ViewStyle }>) {
  const styles = useStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Checkbox({ checked, onChange, children }: PropsWithChildren<{ checked: boolean; onChange: (v: boolean) => void }>) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={styles.checkRow}>
      <View style={[styles.checkBox, checked && { backgroundColor: colors.accent, borderColor: colors.accent }]}>
        {checked ? <Text style={{ color: colors.accentText, fontWeight: '700' }}>✓</Text> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

export function CrisisBanner() {
  const styles = useStyles();
  return (
    <View style={styles.crisis} accessibilityRole="alert">
      <Small>
        If you or someone you know is in immediate physical danger or a life-threatening crisis, please call 911 or
        text 988 immediately.
      </Small>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.lg, gap: spacing.md, flexGrow: 1 },
  footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.sm },
  title: { ...type.title, color: colors.text },
  heading: { ...type.heading, color: colors.text },
  body: { ...type.body, color: colors.text },
  small: { ...type.small, color: colors.text },
  label: { ...type.label, color: colors.textMuted },
  button: {
    minHeight: 52,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buttonText: { fontSize: 16, fontWeight: '600' },
  // No lineHeight on a single-line field: iOS then draws the text too low and cuts off the bottom.
  input: {
    fontSize: type.body.fontSize,
    minHeight: 56,
    color: colors.text,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
  },
  inputMultiline: { lineHeight: type.body.lineHeight },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.cardBorder,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  checkRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingVertical: spacing.xs },
  checkBox: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  crisis: {
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
  },
}));
