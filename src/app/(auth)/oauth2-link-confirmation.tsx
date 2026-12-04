import { useMutation } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Snackbar, Text } from 'react-native-paper';

import { MutedText } from '@/components/ui/muted-text';
import { ScreenShell } from '@/components/ui/screen-shell';
import { STOCK_ROUTE } from '@/constants/routes';
import { useIsOffline } from '@/hooks/use-is-offline';
import { useAuth } from '@/services/auth/auth-context';
import { resolveOAuth2LinkDecisionWithTokens } from '@/services/auth/auth-api';
import {
  enqueuePendingOAuth2LinkDecision,
  flushPendingOAuth2LinkDecision,
} from '@/services/offline/oauth2-link-decision-queue';
import type { LinkDecisionRequestDecision, LoginResponse } from '@/services/api/generated/model';
import { LinkDecisionRequestDecision as LinkDecision } from '@/services/api/generated/model';
import { mapErrorToUi } from '@/utils/error-mapper';
import { getFirstRouteParam } from '@/utils/route-params';

export default function OAuth2LinkConfirmationScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { setSession } = useAuth();
  const isOffline = useIsOffline();
  const params = useLocalSearchParams<{ linkContext?: string | string[] }>();
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const linkContext = getFirstRouteParam(params.linkContext) ?? '';
  const hasLinkContext = linkContext.trim().length > 0;

  const decisionMutation = useMutation({
    mutationFn: resolveOAuth2LinkDecisionWithTokens,
  });

  const applySessionAndRedirect = useCallback(
    async (tokens: LoginResponse) => {
      if (!tokens.accessToken || !tokens.refreshToken) {
        throw new Error(t('auth.login.missingTokens'));
      }

      await setSession(
        {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
        },
        tokens.user?.id
      );

      router.replace(STOCK_ROUTE);
    },
    [router, setSession, t]
  );

  useEffect(() => {
    if (isOffline || decisionMutation.isPending) {
      return;
    }

    let isCancelled = false;

    async function flushPendingDecision() {
      const result = await flushPendingOAuth2LinkDecision(async (request) => {
        return resolveOAuth2LinkDecisionWithTokens(request);
      });

      if (isCancelled) {
        return;
      }

      if (result.status === 'synced' && result.tokens) {
        try {
          await applySessionAndRedirect(result.tokens);
        } catch (error) {
          setSnackbarMessage(mapErrorToUi(error).message);
        }
      }

      if (result.status === 'failed' && result.message) {
        setSnackbarMessage(result.message);
      }
    }

    flushPendingDecision();

    return () => {
      isCancelled = true;
    };
  }, [applySessionAndRedirect, decisionMutation.isPending, isOffline]);

  const submitDecision = async (decision: LinkDecisionRequestDecision) => {
    if (!hasLinkContext) {
      setSnackbarMessage(t('auth.link.missingContext'));
      return;
    }

    const request = { linkContext, decision };

    if (isOffline) {
      await enqueuePendingOAuth2LinkDecision(request);
      setSnackbarMessage(t('auth.link.queued'));
      return;
    }

    try {
      const tokens = await decisionMutation.mutateAsync(request);
      await applySessionAndRedirect(tokens);
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  };

  return (
    <ScreenShell title={t('auth.link.title')} subtitle={t('auth.link.subtitle')}>
      <Text>{t('auth.link.question')}</Text>

      {!hasLinkContext ? (
        <Text>{t('auth.link.expired')}</Text>
      ) : null}

      {isOffline ? (
        <MutedText>{t('auth.link.offlineHint')}</MutedText>
      ) : null}

      <Button
        mode="contained"
        onPress={() => submitDecision(LinkDecision.LINK)}
        loading={decisionMutation.isPending}
        disabled={decisionMutation.isPending || !hasLinkContext}>
        {t('auth.link.link')}
      </Button>

      <Button
        mode="outlined"
        onPress={() => submitDecision(LinkDecision.DECLINE)}
        loading={decisionMutation.isPending}
        disabled={decisionMutation.isPending || !hasLinkContext}>
        {t('auth.link.decline')}
      </Button>

      <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4000}>
        {snackbarMessage}
      </Snackbar>
    </ScreenShell>
  );
}

