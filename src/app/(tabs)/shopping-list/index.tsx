import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, RefreshControl, View } from 'react-native';
import {
  Button,
  Card,
  Chip,
  Dialog,
  FAB,
  HelperText,
  Portal,
  Snackbar,
  Text,
  TextInput,
} from 'react-native-paper';

import { DangerButton } from '@/components/ui/danger-button';
import { MutedText } from '@/components/ui/muted-text';
import i18n from '@/i18n';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { radius, spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import {
  addShoppingListItem,
  checkShoppingListItem,
  checkThresholds,
  clearShoppingList,
  deleteShoppingListItem,
  finishShoppingList,
  uncheckShoppingListItem,
  useListShoppingList,
  type ListShoppingListQueryResult,
} from '@/services/api/generated/liste-de-courses/liste-de-courses';
import type {
  ProductResponse,
  ShoppingListCategoryGroupResponse,
  ShoppingListItemResponse,
} from '@/services/api/generated/model';
import { useListProducts } from '@/services/api/generated/produits/produits';
import { useGetUnitsByType } from '@/services/api/generated/référentiel-quantités/référentiel-quantités';
import { queryKeys } from '@/services/api/query-keys';
import { invalidateShoppingListQueries } from '@/services/api/query-invalidations';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingShoppingListAction,
  flushPendingShoppingListActions,
  getPendingShoppingListActionsCount,
  type EnqueuePendingShoppingListActionInput,
} from '@/services/offline/shopping-list-actions-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { formatNumber, normalizeQuantity, parseDecimalInput } from '@/utils/format';

const TEMP_ITEM_ID_PREFIX = 'offline-shopping-item-';
// Couleur de donn?e (pastille des articles sans cat?gorie), pas une couleur de th?me.
const UNCATEGORIZED_COLOR = '#D8DBE2';

interface AddItemDialogState {
  productId: string;
  searchQuery: string;
  errorMessage: string | null;
}

interface CheckItemDialogState {
  itemId: string;
  productId: string;
  quantity: string;
  unitId: string;
  unitLabel: string;
  errorMessage: string | null;
}

interface UnitOption {
  id: string;
  label: string;
}

function isOptimisticItem(itemId: string | undefined): boolean {
  return Boolean(itemId && itemId.startsWith(TEMP_ITEM_ID_PREFIX));
}

function toUnitOptions(
  product: ProductResponse | null,
  apiUnits: { id?: string; label?: string; code?: string }[] | undefined
): UnitOption[] {
  if (apiUnits && apiUnits.length > 0) {
    return apiUnits
      .filter((unit) => Boolean(unit.id))
      .map((unit) => ({
        id: unit.id!,
        label: unit.label ?? unit.code ?? unit.id!,
      }));
  }

  const baseUnitId = product?.baseUnit?.id;
  if (!baseUnitId) {
    return [];
  }

  return [
    {
      id: baseUnitId,
      label: product?.baseUnit?.label ?? product?.baseUnit?.code ?? baseUnitId,
    },
  ];
}

function updateShoppingListResponse(
  response: ListShoppingListQueryResult | undefined,
  updater: (groups: ShoppingListCategoryGroupResponse[]) => ShoppingListCategoryGroupResponse[]
): ListShoppingListQueryResult | undefined {
  if (!response) {
    return response;
  }

  return {
    ...response,
    data: updater(response.data ?? []),
  };
}

function removeEmptyGroups(groups: ShoppingListCategoryGroupResponse[]): ShoppingListCategoryGroupResponse[] {
  return groups.filter((group) => (group.items?.length ?? 0) > 0);
}

function createOptimisticItem(product: ProductResponse): ShoppingListItemResponse {
  return {
    id: `${TEMP_ITEM_ID_PREFIX}${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    product: {
      id: product.id,
      name: product.name,
    },
    isChecked: false,
    addedAutomatically: false,
    addedAt: new Date().toISOString(),
  };
}

function applyOptimisticAdd(
  queryClient: QueryClient,
  product: ProductResponse
): void {
  const nextItem = createOptimisticItem(product);
  const categoryName = product.category?.name ?? '';
  const categoryColor = product.category?.color ?? UNCATEGORIZED_COLOR;

  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) =>
      updateShoppingListResponse(currentResponse, (groups) => {
        let hasCategory = false;

        const nextGroups = groups.map((group) => {
          const groupName = group.category?.name ?? '';
          if (groupName !== categoryName) {
            return group;
          }

          hasCategory = true;
          return {
            ...group,
            items: [...(group.items ?? []), nextItem],
          };
        });

        if (hasCategory) {
          return nextGroups;
        }

        return [
          ...nextGroups,
          {
            category: {
              name: categoryName,
              color: categoryColor,
            },
            items: [nextItem],
          },
        ];
      })
  );
}

function applyOptimisticCheck(
  queryClient: QueryClient,
  itemId: string,
  checkedQuantity: number,
  checkedUnitId: string,
  checkedUnitLabel: string
): void {
  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) =>
      updateShoppingListResponse(currentResponse, (groups) =>
        groups.map((group) => ({
          ...group,
          items: (group.items ?? []).map((item) => {
            if (item.id !== itemId) {
              return item;
            }

            return {
              ...item,
              isChecked: true,
              checkedQuantity,
              checkedUnit: {
                id: checkedUnitId,
                label: checkedUnitLabel,
                code: checkedUnitLabel,
              },
              checkedAt: new Date().toISOString(),
            };
          }),
        }))
      )
  );
}

function applyOptimisticUncheck(queryClient: QueryClient, itemId: string): void {
  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) =>
      updateShoppingListResponse(currentResponse, (groups) =>
        groups.map((group) => ({
          ...group,
          items: (group.items ?? []).map((item) => {
            if (item.id !== itemId) {
              return item;
            }

            return {
              ...item,
              isChecked: false,
              checkedQuantity: undefined,
              checkedUnit: undefined,
              checkedAt: undefined,
            };
          }),
        }))
      )
  );
}

function applyOptimisticDelete(queryClient: QueryClient, itemId: string): void {
  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) =>
      updateShoppingListResponse(currentResponse, (groups) =>
        removeEmptyGroups(
          groups.map((group) => ({
            ...group,
            items: (group.items ?? []).filter((item) => item.id !== itemId),
          }))
        )
      )
  );
}

function applyOptimisticClear(queryClient: QueryClient): void {
  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) => updateShoppingListResponse(currentResponse, () => [])
  );
}

function applyOptimisticFinish(queryClient: QueryClient): void {
  queryClient.setQueriesData<ListShoppingListQueryResult>(
    { queryKey: queryKeys.shoppingList.list },
    (currentResponse) =>
      updateShoppingListResponse(currentResponse, (groups) =>
        removeEmptyGroups(
          groups.map((group) => ({
            ...group,
            items: (group.items ?? []).filter((item) => item.isChecked !== true),
          }))
        )
      )
  );
}

export default function ShoppingListScreen() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const [addItemDialog, setAddItemDialog] = useState<AddItemDialogState | null>(null);
  const [checkItemDialog, setCheckItemDialog] = useState<CheckItemDialogState | null>(null);
  const [isClearDialogVisible, setIsClearDialogVisible] = useState(false);
  const [isFinishDialogVisible, setIsFinishDialogVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  const shoppingListQuery = useListShoppingList();
  const productsQuery = useListProducts();

  const {
    data: pendingActionsCount = 0,
    refetch: refreshPendingActionsCount,
  } = useQuery({
    queryKey: ['offline-shopping-list-actions-count'],
    queryFn: getPendingShoppingListActionsCount,
  });

  const products = useMemo(() => productsQuery.data?.data ?? [], [productsQuery.data]);

  const productsById = useMemo(() => {
    const productMap = new Map<string, ProductResponse>();

    for (const product of products) {
      if (!product.id) {
        continue;
      }

      productMap.set(product.id, product);
    }

    return productMap;
  }, [products]);

  const shoppingGroups = useMemo(() => shoppingListQuery.data?.data ?? [], [shoppingListQuery.data]);

  const allShoppingItems = useMemo(() => {
    const items: ShoppingListItemResponse[] = [];

    for (const group of shoppingGroups) {
      items.push(...(group.items ?? []));
    }

    return items;
  }, [shoppingGroups]);

  const existingProductIds = useMemo(() => {
    const productIds = new Set<string>();

    for (const item of allShoppingItems) {
      const productId = item.product?.id;
      if (productId) {
        productIds.add(productId);
      }
    }

    return productIds;
  }, [allShoppingItems]);

  const selectedCheckDialogProduct = checkItemDialog?.productId
    ? productsById.get(checkItemDialog.productId) ?? null
    : null;

  const checkDialogQuantityTypeId = selectedCheckDialogProduct?.quantityType?.id ?? '';

  const checkDialogUnitsQuery = useGetUnitsByType(checkDialogQuantityTypeId, {
    query: {
      enabled: Boolean(checkItemDialog) && Boolean(checkDialogQuantityTypeId),
    },
  });

  const checkDialogUnitOptions = useMemo(() => {
    return toUnitOptions(selectedCheckDialogProduct, checkDialogUnitsQuery.data?.data);
  }, [checkDialogUnitsQuery.data, selectedCheckDialogProduct]);

  const addDialogAvailableProducts = useMemo(() => {
    if (!addItemDialog) {
      return [];
    }

    const normalizedSearchQuery = addItemDialog.searchQuery.trim().toLowerCase();

    return products
      .filter((product) => Boolean(product.id) && Boolean(product.name))
      .filter((product) => product.isVisible !== false)
      .filter((product) => !existingProductIds.has(product.id!))
      .filter((product) =>
        normalizedSearchQuery ? (product.name ?? '').toLowerCase().includes(normalizedSearchQuery) : true
      )
      .sort((first, second) => {
        return (first.name ?? '').localeCompare(second.name ?? '', undefined, { sensitivity: 'base' });
      });
  }, [addItemDialog, existingProductIds, products]);

  const totalItemsCount = allShoppingItems.length;

  const checkedItemsCount = useMemo(() => {
    return allShoppingItems.filter((item) => item.isChecked === true).length;
  }, [allShoppingItems]);

  const optimisticItemsCount = useMemo(() => {
    return allShoppingItems.filter((item) => isOptimisticItem(item.id)).length;
  }, [allShoppingItems]);

  const isBusy = isSubmittingAction || isSyncingQueue;

  const enqueueAction = useCallback(
    async (input: EnqueuePendingShoppingListActionInput, message: string) => {
      await enqueuePendingShoppingListAction(input);
      await refreshPendingActionsCount();
      setSnackbarMessage(message);
    },
    [refreshPendingActionsCount]
  );

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      shoppingListQuery.refetch(),
      productsQuery.refetch(),
      refreshPendingActionsCount(),
    ]);
  }, [productsQuery, refreshPendingActionsCount, shoppingListQuery]);

  const handleSyncQueue = useCallback(async () => {
    if (isOffline || isBusy) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const result = await flushPendingShoppingListActions({
        addItem: async (payload) => {
          await addShoppingListItem({
            productId: payload.productId,
          });
        },
        checkItem: async (payload) => {
          await checkShoppingListItem(payload.itemId, {
            checkedQuantity: payload.checkedQuantity,
            checkedUnitId: payload.checkedUnitId,
          });
        },
        uncheckItem: async (payload) => {
          await uncheckShoppingListItem(payload.itemId);
        },
        deleteItem: async (payload) => {
          await deleteShoppingListItem(payload.itemId);
        },
        clearList: async () => {
          await clearShoppingList();
        },
        finishList: async () => {
          await finishShoppingList();
        },
        checkThresholds: async () => {
          await checkThresholds();
        },
      });

      if (result.syncedCount > 0 || result.failedCount > 0) {
        await invalidateShoppingListQueries(queryClient, true);
      }

      await refreshPendingActionsCount();

      if (result.status === 'retry_later' && result.retryCount > 0) {
        setSnackbarMessage(
          i18n.t('offline.partiallySynced', { synced: result.syncedCount, pending: result.retryCount })
        );
        return;
      }

      if (result.status === 'failed' && result.failedCount > 0) {
        setSnackbarMessage(i18n.t('offline.failed', { count: result.failedCount }));
        return;
      }

      if (result.status === 'synced' && result.syncedCount > 0) {
        setSnackbarMessage(i18n.t('offline.synced', { count: result.syncedCount }));
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [isBusy, isOffline, queryClient, refreshPendingActionsCount]);

  const handleOpenAddItemDialog = useCallback(() => {
    setAddItemDialog({
      productId: '',
      searchQuery: '',
      errorMessage: null,
    });
  }, []);

  const handleSubmitAddItem = useCallback(async () => {
    if (!addItemDialog) {
      return;
    }

    const selectedProduct = productsById.get(addItemDialog.productId);
    if (!selectedProduct || !selectedProduct.id) {
      setAddItemDialog((currentDialog) => {
        if (!currentDialog) {
          return currentDialog;
        }

        return {
          ...currentDialog,
          errorMessage: 'validation.productRequired',
        };
      });
      return;
    }

    applyOptimisticAdd(queryClient, selectedProduct);
    setAddItemDialog(null);

    const actionInput: EnqueuePendingShoppingListActionInput = {
      type: 'add_item',
      payload: {
        productId: selectedProduct.id,
      },
    };

    if (isOffline) {
      await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingAction(true);

    try {
      await addShoppingListItem({ productId: selectedProduct.id });
      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(i18n.t('stock.detail.addedToShoppingList'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingAction(false);
    }
  }, [addItemDialog, enqueueAction, isOffline, productsById, queryClient]);

  const handleOpenCheckDialog = useCallback(
    (item: ShoppingListItemResponse) => {
      const itemId = item.id;
      const productId = item.product?.id;

      if (!itemId || !productId) {
        setSnackbarMessage(i18n.t('errors.unexpected'));
        return;
      }

      if (isOptimisticItem(itemId)) {
        setSnackbarMessage(i18n.t('shopping.syncFirst'));
        return;
      }

      const product = productsById.get(productId);
      const defaultUnitId = item.checkedUnit?.id ?? product?.baseUnit?.id ?? '';
      const defaultUnitLabel =
        item.checkedUnit?.label ?? item.checkedUnit?.code ?? product?.baseUnit?.label ?? product?.baseUnit?.code ?? '';

      setCheckItemDialog({
        itemId,
        productId,
        quantity: item.checkedQuantity ? String(item.checkedQuantity) : '1',
        unitId: defaultUnitId,
        unitLabel: defaultUnitLabel,
        errorMessage: null,
      });
    },
    [productsById]
  );

  const handleSubmitCheckItem = useCallback(async () => {
    if (!checkItemDialog) {
      return;
    }

    const checkedQuantity = parseDecimalInput(checkItemDialog.quantity);
    if (!Number.isFinite(checkedQuantity) || checkedQuantity <= 0) {
      setCheckItemDialog((currentDialog) => {
        if (!currentDialog) {
          return currentDialog;
        }

        return {
          ...currentDialog,
          errorMessage: 'validation.quantityPositive',
        };
      });
      return;
    }

    if (!checkItemDialog.unitId) {
      setCheckItemDialog((currentDialog) => {
        if (!currentDialog) {
          return currentDialog;
        }

        return {
          ...currentDialog,
          errorMessage: 'validation.unitRequired',
        };
      });
      return;
    }

    const selectedUnitLabel =
      checkDialogUnitOptions.find((unitOption) => unitOption.id === checkItemDialog.unitId)?.label ??
      checkItemDialog.unitLabel ??
      checkItemDialog.unitId;

    applyOptimisticCheck(
      queryClient,
      checkItemDialog.itemId,
      checkedQuantity,
      checkItemDialog.unitId,
      selectedUnitLabel
    );

    const actionInput: EnqueuePendingShoppingListActionInput = {
      type: 'check_item',
      payload: {
        itemId: checkItemDialog.itemId,
        checkedQuantity,
        checkedUnitId: checkItemDialog.unitId,
      },
    };

    setCheckItemDialog(null);

    if (isOffline) {
      await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingAction(true);

    try {
      await checkShoppingListItem(actionInput.payload.itemId, {
        checkedQuantity: actionInput.payload.checkedQuantity,
        checkedUnitId: actionInput.payload.checkedUnitId,
      });
      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(i18n.t('shopping.checked'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingAction(false);
    }
  }, [checkDialogUnitOptions, checkItemDialog, enqueueAction, isOffline, queryClient]);

  const handleUncheckItem = useCallback(
    async (item: ShoppingListItemResponse) => {
      const itemId = item.id;
      if (!itemId) {
        return;
      }

      if (isOptimisticItem(itemId)) {
        setSnackbarMessage(i18n.t('shopping.syncFirst'));
        return;
      }

      applyOptimisticUncheck(queryClient, itemId);

      const actionInput: EnqueuePendingShoppingListActionInput = {
        type: 'uncheck_item',
        payload: {
          itemId,
        },
      };

      if (isOffline) {
        await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
        return;
      }

      setIsSubmittingAction(true);

      try {
        await uncheckShoppingListItem(itemId);
        await invalidateShoppingListQueries(queryClient, false);
      } catch (error) {
        if (shouldQueueAfterError(error)) {
          await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
          return;
        }

        await invalidateShoppingListQueries(queryClient, false);
        setSnackbarMessage(mapErrorToUi(error).message);
      } finally {
        setIsSubmittingAction(false);
      }
    },
    [enqueueAction, isOffline, queryClient]
  );

  const handleDeleteItem = useCallback(
    async (item: ShoppingListItemResponse) => {
      const itemId = item.id;
      if (!itemId) {
        return;
      }

      if (isOptimisticItem(itemId)) {
        setSnackbarMessage(i18n.t('shopping.syncFirst'));
        return;
      }

      applyOptimisticDelete(queryClient, itemId);

      const actionInput: EnqueuePendingShoppingListActionInput = {
        type: 'delete_item',
        payload: {
          itemId,
        },
      };

      if (isOffline) {
        await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
        return;
      }

      setIsSubmittingAction(true);

      try {
        await deleteShoppingListItem(itemId);
        await invalidateShoppingListQueries(queryClient, false);
      } catch (error) {
        if (shouldQueueAfterError(error)) {
          await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
          return;
        }

        await invalidateShoppingListQueries(queryClient, false);
        setSnackbarMessage(mapErrorToUi(error).message);
      } finally {
        setIsSubmittingAction(false);
      }
    },
    [enqueueAction, isOffline, queryClient]
  );

  const handleConfirmClearList = useCallback(async () => {
    setIsClearDialogVisible(false);
    applyOptimisticClear(queryClient);

    const actionInput: EnqueuePendingShoppingListActionInput = {
      type: 'clear_list',
    };

    if (isOffline) {
      await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingAction(true);

    try {
      await clearShoppingList();
      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(i18n.t('shopping.cleared'));
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateShoppingListQueries(queryClient, false);
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingAction(false);
    }
  }, [enqueueAction, isOffline, queryClient]);

  const handleConfirmFinishList = useCallback(async () => {
    setIsFinishDialogVisible(false);
    applyOptimisticFinish(queryClient);

    const actionInput: EnqueuePendingShoppingListActionInput = {
      type: 'finish_list',
    };

    if (isOffline) {
      await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingAction(true);

    try {
      const response = await finishShoppingList();
      await invalidateShoppingListQueries(queryClient, true);
      const processedCount = response.data.processedCount ?? 0;
      setSnackbarMessage(
        processedCount > 0
          ? i18n.t('shopping.finished', { count: processedCount })
          : i18n.t('shopping.nothingToFinish')
      );
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      await invalidateShoppingListQueries(queryClient, true);
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingAction(false);
    }
  }, [enqueueAction, isOffline, queryClient]);

  const handleCheckThresholds = useCallback(async () => {
    const actionInput: EnqueuePendingShoppingListActionInput = {
      type: 'check_thresholds',
    };

    if (isOffline) {
      await enqueueAction(actionInput, i18n.t('offline.savedOffline'));
      return;
    }

    setIsSubmittingAction(true);

    try {
      const response = await checkThresholds();
      await invalidateShoppingListQueries(queryClient, false);

      const addedCount = response.data.addedCount ?? 0;
      setSnackbarMessage(
        addedCount > 0
          ? i18n.t('shopping.thresholdsAdded', { count: addedCount })
          : i18n.t('shopping.thresholdsNone')
      );
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueueAction(actionInput, i18n.t('offline.savedAfterNetworkError'));
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingAction(false);
    }
  }, [enqueueAction, isOffline, queryClient]);

  const renderShoppingListGroup = useCallback(
    ({ item }: { item: ShoppingListCategoryGroupResponse }) => {
      const categoryName = item.category?.name ?? '';
      const categoryColor = item.category?.color ?? UNCATEGORIZED_COLOR;
      const groupItems = item.items ?? [];

      return (
        <Card mode="outlined" style={styles.groupCard}>
          <Card.Content style={styles.groupCardContent}>
            <View style={styles.groupHeader}>
              <View style={[styles.categoryDot, { backgroundColor: categoryColor }]} />
              <Text variant="titleMedium">{categoryName}</Text>
              <Chip compact>{groupItems.length}</Chip>
            </View>

            {groupItems.map((shoppingItem, itemIndex) => {
              const itemId = shoppingItem.id;
              const optimistic = isOptimisticItem(itemId);

              return (
                <View
                  key={itemId ?? `${categoryName}-${itemIndex}`}
                  style={[
                    styles.shoppingItemRow,
                    shoppingItem.isChecked ? styles.shoppingItemRowChecked : null,
                  ]}>
                  <View style={styles.shoppingItemMain}>
                    <Text variant="titleMedium">{shoppingItem.product?.name ?? t('stock.unnamedProduct')}</Text>

                    <View style={styles.shoppingItemMetaRow}>
                      {shoppingItem.addedAutomatically ? (
                        <Chip compact mode="outlined" icon="auto-fix">
                          {t('shopping.auto')}
                        </Chip>
                      ) : null}

                      {optimistic ? (
                        <Chip compact mode="outlined" icon="clock-outline">
                          {t('shopping.pendingSync')}
                        </Chip>
                      ) : null}

                      {shoppingItem.isChecked ? (
                        <Chip compact icon="check-circle-outline" mode="flat">
                          {t('shopping.checkedBadge')}
                        </Chip>
                      ) : (
                        <Chip compact icon="cart-outline" mode="outlined">
                          {t('shopping.toBuy')}
                        </Chip>
                      )}
                    </View>

                    {shoppingItem.isChecked ? (
                      <MutedText>
                        {t('shopping.purchased', {
                          quantity: formatNumber(normalizeQuantity(shoppingItem.checkedQuantity)),
                          unit: shoppingItem.checkedUnit?.label ?? shoppingItem.checkedUnit?.code ?? '',
                        })}
                      </MutedText>
                    ) : null}
                  </View>

                  <View style={styles.shoppingItemActionsRow}>
                    {shoppingItem.isChecked ? (
                      <Button
                        mode="text"
                        icon="undo-variant"
                        onPress={() => void handleUncheckItem(shoppingItem)}
                        disabled={isBusy || optimistic}>
                        {t('shopping.uncheck')}
                      </Button>
                    ) : (
                      <Button
                        mode="text"
                        icon="check"
                        onPress={() => handleOpenCheckDialog(shoppingItem)}
                        disabled={isBusy || optimistic}>
                        {t('shopping.check')}
                      </Button>
                    )}

                    <DangerButton
                      icon="delete-outline"
                      onPress={() => void handleDeleteItem(shoppingItem)}
                      disabled={isBusy || optimistic}>
                      {t('common.delete')}
                    </DangerButton>
                  </View>
                </View>
              );
            })}
          </Card.Content>
        </Card>
      );
    },
    [handleDeleteItem, handleOpenCheckDialog, handleUncheckItem, isBusy, styles, t]
  );

  const isInitialLoading = shoppingListQuery.isLoading;
  const hasLoadError = shoppingListQuery.isError;
  const isRefreshing = shoppingListQuery.isFetching || productsQuery.isFetching;

  return (
    <ScreenShell
      title={t('shopping.title')}
      subtitle={t('shopping.subtitle')}>
      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingActionsCount > 0 ? (
        <PendingSyncCard
          messages={[t('offline.pendingCount', { count: pendingActionsCount })]}
          canSync={!isOffline}
          onSync={() => void handleSyncQueue()}
          isSyncing={isSyncingQueue}
          disabled={isBusy}
        />
      ) : null}

      <Card mode="outlined" style={styles.summaryCard}>
        <Card.Content style={styles.summaryContent}>
          <Text>{t('shopping.totalCount', { count: totalItemsCount })}</Text>
          <Text>{t('shopping.checkedCount', { count: checkedItemsCount })}</Text>
          {optimisticItemsCount > 0 ? (
            <Text>{t('offline.pendingCount', { count: optimisticItemsCount })}</Text>
          ) : null}
        </Card.Content>
      </Card>

      <View style={styles.actionsRow}>
        <Button
          mode="outlined"
          icon="update"
          onPress={() => void handleCheckThresholds()}
          disabled={isBusy}>
          {t('shopping.checkThresholds')}
        </Button>
        <Button
          mode="outlined"
          icon="delete-sweep-outline"
          onPress={() => setIsClearDialogVisible(true)}
          disabled={isBusy || totalItemsCount === 0}>
          {t('shopping.clear')}
        </Button>
      </View>

      <View style={styles.actionsRow}>
        <Button
          mode="contained-tonal"
          icon="basket-check"
          onPress={() => setIsFinishDialogVisible(true)}
          disabled={isBusy || checkedItemsCount === 0}>
          {t('shopping.finish')}
        </Button>
      </View>

      {productsQuery.isError ? (
        <MutedText>{t('shopping.productsLoadError')}</MutedText>
      ) : null}

      {isInitialLoading ? (
        <StateMessage message={t('common.loading')} />
      ) : hasLoadError ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={mapErrorToUi(shoppingListQuery.error).message}>
          <Button mode="outlined" onPress={() => void handleRefresh()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : shoppingGroups.length === 0 ? (
        <StateMessage icon="cart-off" message={t('shopping.empty')}>
          <Button mode="contained" onPress={handleOpenAddItemDialog} disabled={isBusy}>
            {t('shopping.addItem')}
          </Button>
        </StateMessage>
      ) : (
        <FlatList
          data={shoppingGroups}
          keyExtractor={(group, index) => `${group.category?.name ?? 'category'}-${index}`}
          renderItem={renderShoppingListGroup}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={() => void handleRefresh()} />}
        />
      )}

      <FAB
        icon="plus"
        label={t('common.add')}
        style={styles.fab}
        onPress={handleOpenAddItemDialog}
        disabled={isBusy}
      />

      <Portal>
        <Dialog visible={Boolean(addItemDialog)} onDismiss={() => setAddItemDialog(null)}>
          <Dialog.Title>{t('shopping.addItem')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <TextInput
              mode="outlined"
              label={t('stock.list.search')}
              value={addItemDialog?.searchQuery ?? ''}
              onChangeText={(text) => {
                setAddItemDialog((currentDialog) => {
                  if (!currentDialog) {
                    return currentDialog;
                  }

                  return {
                    ...currentDialog,
                    searchQuery: text,
                    errorMessage: null,
                  };
                });
              }}
            />

            <View style={styles.optionsWrap}>
              {addDialogAvailableProducts.length === 0 ? (
                <MutedText>{t('shopping.noProductAvailable')}</MutedText>
              ) : (
                addDialogAvailableProducts.map((product) => {
                  if (!product.id) {
                    return null;
                  }

                  const isSelected = addItemDialog?.productId === product.id;

                  return (
                    <Chip
                      key={product.id}
                      selected={isSelected}
                      mode={isSelected ? 'flat' : 'outlined'}
                      onPress={() => {
                        setAddItemDialog((currentDialog) => {
                          if (!currentDialog) {
                            return currentDialog;
                          }

                          return {
                            ...currentDialog,
                            productId: product.id!,
                            errorMessage: null,
                          };
                        });
                      }}>
                      {product.name}
                    </Chip>
                  );
                })
              )}
            </View>

            {addItemDialog?.errorMessage ? (
              <HelperText type="error" visible>
                {t(addItemDialog.errorMessage)}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setAddItemDialog(null)}>{t('common.cancel')}</Button>
            <Button onPress={() => void handleSubmitAddItem()}>{t('common.add')}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={Boolean(checkItemDialog)} onDismiss={() => setCheckItemDialog(null)}>
          <Dialog.Title>{t('shopping.checkTitle')}</Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <Text>
              {checkItemDialog?.productId
                ? productsById.get(checkItemDialog.productId)?.name ?? ''
                : ''}
            </Text>

            <TextInput
              mode="outlined"
              label={t('shopping.purchasedQuantity')}
              keyboardType="decimal-pad"
              value={checkItemDialog?.quantity ?? ''}
              onChangeText={(text) => {
                setCheckItemDialog((currentDialog) => {
                  if (!currentDialog) {
                    return currentDialog;
                  }

                  return {
                    ...currentDialog,
                    quantity: text,
                    errorMessage: null,
                  };
                });
              }}
            />

            <Text variant="labelLarge">{t('recipes.form.unit')}</Text>
            {checkDialogUnitsQuery.isLoading ? (
              <MutedText>{t('common.loading')}</MutedText>
            ) : checkDialogUnitsQuery.isError ? (
              <HelperText type="error" visible>
                {t('recipes.form.unitsError')}
              </HelperText>
            ) : (
              <View style={styles.optionsWrap}>
                {checkDialogUnitOptions.map((unitOption) => {
                  const isSelected = checkItemDialog?.unitId === unitOption.id;

                  return (
                    <Chip
                      key={unitOption.id}
                      selected={isSelected}
                      mode={isSelected ? 'flat' : 'outlined'}
                      onPress={() => {
                        setCheckItemDialog((currentDialog) => {
                          if (!currentDialog) {
                            return currentDialog;
                          }

                          return {
                            ...currentDialog,
                            unitId: unitOption.id,
                            unitLabel: unitOption.label,
                            errorMessage: null,
                          };
                        });
                      }}>
                      {unitOption.label}
                    </Chip>
                  );
                })}
              </View>
            )}

            {checkItemDialog?.errorMessage ? (
              <HelperText type="error" visible>
                {t(checkItemDialog.errorMessage)}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCheckItemDialog(null)}>{t('common.cancel')}</Button>
            <Button onPress={() => void handleSubmitCheckItem()}>{t('common.confirm')}</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={isClearDialogVisible} onDismiss={() => setIsClearDialogVisible(false)}>
          <Dialog.Title>{t('shopping.clearTitle')}</Dialog.Title>
          <Dialog.Content>
            <Text>{t('shopping.clearBody')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsClearDialogVisible(false)}>{t('common.cancel')}</Button>
            <DangerButton onPress={() => void handleConfirmClearList()}>{t('shopping.clear')}</DangerButton>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={isFinishDialogVisible} onDismiss={() => setIsFinishDialogVisible(false)}>
          <Dialog.Title>{t('shopping.finishTitle')}</Dialog.Title>
          <Dialog.Content>
            <Text>{t('shopping.finishBody')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setIsFinishDialogVisible(false)}>{t('common.cancel')}</Button>
            <Button onPress={() => void handleConfirmFinishList()}>{t('shopping.finishShort')}</Button>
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
  summaryCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  summaryContent: {
    gap: spacing.xs,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: spacing.sm,
    paddingBottom: 96,
  },
  groupCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  groupCardContent: {
    gap: spacing.sm + 2,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // La bordure garde la pastille visible quelle que soit la couleur de cat?gorie.
  categoryDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.outline,
  },
  shoppingItemRow: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.input,
    padding: spacing.sm + 2,
    gap: spacing.sm,
  },
  shoppingItemRowChecked: {
    backgroundColor: colors.primaryContainer,
    borderColor: colors.primary,
  },
  shoppingItemMain: {
    gap: spacing.xs + 2,
  },
  shoppingItemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs + 2,
  },
  shoppingItemActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dialogContent: {
    gap: spacing.sm,
  },
  optionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
  },
}));
