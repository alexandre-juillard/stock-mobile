import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FlatList, Pressable, View } from 'react-native';
import {
  Button,
  Dialog,
  FAB,
  HelperText,
  IconButton,
  List,
  Portal,
  Snackbar,
  Text,
  TextInput,
} from 'react-native-paper';

import { DangerButton } from '@/components/ui/danger-button';
import { MutedText } from '@/components/ui/muted-text';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { brandColors } from '@/constants/colors';
import { STOCK_ROUTE } from '@/constants/routes';
import { spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import {
  useCreateCategory,
  useDeleteCategory,
  useGetCategories,
  useUpdateCategory,
} from '@/services/api/generated/catégories/catégories';
import type { CategoryResponse } from '@/services/api/generated/model';
import { queryKeys } from '@/services/api/query-keys';
import { invalidateCategoryRelatedQueries } from '@/services/api/query-invalidations';
import {
  enqueuePendingCategoryAction,
  flushPendingCategoryActions,
  getPendingCategoryActionsCount,
  type EnqueuePendingCategoryActionInput,
} from '@/services/offline/categories-queue';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import { getReadableTextColor } from '@/utils/color-contrast';
import { mapErrorToUi } from '@/utils/error-mapper';
import { categoryFormSchema, type CategoryFormValues } from '@/utils/validation';

const DEFAULT_CATEGORY_COLOR = brandColors.green;

const CATEGORY_COLOR_PRESETS = [
  '#2D6A4F',
  '#52B788',
  '#4D908E',
  '#277DA1',
  '#5E60CE',
  '#9D4EDD',
  '#E5989B',
  '#E76F51',
  '#F4A261',
  '#E9C46A',
  '#8D6E63',
  '#9E9E9E',
] as const;

const DEFAULT_FORM_VALUES: CategoryFormValues = {
  name: '',
  color: DEFAULT_CATEGORY_COLOR,
};

interface CategoriesResponseShape {
  data: CategoryResponse[];
}

type CategoryDialogMode = 'create' | 'edit';

function normalizeHexColor(value: string): string {
  return value.trim().toUpperCase();
}

function updateCategoryInResponse<T extends CategoriesResponseShape>(
  response: T | undefined,
  categoryId: string,
  payload: { name: string; color: string }
): T | undefined {
  if (!response) {
    return response;
  }

  let hasUpdated = false;
  const nextData = response.data.map((category) => {
    if (category.id !== categoryId) {
      return category;
    }

    hasUpdated = true;
    return {
      ...category,
      name: payload.name,
      color: payload.color,
    };
  });

  if (!hasUpdated) {
    return response;
  }

  return {
    ...response,
    data: nextData,
  };
}

function removeCategoryFromResponse<T extends CategoriesResponseShape>(
  response: T | undefined,
  categoryId: string
): T | undefined {
  if (!response) {
    return response;
  }

  const nextData = response.data.filter((category) => category.id !== categoryId);
  if (nextData.length === response.data.length) {
    return response;
  }

  return {
    ...response,
    data: nextData,
  };
}

function applyOptimisticCategoryUpdate(
  queryClient: QueryClient,
  categoryId: string,
  payload: { name: string; color: string }
): void {
  queryClient.setQueriesData<CategoriesResponseShape>(
    { queryKey: queryKeys.categories.list },
    (current) => updateCategoryInResponse(current, categoryId, payload)
  );
}

function applyOptimisticCategoryDelete(queryClient: QueryClient, categoryId: string): void {
  queryClient.setQueriesData<CategoriesResponseShape>(
    { queryKey: queryKeys.categories.list },
    (current) => removeCategoryFromResponse(current, categoryId)
  );
}

export default function CategoriesScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const [dialogMode, setDialogMode] = useState<CategoryDialogMode | null>(null);
  const [editingCategory, setEditingCategory] = useState<CategoryResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CategoryResponse | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  const categoriesQuery = useGetCategories();
  const createCategoryMutation = useCreateCategory();
  const updateCategoryMutation = useUpdateCategory();
  const deleteCategoryMutation = useDeleteCategory();

  const {
    data: pendingActionsCount = 0,
    refetch: refreshPendingActionsCount,
  } = useQuery({
    queryKey: ['offline-categories-actions-count'],
    queryFn: getPendingCategoryActionsCount,
  });

  const { control, handleSubmit, formState, reset, setValue, clearErrors } =
    useForm<CategoryFormValues>({
      resolver: zodResolver(categoryFormSchema),
      defaultValues: DEFAULT_FORM_VALUES,
    });

  const selectedColor = useWatch({ control, name: 'color' }) ?? DEFAULT_CATEGORY_COLOR;

  const isMutationPending =
    createCategoryMutation.isPending ||
    updateCategoryMutation.isPending ||
    deleteCategoryMutation.isPending;

  const isSubmitting = isMutationPending || isSyncingQueue;

  const categories = useMemo(() => {
    return [...(categoriesQuery.data?.data ?? [])].sort((first, second) => {
      if (first.isDefault !== second.isDefault) {
        return first.isDefault ? -1 : 1;
      }
      return (first.name ?? '').localeCompare(second.name ?? '', undefined, { sensitivity: 'base' });
    });
  }, [categoriesQuery.data]);

  const closeFormDialog = useCallback(() => {
    setDialogMode(null);
    setEditingCategory(null);
  }, []);

  const openCreateDialog = useCallback(() => {
    reset(DEFAULT_FORM_VALUES);
    setEditingCategory(null);
    setDialogMode('create');
  }, [reset]);

  const openEditDialog = useCallback(
    (category: CategoryResponse) => {
      if (!category.id) {
        return;
      }

      reset({
        name: category.name ?? '',
        color: normalizeHexColor(category.color ?? DEFAULT_CATEGORY_COLOR),
      });
      setEditingCategory(category);
      setDialogMode('edit');
    },
    [reset]
  );

  const handleRefresh = useCallback(async () => {
    await categoriesQuery.refetch();
    await refreshPendingActionsCount();
  }, [categoriesQuery, refreshPendingActionsCount]);

  const syncPendingActions = useCallback(async () => {
    if (isOffline || isSyncingQueue) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const result = await flushPendingCategoryActions({
        create: async (payload) => {
          await createCategoryMutation.mutateAsync({
            data: {
              name: payload.name,
              color: payload.color,
            },
          });
        },
        update: async (categoryId, payload) => {
          await updateCategoryMutation.mutateAsync({
            id: categoryId,
            data: {
              name: payload.name,
              color: payload.color,
            },
          });
        },
        delete: async (categoryId) => {
          await deleteCategoryMutation.mutateAsync({ id: categoryId });
        },
      });

      if (result.syncedCount > 0) {
        await invalidateCategoryRelatedQueries(queryClient);
      }

      await refreshPendingActionsCount();

      if (result.status === 'synced' && result.syncedCount > 0) {
        setSnackbarMessage(t('offline.synced', { count: result.syncedCount }));
      }

      if (result.status === 'retry_later' && result.retryCount > 0) {
        setSnackbarMessage(
          t('offline.partiallySynced', { synced: result.syncedCount, pending: result.retryCount })
        );
      }

      if (result.status === 'failed' && result.failedCount > 0) {
        setSnackbarMessage(t('offline.failed', { count: result.failedCount }));
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [
    createCategoryMutation,
    deleteCategoryMutation,
    isOffline,
    isSyncingQueue,
    queryClient,
    refreshPendingActionsCount,
    t,
    updateCategoryMutation,
  ]);

  const submitCategoryForm = handleSubmit(async (values) => {
    const payload = {
      name: values.name.trim(),
      color: normalizeHexColor(values.color),
    };

    if (dialogMode === 'create') {
      const actionInput: EnqueuePendingCategoryActionInput = {
        type: 'create',
        payload,
      };

      if (isOffline) {
        await enqueuePendingCategoryAction(actionInput);
        await refreshPendingActionsCount();
        closeFormDialog();
        setSnackbarMessage(t('offline.savedOffline'));
        return;
      }

      try {
        await createCategoryMutation.mutateAsync({ data: payload });
        await invalidateCategoryRelatedQueries(queryClient);
        closeFormDialog();
        setSnackbarMessage(t('categories.created'));
      } catch (error) {
        if (shouldQueueAfterError(error)) {
          await enqueuePendingCategoryAction(actionInput);
          await refreshPendingActionsCount();
          closeFormDialog();
          setSnackbarMessage(t('offline.savedAfterNetworkError'));
          return;
        }

        setSnackbarMessage(mapErrorToUi(error).message);
      }

      return;
    }

    const categoryId = editingCategory?.id;
    if (!categoryId) {
      setSnackbarMessage(t('errors.unexpected'));
      return;
    }

    const actionInput: EnqueuePendingCategoryActionInput = {
      type: 'update',
      categoryId,
      payload,
    };

    if (isOffline) {
      applyOptimisticCategoryUpdate(queryClient, categoryId, payload);
      await enqueuePendingCategoryAction(actionInput);
      await refreshPendingActionsCount();
      closeFormDialog();
      setSnackbarMessage(t('offline.savedOffline'));
      return;
    }

    try {
      await updateCategoryMutation.mutateAsync({
        id: categoryId,
        data: payload,
      });
      await invalidateCategoryRelatedQueries(queryClient);
      closeFormDialog();
      setSnackbarMessage(t('categories.updated'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        applyOptimisticCategoryUpdate(queryClient, categoryId, payload);
        await enqueuePendingCategoryAction(actionInput);
        await refreshPendingActionsCount();
        closeFormDialog();
        setSnackbarMessage(t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateCategoryRelatedQueries(queryClient);
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  const handleDeleteCategory = useCallback(async () => {
    const categoryId = deleteTarget?.id;
    if (!categoryId) {
      setDeleteTarget(null);
      return;
    }

    const actionInput: EnqueuePendingCategoryActionInput = {
      type: 'delete',
      categoryId,
    };

    if (isOffline) {
      applyOptimisticCategoryDelete(queryClient, categoryId);
      await enqueuePendingCategoryAction(actionInput);
      await refreshPendingActionsCount();
      setDeleteTarget(null);
      setSnackbarMessage(t('offline.savedOffline'));
      return;
    }

    try {
      await deleteCategoryMutation.mutateAsync({ id: categoryId });
      await invalidateCategoryRelatedQueries(queryClient);
      setDeleteTarget(null);
      setSnackbarMessage(t('categories.deleted'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        applyOptimisticCategoryDelete(queryClient, categoryId);
        await enqueuePendingCategoryAction(actionInput);
        await refreshPendingActionsCount();
        setDeleteTarget(null);
        setSnackbarMessage(t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateCategoryRelatedQueries(queryClient);
      setDeleteTarget(null);
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [
    deleteCategoryMutation,
    deleteTarget,
    isOffline,
    queryClient,
    refreshPendingActionsCount,
    t,
  ]);

  const renderCategoryItem = useCallback(
    ({ item }: { item: CategoryResponse }) => {
      if (!item.id) {
        return null;
      }

      return (
        <List.Item
          title={item.name ?? ''}
          description={item.isDefault ? t('categories.defaultDescription') : undefined}
          style={styles.categoryRow}
          left={() => (
            <View style={styles.colorDotWrapper}>
              <View style={[styles.colorDot, { backgroundColor: item.color ?? DEFAULT_CATEGORY_COLOR }]} />
            </View>
          )}
          right={() => (
            <View style={styles.categoryActionsRow}>
              <IconButton
                icon="pencil-outline"
                accessibilityLabel={t('common.edit')}
                onPress={() => openEditDialog(item)}
                disabled={isSubmitting}
              />
              {!item.isDefault ? (
                <IconButton
                  icon="delete-outline"
                  accessibilityLabel={t('common.delete')}
                  onPress={() => setDeleteTarget(item)}
                  disabled={isSubmitting}
                />
              ) : null}
            </View>
          )}
        />
      );
    },
    [isSubmitting, openEditDialog, styles, t]
  );

  return (
    <ScreenShell
      title={t('categories.title')}>
      <Button
        mode="text"
        icon="arrow-left"
        onPress={() => router.dismissTo(STOCK_ROUTE)}
        disabled={isSubmitting}
        style={styles.backButton}>
        {t('stock.backToStock')}
      </Button>

      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingActionsCount > 0 ? (
        <PendingSyncCard
          messages={[t('offline.pendingCount', { count: pendingActionsCount })]}
          canSync={!isOffline}
          onSync={() => void syncPendingActions()}
          isSyncing={isSyncingQueue}
          disabled={isSubmitting}
        />
      ) : null}

      {categoriesQuery.isLoading ? (
        <StateMessage message={t('common.loading')} />
      ) : categoriesQuery.isError ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={mapErrorToUi(categoriesQuery.error).message}>
          <Button mode="outlined" onPress={() => void handleRefresh()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : categories.length === 0 ? (
        <StateMessage icon="shape-outline" message={t('categories.empty')}>
          <Button mode="contained" onPress={openCreateDialog} disabled={isSubmitting}>
            {t('categories.create')}
          </Button>
        </StateMessage>
      ) : (
        <FlatList
          data={categories}
          keyExtractor={(item, index) => item.id ?? `${item.name ?? 'category'}-${index}`}
          renderItem={renderCategoryItem}
          style={styles.list}
          contentContainerStyle={styles.listContent}
        />
      )}

      <Portal>
        <Dialog visible={dialogMode !== null} onDismiss={closeFormDialog}>
          <Dialog.Title>{dialogMode === 'edit' ? t('categories.edit') : t('categories.create')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <Controller
              control={control}
              name="name"
              render={({ field: { value, onBlur, onChange } }) => (
                <TextInput
                  mode="outlined"
                  label={t('categories.name')}
                  value={value}
                  onBlur={onBlur}
                  onChangeText={onChange}
                  error={Boolean(formState.errors.name)}
                />
              )}
            />
            <HelperText type="error" visible={Boolean(formState.errors.name)}>
              {formState.errors.name?.message ? t(formState.errors.name.message) : null}
            </HelperText>

            <Text variant="labelLarge">{t('categories.color')}</Text>
            <View style={styles.colorSwatchesRow}>
              {CATEGORY_COLOR_PRESETS.map((colorValue) => {
                const isSelected = normalizeHexColor(selectedColor) === colorValue;

                return (
                  <Pressable
                    key={colorValue}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => {
                      setValue('color', colorValue, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                      clearErrors('color');
                    }}
                    style={[
                      styles.colorSwatch,
                      { backgroundColor: colorValue },
                      isSelected ? styles.colorSwatchSelected : null,
                    ]}>
                    {isSelected ? (
                      <Text style={[styles.colorSwatchCheck, { color: getReadableTextColor(colorValue) }]}>✓</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            <HelperText type="error" visible={Boolean(formState.errors.color)}>
              {formState.errors.color?.message ? t(formState.errors.color.message) : null}
            </HelperText>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={closeFormDialog} disabled={isSubmitting}>
              {t('common.cancel')}
            </Button>
            <Button onPress={() => void submitCategoryForm()} loading={isSubmitting} disabled={isSubmitting}>
              {t('common.save')}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={Boolean(deleteTarget)} onDismiss={() => setDeleteTarget(null)}>
          <Dialog.Title>{t('categories.deleteTitle', { name: deleteTarget?.name ?? '' })}</Dialog.Title>
          <Dialog.Content>
            <Text>{t('categories.deleteBody')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDeleteTarget(null)} disabled={isSubmitting}>
              Annuler
            </Button>
            <DangerButton
              onPress={() => void handleDeleteCategory()}
              loading={deleteCategoryMutation.isPending}
              disabled={isSubmitting}>
              Supprimer
            </DangerButton>
          </Dialog.Actions>
        </Dialog>
      </Portal>

      <FAB icon="plus" style={styles.fab} label={t('categories.create')} onPress={openCreateDialog} />

      <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4500}>
        {snackbarMessage}
      </Snackbar>
    </ScreenShell>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  list: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 96,
  },
  backButton: {
    alignSelf: 'flex-start',
  },
  categoryRow: {
    paddingVertical: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  colorDotWrapper: {
    justifyContent: 'center',
    paddingLeft: spacing.sm,
  },
  // La bordure garde la pastille visible quelle que soit la couleur choisie.
  colorDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.outline,
  },
  categoryActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dialogContent: {
    gap: spacing.sm,
  },
  colorSwatchesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm + 2,
  },
  colorSwatch: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.outline,
  },
  colorSwatchSelected: {
    borderWidth: 3,
    borderColor: colors.onSurface,
  },
  colorSwatchCheck: {
    fontSize: 18,
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
  },
}));
