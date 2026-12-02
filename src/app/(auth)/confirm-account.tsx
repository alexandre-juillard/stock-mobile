import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Button } from 'react-native-paper';

import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { TextLink } from '@/components/ui/text-link';
import { LOGIN_ROUTE, VERIFY_EMAIL_ROUTE } from '@/constants/routes';
import { confirmAccountWithToken } from '@/services/auth/auth-api';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';

/** Ouvert depuis le lien de l'email de confirmation : /confirm-account?token=... */
export default function ConfirmAccountScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = getFirstRouteParam(params.token)?.trim() ?? '';

  const confirmMutation = useMutation({ mutationFn: confirmAccountWithToken });
  const { mutate } = confirmMutation;

  // Le jeton est à usage unique : un second appel (remontage de l'écran)
  // échouerait et afficherait une erreur alors que le compte vient d'être activé.
  const hasRequestedRef = useRef(false);
  useEffect(() => {
    if (!token || hasRequestedRef.current) {
      return;
    }

    hasRequestedRef.current = true;
    mutate(token);
  }, [mutate, token]);

  if (confirmMutation.isSuccess) {
    return (
      <ScreenShell title="Compte active">
        <StateMessage
          tone="success"
          icon="check-circle-outline"
          message="Ton adresse email est confirmee et ton compte est actif. Tu peux maintenant te connecter.">
          <Button mode="contained" onPress={() => router.replace(LOGIN_ROUTE)}>
            Se connecter
          </Button>
        </StateMessage>
      </ScreenShell>
    );
  }

  if (!token || confirmMutation.isError) {
    const message = token
      ? `${mapErrorToUi(confirmMutation.error).message.replace(/\.$/, '')}. Le lien a peut-etre expire ou deja ete utilise.`
      : 'Ce lien de confirmation est incomplet. Ouvre le lien recu par email.';

    return (
      <ScreenShell title="Activation du compte">
        <StateMessage tone="error" icon="link-variant-off" message={message}>
          <Button mode="contained" onPress={() => router.replace(VERIFY_EMAIL_ROUTE)}>
            Renvoyer un email de confirmation
          </Button>
          <TextLink href={LOGIN_ROUTE}>Retour a la connexion</TextLink>
        </StateMessage>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell title="Activation du compte">
      <StateMessage message="Activation de ton compte en cours...">
        <ActivityIndicator />
      </StateMessage>
    </ScreenShell>
  );
}
