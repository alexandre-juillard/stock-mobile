import { zodResolver } from '@hookform/resolvers/zod';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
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
import { StateMessage } from '@/components/ui/state-message';
import { RECIPES_ROUTE } from '@/constants/routes';
import { radius, spacing } from '@/constants/theme';
import { makeStyles } from '@/hooks/use-app-theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import type {
  ProductResponse,
  RecipeDetailResponse,
} from '@/services/api/generated/model';
import { useListProducts } from '@/services/api/generated/produits/produits';
import {
  addIngredient,
  createRecipe,
  deleteIngredient,
  getRecipe,
  updateIngredient,
  updateRecipe,
  useGetRecipe,
} from '@/services/api/generated/recettes/recettes';
import { useGetUnitsByType } from '@/services/api/generated/référentiel-quantités/référentiel-quantités';
import { useListStockItems } from '@/services/api/generated/stock/stock';
import { shouldQueueAfterError } from '@/services/offline/offline-queue';
import {
  enqueuePendingRecipeFormSubmission,
  flushPendingRecipeFormSubmissions,
  getPendingRecipeFormSubmissionsCount,
  type EnqueuePendingRecipeFormSubmissionInput,
  type PendingRecipeFormSubmission,
  type RecipeFormSubmissionIngredient,
} from '@/services/offline/recipe-form-submissions-queue';
import { invalidateRecipeFormQueries } from '@/services/api/query-invalidations';
import { mapErrorToUi } from '@/utils/error-mapper';
import { formatNumber, parseDecimalInput } from '@/utils/format';
import { getFirstRouteParam } from '@/utils/route-params';
import {
  recipeFormSchema,
  type RecipeFormValues,
  type RecipeIngredientFormValues,
} from '@/utils/validation';

const DEFAULT_RECIPE_FORM_VALUES: RecipeFormValues = {
  name: '',
  ingredients: [],
};

interface IngredientDialogState {
  index: number | null;
  productId: string;
  quantity: string;
  unitId: string;
  unitLabel: string;
  productSearchQuery: string;
  errorMessage: string | null;
}

interface UnitOption {
  id: string;
  label: string;
}

function toRecipeFormValuesFromDetail(recipeDetail: RecipeDetailResponse): RecipeFormValues {
  const ingredients: RecipeIngredientFormValues[] = (recipeDetail.ingredients ?? [])
    .map((ingredient) => {
      const productId = ingredient.product?.id ?? '';
      const productName = ingredient.product?.name ?? '';
      const unitId = ingredient.unit?.id ?? '';
      const unitLabel = ingredient.unit?.label ?? ingredient.unit?.code ?? '';
      const quantityValue =
        typeof ingredient.quantity === 'number' && Number.isFinite(ingredient.quantity)
          ? ingredient.quantity
          : Number.NaN;

      if (!productId || !productName || !unitId || !unitLabel || !Number.isFinite(quantityValue)) {
        return null;
      }

      return {
        productId,
        productName,
        quantity: quantityValue.toString(),
        unitId,
        unitLabel,
      };
    })
    .filter((item): item is RecipeIngredientFormValues => item !== null);

  return {
    name: recipeDetail.name ?? '',
    ingredients,
  };
}

function areQuantitiesEquivalent(first: number, second: number): boolean {
  return Math.abs(first - second) < 0.0001;
}

function toSubmissionPayload(
  formValues: RecipeFormValues,
  isEditing: boolean,
  recipeId: string | null
): EnqueuePendingRecipeFormSubmissionInput {
  const ingredients: RecipeFormSubmissionIngredient[] = formValues.ingredients.map((ingredient) => ({
    productId: ingredient.productId,
    quantity: parseDecimalInput(ingredient.quantity),
    unitId: ingredient.unitId,
  }));

  if (isEditing && recipeId) {
    return {
      mode: 'edit',
      recipeId,
      name: formValues.name.trim(),
      ingredients,
    };
  }

  return {
    mode: 'create',
    name: formValues.name.trim(),
    ingredients,
  };
}

async function executeRecipeFormSubmissionOnline(
  submission: PendingRecipeFormSubmission | EnqueuePendingRecipeFormSubmissionInput
): Promise<string | null> {
  if (submission.mode === 'create') {
    const createResponse = await createRecipe({
      name: submission.name,
      ingredients: submission.ingredients,
    });

    return createResponse.data.id ?? null;
  }

  const recipeId = submission.recipeId;

  await updateRecipe(recipeId, {
    name: submission.name,
  });

  const currentDetailResponse = await getRecipe(recipeId);
  const currentIngredients = currentDetailResponse.data.ingredients ?? [];

  const currentByProductId = new Map<string, { quantity: number; unitId: string }>();

  for (const ingredient of currentIngredients) {
    const productId = ingredient.product?.id;
    const unitId = ingredient.unit?.id;
    const quantity =
      typeof ingredient.quantity === 'number' && Number.isFinite(ingredient.quantity)
        ? ingredient.quantity
        : null;

    if (!productId || !unitId || quantity === null) {
      continue;
    }

    currentByProductId.set(productId, {
      quantity,
      unitId,
    });
  }

  const targetByProductId = new Map<string, RecipeFormSubmissionIngredient>();

  for (const ingredient of submission.ingredients) {
    targetByProductId.set(ingredient.productId, ingredient);

    const currentIngredient = currentByProductId.get(ingredient.productId);
    if (!currentIngredient) {
      await addIngredient(recipeId, {
        productId: ingredient.productId,
        quantity: ingredient.quantity,
        unitId: ingredient.unitId,
      });
      continue;
    }

    const hasUnitChanged = currentIngredient.unitId !== ingredient.unitId;
    const hasQuantityChanged = !areQuantitiesEquivalent(currentIngredient.quantity, ingredient.quantity);

    if (hasUnitChanged || hasQuantityChanged) {
      await updateIngredient(recipeId, ingredient.productId, {
        quantity: ingredient.quantity,
        unitId: ingredient.unitId,
      });
    }
  }

  for (const [productId] of currentByProductId.entries()) {
    if (targetByProductId.has(productId)) {
      continue;
    }

    await deleteIngredient(recipeId, productId);
  }

  return recipeId;
}

function toUnitOptions(
  selectedProduct: ProductResponse | null,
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

  const baseUnitId = selectedProduct?.baseUnit?.id;
  if (!baseUnitId) {
    return [];
  }

  return [
    {
      id: baseUnitId,
      label: selectedProduct?.baseUnit?.label ?? selectedProduct?.baseUnit?.code ?? baseUnitId,
    },
  ];
}

export default function RecipeFormScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOffline = useIsOffline();
  const styles = useStyles();

  const { recipeId: recipeIdParam } = useLocalSearchParams<{ recipeId?: string | string[] }>();
  const recipeId = useMemo(() => getFirstRouteParam(recipeIdParam), [recipeIdParam]);
  const isEditing = Boolean(recipeId);

  const [ingredientDialog, setIngredientDialog] = useState<IngredientDialogState | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [isSubmittingRecipe, setIsSubmittingRecipe] = useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  const recipeQuery = useGetRecipe(recipeId ?? '', {
    query: {
      enabled: isEditing && Boolean(recipeId),
    },
  });
  const productsQuery = useListProducts({ visible: true });
  const stockItemsQuery = useListStockItems();

  const {
    data: pendingSubmissionsCount = 0,
    refetch: refreshPendingSubmissionsCount,
  } = useQuery({
    queryKey: ['offline-recipe-form-submissions-count'],
    queryFn: getPendingRecipeFormSubmissionsCount,
  });

  const initialFormValues = useMemo<RecipeFormValues>(() => {
    if (!isEditing) {
      return DEFAULT_RECIPE_FORM_VALUES;
    }

    if (!recipeQuery.data?.data) {
      return {
        name: '',
        ingredients: [],
      };
    }

    return toRecipeFormValuesFromDetail(recipeQuery.data.data);
  }, [isEditing, recipeQuery.data]);

  const { control, handleSubmit, formState, setError, clearErrors } = useForm<RecipeFormValues>({
    resolver: zodResolver(recipeFormSchema),
    values: initialFormValues,
  });

  const { fields, append, update, remove } = useFieldArray({
    control,
    name: 'ingredients',
  });

  const watchedIngredientsValue = useWatch({ control, name: 'ingredients' });
  const watchedIngredients = useMemo(
    () => watchedIngredientsValue ?? [],
    [watchedIngredientsValue]
  );

  const stockProductIds = useMemo(() => {
    return new Set(
      (stockItemsQuery.data?.data ?? [])
        .map((stockItem) => stockItem.product?.id)
        .filter((productId): productId is string => Boolean(productId))
    );
  }, [stockItemsQuery.data]);

  const selectableProducts = useMemo(() => {
    const hasStockSnapshot = stockItemsQuery.data !== undefined;
    const products = productsQuery.data?.data ?? [];

    return products
      .filter((product) => Boolean(product.id) && Boolean(product.name))
      .filter((product) => !hasStockSnapshot || stockProductIds.has(product.id!))
      .sort((first, second) => {
        return (first.name ?? '').localeCompare(second.name ?? '', undefined, { sensitivity: 'base' });
      });
  }, [productsQuery.data, stockItemsQuery.data, stockProductIds]);

  const selectableProductsById = useMemo(() => {
    const map = new Map<string, ProductResponse>();

    for (const product of selectableProducts) {
      if (!product.id) {
        continue;
      }

      map.set(product.id, product);
    }

    return map;
  }, [selectableProducts]);

  const selectedIngredientProductId = ingredientDialog?.productId ?? '';

  const selectedIngredientProduct = useMemo(() => {
    if (!selectedIngredientProductId) {
      return null;
    }

    return selectableProductsById.get(selectedIngredientProductId) ?? null;
  }, [selectableProductsById, selectedIngredientProductId]);

  const selectedIngredientQuantityTypeId = selectedIngredientProduct?.quantityType?.id ?? '';

  const unitsByTypeQuery = useGetUnitsByType(selectedIngredientQuantityTypeId, {
    query: {
      enabled: Boolean(ingredientDialog) && Boolean(selectedIngredientQuantityTypeId),
    },
  });

  const unitOptions = useMemo(() => {
    return toUnitOptions(selectedIngredientProduct, unitsByTypeQuery.data?.data);
  }, [selectedIngredientProduct, unitsByTypeQuery.data]);

  const filteredProductOptions = useMemo(() => {
    if (!ingredientDialog) {
      return [];
    }

    const normalizedSearch = ingredientDialog.productSearchQuery.trim().toLowerCase();

    return selectableProducts.filter((product) => {
      if (!product.id) {
        return false;
      }

      const isUsedByAnotherIngredient = watchedIngredients.some((ingredient, index) => {
        if (index === ingredientDialog.index) {
          return false;
        }

        return ingredient.productId === product.id;
      });

      if (isUsedByAnotherIngredient) {
        return false;
      }

      if (!normalizedSearch) {
        return true;
      }

      return (product.name ?? '').toLowerCase().includes(normalizedSearch);
    });
  }, [ingredientDialog, selectableProducts, watchedIngredients]);

  const isSubmitting = isSubmittingRecipe || isSyncingQueue;

  const openAddIngredientDialog = useCallback(() => {
    setIngredientDialog({
      index: null,
      productId: '',
      quantity: '',
      unitId: '',
      unitLabel: '',
      productSearchQuery: '',
      errorMessage: null,
    });
  }, []);

  const openEditIngredientDialog = useCallback(
    (index: number) => {
      const ingredient = watchedIngredients[index];
      if (!ingredient) {
        return;
      }

      setIngredientDialog({
        index,
        productId: ingredient.productId,
        quantity: ingredient.quantity,
        unitId: ingredient.unitId,
        unitLabel: ingredient.unitLabel,
        productSearchQuery: '',
        errorMessage: null,
      });
    },
    [watchedIngredients]
  );

  const closeIngredientDialog = useCallback(() => {
    setIngredientDialog(null);
  }, []);

  const handleSelectIngredientProduct = useCallback(
    (product: ProductResponse) => {
      if (!product.id) {
        return;
      }

      const defaultUnitId = product.baseUnit?.id ?? '';
      const defaultUnitLabel = product.baseUnit?.label ?? product.baseUnit?.code ?? '';

      setIngredientDialog((currentDialog) => {
        if (!currentDialog) {
          return currentDialog;
        }

        return {
          ...currentDialog,
          productId: product.id!,
          unitId: defaultUnitId,
          unitLabel: defaultUnitLabel,
          errorMessage: null,
        };
      });

      clearErrors('ingredients');
    },
    [clearErrors]
  );

  const handleSelectIngredientUnit = useCallback((unitId: string, unitLabel: string) => {
    setIngredientDialog((currentDialog) => {
      if (!currentDialog) {
        return currentDialog;
      }

      return {
        ...currentDialog,
        unitId,
        unitLabel,
        errorMessage: null,
      };
    });
  }, []);

  const handleSaveIngredientDialog = useCallback(() => {
    if (!ingredientDialog) {
      return;
    }

    const productId = ingredientDialog.productId;
    if (!productId) {
      setIngredientDialog((currentDialog) => {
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

    const quantityNumber = parseDecimalInput(ingredientDialog.quantity);
    if (!Number.isFinite(quantityNumber) || quantityNumber <= 0) {
      setIngredientDialog((currentDialog) => {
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

    const unitId = ingredientDialog.unitId;
    if (!unitId) {
      setIngredientDialog((currentDialog) => {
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

    const duplicateIngredient = watchedIngredients.some((ingredient, index) => {
      if (index === ingredientDialog.index) {
        return false;
      }

      return ingredient.productId === productId;
    });

    if (duplicateIngredient) {
      setIngredientDialog((currentDialog) => {
        if (!currentDialog) {
          return currentDialog;
        }

        return {
          ...currentDialog,
          errorMessage: 'validation.ingredientDuplicate',
        };
      });
      return;
    }

    const selectedProduct = selectableProductsById.get(productId);
    const selectedUnit = unitOptions.find((unitOption) => unitOption.id === unitId);
    const resolvedUnitLabel =
      selectedUnit?.label ??
      ingredientDialog.unitLabel ??
      selectedProduct?.baseUnit?.label ??
      selectedProduct?.baseUnit?.code ??
      unitId;

    const nextIngredient: RecipeIngredientFormValues = {
      productId,
      productName: selectedProduct?.name ?? '',
      quantity: quantityNumber.toString(),
      unitId,
      unitLabel: resolvedUnitLabel,
    };

    if (ingredientDialog.index === null) {
      append(nextIngredient);
    } else {
      update(ingredientDialog.index, nextIngredient);
    }

    clearErrors('ingredients');
    setIngredientDialog(null);
  }, [append, clearErrors, ingredientDialog, selectableProductsById, unitOptions, update, watchedIngredients]);

  const handleRemoveIngredient = useCallback(
    (index: number) => {
      remove(index);
      clearErrors('ingredients');
    },
    [clearErrors, remove]
  );

  const handleSyncPendingSubmissions = useCallback(async () => {
    if (isOffline || isSyncingQueue) {
      return;
    }

    setIsSyncingQueue(true);

    try {
      const result = await flushPendingRecipeFormSubmissions(async (submission) => {
        await executeRecipeFormSubmissionOnline(submission);
      });

      if (result.syncedCount > 0) {
        await invalidateRecipeFormQueries(queryClient);
      }

      await refreshPendingSubmissionsCount();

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
  }, [isOffline, isSyncingQueue, queryClient, refreshPendingSubmissionsCount, t]);

  const handleSubmitRecipe = handleSubmit(async (values) => {
    if (isEditing && !recipeId) {
      setSnackbarMessage(t('recipes.detail.notFound'));
      return;
    }

    if (values.ingredients.length === 0) {
      setError('ingredients', {
        type: 'manual',
        message: 'validation.ingredientsRequired',
      });
      return;
    }

    const submissionInput = toSubmissionPayload(values, isEditing, recipeId);

    if (isOffline) {
      await enqueuePendingRecipeFormSubmission(submissionInput);
      await refreshPendingSubmissionsCount();
      setSnackbarMessage(t('offline.savedOffline'));
      router.dismissTo(RECIPES_ROUTE);
      return;
    }

    setIsSubmittingRecipe(true);

    try {
      await executeRecipeFormSubmissionOnline(submissionInput);
      await invalidateRecipeFormQueries(queryClient);
      await refreshPendingSubmissionsCount();
      router.dismissTo(RECIPES_ROUTE);
    } catch (error) {
      if (shouldQueueAfterError(error)) {
        await enqueuePendingRecipeFormSubmission(submissionInput);
        await refreshPendingSubmissionsCount();
        setSnackbarMessage(t('offline.savedAfterNetworkError'));
        router.dismissTo(RECIPES_ROUTE);
        return;
      }

      setSnackbarMessage(mapErrorToUi(error).message);
    } finally {
      setIsSubmittingRecipe(false);
    }
  });

  const handleRefreshData = useCallback(async () => {
    await Promise.all([
      productsQuery.refetch(),
      stockItemsQuery.refetch(),
      refreshPendingSubmissionsCount(),
      isEditing ? recipeQuery.refetch() : Promise.resolve(),
    ]);
  }, [isEditing, productsQuery, recipeQuery, refreshPendingSubmissionsCount, stockItemsQuery]);

  const isLoadingData =
    productsQuery.isLoading ||
    stockItemsQuery.isLoading ||
    (isEditing && recipeQuery.isLoading);

  const hasLoadingError =
    productsQuery.isError ||
    stockItemsQuery.isError ||
    (isEditing && recipeQuery.isError);

  return (
    <ScreenShell
      title={isEditing ? t('recipes.form.editTitle') : t('recipes.form.createTitle')}>
      {isOffline ? <MutedText>{t('common.offlineChangesHint')}</MutedText> : null}

      {pendingSubmissionsCount > 0 ? (
        <PendingSyncCard
          messages={[t('offline.pendingCount', { count: pendingSubmissionsCount })]}
          canSync={!isOffline}
          onSync={() => void handleSyncPendingSubmissions()}
          isSyncing={isSyncingQueue}
          disabled={isSubmitting}
        />
      ) : null}

      {isLoadingData ? (
        <StateMessage message={t('common.loading')} />
      ) : hasLoadingError ? (
        <StateMessage
          tone="error"
          icon="alert-circle-outline"
          message={mapErrorToUi(productsQuery.error ?? stockItemsQuery.error ?? recipeQuery.error).message}>
          <Button mode="outlined" onPress={() => void handleRefreshData()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : isEditing && !recipeQuery.data?.data ? (
        <StateMessage tone="error" icon="alert-circle-outline" message={t('recipes.detail.notFound')}>
          <Button mode="outlined" onPress={() => router.dismissTo(RECIPES_ROUTE)}>
            {t('recipes.backToRecipes')}
          </Button>
        </StateMessage>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Card style={styles.formCard}>
            <Card.Content style={styles.formCardContent}>
              <Controller
                control={control}
                name="name"
                render={({ field: { value, onBlur, onChange } }) => (
                  <TextInput
                    mode="outlined"
                    label={t('recipes.form.name')}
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

              <View style={styles.ingredientsHeader}>
                <Text variant="titleMedium">{t('recipes.ingredients')}</Text>
                <Button mode="text" icon="plus" onPress={openAddIngredientDialog} disabled={isSubmitting}>
                  {t('common.add')}
                </Button>
              </View>

              {fields.length === 0 ? (
                <MutedText>{t('recipes.form.firstIngredient')}</MutedText>
              ) : (
                fields.map((field, index) => {
                  const ingredient = watchedIngredients[index];
                  if (!ingredient) {
                    return null;
                  }

                  return (
                    <Card key={field.id} mode="outlined" style={styles.ingredientCard}>
                      <Card.Content style={styles.ingredientCardContent}>
                        <View style={styles.ingredientMainRow}>
                          <View style={styles.ingredientTextBlock}>
                            <Text variant="titleMedium">{ingredient.productName}</Text>
                            <MutedText>
                              {formatNumber(parseDecimalInput(ingredient.quantity), 3)} {ingredient.unitLabel}
                            </MutedText>
                          </View>
                          <MaterialCommunityIcons name="food-variant" size={18} style={styles.ingredientIcon} />
                        </View>

                        <View style={styles.ingredientActionsRow}>
                          <Button
                            mode="outlined"
                            icon="pencil"
                            onPress={() => openEditIngredientDialog(index)}
                            disabled={isSubmitting}>
                            {t('common.edit')}
                          </Button>
                          <DangerButton
                            mode="outlined"
                            icon="delete-outline"
                            onPress={() => handleRemoveIngredient(index)}
                            disabled={isSubmitting}>
                            {t('stock.form.removePhoto')}
                          </DangerButton>
                        </View>
                      </Card.Content>
                    </Card>
                  );
                })
              )}

              <HelperText type="error" visible={Boolean(formState.errors.ingredients?.message)}>
                {formState.errors.ingredients?.message ? t(formState.errors.ingredients.message) : null}
              </HelperText>

              <Button
                mode="contained"
                onPress={() => void handleSubmitRecipe()}
                loading={isSubmitting}
                disabled={isSubmitting}>
                {isEditing ? t('stock.form.saveChanges') : t('recipes.form.submitCreate')}
              </Button>

              <Button mode="text" onPress={() => router.dismissTo(RECIPES_ROUTE)} disabled={isSubmitting}>
                {t('common.cancel')}
              </Button>
            </Card.Content>
          </Card>
        </ScrollView>
      )}

      <Portal>
        <Dialog visible={Boolean(ingredientDialog)} onDismiss={closeIngredientDialog}>
          <Dialog.Title>
            {ingredientDialog?.index === null ? t('recipes.form.addIngredient') : t('recipes.form.editIngredient')}
          </Dialog.Title>
          <Dialog.Content style={styles.dialogContent}>
            <TextInput
              mode="outlined"
              label={t('stock.list.search')}
              value={ingredientDialog?.productSearchQuery ?? ''}
              onChangeText={(text) => {
                setIngredientDialog((currentDialog) => {
                  if (!currentDialog) {
                    return currentDialog;
                  }

                  return {
                    ...currentDialog,
                    productSearchQuery: text,
                  };
                });
              }}
            />

            <View style={styles.optionsWrap}>
              {filteredProductOptions.length === 0 ? (
                <MutedText>{t('recipes.form.noProduct')}</MutedText>
              ) : (
                filteredProductOptions.map((product) => {
                  if (!product.id) {
                    return null;
                  }

                  const isSelected = ingredientDialog?.productId === product.id;

                  return (
                    <Chip
                      key={product.id}
                      selected={isSelected}
                      mode={isSelected ? 'flat' : 'outlined'}
                      onPress={() => handleSelectIngredientProduct(product)}>
                      {product.name}
                    </Chip>
                  );
                })
              )}
            </View>

            <TextInput
              mode="outlined"
              label={t('stock.quantity')}
              keyboardType="decimal-pad"
              value={ingredientDialog?.quantity ?? ''}
              onChangeText={(text) => {
                setIngredientDialog((currentDialog) => {
                  if (!currentDialog) {
                    return currentDialog;
                  }

                  return {
                    ...currentDialog,
                    quantity: text,
                  };
                });
              }}
            />

            <Text variant="labelLarge">{t('recipes.form.unit')}</Text>
            {!ingredientDialog?.productId ? (
              <MutedText>{t('recipes.form.chooseProductFirst')}</MutedText>
            ) : unitsByTypeQuery.isLoading ? (
              <MutedText>{t('common.loading')}</MutedText>
            ) : unitsByTypeQuery.isError ? (
              <HelperText type="error" visible>
                {t('recipes.form.unitsError')}
              </HelperText>
            ) : (
              <View style={styles.optionsWrap}>
                {unitOptions.map((unitOption) => {
                  const isSelected = ingredientDialog?.unitId === unitOption.id;

                  return (
                    <Chip
                      key={unitOption.id}
                      selected={isSelected}
                      mode={isSelected ? 'flat' : 'outlined'}
                      onPress={() => handleSelectIngredientUnit(unitOption.id, unitOption.label)}>
                      {unitOption.label}
                    </Chip>
                  );
                })}
              </View>
            )}

            {ingredientDialog?.errorMessage ? (
              <HelperText type="error" visible>
                {t(ingredientDialog.errorMessage)}
              </HelperText>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={closeIngredientDialog}>{t('common.cancel')}</Button>
            <Button onPress={handleSaveIngredientDialog}>{t('common.confirm')}</Button>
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
    paddingBottom: spacing.xxl,
  },
  formCard: {
    borderRadius: radius.cardLarge,
  },
  formCardContent: {
    gap: spacing.sm,
  },
  ingredientsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ingredientCard: {
    borderRadius: radius.card,
    borderColor: colors.outlineVariant,
  },
  ingredientCardContent: {
    gap: spacing.sm,
  },
  ingredientMainRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  ingredientTextBlock: {
    flex: 1,
    gap: 2,
  },
  ingredientIcon: {
    color: colors.onSurfaceVariant,
  },
  ingredientActionsRow: {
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
}));
