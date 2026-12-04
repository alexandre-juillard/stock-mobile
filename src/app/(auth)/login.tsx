import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Button, Checkbox, HelperText, Snackbar } from 'react-native-paper';

import { FormTextField } from '@/components/ui/form-text-field';
import { MutedText } from '@/components/ui/muted-text';
import { PasswordTextField } from '@/components/ui/password-text-field';
import { ScreenShell } from '@/components/ui/screen-shell';
import { TextLink } from '@/components/ui/text-link';
import {
  FORGOT_PASSWORD_ROUTE,
  OAUTH_LINK_ROUTE,
  REGISTER_ROUTE,
  STOCK_ROUTE,
} from '@/constants/routes';
import { spacing } from '@/constants/theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { logout as revokeRefreshToken } from '@/services/api/generated/authentification/authentification';
import { useAuth } from '@/services/auth/auth-context';
import { loginWithGoogle, loginWithPassword } from '@/services/auth/auth-api';
import { flushPendingLogoutRevokes } from '@/services/offline/logout-revoke-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';
import { loginSchema, type LoginFormValues } from '@/utils/validation';

export default function LoginScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ notice?: string | string[] }>();
  const { setSession } = useAuth();
  const isOffline = useIsOffline();

  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [dismissedRouteNoticeKey, setDismissedRouteNoticeKey] = useState<string | null>(null);

  const routeNoticeKey = getFirstRouteParam(params.notice);
  const routeNotice =
    routeNoticeKey === 'reset-link-sent'
      ? t('auth.login.resetLinkSent')
      : routeNoticeKey === 'account-deleted'
        ? t('auth.login.accountDeleted')
        : null;

  const displayedSnackbarMessage =
    snackbarMessage ?? (routeNotice && dismissedRouteNoticeKey !== routeNoticeKey ? routeNotice : null);

  const { control, handleSubmit, formState } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
      rememberMe: false,
    },
  });

  const loginMutation = useMutation({
    mutationFn: loginWithPassword,
  });

  const googleMutation = useMutation({
    mutationFn: loginWithGoogle,
  });

  const isSubmitting = loginMutation.isPending || googleMutation.isPending;

  useEffect(() => {
    if (isOffline || isSubmitting) {
      return;
    }

    let isCancelled = false;

    async function flushQueuedLogoutRevokes() {
      const result = await flushPendingLogoutRevokes(async (queuedRevoke) => {
        await revokeRefreshToken(queuedRevoke);
      });

      if (isCancelled) {
        return;
      }

      if (result.status === 'synced' && result.syncedCount > 0) {
        setSnackbarMessage(t('auth.login.logoutSynced'));
      }

      if (result.status === 'failed' && result.failedCount > 0) {
        setSnackbarMessage(t('auth.login.logoutRevokeFailed'));
      }
    }

    void flushQueuedLogoutRevokes();

    return () => {
      isCancelled = true;
    };
  }, [isOffline, isSubmitting, t]);

  const handleLogin = handleSubmit(async (values) => {
    if (isOffline) {
      setSnackbarMessage(t('auth.login.offline'));
      return;
    }

    try {
      const loginResponse = await loginMutation.mutateAsync(values);

      if (!loginResponse.accessToken || !loginResponse.refreshToken) {
        throw new Error(t('auth.login.missingTokens'));
      }

      await setSession(
        {
          accessToken: loginResponse.accessToken,
          refreshToken: loginResponse.refreshToken,
        },
        loginResponse.user?.id
      );
      router.replace(STOCK_ROUTE);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  const handleGoogleLogin = async () => {
    if (isOffline) {
      setSnackbarMessage(t('auth.login.googleOffline'));
      return;
    }

    try {
      const exchangeResult = await googleMutation.mutateAsync();

      if (exchangeResult.linkRequired) {
        router.push({
          pathname: OAUTH_LINK_ROUTE,
          params: { linkContext: exchangeResult.linkRequired.linkContext },
        } as Href);
        return;
      }

      if (!exchangeResult.tokens?.accessToken || !exchangeResult.tokens.refreshToken) {
        throw new Error(t('auth.login.missingTokens'));
      }

      await setSession(
        {
          accessToken: exchangeResult.tokens.accessToken,
          refreshToken: exchangeResult.tokens.refreshToken,
        },
        exchangeResult.tokens.user?.id
      );

      router.replace(STOCK_ROUTE);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  };

  return (
    <ScreenShell
      title={t('auth.login.title')}
      subtitle={t('auth.login.subtitle')}
      scrollable
      overlay={
        <Snackbar
          visible={Boolean(displayedSnackbarMessage)}
          onDismiss={() => {
            if (snackbarMessage) {
              setSnackbarMessage(null);
              return;
            }

            if (routeNoticeKey) {
              setDismissedRouteNoticeKey(routeNoticeKey);
            }
          }}
          duration={4000}>
          {displayedSnackbarMessage}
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

      <Controller
        control={control}
        name="password"
        render={({ field: { value, onBlur, onChange } }) => (
          <PasswordTextField
            label={t('auth.password')}
            autoCapitalize="none"
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
            error={Boolean(formState.errors.password)}
          />
        )}
      />
      <HelperText type="error" visible={Boolean(formState.errors.password)}>
        {formState.errors.password?.message ? t(formState.errors.password.message) : null}
      </HelperText>

      <Controller
        control={control}
        name="rememberMe"
        render={({ field: { value, onChange } }) => (
          <Checkbox.Item
            label={t('auth.login.rememberMe')}
            status={value ? 'checked' : 'unchecked'}
            onPress={() => onChange(!value)}
            position="leading"
            mode="android"
            style={styles.checkboxItem}
            labelStyle={styles.checkboxLabel}
          />
        )}
      />

      <Button mode="contained" onPress={() => void handleLogin()} loading={loginMutation.isPending} disabled={isSubmitting}>
        {t('auth.login.submit')}
      </Button>

      <Button
        mode="outlined"
        icon="google"
        onPress={handleGoogleLogin}
        loading={googleMutation.isPending}
        disabled={isSubmitting}>
        {t('auth.login.google')}
      </Button>

      {isOffline ? <MutedText>{t('auth.login.offlineHint')}</MutedText> : null}

      <View style={styles.links}>
        <TextLink href={REGISTER_ROUTE}>{t('auth.login.createAccount')}</TextLink>
        <TextLink href={FORGOT_PASSWORD_ROUTE}>{t('auth.login.forgotPassword')}</TextLink>
      </View>

    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  checkboxItem: {
    paddingHorizontal: 0,
  },
  checkboxLabel: {
    textAlign: 'left',
  },
  links: {
    marginTop: spacing.sm,
    gap: spacing.xs,
    alignItems: 'center',
  },
});
