import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, RefreshControl, ScrollView, View } from 'react-native';
import { Button, Card, HelperText, Snackbar, Switch, Text, TextInput } from 'react-native-paper';

import { MutedText } from '@/components/ui/muted-text';
import i18n from '@/i18n';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { registerToken, unregisterToken } from '@/services/api/generated/notifications-push/notifications-push';
import {
  updateSettings,
  useGetProfile,
} from '@/services/api/generated/profil-utilisateur/profil-utilisateur';
import type { RegisterPushTokenRequestPlatform } from '@/services/api/generated/model';
import { ApiClientError } from '@/services/api/http-client';
import { invalidateProfileQueries } from '@/services/api/query-invalidations';
import {
  enqueuePendingNotificationSettingsMutation,
  flushPendingNotificationSettingsMutations,
  getLatestPendingExpirationAlertDays,
  getPendingNotificationSettingsMutationsCount,
} from '@/services/offline/notification-settings-queue';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingPushTokenAction,
  flushPendingPushTokenActions,
  getPendingPushTokenActionsCount,
  type EnqueuePendingPushTokenActionInput,
} from '@/services/offline/push-token-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { notificationSettingsSchema } from '@/utils/validation';

const PUSH_ENABLED_STORAGE_KEY = 'notifications.push.enabled.v1';
const PUSH_TOKEN_STORAGE_KEY = 'notifications.push.token.v1';

type ExpoNotificationsModule = typeof import('expo-notifications');

let notificationsModulePromise: Promise<ExpoNotificationsModule> | null = null;

interface StoredPushPreference {
  isEnabled: boolean;
  token: string | null;
}

async function getExpoNotificationsModule(): Promise<ExpoNotificationsModule> {
  if (!notificationsModulePromise) {
    notificationsModulePromise = import('expo-notifications');
  }

  try {
    return await notificationsModulePromise;
  } catch {
    notificationsModulePromise = null;
    throw new Error(i18n.t('notifications.expoGoUnsupported'));
  }
}

function resolvePushPlatform(): RegisterPushTokenRequestPlatform | null {
  if (Platform.OS === 'android') {
    return 'ANDROID';
  }

  if (Platform.OS === 'ios') {
    return 'IOS';
  }

  return null;
}

async function readStoredPushPreference(): Promise<StoredPushPreference> {
  const [storedEnabled, storedToken] = await Promise.all([
    AsyncStorage.getItem(PUSH_ENABLED_STORAGE_KEY),
    AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY),
  ]);

  const token = storedToken?.trim() ? storedToken.trim() : null;

  if (storedEnabled === '1') {
    return {
      isEnabled: true,
      token,
    };
  }

  if (storedEnabled === '0') {
    return {
      isEnabled: false,
      token,
    };
  }

  return {
    isEnabled: Boolean(token),
    token,
  };
}

async function writeStoredPushPreference(isEnabled: boolean, token: string | null): Promise<void> {
  await AsyncStorage.setItem(PUSH_ENABLED_STORAGE_KEY, isEnabled ? '1' : '0');

  const normalizedToken = token?.trim() ? token.trim() : null;
  if (normalizedToken) {
    await AsyncStorage.setItem(PUSH_TOKEN_STORAGE_KEY, normalizedToken);
    return;
  }

  await AsyncStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
}

async function requestDevicePushToken(): Promise<string> {
  const notificationsModule = await getExpoNotificationsModule();
  const currentPermissions = await notificationsModule.getPermissionsAsync();
  let finalStatus = currentPermissions.status;

  if (finalStatus !== 'granted') {
    const requestedPermissions = await notificationsModule.requestPermissionsAsync();
    finalStatus = requestedPermissions.status;
  }

  if (finalStatus !== 'granted') {
    throw new Error(i18n.t('notifications.permissionDenied'));
  }

  if (Platform.OS === 'android') {
    await notificationsModule.setNotificationChannelAsync('default', {
      name: i18n.t('notifications.channelName'),
      importance: notificationsModule.AndroidImportance.DEFAULT,
    });
  }

  // Token Expo (ExponentPushToken[...]) : l'API envoie via le service push d'Expo, qui relaie
  // vers FCM (Android) et APNs (iOS). Le projectId est ajouté à app.json par `eas init`.
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas
    ?.projectId;
  if (!projectId) {
    throw new Error(i18n.t('notifications.missingProjectId'));
  }

  const expoPushToken = await notificationsModule.getExpoPushTokenAsync({ projectId });
  const normalizedToken = expoPushToken.data.trim();

  if (!normalizedToken) {
    throw new Error(i18n.t('notifications.tokenUnavailable'));
  }

  return normalizedToken;
}

export default function NotificationSettingsScreen() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const isNativePushPlatform = Platform.OS === 'android' || Platform.OS === 'ios';
  const isExpoGoAndroid =
    Platform.OS === 'android' && Constants.executionEnvironment === 'storeClient';
  const isPushRuntimeSupported = isNativePushPlatform && !isExpoGoAndroid;

  const profileQuery = useGetProfile();
  const profile = profileQuery.data?.data;

  const {
    data: pendingSettingsMutationsCount = 0,
    refetch: refreshPendingSettingsMutationsCount,
  } = useQuery({
    queryKey: ['offline-notification-settings-mutations-count'],
    queryFn: getPendingNotificationSettingsMutationsCount,
  });

  const {
    data: pendingPushTokenActionsCount = 0,
    refetch: refreshPendingPushTokenActionsCount,
  } = useQuery({
    queryKey: ['offline-push-token-actions-count'],
    queryFn: getPendingPushTokenActionsCount,
  });

  const [expirationAlertDaysDraft, setExpirationAlertDaysDraft] = useState<string | null>(null);
  const [expirationAlertDaysError, setExpirationAlertDaysError] = useState<string | null>(null);
  const [isPushEnabled, setIsPushEnabled] = useState(false);
  const [registeredPushToken, setRegisteredPushToken] = useState<string | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const [isHydratingPushPreference, setIsHydratingPushPreference] = useState(true);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [isUpdatingPush, setIsUpdatingPush] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  const hasAutoSyncedCurrentOnlineSessionRef = useRef(false);

  const expirationAlertDaysValue = useMemo(() => {
    if (expirationAlertDaysDraft !== null) {
      return expirationAlertDaysDraft;
    }

    if (typeof profile?.expirationAlertDays === 'number' && profile.expirationAlertDays >= 1) {
      return String(profile.expirationAlertDays);
    }

    return '';
  }, [expirationAlertDaysDraft, profile?.expirationAlertDays]);

  const hasPendingActions = pendingSettingsMutationsCount > 0 || pendingPushTokenActionsCount > 0;
  const isBusy = isSavingSettings || isUpdatingPush || isSyncingQueue;
  const isRefreshing = profileQuery.isFetching || isSyncingQueue;

  useEffect(() => {
    let isCancelled = false;

    async function hydratePendingSettingsValue() {
      try {
        const latestPendingValue = await getLatestPendingExpirationAlertDays();
        if (!isCancelled && typeof latestPendingValue === 'number') {
          setExpirationAlertDaysDraft(String(latestPendingValue));
        }
      } catch {
        // Best effort only.
      }
    }

    void hydratePendingSettingsValue();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;

    async function hydratePushPreference() {
      try {
        const storedPreference = await readStoredPushPreference();
        if (isCancelled) {
          return;
        }

        setIsPushEnabled(storedPreference.isEnabled);
        setRegisteredPushToken(storedPreference.token);
      } finally {
        if (!isCancelled) {
          setIsHydratingPushPreference(false);
        }
      }
    }

    void hydratePushPreference();

    return () => {
      isCancelled = true;
    };
  }, []);

  const persistPushEnabledState = useCallback(async (token: string, message: string) => {
    setIsPushEnabled(true);
    setRegisteredPushToken(token);
    await writeStoredPushPreference(true, token);
    setSnackbarMessage(message);
  }, []);

  const persistPushDisabledState = useCallback(async (message: string) => {
    setIsPushEnabled(false);
    setRegisteredPushToken(null);
    await writeStoredPushPreference(false, null);
    setSnackbarMessage(message);
  }, []);

  const enqueuePushAction = useCallback(
    async (input: EnqueuePendingPushTokenActionInput, message: string) => {
      await enqueuePendingPushTokenAction(input);
      await refreshPendingPushTokenActionsCount();
      setSnackbarMessage(message);
    },
    [refreshPendingPushTokenActionsCount]
  );

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      profileQuery.refetch(),
      refreshPendingSettingsMutationsCount(),
      refreshPendingPushTokenActionsCount(),
    ]);
  }, [profileQuery, refreshPendingPushTokenActionsCount, refreshPendingSettingsMutationsCount]);

  const handleSyncQueues = useCallback(async () => {
    if (isOffline || isBusy) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const settingsResult = await flushPendingNotificationSettingsMutations({
        updateSettings: async (payload) => {
          await updateSettings(payload);
        },
      });

      const pushResult = await flushPendingPushTokenActions({
        registerToken: async (payload) => {
          await registerToken(payload);
        },
        unregisterToken: async (payload) => {
          try {
            await unregisterToken(payload.token);
          } catch (error) {
            if (error instanceof ApiClientError && error.status === 404) {
              return;
            }

            throw error;
          }
        },
      });

      await Promise.all([refreshPendingSettingsMutationsCount(), refreshPendingPushTokenActionsCount()]);

      if (settingsResult.syncedCount > 0 || settingsResult.failedCount > 0) {
        await invalidateProfileQueries(queryClient);
      }

      const syncMessages: string[] = [];

      if (settingsResult.status === 'retry_later' && settingsResult.retryCount > 0) {
        syncMessages.push(
          i18n.t('offline.partiallySynced', {
            synced: settingsResult.syncedCount,
            pending: settingsResult.retryCount,
          })
        );
      } else if (settingsResult.status === 'failed' && settingsResult.failedCount > 0) {
        syncMessages.push(i18n.t('offline.failed', { count: settingsResult.failedCount }));
      } else if (settingsResult.status === 'synced' && settingsResult.syncedCount > 0) {
        syncMessages.push(i18n.t('offline.synced', { count: settingsResult.syncedCount }));
      }

      if (pushResult.status === 'retry_later' && pushResult.retryCount > 0) {
        syncMessages.push(
          i18n.t('offline.partiallySynced', { synced: pushResult.syncedCount, pending: pushResult.retryCount })
        );
      } else if (pushResult.status === 'failed' && pushResult.failedCount > 0) {
        syncMessages.push(i18n.t('offline.failed', { count: pushResult.failedCount }));
      } else if (pushResult.status === 'synced' && pushResult.syncedCount > 0) {
        syncMessages.push(i18n.t('offline.synced', { count: pushResult.syncedCount }));
      }

      if (syncMessages.length > 0) {
        setSnackbarMessage(syncMessages.join(' '));
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [
    isBusy,
    isOffline,
    queryClient,
    refreshPendingPushTokenActionsCount,
    refreshPendingSettingsMutationsCount,
  ]);

  useEffect(() => {
    if (isOffline) {
      hasAutoSyncedCurrentOnlineSessionRef.current = false;
      return;
    }

    if (
      hasAutoSyncedCurrentOnlineSessionRef.current ||
      isSyncingQueue ||
      (pendingSettingsMutationsCount === 0 && pendingPushTokenActionsCount === 0)
    ) {
      return;
    }

    hasAutoSyncedCurrentOnlineSessionRef.current = true;
    void handleSyncQueues();
  }, [
    handleSyncQueues,
    isOffline,
    isSyncingQueue,
    pendingPushTokenActionsCount,
    pendingSettingsMutationsCount,
  ]);

  const handleSaveExpirationAlertDays = useCallback(async () => {
    const parsedSettings = notificationSettingsSchema.safeParse({
      expirationAlertDays: expirationAlertDaysValue,
    });

    if (!parsedSettings.success) {
      setExpirationAlertDaysError(parsedSettings.error.issues[0]?.message ?? 'validation.positiveInteger');
      return;
    }

    const payload = {
      expirationAlertDays: parsedSettings.data.expirationAlertDays,
    };

    setExpirationAlertDaysDraft(String(payload.expirationAlertDays));
    setExpirationAlertDaysError(null);

    if (isOffline) {
      await enqueuePendingNotificationSettingsMutation(payload);
      await refreshPendingSettingsMutationsCount();
      setSnackbarMessage(i18n.t('offline.savedOffline'));
      return;
    }

    setIsSavingSettings(true);

    try {
      await updateSettings(payload);
      await invalidateProfileQueries(queryClient);
      setSnackbarMessage(i18n.t('notifications.alertDaysSaved'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueuePendingNotificationSettingsMutation(payload);
        await refreshPendingSettingsMutationsCount();
        setSnackbarMessage(i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      const uiError = mapErrorToUi(error);
      setExpirationAlertDaysError(uiError.fieldErrors.expirationAlertDays);
      setSnackbarMessage(uiError.message);
    } finally {
      setIsSavingSettings(false);
    }
  }, [
    expirationAlertDaysValue,
    isOffline,
    queryClient,
    refreshPendingSettingsMutationsCount,
  ]);

  const handleEnablePush = useCallback(async () => {
    if (!isNativePushPlatform) {
      setSnackbarMessage(i18n.t('notifications.unsupported'));
      return;
    }

    if (isExpoGoAndroid) {
      setSnackbarMessage(i18n.t('notifications.expoGoUnsupported'));
      return;
    }

    const platform = resolvePushPlatform();
    if (!platform) {
      setSnackbarMessage(i18n.t('notifications.unsupported'));
      return;
    }

    const token = await requestDevicePushToken();

    const actionInput: EnqueuePendingPushTokenActionInput = {
      type: 'register_token',
      payload: {
        token,
        platform,
      },
    };

    if (isOffline) {
      await enqueuePushAction(actionInput, i18n.t('offline.savedOffline'));
      await persistPushEnabledState(token, i18n.t('offline.savedOffline'));
      return;
    }

    try {
      await registerToken(actionInput.payload);
      await persistPushEnabledState(token, i18n.t('notifications.pushEnabledMessage'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueuePushAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        await persistPushEnabledState(token, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [enqueuePushAction, isExpoGoAndroid, isNativePushPlatform, isOffline, persistPushEnabledState]);

  const handleDisablePush = useCallback(async () => {
    const currentToken = registeredPushToken?.trim() ?? '';

    if (!currentToken) {
      await persistPushDisabledState(i18n.t('notifications.pushDisabledMessage'));
      return;
    }

    const actionInput: EnqueuePendingPushTokenActionInput = {
      type: 'unregister_token',
      payload: {
        token: currentToken,
      },
    };

    if (isOffline) {
      await enqueuePushAction(actionInput, i18n.t('offline.savedOffline'));
      await persistPushDisabledState(i18n.t('offline.savedOffline'));
      return;
    }

    try {
      await unregisterToken(currentToken);
      await persistPushDisabledState(i18n.t('notifications.pushDisabledMessage'));
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        await persistPushDisabledState(i18n.t('notifications.pushDisabledMessage'));
        return;
      }

      if (shouldQueueAfterError(error)) {
        await enqueuePushAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        await persistPushDisabledState(i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [enqueuePushAction, isOffline, persistPushDisabledState, registeredPushToken]);

  const handleTogglePush = useCallback(
    async (nextValue: boolean) => {
      if (isBusy || isHydratingPushPreference) {
        return;
      }

      setIsUpdatingPush(true);

      try {
        if (nextValue) {
          await handleEnablePush();
          return;
        }

        await handleDisablePush();
      } catch (error) {
        setSnackbarMessage(mapErrorToUi(error).message);
      } finally {
        setIsUpdatingPush(false);
      }
    },
    [handleDisablePush, handleEnablePush, isBusy, isHydratingPushPreference]
  );

  return (
    <ScreenShell title={t('notifications.title')}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} />}>
        {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

        {hasPendingActions ? (
          <PendingSyncCard
            messages={[
              pendingSettingsMutationsCount + pendingPushTokenActionsCount > 0 &&
                t('offline.pendingCount', { count: pendingSettingsMutationsCount + pendingPushTokenActionsCount }),
            ]}
            canSync={!isOffline}
            onSync={() => void handleSyncQueues()}
            isSyncing={isSyncingQueue}
            disabled={isBusy}
          />
        ) : null}

        {profileQuery.isError ? (
          <Card mode="outlined">
            <Card.Content style={styles.errorCardContent}>
              <Text style={styles.errorText}>{mapErrorToUi(profileQuery.error).message}</Text>
              <Button mode="outlined" onPress={() => void handleRefresh()} disabled={isBusy}>
                {t('common.retry')}
              </Button>
            </Card.Content>
          </Card>
        ) : null}

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('notifications.alertTitle')}</Text>
            <MutedText>{t('notifications.alertDescription')}</MutedText>

            <TextInput
              mode="outlined"
              label={t('notifications.alertDays')}
              keyboardType="number-pad"
              value={expirationAlertDaysValue}
              onChangeText={(value) => {
                setExpirationAlertDaysDraft(value);
                setExpirationAlertDaysError(null);
              }}
              error={Boolean(expirationAlertDaysError)}
              disabled={isBusy}
            />
            <HelperText type="error" visible={Boolean(expirationAlertDaysError)}>
              {expirationAlertDaysError ? t(expirationAlertDaysError) : null}
            </HelperText>

            <Button
              mode="contained-tonal"
              onPress={() => void handleSaveExpirationAlertDays()}
              loading={isSavingSettings}
              disabled={isBusy}>
              {t('common.save')}
            </Button>
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('notifications.pushTitle')}</Text>
            <View style={styles.pushRow}>
              <View style={styles.pushTextBlock}>
                <Text>{isPushEnabled ? t('notifications.enabled') : t('notifications.disabled')}</Text>
                <MutedText>
                  {isPushEnabled ? t('notifications.enabledHint') : t('notifications.disabledHint')}
                </MutedText>
              </View>

              <Switch
                value={isPushEnabled}
                onValueChange={(nextValue) => void handleTogglePush(nextValue)}
                disabled={isBusy || isHydratingPushPreference || !isPushRuntimeSupported}
              />
            </View>

            {!isPushRuntimeSupported ? (
              <MutedText>
                {isExpoGoAndroid ? t('notifications.expoGoUnsupported') : t('notifications.unsupported')}
              </MutedText>
            ) : null}
          </Card.Content>
        </Card>
      </ScrollView>

      <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4500}>
        {snackbarMessage}
      </Snackbar>
    </ScreenShell>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  scroll: {
    flex: 1,
  },
  content: {
    gap: spacing.md,
    paddingBottom: spacing.xxl + spacing.sm,
  },
  errorCardContent: {
    gap: spacing.sm,
  },
  errorText: {
    color: colors.error,
  },
  sectionContent: {
    gap: spacing.sm + 2,
  },
  pushRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  pushTextBlock: {
    flex: 1,
    gap: spacing.xs,
  },
}));
