import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Button, Card, Chip, FAB, Searchbar, Text } from 'react-native-paper';

import { MutedText } from '@/components/ui/muted-text';
import { ScreenShell } from '@/components/ui/screen-shell';
import { StateMessage } from '@/components/ui/state-message';
import { StockStatusBadge } from '@/components/ui/stock-status-badge';
import { buildStockItemRoute, CATEGORIES_ROUTE, STOCK_FORM_ROUTE } from '@/constants/routes';
import { radius, spacing } from '@/constants/theme';
import { useIsOffline } from '@/hooks/use-is-offline';
import { useGetCategories } from '@/services/api/generated/catégories/catégories';
import type { CategoryResponse, StockItemResponse } from '@/services/api/generated/model';
import { getListStockItemsQueryOptions } from '@/services/api/generated/stock/stock';
import { getReadableTextColor } from '@/utils/color-contrast';
import { mapErrorToUi } from '@/utils/error-mapper';

export default function StockListScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const isOffline = useIsOffline();

  const [searchQuery, setSearchQuery] = useState('');
  // Filtre multi-sélection : plusieurs catégories peuvent être cochées en même temps
  // (union des catégories cochées) — tableau vide = pas de filtre, on affiche tout.
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);

  const stockItemsQuery = useQuery(getListStockItemsQueryOptions());
  const categoriesQuery = useGetCategories();

  const stockItems = useMemo(() => stockItemsQuery.data?.data ?? [], [stockItemsQuery.data]);
  const categories = useMemo(() => categoriesQuery.data?.data ?? [], [categoriesQuery.data]);

  const toggleCategory = useCallback((categoryId: string) => {
    setSelectedCategoryIds((current) =>
      current.includes(categoryId)
        ? current.filter((id) => id !== categoryId)
        : [...current, categoryId]
    );
  }, []);

  const resetCategoryFilter = useCallback(() => setSelectedCategoryIds([]), []);

  const filteredStockItems = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return stockItems.filter((item) => {
      const matchesSearch = normalizedQuery
        ? (item.product?.name ?? '').toLowerCase().includes(normalizedQuery)
        : true;

      const matchesCategory =
        selectedCategoryIds.length === 0 ||
        (item.product?.category?.id ? selectedCategoryIds.includes(item.product.category.id) : false);

      return matchesSearch && matchesCategory;
    });
  }, [stockItems, searchQuery, selectedCategoryIds]);

  const handleRefresh = useCallback(() => {
    stockItemsQuery.refetch();
    categoriesQuery.refetch();
  }, [stockItemsQuery, categoriesQuery]);

  const isRefreshing = stockItemsQuery.isFetching || categoriesQuery.isFetching;

  const renderCategoryChip = useCallback(
    (category: CategoryResponse) => {
      if (!category.id) {
        return null;
      }

      const isSelected = selectedCategoryIds.includes(category.id);
      const hasCustomColor = isSelected && Boolean(category.color);

      return (
        <Chip
          key={category.id}
          selected={isSelected}
          onPress={() => toggleCategory(category.id!)}
          style={[styles.categoryChip, hasCustomColor ? { backgroundColor: category.color } : null]}
          selectedColor={hasCustomColor ? getReadableTextColor(category.color!) : undefined}
          mode={isSelected ? 'flat' : 'outlined'}>
          {category.name}
        </Chip>
      );
    },
    [selectedCategoryIds, toggleCategory]
  );

  const renderStockItem = useCallback(
    ({ item }: { item: StockItemResponse }) => {
      if (!item.id) {
        return null;
      }

      return (
        <Card style={styles.itemCard} onPress={() => router.push(buildStockItemRoute(item.id!))}>
          <Card.Content style={styles.itemContent}>
            <View style={styles.itemHeader}>
              <Text variant="titleMedium" style={styles.itemName}>
                {item.product?.name ?? t('stock.unnamedProduct')}
              </Text>
              {item.status ? <StockStatusBadge status={item.status} /> : null}
            </View>
            <MutedText variant="bodyMedium">
              {item.quantity ?? 0} {item.product?.baseUnit?.label ?? item.product?.baseUnit?.code ?? ''}
            </MutedText>
            {item.product?.category?.name ? (
              <View style={styles.categoryRow}>
                <View style={[styles.categoryDot, { backgroundColor: item.product.category.color }]} />
                <MutedText variant="labelSmall">{item.product.category.name}</MutedText>
              </View>
            ) : null}
          </Card.Content>
        </Card>
      );
    },
    [router, t]
  );

  const isInitialLoading = stockItemsQuery.isLoading || categoriesQuery.isLoading;
  const hasLoadError = stockItemsQuery.isError || categoriesQuery.isError;

  return (
    <ScreenShell title={t('stock.list.title')}>
      {isOffline ? <MutedText>{t('common.offlineCachedHint')}</MutedText> : null}

      <Searchbar
        placeholder={t('stock.list.search')}
        value={searchQuery}
        onChangeText={setSearchQuery}
        style={styles.searchbar}
      />

      {categories.length > 0 ? (
        <FlatList
          horizontal
          data={categories}
          keyExtractor={(category, index) => category.id ?? category.name ?? String(index)}
          renderItem={({ item }) => renderCategoryChip(item)}
          showsHorizontalScrollIndicator={false}
          style={styles.categoryListContainer}
          contentContainerStyle={styles.categoryList}
          ListHeaderComponent={
            <Chip
              selected={selectedCategoryIds.length === 0}
              onPress={resetCategoryFilter}
              mode={selectedCategoryIds.length === 0 ? 'flat' : 'outlined'}
              style={styles.categoryChip}>
              {t('stock.list.allCategories')}
            </Chip>
          }
        />
      ) : null}

      <Button
        mode="text"
        icon="shape-outline"
        onPress={() => router.push(CATEGORIES_ROUTE)}
        style={styles.manageCategoriesButton}>
        {t('stock.list.manageCategories')}
      </Button>

      {isInitialLoading ? (
        <StateMessage message={t('stock.list.loading')} />
      ) : hasLoadError ? (
        <StateMessage
          tone="error"
          icon="alert-circle-outline"
          message={mapErrorToUi(stockItemsQuery.error ?? categoriesQuery.error).message}
        />
      ) : filteredStockItems.length === 0 ? (
        <StateMessage
          icon="fridge-outline"
          message={
            stockItems.length === 0
              ? t('stock.list.empty')
              : t('stock.list.noMatch')
          }
        />
      ) : (
        <FlatList
          data={filteredStockItems}
          keyExtractor={(item, index) => item.id ?? String(index)}
          renderItem={renderStockItem}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
        />
      )}

      <FAB
        icon="plus"
        label={t('stock.list.addProduct')}
        style={styles.fab}
        onPress={() => router.push(STOCK_FORM_ROUTE)}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  searchbar: {
    elevation: 0,
  },
  categoryListContainer: {
    flexGrow: 0,
  },
  categoryList: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  categoryChip: {
    marginRight: spacing.sm,
  },
  manageCategoriesButton: {
    alignSelf: 'flex-start',
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: spacing.sm,
    paddingBottom: 96,
  },
  itemCard: {
    borderRadius: radius.card,
  },
  itemContent: {
    gap: spacing.xs,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  itemName: {
    flexShrink: 1,
  },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  categoryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
  },
});
