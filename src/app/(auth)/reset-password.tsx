import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { StyleSheet, View } from 'react-native';
import { Button, Snackbar } from 'react-native-paper';

import { MutedText } from '@/components/ui/muted-text';
import { PasswordConfirmationFields } from '@/components/ui/password-confirmation-fields';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { TextLink } from '@/components/ui/text-link';
import { FORGOT_PASSWORD_ROUTE, LOGIN_ROUTE } from '@/constants/routes';
import { spacing } from '@/constants/theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { resetPasswordWithToken } from '@/services/auth/auth-api';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';
import { resetPasswordSchema, type ResetPasswordFormValues } from '@/utils/validation';

/** Ouvert depuis le lien de l'email « mot de passe oublie » : /reset-password?token=... */
export default function ResetPasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const isOffline = useIsOffline();
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isPasswordUpdated, setIsPasswordUpdated] = useState(false);

  const token = getFirstRouteParam(params.token)?.trim() ?? '';

  const { control, handleSubmit } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      newPassword: '',
      confirmPassword: '',
    },
  });

  const resetPasswordMutation = useMutation({
    mutationFn: resetPasswordWithToken,
  });

  const onSubmit = handleSubmit(async ({ newPassword }) => {
    if (isOffline) {
      setSnackbarMessage('Impossible hors ligne: reconnecte-toi pour valider le nouveau mot de passe');
      return;
    }

    try {
      await resetPasswordMutation.mutateAsync({ token, newPassword });
      setIsPasswordUpdated(true);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  if (isPasswordUpdated) {
    return (
      <ScreenShell title="Mot de passe modifie">
        <StateMessage
          tone="success"
          icon="check-circle-outline"
          message="Ton mot de passe a bien ete mis a jour. Tu peux maintenant te connecter avec ce nouveau mot de passe.">
          <Button mode="contained" onPress={() => router.replace(LOGIN_ROUTE)}>
            Se connecter
          </Button>
        </StateMessage>
      </ScreenShell>
    );
  }

  if (!token) {
    return (
      <ScreenShell title="Nouveau mot de passe">
        <StateMessage
          tone="error"
          icon="link-variant-off"
          message="Ce lien de reinitialisation est incomplet. Ouvre le lien recu par email ou fais une nouvelle demande.">
          <Button mode="contained" onPress={() => router.replace(FORGOT_PASSWORD_ROUTE)}>
            Nouvelle demande
          </Button>
          <TextLink href={LOGIN_ROUTE}>Retour a la connexion</TextLink>
        </StateMessage>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell
      title="Nouveau mot de passe"
      subtitle="Choisis un mot de passe securise pour ton compte."
      scrollable
      overlay={
        <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
          {snackbarMessage}
        </Snackbar>
      }>
      {isOffline ? (
        <MutedText>Tu es hors ligne. Cette etape doit etre effectuee en ligne car le lien expire rapidement.</MutedText>
      ) : null}

      <PasswordConfirmationFields
        control={control}
        passwordName="newPassword"
        confirmationName="confirmPassword"
        passwordLabel="Nouveau mot de passe"
      />

      <Button
        mode="contained"
        onPress={() => void onSubmit()}
        loading={resetPasswordMutation.isPending}
        disabled={resetPasswordMutation.isPending}>
        Valider
      </Button>

      <View style={styles.links}>
        <TextLink href={LOGIN_ROUTE}>Retour a la connexion</TextLink>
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
