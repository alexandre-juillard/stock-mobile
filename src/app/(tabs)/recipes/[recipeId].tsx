import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { Button, Card, Dialog, Portal, Snackbar, Text } from 'react-native-paper';

import { DangerButton } from '@/components/ui/danger-button';
import { MutedText } from '@/components/ui/muted-text';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import type { StatusTone } from '@/constants/colors';
import { buildRecipeFormRoute, RECIPES_ROUTE } from '@/constants/routes';
import { radius, spacing } from '@/constants/theme';
import { makeStyles, useAppTheme } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { useAddShoppingListItem } from '@/services/api/generated/liste-de-courses/liste-de-courses';
import type { RecipeIngredientResponse, StockItemResponse } from '@/services/api/generated/model';
import {
  consumeRecipe,
  deleteRecipe,
  useConsumeRecipe,
  useDeleteRecipe,
  useGetRecipe,
} from '@/services/api/generated/recettes/recettes';
import { useListStockItems } from '@/services/api/generated/stock/stock';
import { ApiClientError } from '@/services/api/http-client';
import { queryKeys } from '@/services/api/query-keys';
import { invalidateRecipeRelatedQueries } from '@/services/api/query-invalidations';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  clearRecipeReplayConflicts,
  enqueuePendingRecipeAction,
  extractRecipeConsumeConflictFromError,
  flushPendingRecipeActions,
  getPendingRecipeActionsCount,
  listRecipeReplayConflicts,
  type EnqueuePendingRecipeActionInput,
  type RecipeConsumeConflict,
} from '@/services/offline/recipe-actions-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { formatNumber, normalizeQuantity } from '@/utils/format';
import { getFirstRouteParam } from '@/utils/route-params';

type IngredientAvailabilityStatus = 'available' | 'missing' | 'insufficient' | 'unit_mismatch';

interface IngredientAvailability {
  productId: string | null;
  productName: string;
  requiredQuantity: number;
  requiredUnitLabel: string;
  status: IngredientAvailabilityStatus;
  availableQuantity: number;
  availableUnitLabel: string;
}

interface MissingProductCandidate {
  productId: string;
  name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractConsumeResultCount(payload: unknown): number {
  if (!isRecord(payload)) {
    return 0;
  }

  const rawResults = payload.results;
  return Array.isArray(rawResults) ? rawResults.length : 0;
}

function evaluateIngredientAvailability(
  ingredient: RecipeIngredientResponse,
  stockByProductId: Map<string, StockItemResponse>
): IngredientAvailability {
  const productId = ingredient.product?.id ?? null;
  const productName = ingredient.product?.name ?? '';
  const requiredQuantity = normalizeQuantity(ingredient.quantity);
  const requiredUnitLabel = ingredient.unit?.label ?? ingredient.unit?.code ?? '';

  const defaultItem: IngredientAvailability = {
    productId,
    productName,
    requiredQuantity,
    requiredUnitLabel,
    status: 'missing',
    availableQuantity: 0,
    availableUnitLabel: requiredUnitLabel,
  };

  if (!productId) {
    return defaultItem;
  }

  const stockItem = stockByProductId.get(productId);
  if (!stockItem) {
    return defaultItem;
  }

  const availableQuantity = normalizeQuantity(stockItem.quantity);
  const availableUnitLabel =
    stockItem.product?.baseUnit?.label ?? stockItem.product?.baseUnit?.code ?? requiredUnitLabel;

  const ingredientUnitId = ingredient.unit?.id;
  const stockUnitId = stockItem.product?.baseUnit?.id;

  if (ingredientUnitId && stockUnitId && ingredientUnitId !== stockUnitId) {
    return {
      ...defaultItem,
      status: 'unit_mismatch',
      availableQuantity,
      availableUnitLabel,
    };
  }

  if (availableQuantity >= requiredQuantity && requiredQuantity > 0) {
    return {
      ...defaultItem,
      status: 'available',
      availableQuantity,
      availableUnitLabel,
    };
  }

  return {
    ...defaultItem,
    status: 'insufficient',
    availableQuantity,
    availableUnitLabel,
  };
}

function buildMissingProductsFromConflict(conflict: RecipeConsumeConflict): MissingProductCandidate[] {
  const byProductId = new Map<string, MissingProductCandidate>();

  for (const missingItem of conflict.missing) {
    byProductId.set(missingItem.productId, {
      productId: missingItem.productId,
      name: missingItem.name,
    });
  }

  for (const insufficientItem of conflict.insufficient) {
    byProductId.set(insufficientItem.productId, {
      productId: insufficientItem.productId,
      name: insufficientItem.name,
    });
  }

  return [...byProductId.values()];
}

function buildMissingProductsFromIngredients(
  ingredients: IngredientAvailability[]
): MissingProductCandidate[] {
  const byProductId = new Map<string, MissingProductCandidate>();

  for (const ingredient of ingredients) {
    if (ingredient.status === 'available' || !ingredient.productId) {
      continue;
    }

    byProductId.set(ingredient.productId, {
      productId: ingredient.productId,
      name: ingredient.productName,
    });
  }

  return [...byProductId.values()];
}

const INGREDIENT_STATUS_VISUALS: Record<
  IngredientAvailabilityStatus,
  { icon: keyof typeof MaterialCommunityIcons.glyphMap; tone: StatusTone }
> = {
  available: { icon: 'check-circle-outline', tone: 'success' },
  missing: { icon: 'close-circle-outline', tone: 'danger' },
  insufficient: { icon: 'alert-outline', tone: 'warning' },
  unit_mismatch: { icon: 'swap-horizontal', tone: 'caution' },
};

export default function RecipeDetailScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const { status: statusColors } = useAppTheme();
  const styles = useStyles();

  const { recipeId: recipeIdParam } = useLocalSearchParams<{ recipeId?: string | string[] }>();
  const recipeId = useMemo(() => getFirstRouteParam(recipeIdParam), [recipeIdParam]);

  const [consumeConflict, setConsumeConflict] = useState<RecipeConsumeConflict | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isDeleteDialogVisible, setIsDeleteDialogVisible] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [isAddingMissingToShoppingList, setIsAddingMissingToShoppingList] = useState(false);

  const recipeQuery = useGetRecipe(recipeId ?? '', {
    query: {
      enabled: Boolean(recipeId),
    },
  });
  const stockItemsQuery = useListStockItems();

  const consumeRecipeMutation = useConsumeRecipe();
  const deleteRecipeMutation = useDeleteRecipe();
  const addShoppingListItemMutation = useAddShoppingListItem();

  const {
    data: pendingActionsCount = 0,
    refetch: refreshPendingActionsCount,
  } = useQuery({
    queryKey: ['offline-recipe-actions-count', recipeId ?? 'unknown'],
    queryFn: () => getPendingRecipeActionsCount(recipeId ?? undefined),
    enabled: Boolean(recipeId),
  });

  const {
    data: replayConflicts = [],
    refetch: refreshReplayConflicts,
  } = useQuery({
    queryKey: ['offline-recipe-replay-conflicts', recipeId ?? 'unknown'],
    queryFn: () => listRecipeReplayConflicts(recipeId ?? undefined),
    enabled: Boolean(recipeId),
  });

  const stockByProductId = useMemo(() => {
    const stockMap = new Map<string, StockItemResponse>();

    for (const stockItem of stockItemsQuery.data?.data ?? []) {
      const productId = stockItem.product?.id;
      if (!productId) {
        continue;
      }

      stockMap.set(productId, stockItem);
    }

    return stockMap;
  }, [stockItemsQuery.data]);

  const ingredientAvailabilities = useMemo(() => {
    return (recipeQuery.data?.data.ingredients ?? []).map((ingredient) =>
      evaluateIngredientAvailability(ingredient, stockByProductId)
    );
  }, [recipeQuery.data, stockByProductId]);

  const activeConflict = useMemo(() => {
    if (consumeConflict) {
      return consumeConflict;
    }

    return replayConflicts[0]?.conflict ?? null;
  }, [consumeConflict, replayConflicts]);

  const missingProductsForShoppingList = useMemo(() => {
    if (activeConflict) {
      return buildMissingProductsFromConflict(activeConflict);
    }

    return buildMissingProductsFromIngredients(ingredientAvailabilities);
  }, [activeConflict, ingredientAvailabilities]);

  const availableIngredientsCount = useMemo(() => {
    return ingredientAvailabilities.filter((ingredient) => ingredient.status === 'available').length;
  }, [ingredientAvailabilities]);

  const isSubmitting =
    isSyncingQueue ||
    isAddingMissingToShoppingList ||
    consumeRecipeMutation.isPending ||
    deleteRecipeMutation.isPending ||
    addShoppingListItemMutation.isPending;

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      recipeQuery.refetch(),
      stockItemsQuery.refetch(),
      refreshPendingActionsCount(),
      refreshReplayConflicts(),
    ]);
  }, [recipeQuery, refreshPendingActionsCount, refreshReplayConflicts, stockItemsQuery]);

  const handleSyncPendingActions = useCallback(async () => {
    if (!recipeId || isOffline || isSyncingQueue) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const result = await flushPendingRecipeActions({
        consume: async (queuedRecipeId, force) => {
          await consumeRecipe(queuedRecipeId, force ? { force: true } : undefined);
        },
        delete: async (queuedRecipeId) => {
          await deleteRecipe(queuedRecipeId);
        },
      });

      if (result.syncedCount > 0) {
        await invalidateRecipeRelatedQueries(queryClient, recipeId);
      }

      await Promise.all([refreshPendingActionsCount(), refreshReplayConflicts()]);

      if (result.status === 'business_conflict' || result.conflictCount > 0) {
        setSnackbarMessage(t('recipes.detail.syncConflicts', { count: result.conflictCount }));
        return;
      }

      if (result.status === 'retry_later' && result.retryCount > 0) {
        setSnackbarMessage(
          t('offline.partiallySynced', { synced: result.syncedCount, pending: result.retryCount })
        );
        return;
      }

      if (result.status === 'failed' && result.failedCount > 0) {
        setSnackbarMessage(t('offline.failed', { count: result.failedCount }));
        return;
      }

      if (result.status === 'synced' && result.syncedCount > 0) {
        setSnackbarMessage(t('offline.synced', { count: result.syncedCount }));
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [
    isOffline,
    isSyncingQueue,
    queryClient,
    recipeId,
    refreshPendingActionsCount,
    refreshReplayConflicts,
    t,
  ]);

  const handleConsume = useCallback(
    async (force: boolean) => {
      if (!recipeId) {
        return;
      }

      const pendingAction: EnqueuePendingRecipeActionInput = {
        type: 'consume',
        recipeId,
        force,
      };

      if (isOffline) {
        await enqueuePendingRecipeAction(pendingAction);
        await refreshPendingActionsCount();
        setSnackbarMessage(t('offline.savedOffline'));
        return;
      }

      try {
        const response = await consumeRecipeMutation.mutateAsync({
          id: recipeId,
          params: force ? { force: true } : undefined,
        });

        const consumeResultCount = extractConsumeResultCount(response.data);

        setConsumeConflict(null);
        await clearRecipeReplayConflicts(recipeId);
        await refreshReplayConflicts();
        await invalidateRecipeRelatedQueries(queryClient, recipeId);

        setSnackbarMessage(
          consumeResultCount > 0
            ? t('recipes.detail.consumedCount', { count: consumeResultCount })
            : t('recipes.detail.consumed')
        );
      } catch (error) {
        const conflict = extractRecipeConsumeConflictFromError(error);
        if (conflict) {
          setConsumeConflict(conflict);
          setSnackbarMessage(t('recipes.detail.conflictDetected'));
          return;
        }

        if (shouldQueueAfterError(error)) {
          await enqueuePendingRecipeAction(pendingAction);
          await refreshPendingActionsCount();
          setSnackbarMessage(t('offline.savedAfterNetworkError'));
          return;
        }

        setSnackbarMessage(mapErrorToUi(error).message);
      }
    },
    [
      consumeRecipeMutation,
      isOffline,
      queryClient,
      recipeId,
      refreshPendingActionsCount,
      refreshReplayConflicts,
      t,
    ]
  );

  const handleDeleteRecipe = useCallback(async () => {
    if (!recipeId) {
      return;
    }

    setIsDeleteDialogVisible(false);

    const pendingAction: EnqueuePendingRecipeActionInput = {
      type: 'delete',
      recipeId,
    };

    if (isOffline) {
      await enqueuePendingRecipeAction(pendingAction);
      await refreshPendingActionsCount();
      router.dismissTo(RECIPES_ROUTE);
      return;
    }

    try {
      await deleteRecipeMutation.mutateAsync({ id: recipeId });
      await invalidateRecipeRelatedQueries(queryClient, recipeId);
      router.dismissTo(RECIPES_ROUTE);
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueuePendingRecipeAction(pendingAction);
        await refreshPendingActionsCount();
        router.dismissTo(RECIPES_ROUTE);
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [deleteRecipeMutation, isOffline, queryClient, recipeId, refreshPendingActionsCount, router]);

  const handleAddMissingToShoppingList = useCallback(async () => {
    if (missingProductsForShoppingList.length === 0) {
      setSnackbarMessage(t('recipes.detail.noMissing'));
      return;
    }

    if (isOffline) {
      setSnackbarMessage(t('recipes.detail.addMissingOffline'));
      return;
    }

    setIsAddingMissingToShoppingList(true);

    try {
      let addedCount = 0;
      let alreadyExistsCount = 0;
      let failedCount = 0;

      for (const missingProduct of missingProductsForShoppingList) {
        try {
          await addShoppingListItemMutation.mutateAsync({
            data: { productId: missingProduct.productId },
          });
          addedCount += 1;
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 409) {
            alreadyExistsCount += 1;
            continue;
          }

          failedCount += 1;
        }
      }

      await queryClient.invalidateQueries({ queryKey: queryKeys.shoppingList.list });

      setSnackbarMessage(
        t('recipes.detail.addMissingResult', {
          added: addedCount,
          existing: alreadyExistsCount,
          failed: failedCount,
        })
      );
    } finally {
      setIsAddingMissingToShoppingList(false);
    }
  }, [addShoppingListItemMutation, isOffline, missingProductsForShoppingList, queryClient, t]);

  const handleEditRecipe = useCallback(() => {
    if (!recipeId) {
      return;
    }

    router.push(buildRecipeFormRoute(recipeId));
  }, [recipeId, router]);

  const handleDismissConflict = useCallback(async () => {
    setConsumeConflict(null);

    if (!recipeId) {
      return;
    }

    await clearRecipeReplayConflicts(recipeId);
    await refreshReplayConflicts();
  }, [recipeId, refreshReplayConflicts]);

  if (!recipeId) {
    return (
      <ScreenShell title={t('recipes.detail.title')}>
        <StateMessage tone="error" icon="alert-circle-outline" message={t('recipes.detail.notFound')}>
          <Button mode="outlined" onPress={() => router.dismissTo(RECIPES_ROUTE)}>
            {t('recipes.backToRecipes')}
          </Button>
        </StateMessage>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell title={t('recipes.detail.title')}>
      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingActionsCount > 0 ? (
        <PendingSyncCard
          messages={[t('offline.pendingCount', { count: pendingActionsCount })]}
          canSync={!isOffline}
          onSync={() => void handleSyncPendingActions()}
          isSyncing={isSyncingQueue}
          disabled={isSubmitting}
        />
      ) : null}

      {recipeQuery.isLoading || stockItemsQuery.isLoading ? (
        <StateMessage message={t('common.loading')} />
      ) : recipeQuery.isError || stockItemsQuery.isError ? (
        <StateMessage
          tone="error"
          icon="alert-circle-outline"
          message={mapErrorToUi(recipeQuery.error ?? stockItemsQuery.error).message}>
          <Button mode="outlined" onPress={() => void handleRefresh()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : !recipeQuery.data?.data ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={t('recipes.detail.notFound')}>
          <Button mode="outlined" onPress={() => router.dismissTo(RECIPES_ROUTE)}>
            {t('recipes.backToRecipes')}
          </Button>
        </StateMessage>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Card style={styles.headerCard}>
            <Card.Content style={styles.headerCardContent}>
              <Text variant="titleLarge">{recipeQuery.data.data.name ?? ''}</Text>
              <MutedText>
                {t('recipes.detail.availability', {
                  available: availableIngredientsCount,
                  count: ingredientAvailabilities.length,
                })}
              </MutedText>
            </Card.Content>
          </Card>

          {activeConflict ? (
            <Card mode="outlined" style={styles.conflictCard}>
              <Card.Content style={styles.conflictCardContent}>
                <Text variant="titleMedium" style={styles.conflictTitle}>
                  {t('recipes.detail.conflictTitle')}
                </Text>
                <Text>{t('recipes.detail.conflictBody')}</Text>

                {activeConflict.missing.length > 0 ? (
                  <View style={styles.conflictListBlock}>
                    <Text variant="labelLarge">{t('recipes.ingredientStatus.missing')}</Text>
                    {activeConflict.missing.map((missingItem) => (
                      <Text key={`missing-${missingItem.productId}`}>
                        - {missingItem.name}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {activeConflict.insufficient.length > 0 ? (
                  <View style={styles.conflictListBlock}>
                    <Text variant="labelLarge">{t('recipes.ingredientStatus.insufficient')}</Text>
                    {activeConflict.insufficient.map((insufficientItem) => (
                      <Text key={`insufficient-${insufficientItem.productId}`}>
                        -{' '}
                        {t('recipes.detail.insufficientLine', {
                          name: insufficientItem.name,
                          available: formatNumber(insufficientItem.available),
                          required: formatNumber(insufficientItem.required),
                        })}
                      </Text>
                    ))}
                  </View>
                ) : null}

                <View style={styles.conflictActionsRow}>
                  <Button
                    mode="outlined"
                    icon="cart-plus"
                    onPress={() => void handleAddMissingToShoppingList()}
                    loading={isAddingMissingToShoppingList}
                    disabled={isSubmitting}>
                    {t('stock.detail.addToShoppingList')}
                  </Button>
                  <Button
                    mode="contained"
                    icon="alert"
                    onPress={() => void handleConsume(true)}
                    disabled={isSubmitting}>
                    {t('recipes.detail.forceConsume')}
                  </Button>
                </View>

                <Button mode="text" onPress={() => void handleDismissConflict()} disabled={isSubmitting}>
                  {t('recipes.detail.dismissConflict')}
                </Button>
              </Card.Content>
            </Card>
          ) : null}

          <Card mode="outlined" style={styles.ingredientsCard}>
            <Card.Content style={styles.ingredientsCardContent}>
              <Text variant="titleMedium">{t('recipes.ingredients')}</Text>

              {ingredientAvailabilities.length === 0 ? (
                <MutedText>{t('recipes.detail.noIngredients')}</MutedText>
              ) : (
                ingredientAvailabilities.map((ingredientItem, index) => {
                  const statusVisual = INGREDIENT_STATUS_VISUALS[ingredientItem.status];
                  const statusColor = statusColors[statusVisual.tone].content;

                  return (
                    <View key={`${ingredientItem.productId ?? 'unknown'}-${index}`} style={styles.ingredientRow}>
                      <MaterialCommunityIcons
                        name={statusVisual.icon}
                        size={20}
                        style={[styles.ingredientIcon, { color: statusColor }]}
                      />
                      <View style={styles.ingredientTextBlock}>
                        <Text variant="titleMedium">{ingredientItem.productName}</Text>
                        <MutedText>
                          {t('recipes.detail.required', {
                            quantity: formatNumber(ingredientItem.requiredQuantity),
                            unit: ingredientItem.requiredUnitLabel,
                          })}
                        </MutedText>
                        <MutedText>
                          {t('recipes.detail.available', {
                            quantity: formatNumber(ingredientItem.availableQuantity),
                            unit: ingredientItem.availableUnitLabel,
                          })}
                        </MutedText>
                        <Text style={[styles.ingredientStatusText, { color: statusColor }]}>
                          {t(`recipes.ingredientStatus.${ingredientItem.status}`)}
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}
            </Card.Content>
          </Card>

          <Card style={styles.actionsCard}>
            <Card.Content style={styles.actionsCardContent}>
              <Button mode="contained" icon="silverware-fork-knife" onPress={() => void handleConsume(false)} disabled={isSubmitting}>
                {t('recipes.detail.consume')}
              </Button>

              <Button
                mode="outlined"
                icon="cart-plus"
                onPress={() => void handleAddMissingToShoppingList()}
                loading={isAddingMissingToShoppingList}
                disabled={isSubmitting || missingProductsForShoppingList.length === 0}>
                {t('recipes.detail.addMissing')}
              </Button>

              <Button mode="outlined" icon="pencil" onPress={handleEditRecipe} disabled={isSubmitting}>
                {t('recipes.detail.edit')}
              </Button>

              <DangerButton
                mode="contained"
                icon="delete-outline"
                onPress={() => setIsDeleteDialogVisible(true)}
                disabled={isSubmitting}>
                {t('recipes.detail.delete')}
              </DangerButton>

              {!isOffline ? (
                <Button mode="text" icon="refresh" onPress={() => void handleRefresh()} disabled={isSubmitting}>
                  {t('common.refresh')}
                </Button>
              ) : null}
            </Card.Content>
          </Card>
        </ScrollView>
      )}

      <Portal>
        <Dialog visible={isDeleteDialogVisible} onDismiss={() => setIsDeleteDialogVisible(false)}>
          <Dialog.Title>{t('recipes.detail.deleteTitle')}</Dialog.Title>
          <Dialog.Content>
            <Text>{t('recipes.detail.deleteBody')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsDeleteDialogVisible(false)} disabled={isSubmitting}>
              {t('common.cancel')}
            </Button>
            <DangerButton
              onPress={() => void handleDeleteRecipe()}
              loading={deleteRecipeMutation.isPending}
              disabled={isSubmitting}>
              {t('common.delete')}
            </DangerButton>
          </Dialog.Actions>
        </Dialog>
      </Portal>

      <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4500}>
        {snackbarMessage}
      </Snackbar>
    </ScreenShell>
  );
}

const useStyles = makeStyles(({ colors, status }) => ({
  scrollContent: {
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerCard: {
    borderRadius: radius.cardLarge,
  },
  headerCardContent: {
    gap: spacing.xs,
  },
  conflictCard: {
    borderRadius: radius.card,
    borderColor: status.warning.content,
    borderWidth: 2,
  },
  conflictCardContent: {
    gap: spacing.sm,
  },
  conflictTitle: {
    color: colors.error,
  },
  conflictListBlock: {
    gap: spacing.xs,
  },
  conflictActionsRow: {
    gap: spacing.sm,
  },
  ingredientsCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  ingredientsCardContent: {
    gap: spacing.sm + 2,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  ingredientIcon: {
    marginTop: 2,
  },
  ingredientTextBlock: {
    flex: 1,
    gap: 2,
  },
  ingredientStatusText: {
    fontWeight: '500',
  },
  actionsCard: {
    borderRadius: radius.cardLarge,
  },
  actionsCardContent: {
    gap: spacing.sm + 2,
  },
}));
