import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { Button, HelperText, Snackbar, Text } from 'react-native-paper';

import { FormTextField } from '@/components/ui/form-text-field';
import { MutedText } from '@/components/ui/muted-text';
import { ScreenShell } from '@/components/ui/screen-shell';
import { REGISTER_ROUTE } from '@/constants/routes';
import { useIsOffline } from '@/hooks/use-is-offline';
import { resendConfirmationEmail } from '@/services/auth/auth-api';
import {
  enqueuePendingResendConfirmation,
  flushPendingResendConfirmation,
} from '@/services/offline/resend-confirmation-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';
import {
  resendConfirmationSchema,
  type ResendConfirmationFormValues,
} from '@/utils/validation';

const COOLDOWN_SECONDS = 30;

export default function VerifyEmailPendingScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    pending?: string | string[];
    email?: string | string[];
  }>();
  const pendingParam = getFirstRouteParam(params.pending) ?? '';
  const initialEmail = getFirstRouteParam(params.email) ?? '';
  const isPendingSync = pendingParam === '1';

  const isOffline = useIsOffline();
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  const { control, handleSubmit, formState } = useForm<ResendConfirmationFormValues>({
    resolver: zodResolver(resendConfirmationSchema),
    defaultValues: {
      email: initialEmail,
    },
  });

  const resendMutation = useMutation({
    mutationFn: resendConfirmationEmail,
  });

  const resendLabel = useMemo(() => {
    if (cooldownRemaining <= 0) {
      return t('auth.verify.resend');
    }

    return t('auth.verify.resendIn', { seconds: cooldownRemaining });
  }, [cooldownRemaining, t]);

  useEffect(() => {
    if (cooldownRemaining <= 0) {
      return;
    }

    const timerId = setInterval(() => {
      setCooldownRemaining((value) => (value > 0 ? value - 1 : 0));
    }, 1000);

    return () => {
      clearInterval(timerId);
    };
  }, [cooldownRemaining]);

  useEffect(() => {
    if (isOffline || resendMutation.isPending) {
      return;
    }

    let isCancelled = false;

    async function flushPendingResend() {
      const result = await flushPendingResendConfirmation(async (request) => {
        await resendConfirmationEmail(request);
      });

      if (isCancelled) {
        return;
      }

      if (result.status === 'synced') {
        setCooldownRemaining(COOLDOWN_SECONDS);
        setSnackbarMessage(t('auth.verify.resent'));
      }

      if (result.status === 'failed' && result.message) {
        setSnackbarMessage(result.message);
      }
    }

    flushPendingResend();

    return () => {
      isCancelled = true;
    };
  }, [isOffline, resendMutation.isPending, t]);

  const onResend = handleSubmit(async (values) => {
    if (cooldownRemaining > 0) {
      return;
    }

    if (isOffline) {
      await enqueuePendingResendConfirmation(values);
      setCooldownRemaining(COOLDOWN_SECONDS);
      setSnackbarMessage(t('auth.verify.queued'));
      return;
    }

    try {
      await resendMutation.mutateAsync(values);
      setCooldownRemaining(COOLDOWN_SECONDS);
      setSnackbarMessage(t('auth.verify.resent'));
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  return (
    <ScreenShell
      title={t('auth.verify.title')}
      subtitle={t('auth.verify.subtitle')}
      scrollable
      overlay={
        <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
          {snackbarMessage}
        </Snackbar>
      }>
      {isPendingSync ? (
        <Text>{t('auth.verify.pendingSync', { email: initialEmail })}</Text>
      ) : initialEmail ? (
        <Text>
          {t('auth.verify.sentBefore')}
          <Text style={styles.email}>{initialEmail}</Text>
          {t('auth.verify.sentAfter')}
        </Text>
      ) : (
        <Text>{t('auth.verify.enterEmail')}</Text>
      )}

      <MutedText>{t('auth.verify.nothingReceived')}</MutedText>

      <Controller
        control={control}
        name="email"
        render={({ field: { value, onBlur, onChange } }) => (
          <FormTextField
            label={t('auth.email')}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
            error={Boolean(formState.errors.email)}
          />
        )}
      />
      <HelperText type="error" visible={Boolean(formState.errors.email)}>
        {formState.errors.email?.message ? t(formState.errors.email.message) : null}
      </HelperText>

      {isOffline ? <MutedText>{t('auth.verify.offlineHint')}</MutedText> : null}

      <Button
        mode="contained"
        onPress={() => void onResend()}
        loading={resendMutation.isPending}
        disabled={cooldownRemaining > 0 || resendMutation.isPending}>
        {resendLabel}
      </Button>

      <Button mode="outlined" icon="arrow-left" onPress={() => router.replace(REGISTER_ROUTE)}>
        {t('auth.verify.backToRegister')}
      </Button>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  email: {
    fontWeight: '700',
  },
});
