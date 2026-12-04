import { useMemo } from 'react';
import type { ImageURISource } from 'react-native';

import { getApiBaseUrl } from '@/services/api/http-client';
import { useAuth } from '@/services/auth/auth-context';

/**
 * Source d'image pour un composant Image. Les photos servies par l'API (avatars, photos produit)
 * ne sont accessibles qu'avec le jeton de connexion : il est ajouté en en-tête, et uniquement pour
 * les adresses de l'API (jamais pour une image externe, comme la photo d'un compte Google).
 */
export function useApiImageSource(uri: string | null | undefined): ImageURISource | null {
  const { accessToken } = useAuth();

  return useMemo(() => {
    if (!uri) {
      return null;
    }

    const apiBaseUrl = getApiBaseUrl();
    const isApiAsset = Boolean(apiBaseUrl) && uri.startsWith(`${apiBaseUrl}/`);
    if (!isApiAsset || !accessToken) {
      return { uri };
    }

    return { uri, headers: { Authorization: `Bearer ${accessToken}` } };
  }, [accessToken, uri]);
}
