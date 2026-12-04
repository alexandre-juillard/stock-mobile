import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Clés de stockage d'anciennes versions de l'app, supprimées au démarrage.
 * - offline.auth.register.v1 : inscription mise en attente hors ligne, qui contenait le mot de
 *   passe en clair (fonctionnalité retirée).
 */
const OBSOLETE_STORAGE_KEYS = ['offline.auth.register.v1'];

export async function removeObsoleteStoredData(): Promise<void> {
  try {
    await AsyncStorage.multiRemove(OBSOLETE_STORAGE_KEYS);
  } catch {
    // Sans conséquence : nouvel essai au prochain démarrage.
  }
}
