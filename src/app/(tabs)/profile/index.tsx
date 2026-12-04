import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, RefreshControl, ScrollView, View } from 'react-native';
import {
  Button,
  Card,
  Chip,
  Dialog,
  HelperText,
  Portal,
  Snackbar,
  Text,
  TextInput,
} from 'react-native-paper';

import { DangerButton } from '@/components/ui/danger-button';
import { MutedText } from '@/components/ui/muted-text';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { CHANGE_PASSWORD_ROUTE, LOGIN_ROUTE, NOTIFICATIONS_ROUTE } from '@/constants/routes';
import { NAME_MAX_LENGTH } from '@/utils/validation';
import { spacing } from '@/constants/theme';
import { makeStyles, useAppTheme } from '@/hooks/use-app-theme';
import { useApiImageSource } from '@/hooks/use-api-image-source';
import { useIsOffline } from '@/hooks/use-is-offline';
import { logout as revokeRefreshToken } from '@/services/api/generated/authentification/authentification';
import {
  deleteAccount,
  deleteAvatar,
  updateLocale,
  updateProfile,
  updateSettings,
  uploadAvatar,
  useGetProfile,
} from '@/services/api/generated/profil-utilisateur/profil-utilisateur';
import { resolveApiAssetUri } from '@/services/api/http-client';
import { invalidateProfileQueries } from '@/services/api/query-invalidations';
import { useAuth } from '@/services/auth/auth-context';
import { clearUserScopedData, getStoredPushToken } from '@/services/session/clear-user-data';
import { applyProfileThemeOptimistically } from '@/services/theme/app-theme-provider';
import {
  enqueuePendingLogoutRevoke,
  flushPendingLogoutRevokes,
  getPendingLogoutRevokesCount,
} from '@/services/offline/logout-revoke-queue';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingProfileMutation,
  flushPendingProfileMutations,
  getPendingProfileMutationsCount,
  type EnqueuePendingProfileMutationInput,
  type PendingAvatarSelection,
  type ProfileTheme,
} from '@/services/offline/profile-mutations-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import i18n, { changeAppLanguage, getCurrentLanguage, type AppLanguage } from '@/i18n';
import { toUploadFile } from '@/utils/upload-file';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const THEME_OPTIONS: ProfileTheme[] = ['light', 'dark'];
const LANGUAGE_OPTIONS: AppLanguage[] = ['fr', 'en'];

interface ProfileFormValues {
  firstName: string;
  lastName: string;
  email: string;
}

interface ProfileFieldErrors {
  firstName?: string;
  lastName?: string;
  email?: string;
}

function isThemeValue(value: string | undefined): value is ProfileTheme {
  return value === 'light' || value === 'dark';
}

function toPendingAvatarSelection(asset: ImagePicker.ImagePickerAsset): PendingAvatarSelection {
  return {
    uri: asset.uri,
    mimeType: asset.mimeType ?? null,
    fileName: asset.fileName ?? null,
  };
}

function validateProfileForm(values: ProfileFormValues): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {};

  if (!values.firstName.trim()) {
    errors.firstName = 'validation.firstNameRequired';
  } else if (values.firstName.trim().length > NAME_MAX_LENGTH) {
    errors.firstName = 'validation.firstNameTooLong';
  }

  if (!values.lastName.trim()) {
    errors.lastName = 'validation.lastNameRequired';
  } else if (values.lastName.trim().length > NAME_MAX_LENGTH) {
    errors.lastName = 'validation.lastNameTooLong';
  }

  if (!EMAIL_PATTERN.test(values.email.trim())) {
    errors.email = 'validation.emailInvalid';
  }

  return errors;
}

async function toAvatarFile(selection: PendingAvatarSelection): Promise<Blob> {
  return toUploadFile(selection);
}

export default function ProfileScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();
  const displayedTheme: ProfileTheme = useAppTheme().dark ? 'dark' : 'light';
  const { clearSession, refreshToken } = useAuth();

  const profileQuery = useGetProfile();
  const profile = profileQuery.data?.data;

  const {
    data: pendingProfileMutationsCount = 0,
    refetch: refreshPendingProfileMutationsCount,
  } = useQuery({
    queryKey: ['offline-profile-mutations-count'],
    queryFn: getPendingProfileMutationsCount,
  });

  const {
    data: pendingLogoutRevokesCount = 0,
    refetch: refreshPendingLogoutRevokesCount,
  } = useQuery({
    queryKey: ['offline-logout-revokes-count'],
    queryFn: getPendingLogoutRevokesCount,
  });

  const [profileDraft, setProfileDraft] = useState<ProfileFormValues | null>(null);
  const [profileErrors, setProfileErrors] = useState<ProfileFieldErrors>({});
  const [themeDraft, setThemeDraft] = useState<ProfileTheme | null>(null);
  const [avatarPreviewUri, setAvatarPreviewUri] = useState<string | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const [isPickingAvatar, setIsPickingAvatar] = useState(false);
  const [isSubmittingProfile, setIsSubmittingProfile] = useState(false);
  const [isSubmittingTheme, setIsSubmittingTheme] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isDeletingAvatar, setIsDeletingAvatar] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isDeleteAccountDialogVisible, setIsDeleteAccountDialogVisible] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deleteAccountPasswordError, setDeleteAccountPasswordError] = useState<string | null>(null);
  const [pendingEmailChange, setPendingEmailChange] = useState<ProfileFormValues | null>(null);
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailChangePasswordError, setEmailChangePasswordError] = useState<string | null>(null);

  const hasAutoSyncedCurrentOnlineSessionRef = useRef(false);

  const profileForm = useMemo<ProfileFormValues>(
    () => ({
      firstName: profileDraft?.firstName ?? profile?.firstName ?? '',
      lastName: profileDraft?.lastName ?? profile?.lastName ?? '',
      email: profileDraft?.email ?? profile?.email ?? '',
    }),
    [profile?.email, profile?.firstName, profile?.lastName, profileDraft]
  );

  const selectedTheme: ProfileTheme =
    themeDraft ?? (isThemeValue(profile?.theme) ? profile.theme : displayedTheme);

  const isBusy =
    isSubmittingProfile ||
    isSubmittingTheme ||
    isUploadingAvatar ||
    isDeletingAvatar ||
    isSyncingQueue ||
    isPickingAvatar ||
    isLoggingOut ||
    isDeletingAccount;

  const hasPendingActions = pendingProfileMutationsCount > 0 || pendingLogoutRevokesCount > 0;

  const enqueueProfileMutation = useCallback(
    async (input: EnqueuePendingProfileMutationInput, message: string) => {
      await enqueuePendingProfileMutation(input);
      await refreshPendingProfileMutationsCount();
      setSnackbarMessage(message);
    },
    [refreshPendingProfileMutationsCount]
  );

  const handleSyncQueues = useCallback(async () => {
    if (isOffline || isBusy) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const profileResult = await flushPendingProfileMutations({
        updateProfile: async (payload) => {
          await updateProfile(payload);
        },
        updateLocale: async (payload) => {
          await updateLocale(payload);
        },
        updateSettings: async (payload) => {
          await updateSettings(payload);
        },
        uploadAvatar: async (payload) => {
          const avatarBlob = await toAvatarFile(payload);
          await uploadAvatar({ file: avatarBlob });
        },
        deleteAvatar: async () => {
          await deleteAvatar();
        },
      });

      const logoutResult = await flushPendingLogoutRevokes(async (queuedRevoke) => {
        await revokeRefreshToken(queuedRevoke);
      });

      await Promise.all([refreshPendingProfileMutationsCount(), refreshPendingLogoutRevokesCount()]);

      if (profileResult.syncedCount > 0 || profileResult.failedCount > 0) {
        setAvatarPreviewUri(null);
        await invalidateProfileQueries(queryClient);
      }

      const syncMessages: string[] = [];

      if (profileResult.status === 'retry_later' && profileResult.retryCount > 0) {
        syncMessages.push(
          i18n.t('offline.partiallySynced', {
            synced: profileResult.syncedCount,
            pending: profileResult.retryCount,
          })
        );
      } else if (profileResult.status === 'failed' && profileResult.failedCount > 0) {
        syncMessages.push(i18n.t('offline.failed', { count: profileResult.failedCount }));
      } else if (profileResult.status === 'synced' && profileResult.syncedCount > 0) {
        syncMessages.push(i18n.t('offline.synced', { count: profileResult.syncedCount }));
      }

      if (logoutResult.status === 'retry_later' && logoutResult.retryCount > 0) {
        syncMessages.push(i18n.t('offline.pendingCount', { count: logoutResult.retryCount }));
      } else if (logoutResult.status === 'failed' && logoutResult.failedCount > 0) {
        syncMessages.push(i18n.t('auth.login.logoutRevokeFailed'));
      } else if (logoutResult.status === 'synced' && logoutResult.syncedCount > 0) {
        syncMessages.push(i18n.t('auth.login.logoutSynced'));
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
    refreshPendingLogoutRevokesCount,
    refreshPendingProfileMutationsCount,
  ]);

  useEffect(() => {
    if (isOffline) {
      hasAutoSyncedCurrentOnlineSessionRef.current = false;
      return;
    }

    if (
      hasAutoSyncedCurrentOnlineSessionRef.current ||
      isSyncingQueue ||
      (pendingProfileMutationsCount === 0 && pendingLogoutRevokesCount === 0)
    ) {
      return;
    }

    hasAutoSyncedCurrentOnlineSessionRef.current = true;
    void handleSyncQueues();
  }, [
    handleSyncQueues,
    isOffline,
    isSyncingQueue,
    pendingLogoutRevokesCount,
    pendingProfileMutationsCount,
  ]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      profileQuery.refetch(),
      refreshPendingProfileMutationsCount(),
      refreshPendingLogoutRevokesCount(),
    ]);
  }, [profileQuery, refreshPendingLogoutRevokesCount, refreshPendingProfileMutationsCount]);

  const handleSaveProfile = useCallback(async () => {
    const normalizedValues: ProfileFormValues = {
      firstName: profileForm.firstName.trim(),
      lastName: profileForm.lastName.trim(),
      email: profileForm.email.trim(),
    };

    const nextErrors = validateProfileForm(normalizedValues);
    setProfileErrors(nextErrors);

    if (nextErrors.firstName || nextErrors.lastName || nextErrors.email) {
      return;
    }

    setProfileDraft(normalizedValues);

    const isEmailChange =
      Boolean(profile?.email) &&
      normalizedValues.email.toLowerCase() !== (profile?.email ?? '').toLowerCase();

    if (isEmailChange) {
      // Changer d'email exige le mot de passe actuel : jamais mis en file hors ligne (le mot de
      // passe resterait stocké sur l'appareil).
      if (isOffline) {
        setSnackbarMessage(i18n.t('profile.emailChangeOffline'));
        return;
      }
      if (profile?.hasPassword === false) {
        setSnackbarMessage(i18n.t('profile.emailChangeNoPassword'));
        return;
      }
      setEmailChangePassword('');
      setEmailChangePasswordError(null);
      setPendingEmailChange(normalizedValues);
      return;
    }

    const actionInput: EnqueuePendingProfileMutationInput = {
      type: 'update_profile',
      payload: normalizedValues,
    };

    if (isOffline) {
      await enqueueProfileMutation(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingProfile(true);

    try {
      await updateProfile(normalizedValues);
      await invalidateProfileQueries(queryClient);
      setProfileDraft(null);
      setSnackbarMessage(i18n.t('profile.saved'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueProfileMutation(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      const uiError = mapErrorToUi(error);
      setProfileErrors({
        firstName: uiError.fieldErrors.firstName,
        lastName: uiError.fieldErrors.lastName,
        email: uiError.fieldErrors.email,
      });
      setSnackbarMessage(uiError.message);
    } finally {
      setIsSubmittingProfile(false);
    }
  }, [enqueueProfileMutation, isOffline, profile?.email, profile?.hasPassword, profileForm, queryClient]);

  const handleConfirmEmailChange = useCallback(async () => {
    if (!pendingEmailChange) {
      return;
    }
    if (!emailChangePassword) {
      setEmailChangePasswordError(i18n.t('profile.currentPasswordRequired'));
      return;
    }

    setIsSubmittingProfile(true);

    try {
      await updateProfile({ ...pendingEmailChange, currentPassword: emailChangePassword });
      await invalidateProfileQueries(queryClient);
      setProfileDraft(null);
      setPendingEmailChange(null);
      setEmailChangePassword('');
      setSnackbarMessage(i18n.t('profile.saved'));
    } catch (error) {
      const uiError = mapErrorToUi(error);
      if (uiError.fieldErrors.email) {
        setPendingEmailChange(null);
        setProfileErrors({ email: uiError.fieldErrors.email });
      }
      setEmailChangePasswordError(uiError.message);
    } finally {
      setIsSubmittingProfile(false);
    }
  }, [emailChangePassword, pendingEmailChange, queryClient]);

  const handleSaveTheme = useCallback(async (theme: ProfileTheme) => {
    setThemeDraft(theme);
    const actionInput: EnqueuePendingProfileMutationInput = {
      type: 'update_settings',
      payload: {
        theme,
      },
    };

    applyProfileThemeOptimistically(queryClient, theme);

    if (isOffline) {
      await enqueueProfileMutation(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingTheme(true);

    try {
      await updateSettings(actionInput.payload);
      await invalidateProfileQueries(queryClient);
      setSnackbarMessage(i18n.t('profile.themeSaved'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueProfileMutation(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateProfileQueries(queryClient);
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingTheme(false);
    }
  }, [enqueueProfileMutation, isOffline, queryClient]);

  const [selectedLanguage, setSelectedLanguage] = useState<AppLanguage>(getCurrentLanguage());

  const handleChangeLanguage = useCallback(
    async (language: AppLanguage) => {
      setSelectedLanguage(language);
      await changeAppLanguage(language);

      const actionInput: EnqueuePendingProfileMutationInput = {
        type: 'update_locale',
        payload: { locale: language },
      };

      if (isOffline) {
        await enqueueProfileMutation(actionInput, i18n.t('offline.savedOffline'));
        return;
      }

      try {
        await updateLocale({ locale: language });
        setSnackbarMessage(i18n.t('profile.languageSaved'));
      } catch (error) {
        if (shouldQueueAfterError(error)) {
          await enqueueProfileMutation(actionInput, i18n.t('offline.savedAfterNetworkError'));
          return;
        }

        setSnackbarMessage(mapErrorToUi(error).message);
      }
    },
    [enqueueProfileMutation, isOffline]
  );

  const handlePickAvatar = useCallback(async () => {
    if (isPickingAvatar || isBusy) {
      return;
    }

    setIsPickingAvatar(true);

    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permissionResult.granted) {
        setSnackbarMessage(i18n.t('stock.form.galleryPermission'));
        return;
      }

      const pickerResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        allowsEditing: true,
      });

      if (pickerResult.canceled || !pickerResult.assets[0]) {
        return;
      }

      const avatarSelection = toPendingAvatarSelection(pickerResult.assets[0]);
      setAvatarPreviewUri(avatarSelection.uri);

      const actionInput: EnqueuePendingProfileMutationInput = {
        type: 'upload_avatar',
        payload: avatarSelection,
      };

      if (isOffline) {
        await enqueueProfileMutation(actionInput, i18n.t('offline.savedOffline'));
        return;
      }

      setIsUploadingAvatar(true);

      try {
        const avatarBlob = await toAvatarFile(avatarSelection);
        await uploadAvatar({ file: avatarBlob });
        setAvatarPreviewUri(null);
        await invalidateProfileQueries(queryClient);
        setSnackbarMessage(i18n.t('profile.avatarSaved'));
      } catch (error) {
        if (shouldQueueAfterError(error)) {
          await enqueueProfileMutation(actionInput, i18n.t('offline.savedAfterNetworkError'));
          return;
        }

        setAvatarPreviewUri(null);
        setSnackbarMessage(mapErrorToUi(error).message);
      } finally {
        setIsUploadingAvatar(false);
      }
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsPickingAvatar(false);
    }
  }, [enqueueProfileMutation, isBusy, isOffline, isPickingAvatar, queryClient]);

  const handleDeleteAvatar = useCallback(async () => {
    const actionInput: EnqueuePendingProfileMutationInput = {
      type: 'delete_avatar',
    };

    setAvatarPreviewUri(null);

    if (isOffline) {
      await enqueueProfileMutation(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsDeletingAvatar(true);

    try {
      await deleteAvatar();
      await invalidateProfileQueries(queryClient);
      setSnackbarMessage(i18n.t('profile.avatarDeleted'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueProfileMutation(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsDeletingAvatar(false);
    }
  }, [enqueueProfileMutation, isOffline, queryClient]);

  const handleLogout = useCallback(async () => {
    if (isLoggingOut) {
      return;
    }

    setIsLoggingOut(true);

    try {
      // Le jeton push part avec la révocation (immédiate ou différée) : l'API le désenregistre,
      // l'appareil ne reçoit plus les notifications de ce compte.
      const pushToken = await getStoredPushToken();
      const revokeRequest = refreshToken ? { refreshToken, pushToken: pushToken ?? undefined } : null;

      if (isOffline && revokeRequest) {
        await enqueuePendingLogoutRevoke(revokeRequest);
      }

      if (!isOffline && revokeRequest) {
        try {
          await revokeRefreshToken(revokeRequest);
        } catch (error) {
          if (shouldQueueAfterError(error)) {
            await enqueuePendingLogoutRevoke(revokeRequest);
          }
        }
      }

      // Toutes les données du compte sur l'appareil (actions hors ligne en attente, préférences
      // push, cache) : elles ne doivent pas être rejouées ni affichées pour le compte suivant.
      await Promise.all([clearUserScopedData(), clearSession()]);
      queryClient.clear();
      router.replace(LOGIN_ROUTE);
    } finally {
      setIsLoggingOut(false);
    }
  }, [clearSession, isLoggingOut, isOffline, queryClient, refreshToken, router]);

  const handleDeleteAccount = useCallback(async () => {
    if (isDeletingAccount) {
      return;
    }

    if (isOffline) {
      setIsDeleteAccountDialogVisible(false);
      setSnackbarMessage(i18n.t('profile.deleteAccountOffline'));
      return;
    }

    const requiresPassword = profile?.hasPassword !== false;
    if (requiresPassword && !deleteAccountPassword) {
      setDeleteAccountPasswordError(i18n.t('profile.currentPasswordRequired'));
      return;
    }

    setIsDeletingAccount(true);

    try {
      await deleteAccount(requiresPassword ? { currentPassword: deleteAccountPassword } : {});
    } catch (error) {
      setIsDeletingAccount(false);
      // Mot de passe incorrect : la fenêtre reste ouverte pour une nouvelle saisie.
      setDeleteAccountPasswordError(mapErrorToUi(error).message);
      return;
    }

    // Le compte n'existe plus côté API : la session et les actions en attente sont caduques.
    await Promise.all([clearUserScopedData(), clearSession()]);
    queryClient.clear();
    setIsDeleteAccountDialogVisible(false);
    setIsDeletingAccount(false);
    setDeleteAccountPassword('');
    router.replace({ pathname: LOGIN_ROUTE, params: { notice: 'account-deleted' } } as Href);
  }, [
    clearSession,
    deleteAccountPassword,
    isDeletingAccount,
    isOffline,
    profile?.hasPassword,
    queryClient,
    router,
  ]);

  const displayName = useMemo(() => {
    const fullName = `${profileForm.firstName.trim()} ${profileForm.lastName.trim()}`.trim();
    return fullName || profile?.email || '';
  }, [profile?.email, profileForm.firstName, profileForm.lastName]);

  const displayEmail = useMemo(() => {
    return profileForm.email.trim() || profile?.email || '';
  }, [profile?.email, profileForm.email]);

  const displayAvatarUri =
    avatarPreviewUri ?? (profile?.avatarUrl ? resolveApiAssetUri(profile.avatarUrl) : null);
  const displayAvatarSource = useApiImageSource(displayAvatarUri);

  const isRefreshing = profileQuery.isFetching || isSyncingQueue;
  const disableProfileActions = isBusy || (profileQuery.isLoading && !profile);

  return (
    <ScreenShell title={t('profile.title')}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} />}>
        {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

        {hasPendingActions ? (
          <PendingSyncCard
            messages={[
              pendingProfileMutationsCount + pendingLogoutRevokesCount > 0 &&
                t('offline.pendingCount', { count: pendingProfileMutationsCount + pendingLogoutRevokesCount }),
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
          <Card.Content style={styles.identityCardContent}>
            <View style={styles.identityRow}>
              <View style={styles.avatarContainer}>
                {displayAvatarSource ? (
                  <Image source={displayAvatarSource} style={styles.avatarImage} />
                ) : (
                  <MaterialCommunityIcons name="account-outline" size={36} style={styles.avatarIcon} />
                )}
              </View>

              <View style={styles.identityTextBlock}>
                <Text variant="titleMedium" style={styles.identityName}>
                  {displayName}
                </Text>
                <MutedText>{displayEmail}</MutedText>
              </View>
            </View>

            {!profile && profileQuery.isLoading ? <MutedText>{t('common.loading')}</MutedText> : null}
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('profile.information')}</Text>

            <TextInput
              mode="outlined"
              label={t('auth.firstName')}
              value={profileForm.firstName}
              onChangeText={(value) => {
                setProfileDraft({
                  ...profileForm,
                  firstName: value,
                });
                setProfileErrors((currentErrors) => ({
                  ...currentErrors,
                  firstName: undefined,
                }));
              }}
              error={Boolean(profileErrors.firstName)}
              disabled={disableProfileActions}
            />
            <HelperText type="error" visible={Boolean(profileErrors.firstName)}>
              {profileErrors.firstName ? t(profileErrors.firstName) : null}
            </HelperText>

            <TextInput
              mode="outlined"
              label={t('auth.lastName')}
              value={profileForm.lastName}
              onChangeText={(value) => {
                setProfileDraft({
                  ...profileForm,
                  lastName: value,
                });
                setProfileErrors((currentErrors) => ({
                  ...currentErrors,
                  lastName: undefined,
                }));
              }}
              error={Boolean(profileErrors.lastName)}
              disabled={disableProfileActions}
            />
            <HelperText type="error" visible={Boolean(profileErrors.lastName)}>
              {profileErrors.lastName ? t(profileErrors.lastName) : null}
            </HelperText>

            <TextInput
              mode="outlined"
              label={t('auth.email')}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              value={profileForm.email}
              onChangeText={(value) => {
                setProfileDraft({
                  ...profileForm,
                  email: value,
                });
                setProfileErrors((currentErrors) => ({
                  ...currentErrors,
                  email: undefined,
                }));
              }}
              error={Boolean(profileErrors.email)}
              disabled={disableProfileActions}
            />
            <HelperText type="error" visible={Boolean(profileErrors.email)}>
              {profileErrors.email ? t(profileErrors.email) : null}
            </HelperText>

            <Button
              mode="contained"
              onPress={() => void handleSaveProfile()}
              loading={isSubmittingProfile}
              disabled={disableProfileActions}>
              {t('profile.saveProfile')}
            </Button>
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('profile.theme')}</Text>
            <View style={styles.optionsWrap}>
              {THEME_OPTIONS.map((theme) => {
                const isSelected = selectedTheme === theme;

                return (
                  <Chip
                    key={theme}
                    selected={isSelected}
                    mode={isSelected ? 'flat' : 'outlined'}
                    onPress={() => void handleSaveTheme(theme)}
                    disabled={isBusy || isSubmittingTheme}>
                    {t(`profile.themes.${theme}`)}
                  </Chip>
                );
              })}
            </View>
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('profile.language')}</Text>
            <View style={styles.optionsWrap}>
              {LANGUAGE_OPTIONS.map((language) => {
                const isSelected = selectedLanguage === language;

                return (
                  <Chip
                    key={language}
                    selected={isSelected}
                    mode={isSelected ? 'flat' : 'outlined'}
                    onPress={() => void handleChangeLanguage(language)}
                    disabled={isBusy}>
                    {t(`profile.languages.${language}`)}
                  </Chip>
                );
              })}
            </View>
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('profile.avatar')}</Text>
            <View style={styles.avatarActionsRow}>
              <Button
                mode="outlined"
                icon="image-outline"
                onPress={() => void handlePickAvatar()}
                loading={isPickingAvatar || isUploadingAvatar}
                disabled={isBusy}>
                {t('profile.chooseImage')}
              </Button>

              <Button
                mode="outlined"
                icon="delete-outline"
                onPress={() => void handleDeleteAvatar()}
                loading={isDeletingAvatar}
                disabled={isBusy || !displayAvatarUri}>
                {t('profile.deleteAvatar')}
              </Button>
            </View>
          </Card.Content>
        </Card>

        <Card mode="outlined">
          <Card.Content style={styles.sectionContent}>
            <Text variant="titleMedium">{t('profile.account')}</Text>
            <View style={styles.accountActions}>
              <Button mode="outlined" icon="bell-outline" onPress={() => router.push(NOTIFICATIONS_ROUTE)}>
                {t('profile.notificationSettings')}
              </Button>

              {profile?.hasPassword !== false ? (
                <Button
                  mode="outlined"
                  icon="lock-reset"
                  onPress={() => router.push(CHANGE_PASSWORD_ROUTE)}
                  disabled={isBusy}>
                  {t('profile.changePassword')}
                </Button>
              ) : null}

              <DangerButton
                mode="contained"
                icon="logout"
                onPress={() => void handleLogout()}
                loading={isLoggingOut}
                disabled={isBusy}>
                {t('profile.logout')}
              </DangerButton>

              <DangerButton
                mode="outlined"
                icon="account-remove-outline"
                onPress={() => {
                  setDeleteAccountPassword('');
                  setDeleteAccountPasswordError(null);
                  setIsDeleteAccountDialogVisible(true);
                }}
                disabled={isBusy}>
                {t('profile.deleteAccount')}
              </DangerButton>
            </View>
          </Card.Content>
        </Card>
      </ScrollView>

      <Portal>
        <Dialog
          visible={isDeleteAccountDialogVisible}
          onDismiss={() => {
            if (!isDeletingAccount) {
              setIsDeleteAccountDialogVisible(false);
            }
          }}>
          <Dialog.Title>{t('profile.deleteAccountTitle')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <Text>{t('profile.deleteAccountBody')}</Text>
            {profile?.hasPassword !== false ? (
              <>
                <TextInput
                  mode="outlined"
                  label={t('profile.currentPassword')}
                  secureTextEntry
                  autoCapitalize="none"
                  autoComplete="current-password"
                  value={deleteAccountPassword}
                  onChangeText={(value) => {
                    setDeleteAccountPassword(value);
                    setDeleteAccountPasswordError(null);
                  }}
                  error={Boolean(deleteAccountPasswordError)}
                  disabled={isDeletingAccount}
                />
                <HelperText type="error" visible={Boolean(deleteAccountPasswordError)}>
                  {deleteAccountPasswordError}
                </HelperText>
              </>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsDeleteAccountDialogVisible(false)} disabled={isDeletingAccount}>
              {t('common.cancel')}
            </Button>
            <DangerButton
              onPress={() => void handleDeleteAccount()}
              loading={isDeletingAccount}
              disabled={isDeletingAccount}>
              {t('profile.deleteAccountConfirm')}
            </DangerButton>
          </Dialog.Actions>
        </Dialog>

        <Dialog
          visible={Boolean(pendingEmailChange)}
          onDismiss={() => {
            if (!isSubmittingProfile) {
              setPendingEmailChange(null);
            }
          }}>
          <Dialog.Title>{t('profile.confirmEmailChangeTitle')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <Text>{t('profile.confirmEmailChangeBody')}</Text>
            <TextInput
              mode="outlined"
              label={t('profile.currentPassword')}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="current-password"
              value={emailChangePassword}
              onChangeText={(value) => {
                setEmailChangePassword(value);
                setEmailChangePasswordError(null);
              }}
              error={Boolean(emailChangePasswordError)}
              disabled={isSubmittingProfile}
            />
            <HelperText type="error" visible={Boolean(emailChangePasswordError)}>
              {emailChangePasswordError}
            </HelperText>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setPendingEmailChange(null)} disabled={isSubmittingProfile}>
              {t('common.cancel')}
            </Button>
            <Button
              onPress={() => void handleConfirmEmailChange()}
              loading={isSubmittingProfile}
              disabled={isSubmittingProfile}>
              {t('profile.confirm')}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>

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
  identityCardContent: {
    gap: spacing.sm + 2,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatarContainer: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarIcon: {
    color: colors.onPrimaryContainer,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  identityTextBlock: {
    flex: 1,
    gap: 2,
  },
  identityName: {
    fontWeight: '600',
  },
  sectionContent: {
    gap: spacing.sm + 2,
  },
  optionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  avatarActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  accountActions: {
    gap: spacing.sm,
  },
  dialogContent: {
    gap: spacing.sm,
  },
}));
