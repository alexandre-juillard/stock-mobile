import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { StatusBadge, type IconName } from '@/components/ui/status-badge';
import type { StatusTone } from '@/constants/colors';

export type RecipeFeasibilityStatus = 'ready' | 'missing' | 'unknown';

interface RecipeFeasibilityBadgeProps {
  status: RecipeFeasibilityStatus;
  missingCount?: number;
}

const FEASIBILITY_VISUALS: Record<RecipeFeasibilityStatus, { icon: IconName; tone: StatusTone }> = {
  ready: { icon: 'check-circle-outline', tone: 'success' },
  missing: { icon: 'alert-outline', tone: 'warning' },
  unknown: { icon: 'help-circle-outline', tone: 'neutral' },
};

function getFeasibilityLabel(
  t: TFunction,
  status: RecipeFeasibilityStatus,
  missingCount?: number
): string {
  if (status === 'ready') {
    return t('recipes.feasibility.ready');
  }

  if (status === 'unknown') {
    return t('recipes.feasibility.unknown');
  }

  return missingCount
    ? t('recipes.feasibility.missingCount', { count: missingCount })
    : t('recipes.feasibility.missing');
}

export function RecipeFeasibilityBadge({ status, missingCount }: RecipeFeasibilityBadgeProps) {
  const { t } = useTranslation();
  return <StatusBadge {...FEASIBILITY_VISUALS[status]} label={getFeasibilityLabel(t, status, missingCount)} />;
}