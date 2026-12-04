import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { TFunction } from 'i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, ScrollView, View } from 'react-native';
import { Button, Card, Dialog, HelperText, Portal, Snackbar, Text, TextInput } from 'react-native-paper';

import { DangerButton } from '@/components/ui/danger-button';
import { MutedText } from '@/components/ui/muted-text';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { StockStatusBadge } from '@/components/ui/stock-status-badge';
import { buildStockFormRoute, STOCK_ROUTE } from '@/constants/routes';
import { radius, spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useApiImageSource } from '@/hooks/use-api-image-source';
import { useIsOffline } from '@/hooks/use-is-offline';
import type { StockItemResponse } from '@/services/api/generated/model';
import type {
  ListExpiringSoonQueryResult,
  ListStockItemsQueryResult,
} from '@/services/api/generated/stock/stock';
import {
  useAddToShoppingList,
  useDeleteStockItem,
  useListStockItems,
  useUpdateQuantity,
} from '@/services/api/generated/stock/stock';
import { resolveApiAssetUri } from '@/services/api/http-client';
import { queryKeys } from '@/services/api/query-keys';
import { invalidateStockQueries } from '@/services/api/query-invalidations';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingStockItemAction,
  flushPendingStockItemActions,
  getPendingStockItemActionsCount,
  type EnqueuePendingStockItemActionInput,
} from '@/services/offline/stock-item-actions-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { formatDate, formatNumber, normalizeQuantity, parseDecimalInput } from '@/utils/format';
import { getFirstRouteParam } from '@/utils/route-params';

function formatNumberValue(value: number | undefined): string {
  return formatNumber(normalizeQuantity(value));
}

function formatDateValue(t: TFunction, value: string | undefined): string {
  if (!value) {
    return t('stock.detail.notSet');
  }

  return formatDate(value) ?? value;
}

function updateQuantityInResponse<T extends { data: StockItemResponse[] }>(
  response: T | undefined,
  stockItemId: string,
  quantity: number
): T | undefined {
  if (!response) {
    return response;
  }

  let hasUpdated = false;
  const nextItems = response.data.map((item) => {
    if (item.id !== stockItemId) {
      return item;
    }

    if (item.quantity === quantity) {
      return item;
    }

    hasUpdated = true;
    return {
      ...item,
      quantity,
    };
  });

  if (!hasUpdated) {
    return response;
  }

  return {
    ...response,
    data: nextItems,
  };
}

function removeItemFromResponse<T extends { data: StockItemResponse[] }>(
  response: T | undefined,
  stockItemId: string
): T | undefined {
  if (!response) {
    return response;
  }

  const nextItems = response.data.filter((item) => item.id !== stockItemId);
  if (nextItems.length === response.data.length) {
    return response;
  }

  return {
    ...response,
    data: nextItems,
  };
}

function applyOptimisticQuantityUpdate(
  queryClient: QueryClient,
  stockItemId: string,
  quantity: number
): void {
  queryClient.setQueriesData<ListStockItemsQueryResult>(
    { queryKey: queryKeys.stock.listPrefix },
    (current) => updateQuantityInResponse(current, stockItemId, quantity)
  );

  queryClient.setQueriesData<ListExpiringSoonQueryResult>(
    { queryKey: queryKeys.stock.expiring },
    (current) => updateQuantityInResponse(current, stockItemId, quantity)
  );
}

function applyOptimisticRemoval(queryClient: QueryClient, stockItemId: string): void {
  queryClient.setQueriesData<ListStockItemsQueryResult>(
    { queryKey: queryKeys.stock.listPrefix },
    (current) => removeItemFromResponse(current, stockItemId)
  );

  queryClient.setQueriesData<ListExpiringSoonQueryResult>(
    { queryKey: queryKeys.stock.expiring },
    (current) => removeItemFromResponse(current, stockItemId)
  );
}

export default function StockItemDetailScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const { stockItemId: stockItemIdParam } =
    useLocalSearchParams<{ stockItemId?: string | string[] }>();
  const stockItemId = useMemo(() => getFirstRouteParam(stockItemIdParam), [stockItemIdParam]);

  const [quantityDraft, setQuantityDraft] = useState('');
  const [quantityFieldError, setQuantityFieldError] = useState<string | null>(null);
  const [isQuantityDialogVisible, setIsQuantityDialogVisible] = useState(false);
  const [isConsumeDialogVisible, setIsConsumeDialogVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);

  const stockItemsQuery = useListStockItems();
  const {
    data: pendingActionsCount = 0,
    refetch: refreshPendingActionsCount,
  } = useQuery({
    queryKey: ['offline-stock-item-actions-count', stockItemId ?? 'all'],
    queryFn: () => getPendingStockItemActionsCount(stockItemId ?? undefined),
    enabled: Boolean(stockItemId),
  });
  const updateQuantityMutation = useUpdateQuantity();
  const addToShoppingListMutation = useAddToShoppingList();
  const deleteStockItemMutation = useDeleteStockItem();

  const isActionPending =
    updateQuantityMutation.isPending ||
    addToShoppingListMutation.isPending ||
    deleteStockItemMutation.isPending;

  const stockItem = useMemo(() => {
    if (!stockItemId) {
      return null;
    }

    return (stockItemsQuery.data?.data ?? []).find((item) => item.id === stockItemId) ?? null;
  }, [stockItemId, stockItemsQuery.data]);

  const productName = stockItem?.product?.name ?? t('stock.unnamedProduct');
  const unitLabel = stockItem?.product?.baseUnit?.label ?? stockItem?.product?.baseUnit?.code ?? '';
  const quantityLabel = `${formatNumberValue(stockItem?.quantity)}${unitLabel ? ` ${unitLabel}` : ''}`;
  const thresholdLabel =
    typeof stockItem?.lowThreshold === 'number'
      ? `${formatNumberValue(stockItem.lowThreshold)}${unitLabel ? ` ${unitLabel}` : ''}`
      : t('stock.detail.notSet');
  const expirationLabel = formatDateValue(t, stockItem?.expirationDate);
  const categoryLabel = stockItem?.product?.category?.name ?? '';

  const photoUrl = stockItem?.product?.photoUrl;
  const photoUri = photoUrl ? resolveApiAssetUri(photoUrl) : null;
  const photoSource = useApiImageSource(photoUri);

  const enqueueAction = useCallback(
    async (action: EnqueuePendingStockItemActionInput, message: string) => {
      await enqueuePendingStockItemAction(action);
      await refreshPendingActionsCount();
      setSnackbarMessage(message);
    },
    [refreshPendingActionsCount]
  );

  const isFlushingQueueRef = useRef(false);

  const flushOfflineActions = useCallback(async () => {
    if (isOffline || isFlushingQueueRef.current || isActionPending) {
      return;
    }

    isFlushingQueueRef.current = true;

    try {
      const result = await flushPendingStockItemActions({
        updateQuantity: async (queuedStockItemId, payload) => {
          await updateQuantityMutation.mutateAsync({
            id: queuedStockItemId,
            data: { quantity: payload.quantity },
          });
        },
        addToShoppingList: async (queuedStockItemId) => {
          await addToShoppingListMutation.mutateAsync({ id: queuedStockItemId });
        },
        consume: async (queuedStockItemId) => {
          await deleteStockItemMutation.mutateAsync({ id: queuedStockItemId });
        },
      });

      if (result.syncedCount > 0) {
        await invalidateStockQueries(queryClient);
      }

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

      await refreshPendingActionsCount();
    } finally {
      isFlushingQueueRef.current = false;
    }
  }, [
    addToShoppingListMutation,
    deleteStockItemMutation,
    isActionPending,
    isOffline,
    queryClient,
    refreshPendingActionsCount,
    t,
    updateQuantityMutation,
  ]);

  useEffect(() => {
    void flushOfflineActions();
  }, [flushOfflineActions]);

  const handleRefresh = useCallback(async () => {
    await stockItemsQuery.refetch();
    await refreshPendingActionsCount();
  }, [refreshPendingActionsCount, stockItemsQuery]);

  const handleOpenQuantityDialog = useCallback(() => {
    if (!stockItem) {
      return;
    }

    setQuantityFieldError(null);
    setQuantityDraft(
      typeof stockItem.quantity === 'number' && !Number.isNaN(stockItem.quantity)
        ? String(stockItem.quantity)
        : '0'
    );
    setIsQuantityDialogVisible(true);
  }, [stockItem]);

  const handleSaveQuantity = useCallback(async () => {
    if (!stockItemId) {
      return;
    }

    const parsedQuantity = parseDecimalInput(quantityDraft);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity < 0) {
      setQuantityFieldError(t('validation.quantityInvalid'));
      return;
    }

    setIsQuantityDialogVisible(false);
    applyOptimisticQuantityUpdate(queryClient, stockItemId, parsedQuantity);

    const pendingAction: EnqueuePendingStockItemActionInput = {
      type: 'update_quantity',
      stockItemId,
      payload: { quantity: parsedQuantity },
    };

    if (isOffline) {
      await enqueueAction(pendingAction, t('offline.savedOffline'));
      return;
    }

    try {
      await updateQuantityMutation.mutateAsync({
        id: stockItemId,
        data: { quantity: parsedQuantity },
      });
      await invalidateStockQueries(queryClient);
      setSnackbarMessage(t('stock.detail.quantityUpdated'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(pendingAction, t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateStockQueries(queryClient);
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [enqueueAction, isOffline, queryClient, quantityDraft, stockItemId, t, updateQuantityMutation]);

  const handleAddToShoppingList = useCallback(async () => {
    if (!stockItemId) {
      return;
    }

    const pendingAction: EnqueuePendingStockItemActionInput = {
      type: 'add_to_shopping_list',
      stockItemId,
    };

    if (isOffline) {
      await enqueueAction(pendingAction, t('offline.savedOffline'));
      return;
    }

    try {
      await addToShoppingListMutation.mutateAsync({ id: stockItemId });
      setSnackbarMessage(t('stock.detail.addedToShoppingList'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(pendingAction, t('offline.savedAfterNetworkError'));
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [addToShoppingListMutation, enqueueAction, isOffline, stockItemId, t]);

  const handleConsume = useCallback(async () => {
    if (!stockItemId) {
      return;
    }

    setIsConsumeDialogVisible(false);
    applyOptimisticRemoval(queryClient, stockItemId);

    const pendingAction: EnqueuePendingStockItemActionInput = {
      type: 'consume',
      stockItemId,
    };

    if (isOffline) {
      await enqueueAction(pendingAction, t('offline.savedOffline'));
      router.dismissTo(STOCK_ROUTE);
      return;
    }

    try {
      await deleteStockItemMutation.mutateAsync({ id: stockItemId });
      await invalidateStockQueries(queryClient);
      router.dismissTo(STOCK_ROUTE);
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(pendingAction, t('offline.savedAfterNetworkError'));
        router.dismissTo(STOCK_ROUTE);
        return;
      }

      await invalidateStockQueries(queryClient);
      setSnackbarMessage(mapErrorToUi(error).message);
    }
  }, [deleteStockItemMutation, enqueueAction, isOffline, queryClient, router, stockItemId, t]);

  const handleOpenEditForm = useCallback(() => {
    if (!stockItemId) {
      return;
    }

    router.push(buildStockFormRoute(stockItemId));
  }, [router, stockItemId]);

  if (!stockItemId) {
    return (
      <ScreenShell title={t('stock.detail.title')}>
        <StateMessage tone="error" icon="alert-circle-outline" message={t('stock.detail.missingId')}>
          <Button mode="outlined" onPress={() => router.dismissTo(STOCK_ROUTE)}>
            {t('stock.backToStock')}
          </Button>
        </StateMessage>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell
      title={t('stock.detail.title')}>
      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingActionsCount > 0 ? (
        <MutedText>{t('offline.pendingCount', { count: pendingActionsCount })}</MutedText>
      ) : null}

      {stockItemsQuery.isLoading ? (
        <StateMessage message={t('stock.detail.loading')} />
      ) : stockItemsQuery.isError ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={mapErrorToUi(stockItemsQuery.error).message}>
          {!isOffline ? (
            <Button mode="outlined" onPress={() => void handleRefresh()}>
              {t('common.retry')}
            </Button>
          ) : null}
        </StateMessage>
      ) : !stockItem ? (
        <StateMessage icon="fridge-off-outline" message={t('stock.detail.notFound')}>
          <Button mode="outlined" onPress={() => router.dismissTo(STOCK_ROUTE)}>
            {t('stock.backToStock')}
          </Button>
        </StateMessage>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Card style={styles.headerCard}>
            <Card.Content style={styles.headerCardContent}>
              <View style={styles.headerTitleRow}>
                <Text variant="titleLarge" style={styles.productName}>
                  {productName}
                </Text>
                {stockItem.status ? <StockStatusBadge status={stockItem.status} /> : null}
              </View>
              <View style={styles.categoryRow}>
                <View
                  style={[styles.categoryDot, { backgroundColor: stockItem.product?.category?.color }]}
                />
                <MutedText variant="bodyMedium">{categoryLabel}</MutedText>
              </View>
            </Card.Content>
          </Card>

          <Card mode="outlined" style={styles.outlinedCard}>
            <Card.Content style={styles.infoContent}>
              <View style={styles.infoRow}>
                <MutedText variant="labelLarge">{t('stock.quantity')}</MutedText>
                <Text variant="bodyLarge" style={styles.infoValue}>
                  {quantityLabel}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <MutedText variant="labelLarge">{t('stock.lowThreshold')}</MutedText>
                <Text variant="bodyLarge" style={styles.infoValue}>
                  {thresholdLabel}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <MutedText variant="labelLarge">{t('stock.expiration')}</MutedText>
                <Text variant="bodyLarge" style={styles.infoValue}>
                  {expirationLabel}
                </Text>
              </View>
            </Card.Content>
          </Card>

          <Card mode="outlined" style={styles.outlinedCard}>
            <Card.Content style={styles.photoContent}>
              <MutedText variant="labelLarge">{t('stock.photo')}</MutedText>
              {photoSource ? (
                <Image source={photoSource} style={styles.photo} resizeMode="cover" />
              ) : (
                <View style={styles.photoPlaceholder}>
                  <MaterialCommunityIcons name="image-off-outline" size={28} style={styles.placeholderIcon} />
                  <Text variant="bodyMedium" style={styles.centeredText}>
                    {t('stock.detail.noPhoto')}
                  </Text>
                  <MutedText variant="labelSmall" style={styles.centeredText}>
                    {t('stock.detail.noPhotoHint')}
                  </MutedText>
                </View>
              )}
            </Card.Content>
          </Card>

          <Card style={styles.actionsCard}>
            <Card.Content style={styles.actionsContent}>
              <Button
                mode="contained-tonal"
                icon="scale"
                onPress={handleOpenQuantityDialog}
                disabled={isActionPending}>
                {t('stock.detail.editQuantity')}
              </Button>

              <Button
                mode="outlined"
                icon="cart-plus"
                onPress={() => void handleAddToShoppingList()}
                disabled={isActionPending}>
                {t('stock.detail.addToShoppingList')}
              </Button>

              <Button mode="outlined" icon="pencil" onPress={handleOpenEditForm} disabled={isActionPending}>
                {t('stock.detail.editProduct')}
              </Button>

              <DangerButton
                mode="contained"
                icon="check-circle-outline"
                onPress={() => setIsConsumeDialogVisible(true)}
                disabled={isActionPending}>
                {t('stock.detail.consume')}
              </DangerButton>

              {!isOffline ? (
                <Button
                  mode="text"
                  icon="refresh"
                  loading={stockItemsQuery.isFetching}
                  onPress={() => void handleRefresh()}>
                  {t('common.refresh')}
                </Button>
              ) : null}
            </Card.Content>
          </Card>
        </ScrollView>
      )}
      <Portal>
        <Dialog visible={isQuantityDialogVisible} onDismiss={() => setIsQuantityDialogVisible(false)}>
          <Dialog.Title>{t('stock.detail.editQuantity')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <TextInput
              mode="outlined"
              label={unitLabel ? `${t('stock.quantity')} (${unitLabel})` : t('stock.quantity')}
              value={quantityDraft}
              onChangeText={setQuantityDraft}
              keyboardType="decimal-pad"
              error={Boolean(quantityFieldError)}
              style={styles.dialogInput}
            />
            <HelperText type="error" visible={Boolean(quantityFieldError)}>
              {quantityFieldError}
            </HelperText>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsQuantityDialogVisible(false)}>{t('common.cancel')}</Button>
            <Button
              onPress={() => void handleSaveQuantity()}
              loading={updateQuantityMutation.isPending}>
              {t('common.save')}
            </Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={isConsumeDialogVisible} onDismiss={() => setIsConsumeDialogVisible(false)}>
          <Dialog.Title>{t('stock.detail.consumeTitle')}</Dialog.Title>
          <Dialog.Content>
            <Text>{t('stock.detail.consumeBody')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsConsumeDialogVisible(false)}>{t('common.cancel')}</Button>
            <DangerButton onPress={() => void handleConsume()} loading={deleteStockItemMutation.isPending}>
              {t('common.confirm')}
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

const useStyles = makeStyles(({ colors }) => ({
  scrollContent: {
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  headerCard: {
    borderRadius: radius.cardLarge,
  },
  headerCardContent: {
    gap: spacing.xs + 2,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  productName: {
    flex: 1,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  categoryDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  outlinedCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  infoContent: {
    gap: spacing.sm + 2,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  infoValue: {
    flexShrink: 1,
    textAlign: 'right',
  },
  photoContent: {
    gap: spacing.sm + 2,
  },
  photo: {
    width: '100%',
    height: 180,
    borderRadius: radius.card,
    backgroundColor: colors.surfaceVariant,
  },
  photoPlaceholder: {
    height: 160,
    borderRadius: radius.card,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.outline,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
  },
  placeholderIcon: {
    color: colors.onSurfaceVariant,
  },
  centeredText: {
    textAlign: 'center',
  },
  actionsCard: {
    borderRadius: radius.cardLarge,
  },
  actionsContent: {
    gap: spacing.sm + 2,
  },
  dialogContent: {
    gap: spacing.xs,
  },
  // Fond identique ? celui du Dialog pour que l'encoche du libell? reste invisible.
  dialogInput: {
    backgroundColor: colors.elevation.level3,
  },
}));
