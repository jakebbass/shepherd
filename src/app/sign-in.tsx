import { Ionicons } from '@expo/vector-icons';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Body, Button, ErrorText, Field, Screen, Small, Title } from '@/components/ui';
import { palettes, radius, spacing, useColors } from '@/constants/theme';
import {
  appleSignInAvailable,
  friendlyAuthError,
  googleSignInConfigured,
  sendEmailCode,
  SignInCancelled,
  signInWithApple,
  signInWithGoogle,
  signInWithPassword,
  usesPassword,
  verifyEmailCode,
} from '@/lib/auth';
import { missingEnv } from '@/lib/env';
import { useSession } from '@/providers/session';

type Busy = null | 'apple' | 'google' | 'send' | 'verify';

export default function SignIn() {
  const colors = useColors();
  const { setSuggestedFirstName } = useSession();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string>();
  const [email, setEmail] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [password, setPassword] = useState('');

  useEffect(() => {
    appleSignInAvailable().then(setAppleAvailable);
  }, []);

  async function run(kind: Busy, fn: () => Promise<unknown>) {
    setBusy(kind);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof SignInCancelled)) setError(friendlyAuthError(e));
    } finally {
      setBusy(null);
    }
  }

  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());

  if (missingEnv.length) {
    return (
      <Screen>
        <Title>Setup needed</Title>
        <Body muted>
          Shepherd can’t reach Supabase yet. Set {missingEnv.join(', ')} in .env, then
          restart with `npx expo start --clear`.
        </Body>
      </Screen>
    );
  }

  if (passwordFor) {
    return (
      <Screen
        footer={
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              label="Continue"
              loading={busy === 'verify'}
              disabled={!password}
              onPress={() => run('verify', () => signInWithPassword(passwordFor, password))}
            />
            <Button label="Use a different email" variant="ghost" disabled={!!busy} onPress={() => { setPasswordFor(null); setPassword(''); setError(undefined); }} />
          </>
        }>
        <Title>Enter your password</Title>
        <Body muted>Signing in as {passwordFor}.</Body>
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          autoFocus
        />
      </Screen>
    );
  }

  if (codeSentTo) {
    return (
      <Screen
        footer={
          <>
            <ErrorText>{error}</ErrorText>
            <Button
              label="Continue"
              loading={busy === 'verify'}
              disabled={code.trim().length < 6}
              onPress={() => run('verify', () => verifyEmailCode(codeSentTo, code))}
            />
            <Button label="Send a new code" variant="ghost" disabled={!!busy} onPress={() => run('send', () => sendEmailCode(codeSentTo))} />
            <Button label="Use a different email" variant="ghost" disabled={!!busy} onPress={() => { setCodeSentTo(null); setCode(''); setError(undefined); }} />
          </>
        }>
        <Title>Check your email</Title>
        <Body muted>We sent a code to {codeSentTo}. Enter it below to continue.</Body>
        <Field
          label="Code"
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={10}
          autoFocus
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.xl }}>
        {/* "cover" in a narrow box trims the artwork's transparent sides, so the crook lines up with the title. */}
        <Image
          source={
            colors === palettes.dark
              ? require('@/assets/images/splash-icon-dark.png')
              : require('@/assets/images/splash-icon.png')
          }
          style={{ width: 28, height: 80 }}
          contentFit="cover"
          accessible={false}
        />
        <Title>Shepherd</Title>
        <Body muted>Scripture, prayer and a family of intercessors, whenever the battle comes.</Body>
      </View>

      <View style={{ gap: spacing.sm }}>
        {appleAvailable ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
            cornerRadius={radius.md}
            style={{ height: 52, opacity: busy ? 0.5 : 1 }}
            onPress={() => {
              if (busy) return;
              run('apple', async () => setSuggestedFirstName((await signInWithApple()).suggestedFirstName));
            }}
          />
        ) : null}

        {googleSignInConfigured() ? (
          <Button
            label="Continue with Google"
            variant="secondary"
            icon={<Ionicons name="logo-google" size={18} color={colors.text} />}
            loading={busy === 'google'}
            disabled={!!busy}
            onPress={() => run('google', async () => setSuggestedFirstName((await signInWithGoogle()).suggestedFirstName))}
          />
        ) : null}

        <Small muted style={{ textAlign: 'center', marginVertical: spacing.sm }}>or use your email</Small>

        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
        />
        <Button
          label={usesPassword(email) ? 'Continue with a password' : 'Email me a code'}
          variant="secondary"
          loading={busy === 'send'}
          disabled={!emailValid || !!busy}
          onPress={() => {
            const address = email.trim().toLowerCase();
            if (usesPassword(address)) {
              setError(undefined);
              setPasswordFor(address);
              return;
            }
            run('send', async () => {
              await sendEmailCode(address);
              setCodeSentTo(address);
            });
          }}
        />
        <ErrorText>{error}</ErrorText>
        <Small muted style={{ textAlign: 'center' }}>
          By continuing you agree to review our Terms and Community Guidelines next.
        </Small>
      </View>
    </Screen>
  );
}
