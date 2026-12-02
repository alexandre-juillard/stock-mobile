import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { FullScreenLoader } from '@/components/ui/full-screen-loader';
import { LOGIN_ROUTE } from '@/constants/routes';
import { useAppTheme } from '@/hooks/use-app-theme';
import { useAuth } from '@/services/auth/auth-context';

export default function TabsLayout() {
  const { isAuthenticated, isBootstrapping } = useAuth();
  const { colors } = useAppTheme();
  const { t } = useTranslation();

  if (isBootstrapping) {
    return <FullScreenLoader />;
  }

  if (!isAuthenticated) {
    return <Redirect href={LOGIN_ROUTE} />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.outlineVariant },
      }}>
      <Tabs.Screen
        name="stock"
        options={{
          title: t('tabs.stock'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="fridge-outline" style={{ color }} size={size} />
          ),
        }}
      />
      <Tabs.Screen name="index" options={{ href: null }} />
      <Tabs.Screen
        name="recipes"
        options={{
          title: t('tabs.recipes'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="chef-hat" style={{ color }} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="shopping-list"
        options={{
          title: t('tabs.shopping'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="cart-outline" style={{ color }} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="account-circle-outline" style={{ color }} size={size} />
          ),
        }}
      />
    </Tabs>
  );
}
