import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Button, HelperText, Snackbar } from 'react-native-paper';

import { MutedText } from '@/components/ui/muted-text';
import { PasswordConfirmationFields } from '@/components/ui/password-confirmation-fields';
import { PasswordTextField } from '@/components/ui/password-text-field';
import { ScreenShell } from '@/components/ui/screen-shell';
import { useIsOffline } from '@/hooks/use-is-offline';
import { changePassword } from '@/services/api/generated/profil-utilisateur/profil-utilisateur';
import { mapErrorToUi } from '@/utils/error-mapper';
import { changePasswordSchema, type ChangePasswordFormValues } from '@/utils/validation';

const EMPTY_FORM: ChangePasswordFormValues = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

/**
 * Changement de mot de passe depuis l'application. Jamais mis en attente hors ligne : la file
 * conserverait les mots de passe en clair sur l'appareil.
 */
export default function ChangePasswordScreen() {
  const { t } = useTranslation();
  const isOffline = useIsOffline();
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const { control, handleSubmit, formState, reset } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: EMPTY_FORM,
  });

  const changePasswordMutation = useMutation({
    mutationFn: ({ currentPassword, newPassword }: ChangePasswordFormValues) =>
      changePassword({ currentPassword, newPassword }),
  });

  const handleChangePassword = handleSubmit(async (values) => {
    if (isOffline) {
      setSnackbarMessage(t('changePassword.offline'));
      return;
    }

    try {
      await changePasswordMutation.mutateAsync(values);
      reset(EMPTY_FORM);
      setSnackbarMessage(t('changePassword.success'));
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  return (
    <ScreenShell
      title={t('changePassword.title')}
      subtitle={t('changePassword.subtitle')}
      scrollable
      overlay={
        <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
          {snackbarMessage}
        </Snackbar>
      }>
      <Controller
        control={control}
        name="currentPassword"
        render={({ field: { onChange, onBlur, value } }) => (
          <PasswordTextField
            label={t('profile.currentPassword')}
            autoComplete="current-password"
            value={value}
            onBlur={onBlur}
            onChangeText={onChange}
            error={Boolean(formState.errors.currentPassword)}
          />
        )}
      />
      <HelperText type="error" visible={Boolean(formState.errors.currentPassword)}>
        {formState.errors.currentPassword?.message ? t(formState.errors.currentPassword.message) : null}
      </HelperText>

      <PasswordConfirmationFields
        control={control}
        passwordName="newPassword"
        confirmationName="confirmPassword"
        passwordLabel={t('changePassword.newPassword')}
        confirmationLabel={t('changePassword.newPasswordConfirmation')}
      />

      <Button
        mode="contained"
        onPress={() => void handleChangePassword()}
        loading={changePasswordMutation.isPending}
        disabled={changePasswordMutation.isPending}>
        {t('changePassword.submit')}
      </Button>

      {isOffline ? <MutedText>{t('changePassword.offline')}</MutedText> : null}
    </ScreenShell>
  );
}
