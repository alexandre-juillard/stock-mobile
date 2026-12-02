import { useNetInfo } from '@react-native-community/netinfo';

/**
 * Hors ligne uniquement si l'appareil n'est connecté à aucun réseau. On ignore volontairement
 * `isInternetReachable` : il teste l'accès à Internet (serveurs Google), pas à l'API, qui peut
 * être joignable sur le réseau local sans Internet. Une API injoignable est gérée à l'appel
 * (NetworkError, mise en file hors ligne).
 */
export function useIsOffline(): boolean {
  const { isConnected } = useNetInfo();
  return isConnected === false;
}
