import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Button, HelperText, Snackbar } from 'react-native-paper';

import { FormTextField } from '@/components/ui/form-text-field';
import { MutedText } from '@/components/ui/muted-text';
import { ScreenShell } from '@/components/ui/screen-shell';
import { TextLink } from '@/components/ui/text-link';
import { LOGIN_ROUTE } from '@/constants/routes';
import { spacing } from '@/constants/theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { forgotPasswordWithEmail } from '@/services/auth/auth-api';
import {
  enqueuePendingForgotPassword,
  flushPendingForgotPassword,
} from '@/services/offline/forgot-password-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';
import { forgotPasswordSchema, type ForgotPasswordFormValues } from '@/utils/validation';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ email?: string | string[] }>();
  const isOffline = useIsOffline();

  const initialEmail = getFirstRouteParam(params.email) ?? '';
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const { control, handleSubmit, formState } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: initialEmail,
    },
  });

  const forgotPasswordMutation = useMutation({
    mutationFn: forgotPasswordWithEmail,
  });

  useEffect(() => {
    if (isOffline || forgotPasswordMutation.isPending) {
      return;
    }

    let isCancelled = false;

    async function flushPendingResetRequest() {
      const result = await flushPendingForgotPassword(async (request) => {
        await forgotPasswordWithEmail(request);
      });

      if (isCancelled) {
        return;
      }

      if (result.status === 'synced') {
        router.replace({
          pathname: LOGIN_ROUTE,
          params: {
            notice: 'reset-link-sent',
          },
        } as Href);
      }

      if (result.status === 'failed' && result.message) {
        setSnackbarMessage(result.message);
      }
    }

    flushPendingResetRequest();

    return () => {
      isCancelled = true;
    };
  }, [forgotPasswordMutation.isPending, isOffline, router]);

  const onSubmit = handleSubmit(async (values) => {
    if (isOffline) {
      await enqueuePendingForgotPassword(values);
      setSnackbarMessage(t('auth.forgot.queued'));
      return;
    }

    try {
      await forgotPasswordMutation.mutateAsync(values);
      router.replace({
        pathname: LOGIN_ROUTE,
        params: {
          notice: 'reset-link-sent',
        },
      } as Href);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  return (
    <ScreenShell
      title={t('auth.forgot.title')}
      subtitle={t('auth.forgot.subtitle')}
      scrollable
      overlay={
        <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
          {snackbarMessage}
        </Snackbar>
      }>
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

      {isOffline ? (
        <MutedText>{t('auth.forgot.offlineHint')}</MutedText>
      ) : null}

      <Button mode="contained" onPress={() => void onSubmit()} loading={forgotPasswordMutation.isPending}>
        {t('auth.forgot.submit')}
      </Button>

      <View style={styles.links}>
        <TextLink href={LOGIN_ROUTE}>{t('auth.backToLogin')}</TextLink>
      </View>

    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  links: {
    marginTop: spacing.sm,
    alignItems: 'center',
  },
});
