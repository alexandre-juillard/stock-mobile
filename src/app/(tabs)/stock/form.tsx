import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Image, ScrollView, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, HelperText, Snackbar, Text, TextInput } from 'react-native-paper';

import { DateField } from '@/components/ui/date-field';
import { MutedText } from '@/components/ui/muted-text';
import { PendingSyncCard } from '@/components/ui/pending-sync-card';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { STOCK_ROUTE } from '@/constants/routes';
import { radius, spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { useGetCategories } from '@/services/api/generated/catégories/catégories';
import type { CategoryResponse, StockItemResponse } from '@/services/api/generated/model';
import {
  useCreateProduct,
  useGetProduct,
  useUploadProductPhoto,
  useUpdateProduct,
} from '@/services/api/generated/produits/produits';
import {
  useGetQuantityTypes,
  useGetUnitsByType,
} from '@/services/api/generated/référentiel-quantités/référentiel-quantités';
import type { ListStockItemsQueryResult } from '@/services/api/generated/stock/stock';
import {
  useCreateStockItem,
  useListStockItems,
  useUpdateExpiration,
  useUpdateQuantity,
  useUpdateThreshold,
} from '@/services/api/generated/stock/stock';
import { queryKeys } from '@/services/api/query-keys';
import { invalidateStockAndProductsQueries } from '@/services/api/query-invalidations';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingStockFormSubmission,
  flushPendingStockFormSubmissions,
  getPendingStockFormSubmissionsCount,
  type EnqueuePendingStockFormSubmissionInput,
  type PendingPhotoSelection,
  type PendingStockFormSubmission,
} from '@/services/offline/stock-form-submissions-queue';
import { mapErrorToUi } from '@/utils/error-mapper';
import { parseDecimalInput } from '@/utils/format';
import { getFirstRouteParam } from '@/utils/route-params';
import { toUploadFile } from '@/utils/upload-file';
import { stockFormSchema, type StockFormValues } from '@/utils/validation';

const DEFAULT_FORM_VALUES: StockFormValues = {
  productName: '',
  categoryId: '',
  quantityTypeId: '',
  baseUnitId: '',
  quantity: '',
  lowThreshold: '',
  expirationDate: '',
};

interface OptimisticEditPayload {
  stockItemId: string;
  productName: string;
  category?: CategoryResponse;
  quantity: number;
  lowThreshold?: number;
  expirationDate?: string;
}

function toDateInputValue(value: string | undefined): string {
  if (!value) {
    return '';
  }

  const trimmed = value.trim();
  return trimmed.includes('T') ? trimmed.slice(0, 10) : trimmed;
}

function parseOptionalNumberInput(value: string | undefined): number | undefined {
  if (!value || !value.trim()) {
    return undefined;
  }

  return parseDecimalInput(value);
}

function normalizeOptionalDateInput(value: string | undefined): string | undefined {
  if (!value || !value.trim()) {
    return undefined;
  }

  return value.trim();
}

function toPendingPhotoSelection(asset: ImagePicker.ImagePickerAsset): PendingPhotoSelection {
  return {
    uri: asset.uri,
    mimeType: asset.mimeType ?? null,
    fileName: asset.fileName ?? null,
  };
}

function patchStockItemInResponse<T extends { data: StockItemResponse[] }>(
  response: T | undefined,
  payload: OptimisticEditPayload
): T | undefined {
  if (!response) {
    return response;
  }

  let hasUpdated = false;
  const nextItems = response.data.map((item) => {
    if (item.id !== payload.stockItemId) {
      return item;
    }

    hasUpdated = true;
    return {
      ...item,
      quantity: payload.quantity,
      lowThreshold: payload.lowThreshold,
      expirationDate: payload.expirationDate,
      product: item.product
        ? {
            ...item.product,
            name: payload.productName,
            category: payload.category ?? item.product.category,
          }
        : {
            name: payload.productName,
            category: payload.category,
          },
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

function applyOptimisticEditUpdate(queryClient: QueryClient, payload: OptimisticEditPayload): void {
  queryClient.setQueriesData<ListStockItemsQueryResult>(
    { queryKey: queryKeys.stock.listPrefix },
    (current) => patchStockItemInResponse(current, payload)
  );

  queryClient.setQueriesData<ListStockItemsQueryResult>(
    { queryKey: queryKeys.stock.expiring },
    (current) => patchStockItemInResponse(current, payload)
  );
}

export default function StockItemFormScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const { stockItemId: stockItemIdParam } =
    useLocalSearchParams<{ stockItemId?: string | string[] }>();
  const stockItemId = useMemo(() => getFirstRouteParam(stockItemIdParam), [stockItemIdParam]);
  const isEditing = Boolean(stockItemId);

  const [selectedPhoto, setSelectedPhoto] = useState<PendingPhotoSelection | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [isPickingPhoto, setIsPickingPhoto] = useState(false);

  const categoriesQuery = useGetCategories();
  const quantityTypesQuery = useGetQuantityTypes();
  const stockItemsQuery = useListStockItems();

  const stockItem = useMemo(() => {
    if (!isEditing || !stockItemId) {
      return null;
    }

    return (stockItemsQuery.data?.data ?? []).find((item) => item.id === stockItemId) ?? null;
  }, [isEditing, stockItemId, stockItemsQuery.data]);

  const productId = stockItem?.product?.id ?? '';
  const productQuery = useGetProduct(productId, {
    query: {
      enabled: isEditing && Boolean(productId),
    },
  });

  const {
    data: pendingSubmissionsCount = 0,
    refetch: refreshPendingSubmissionsCount,
  } = useQuery({
    queryKey: ['offline-stock-form-submissions-count'],
    queryFn: getPendingStockFormSubmissionsCount,
  });

  const defaultCategoryId = categoriesQuery.data?.data.find((category) => category.isDefault)?.id ?? '';

  const initialFormValues = useMemo<StockFormValues>(() => {
    if (!isEditing) {
      return { ...DEFAULT_FORM_VALUES, categoryId: defaultCategoryId };
    }

    if (!stockItem) {
      return DEFAULT_FORM_VALUES;
    }

    return {
      productName: stockItem.product?.name ?? '',
      categoryId: stockItem.product?.category?.id ?? '',
      quantityTypeId: productQuery.data?.data.quantityType?.id ?? '',
      baseUnitId: productQuery.data?.data.baseUnit?.id ?? stockItem.product?.baseUnit?.id ?? '',
      quantity:
        typeof stockItem.quantity === 'number' && !Number.isNaN(stockItem.quantity)
          ? String(stockItem.quantity)
          : '',
      lowThreshold:
        typeof stockItem.lowThreshold === 'number' && !Number.isNaN(stockItem.lowThreshold)
          ? String(stockItem.lowThreshold)
          : '',
      expirationDate: toDateInputValue(stockItem.expirationDate),
    };
  }, [defaultCategoryId, isEditing, productQuery.data, stockItem]);

  const { control, handleSubmit, formState, setValue, setError, clearErrors } =
    useForm<StockFormValues>({
      resolver: zodResolver(stockFormSchema),
      values: initialFormValues,
    });

  const selectedCategoryId = useWatch({ control, name: 'categoryId' }) ?? '';
  const selectedQuantityTypeId = useWatch({ control, name: 'quantityTypeId' }) ?? '';
  const selectedBaseUnitId = useWatch({ control, name: 'baseUnitId' }) ?? '';

  const unitsQuery = useGetUnitsByType(selectedQuantityTypeId, {
    query: {
      enabled: !isEditing && Boolean(selectedQuantityTypeId),
    },
  });

  const createProductMutation = useCreateProduct();
  const updateProductMutation = useUpdateProduct();
  const uploadProductPhotoMutation = useUploadProductPhoto();
  const createStockItemMutation = useCreateStockItem();
  const updateQuantityMutation = useUpdateQuantity();
  const updateThresholdMutation = useUpdateThreshold();
  const updateExpirationMutation = useUpdateExpiration();

  const isSubmitting =
    isSyncingQueue ||
    isPickingPhoto ||
    createProductMutation.isPending ||
    updateProductMutation.isPending ||
    uploadProductPhotoMutation.isPending ||
    createStockItemMutation.isPending ||
    updateQuantityMutation.isPending ||
    updateThresholdMutation.isPending ||
    updateExpirationMutation.isPending;

  const categoryById = useMemo(() => {
    const categoryMap = new Map<string, CategoryResponse>();

    for (const category of categoriesQuery.data?.data ?? []) {
      if (!category.id) {
        continue;
      }

      categoryMap.set(category.id, category);
    }

    return categoryMap;
  }, [categoriesQuery.data]);

  const uploadProductPhotoIfNeeded = useCallback(
    async (targetProductId: string, photo: PendingPhotoSelection | undefined) => {
      if (!photo?.uri) {
        return;
      }

      await uploadProductPhotoMutation.mutateAsync({
        id: targetProductId,
        data: {
          file: await toUploadFile(photo, 'photo'),
        },
      });
    },
    [uploadProductPhotoMutation]
  );

  const executeOnlineSubmission = useCallback(
    async (submission: PendingStockFormSubmission | EnqueuePendingStockFormSubmissionInput) => {
      if (submission.mode === 'create') {
        const createdProduct = await createProductMutation.mutateAsync({
          data: {
            name: submission.productName,
            categoryId: submission.categoryId,
            quantityTypeId: submission.quantityTypeId,
            baseUnitId: submission.baseUnitId,
          },
        });

        const createdProductId = createdProduct.data.id;
        if (!createdProductId) {
          throw new Error(t('errors.unexpected'));
        }

        await createStockItemMutation.mutateAsync({
          data: {
            productId: createdProductId,
            quantity: submission.quantity,
            lowThreshold: submission.lowThreshold,
            expirationDate: submission.expirationDate,
          },
        });

        await uploadProductPhotoIfNeeded(createdProductId, submission.photo);
        return;
      }

      await updateProductMutation.mutateAsync({
        id: submission.productId,
        data: {
          name: submission.productName,
          categoryId: submission.categoryId,
        },
      });

      await updateQuantityMutation.mutateAsync({
        id: submission.stockItemId,
        data: {
          quantity: submission.quantity,
        },
      });

      await updateThresholdMutation.mutateAsync({
        id: submission.stockItemId,
        data: {
          lowThreshold: submission.lowThreshold,
        },
      });

      if (submission.expirationChanged !== false) {
        await updateExpirationMutation.mutateAsync({
          id: submission.stockItemId,
          data: {
            expirationDate: submission.expirationDate,
          },
        });
      }

      await uploadProductPhotoIfNeeded(submission.productId, submission.photo);
    },
    [
      createProductMutation,
      createStockItemMutation,
      updateProductMutation,
      updateQuantityMutation,
      updateThresholdMutation,
      updateExpirationMutation,
      uploadProductPhotoIfNeeded,
      t,
    ]
  );

  const handleFlushPendingSubmissions = useCallback(async () => {
    if (isOffline || isSyncingQueue) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const result = await flushPendingStockFormSubmissions(async (submission) => {
        await executeOnlineSubmission(submission);
      });

      if (result.syncedCount > 0) {
        await invalidateStockAndProductsQueries(queryClient);
      }

      await refreshPendingSubmissionsCount();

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
    executeOnlineSubmission,
    isOffline,
    isSyncingQueue,
    queryClient,
    refreshPendingSubmissionsCount,
    t,
  ]);

  const handlePickPhoto = useCallback(async () => {
    setIsPickingPhoto(true);

    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permissionResult.granted) {
        setSnackbarMessage(t('stock.form.galleryPermission'));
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

      setSelectedPhoto(toPendingPhotoSelection(pickerResult.assets[0]));
    } catch (error) {
      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsPickingPhoto(false);
    }
  }, [t]);

  const handleRetryLoading = useCallback(() => {
    categoriesQuery.refetch();
    quantityTypesQuery.refetch();
    stockItemsQuery.refetch();
    if (productId) {
      productQuery.refetch();
    }
  }, [categoriesQuery, productId, productQuery, quantityTypesQuery, stockItemsQuery]);

  const handleSubmitForm = handleSubmit(async (values) => {
    const productName = values.productName.trim();
    const categoryId = values.categoryId;
    const quantityTypeId = values.quantityTypeId?.trim() ?? '';
    const baseUnitId = values.baseUnitId?.trim() ?? '';
    const quantity = parseDecimalInput(values.quantity);
    const lowThreshold = parseOptionalNumberInput(values.lowThreshold);
    const expirationDate = normalizeOptionalDateInput(values.expirationDate);

    if (!isEditing && !quantityTypeId) {
      setError('quantityTypeId', {
        type: 'manual',
        message: 'validation.quantityTypeRequired',
      });
      return;
    }

    if (!isEditing && !baseUnitId) {
      setError('baseUnitId', {
        type: 'manual',
        message: 'validation.baseUnitRequired',
      });
      return;
    }

    if (isEditing && (!stockItemId || !productId)) {
      setSnackbarMessage(t('stock.detail.missingId'));
      return;
    }

    const submission: EnqueuePendingStockFormSubmissionInput = isEditing
      ? {
          mode: 'edit',
          stockItemId: stockItemId!,
          productId,
          productName,
          categoryId,
          quantity,
          lowThreshold,
          expirationDate,
          photo: selectedPhoto ?? undefined,
          expirationChanged: expirationDate !== normalizeOptionalDateInput(initialFormValues.expirationDate),
          quantityTypeId: quantityTypeId || undefined,
          baseUnitId: baseUnitId || undefined,
        }
      : {
          mode: 'create',
          productName,
          categoryId,
          quantityTypeId,
          baseUnitId,
          quantity,
          lowThreshold,
          expirationDate,
          photo: selectedPhoto ?? undefined,
        };

    const category = categoryById.get(categoryId);

    if (isOffline) {
      await enqueuePendingStockFormSubmission(submission);

      if (submission.mode === 'edit') {
        applyOptimisticEditUpdate(queryClient, {
          stockItemId: submission.stockItemId,
          productName: submission.productName,
          category,
          quantity: submission.quantity,
          lowThreshold: submission.lowThreshold,
          expirationDate: submission.expirationDate,
        });
      }

      await refreshPendingSubmissionsCount();
      await invalidateStockAndProductsQueries(queryClient);
      router.dismissTo(STOCK_ROUTE);
      return;
    }

    try {
      await executeOnlineSubmission(submission);
      await invalidateStockAndProductsQueries(queryClient);
      await refreshPendingSubmissionsCount();
      router.dismissTo(STOCK_ROUTE);
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueuePendingStockFormSubmission(submission);

        if (submission.mode === 'edit') {
          applyOptimisticEditUpdate(queryClient, {
            stockItemId: submission.stockItemId,
            productName: submission.productName,
            category,
            quantity: submission.quantity,
            lowThreshold: submission.lowThreshold,
            expirationDate: submission.expirationDate,
          });
        }

        await refreshPendingSubmissionsCount();
        await invalidateStockAndProductsQueries(queryClient);
        router.dismissTo(STOCK_ROUTE);
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    }
  });

  const categories = categoriesQuery.data?.data ?? [];
  const quantityTypes = quantityTypesQuery.data?.data ?? [];
  const quantityUnits = unitsQuery.data?.data ?? [];

  const quantityTypeLabel =
    productQuery.data?.data.quantityType?.label ?? productQuery.data?.data.quantityType?.code ?? '';

  const baseUnitLabel =
    productQuery.data?.data.baseUnit?.label ??
    productQuery.data?.data.baseUnit?.code ??
    stockItem?.product?.baseUnit?.label ??
    stockItem?.product?.baseUnit?.code ??
    '';

  const isLoadingData =
    categoriesQuery.isLoading ||
    (isEditing && stockItemsQuery.isLoading) ||
    (!isEditing && quantityTypesQuery.isLoading) ||
    (isEditing && Boolean(productId) && productQuery.isLoading);

  const hasLoadingError =
    categoriesQuery.isError ||
    (isEditing && stockItemsQuery.isError) ||
    (!isEditing && quantityTypesQuery.isError) ||
    (isEditing && Boolean(productId) && productQuery.isError);

  if (isEditing && !stockItemId) {
    return (
      <ScreenShell title={t('stock.form.editTitle')}>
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
      title={isEditing ? t('stock.form.editTitle') : t('stock.form.createTitle')}>
      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingSubmissionsCount > 0 ? (
        <PendingSyncCard
          messages={[t('offline.pendingCount', { count: pendingSubmissionsCount })]}
          canSync={!isOffline}
          onSync={() => void handleFlushPendingSubmissions()}
          isSyncing={isSyncingQueue}
          disabled={isSubmitting}
        />
      ) : null}

      {isLoadingData ? (
        <StateMessage message={t('common.loading')}>
          <ActivityIndicator size="small" />
        </StateMessage>
      ) : hasLoadingError ? (
        <StateMessage
          tone="error"
          icon="alert-circle-outline"
          message={
            mapErrorToUi(
              categoriesQuery.error ?? stockItemsQuery.error ?? quantityTypesQuery.error ?? productQuery.error
            ).message
          }>
          <Button mode="outlined" onPress={handleRetryLoading}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : isEditing && !stockItem ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={t('stock.detail.notFound')}>
          <Button mode="outlined" onPress={() => router.dismissTo(STOCK_ROUTE)}>
            {t('stock.backToStock')}
          </Button>
        </StateMessage>
      ) : isEditing && !productId ? (
        <StateMessage
          tone="error"
          icon="alert-circle-outline"
          message={t('stock.detail.missingId')}>
          <Button mode="outlined" onPress={() => router.dismissTo(STOCK_ROUTE)}>
            {t('stock.backToStock')}
          </Button>
        </StateMessage>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Card style={styles.formCard}>
            <Card.Content style={styles.formCardContent}>
              <Controller
                control={control}
                name="productName"
                render={({ field: { value, onBlur, onChange } }) => (
                  <TextInput
                    mode="outlined"
                    label={t('stock.form.productName')}
                    value={value}
                    onBlur={onBlur}
                    onChangeText={onChange}
                    error={Boolean(formState.errors.productName)}
                  />
                )}
              />
              <HelperText type="error" visible={Boolean(formState.errors.productName)}>
                {formState.errors.productName?.message ? t(formState.errors.productName.message) : null}
              </HelperText>

              <Text variant="labelLarge">{t('stock.category')}</Text>
              <View style={styles.chipsContainer}>
                {categories.map((category) => {
                  if (!category.id) {
                    return null;
                  }

                  const isSelected = selectedCategoryId === category.id;

                  return (
                    <Chip
                      key={category.id}
                      selected={isSelected}
                      mode={isSelected ? 'flat' : 'outlined'}
                      icon={() => (
                        <View style={[styles.categoryDot, { backgroundColor: category.color }]} />
                      )}
                      onPress={() => {
                        setValue('categoryId', category.id!, {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                        clearErrors('categoryId');
                      }}>
                      {category.name}
                    </Chip>
                  );
                })}
              </View>
              <HelperText type="error" visible={Boolean(formState.errors.categoryId)}>
                {formState.errors.categoryId?.message ? t(formState.errors.categoryId.message) : null}
              </HelperText>

              {isEditing ? (
                <>
                  <TextInput mode="outlined" label={t('stock.form.quantityType')} value={quantityTypeLabel} disabled />
                  <TextInput mode="outlined" label={t('stock.form.baseUnit')} value={baseUnitLabel} disabled />
                  <HelperText type="info" visible>
                    {t('stock.form.unitLocked')}
                  </HelperText>
                </>
              ) : (
                <>
                  <Text variant="labelLarge">{t('stock.form.quantityType')}</Text>
                  <View style={styles.chipsContainer}>
                    {quantityTypes.map((type) => {
                      if (!type.id) {
                        return null;
                      }

                      const isSelected = selectedQuantityTypeId === type.id;

                      return (
                        <Chip
                          key={type.id}
                          selected={isSelected}
                          mode={isSelected ? 'flat' : 'outlined'}
                          onPress={() => {
                            setValue('quantityTypeId', type.id!, {
                              shouldDirty: true,
                              shouldValidate: true,
                            });
                            setValue('baseUnitId', '', {
                              shouldDirty: true,
                              shouldValidate: true,
                            });
                            clearErrors(['quantityTypeId', 'baseUnitId']);
                          }}>
                          {type.label ?? type.code}
                        </Chip>
                      );
                    })}
                  </View>
                  <HelperText type="error" visible={Boolean(formState.errors.quantityTypeId)}>
                    {formState.errors.quantityTypeId?.message ? t(formState.errors.quantityTypeId.message) : null}
                  </HelperText>

                  <Text variant="labelLarge">{t('stock.form.baseUnit')}</Text>
                  {selectedQuantityTypeId ? (
                    <View style={styles.chipsContainer}>
                      {quantityUnits.map((unit) => {
                        if (!unit.id) {
                          return null;
                        }

                        const isSelected = selectedBaseUnitId === unit.id;

                        return (
                          <Chip
                            key={unit.id}
                            selected={isSelected}
                            mode={isSelected ? 'flat' : 'outlined'}
                            onPress={() => {
                              setValue('baseUnitId', unit.id!, {
                                shouldDirty: true,
                                shouldValidate: true,
                              });
                              clearErrors('baseUnitId');
                            }}>
                            {unit.label ?? unit.code}
                          </Chip>
                        );
                      })}
                    </View>
                  ) : (
                    <MutedText>{t('stock.form.chooseTypeFirst')}</MutedText>
                  )}
                  <HelperText type="error" visible={Boolean(formState.errors.baseUnitId)}>
                    {formState.errors.baseUnitId?.message ? t(formState.errors.baseUnitId.message) : null}
                  </HelperText>
                </>
              )}

              <Controller
                control={control}
                name="quantity"
                render={({ field: { value, onBlur, onChange } }) => (
                  <TextInput
                    mode="outlined"
                    label={t('stock.quantity')}
                    value={value}
                    onBlur={onBlur}
                    onChangeText={onChange}
                    keyboardType="decimal-pad"
                    error={Boolean(formState.errors.quantity)}
                  />
                )}
              />
              <HelperText type="error" visible={Boolean(formState.errors.quantity)}>
                {formState.errors.quantity?.message ? t(formState.errors.quantity.message) : null}
              </HelperText>

              <Controller
                control={control}
                name="lowThreshold"
                render={({ field: { value, onBlur, onChange } }) => (
                  <TextInput
                    mode="outlined"
                    label={t('stock.form.lowThresholdOptional')}
                    value={value ?? ''}
                    onBlur={onBlur}
                    onChangeText={onChange}
                    keyboardType="decimal-pad"
                    error={Boolean(formState.errors.lowThreshold)}
                  />
                )}
              />
              <HelperText type="error" visible={Boolean(formState.errors.lowThreshold)}>
                {formState.errors.lowThreshold?.message ? t(formState.errors.lowThreshold.message) : null}
              </HelperText>

              <Controller
                control={control}
                name="expirationDate"
                render={({ field: { value, onChange } }) => (
                  <DateField
                    label={t('stock.form.expirationOptional')}
                    value={value ?? ''}
                    onChange={onChange}
                    error={Boolean(formState.errors.expirationDate)}
                    minimumDate={new Date()}
                  />
                )}
              />
              <HelperText type="error" visible={Boolean(formState.errors.expirationDate)}>
                {formState.errors.expirationDate?.message ? t(formState.errors.expirationDate.message) : null}
              </HelperText>

              <Card mode="outlined" style={styles.photoCard}>
                <Card.Content style={styles.photoContent}>
                  <Text variant="labelLarge">{t('stock.form.photoOptional')}</Text>

                  {selectedPhoto?.uri ? (
                    <Image source={{ uri: selectedPhoto.uri }} style={styles.photoPreview} resizeMode="cover" />
                  ) : (
                    <MutedText>{t('stock.form.noPhotoSelected')}</MutedText>
                  )}

                  <View style={styles.photoButtonsRow}>
                    <Button
                      mode="outlined"
                      icon="image"
                      onPress={() => void handlePickPhoto()}
                      loading={isPickingPhoto}
                      disabled={isSubmitting}>
                      {t('stock.form.choosePhoto')}
                    </Button>
                    {selectedPhoto?.uri ? (
                      <Button mode="text" onPress={() => setSelectedPhoto(null)} disabled={isSubmitting}>
                        {t('stock.form.removePhoto')}
                      </Button>
                    ) : null}
                  </View>
                </Card.Content>
              </Card>

              <Button
                mode="contained"
                onPress={() => void handleSubmitForm()}
                loading={isSubmitting}
                disabled={isSubmitting}>
                {isEditing ? t('stock.form.saveChanges') : t('stock.form.addToStock')}
              </Button>

              <Button
                mode="text"
                onPress={() => router.dismissTo(STOCK_ROUTE)}
                disabled={isSubmitting}>
                {t('common.cancel')}
              </Button>
            </Card.Content>
          </Card>
        </ScrollView>
      )}

      <Snackbar visible={Boolean(snackbarMessage)} onDismiss={() => setSnackbarMessage(null)} duration={4500}>
        {snackbarMessage}
      </Snackbar>
    </ScreenShell>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  scrollContent: {
    paddingBottom: spacing.xxl,
  },
  formCard: {
    borderRadius: radius.cardLarge,
  },
  formCardContent: {
    gap: spacing.sm,
  },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  categoryDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  photoCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  photoContent: {
    gap: spacing.sm + 2,
  },
  photoPreview: {
    width: '100%',
    height: 180,
    borderRadius: radius.input,
    backgroundColor: colors.surfaceVariant,
  },
  photoButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
}));
