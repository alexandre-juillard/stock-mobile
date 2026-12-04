import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FullScreenLoader } from '@/components/ui/full-screen-loader';
import { restoreStoredLanguage } from '@/i18n';
import { queryClient, queryPersister } from '@/services/api/query-client';
import { AuthProvider } from '@/services/auth/auth-context';
import { removeObsoleteStoredData } from '@/services/offline/legacy-cleanup';
import { AppThemeProvider } from '@/services/theme/app-theme-provider';

const CACHE_MAX_AGE = 12 * 60 * 60 * 1000;

export default function RootLayout() {
  const [isLanguageReady, setIsLanguageReady] = useState(false);

  useEffect(() => {
    void removeObsoleteStoredData();
    restoreStoredLanguage().finally(() => setIsLanguageReady(true));
  }, []);

  if (!isLanguageReady) {
    return <FullScreenLoader />;
  }

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: queryPersister,
        // v2 : les réponses en cache sont désormais l'enveloppe { data, status, headers }.
        buster: 'v2',
        maxAge: CACHE_MAX_AGE,
      }}>
      <SafeAreaProvider>
        <AuthProvider>
          <AppThemeProvider>
            <Stack screenOptions={{ headerShown: false }} />
          </AppThemeProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </PersistQueryClientProvider>
  );
}
