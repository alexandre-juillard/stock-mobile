import { useTranslation } from 'react-i18next';

import { StatusBadge, type IconName } from '@/components/ui/status-badge';
import type { StatusTone } from '@/constants/colors';
import { StockItemResponseStatus } from '@/services/api/generated/model';

interface StockStatusBadgeProps {
  status: StockItemResponseStatus;
}

// Libellés et tons alignés sur docs/screens.md (système d'expiration).
const STATUS_VISUALS: Record<StockItemResponseStatus, { icon: IconName; tone: StatusTone }> = {
  ok: { icon: 'check-circle-outline', tone: 'success' },
  low: { icon: 'tray-alert', tone: 'caution' },
  expiring: { icon: 'alert-outline', tone: 'warning' },
  expired: { icon: 'close-circle', tone: 'danger' },
};

export function StockStatusBadge({ status }: StockStatusBadgeProps) {
  const { t } = useTranslation();
  return <StatusBadge {...STATUS_VISUALS[status]} label={t(`stock.status.${status}`)} />;
}
