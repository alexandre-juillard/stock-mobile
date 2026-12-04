import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { Button, HelperText, Snackbar } from 'react-native-paper';

import { FormTextField } from '@/components/ui/form-text-field';
import { MutedText } from '@/components/ui/muted-text';
import { PasswordConfirmationFields } from '@/components/ui/password-confirmation-fields';
import { ScreenShell } from '@/components/ui/screen-shell';
import { TextLink } from '@/components/ui/text-link';
import { LOGIN_ROUTE, VERIFY_EMAIL_ROUTE } from '@/constants/routes';
import { spacing } from '@/constants/theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { registerWithEmail } from '@/services/auth/auth-api';
import { mapErrorToUi } from '@/utils/error-mapper';
import { registerSchema, type RegisterFormValues } from '@/utils/validation';

export default function RegisterScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const isOffline = useIsOffline();
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const { control, handleSubmit, formState } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      firstName: '',
      lastName: '',
      email: '',
      password: '',
      confirmPassword: '',
    },
  });

  const registerMutation = useMutation({
    mutationFn: registerWithEmail,
  });

  const handleRegister = handleSubmit(async ({ confirmPassword: _confirmPassword, ...request }) => {
    // Pas de mise en attente hors ligne : elle conserverait le mot de passe sur l'appareil.
    if (isOffline) {
      setSnackbarMessage(t('auth.register.offlineRequired'));
      return;
    }

    try {
      await registerMutation.mutateAsync(request);
      router.replace({
        pathname: VERIFY_EMAIL_ROUTE,
        params: {
          email: request.email,
        },
      } as Href);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  return (
    <ScreenShell
      title={t('auth.register.title')}
      subtitle={t('auth.register.subtitle')}
      scrollable
      overlay={
        <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
          {snackbarMessage}
        </Snackbar>
      }>
      <Controller
        control={control}
        name="firstName"
        render={({ field: { onChange, onBlur, value } }) => (
          <FormTextField
            label={t('auth.firstName')}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
            error={Boolean(formState.errors.firstName)}
          />
        )}
      />
      <HelperText type="error" visible={Boolean(formState.errors.firstName)}>
        {formState.errors.firstName?.message ? t(formState.errors.firstName.message) : null}
      </HelperText>

      <Controller
        control={control}
        name="lastName"
        render={({ field: { onChange, onBlur, value } }) => (
          <FormTextField
            label={t('auth.lastName')}
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
            error={Boolean(formState.errors.lastName)}
          />
        )}
      />
      <HelperText type="error" visible={Boolean(formState.errors.lastName)}>
        {formState.errors.lastName?.message ? t(formState.errors.lastName.message) : null}
      </HelperText>

      <Controller
        control={control}
        name="email"
        render={({ field: { onChange, onBlur, value } }) => (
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

      <PasswordConfirmationFields control={control} passwordName="password" confirmationName="confirmPassword" />

      <Button mode="contained" onPress={() => void handleRegister()} loading={registerMutation.isPending}>
        {t('auth.register.submit')}
      </Button>

      {isOffline ? (
        <MutedText>{t('auth.register.offlineHint')}</MutedText>
      ) : null}

      <View style={styles.links}>
        <TextLink href={LOGIN_ROUTE}>{t('auth.register.haveAccount')}</TextLink>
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
