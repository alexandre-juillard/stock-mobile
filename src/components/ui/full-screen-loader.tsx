import { View } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { makeStyles } from '@/hooks/use-app-theme';

export function FullScreenLoader() {
  const styles = useStyles();
  const { t } = useTranslation();

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" accessibilityLabel={t('common.loading')} />
    </View>
  );
}

const useStyles = makeStyles(({ colors }) => ({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
}));