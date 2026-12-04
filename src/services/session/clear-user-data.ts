import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Données propres au compte connecté, stockées sur l'appareil : actions hors ligne en attente,
 * préférences push et cache des requêtes. Elles doivent disparaître à la déconnexion et à la
 * suppression du compte : sinon, si quelqu'un d'autre se connecte ensuite sur ce téléphone, les
 * actions en attente seraient rejouées sur SON compte et il verrait un instant les données
 * précédentes.
 *
 * Volontairement absentes de cette liste :
 * - `offline.auth.logout-revokes.v1` : révocations de session à envoyer dès le retour du réseau ;
 *   les effacer laisserait la session déconnectée active côté serveur ;
 * - les demandes d'authentification hors ligne (mot de passe oublié, renvoi de confirmation,
 *   décision de liaison Google) : elles concernent l'écran de connexion, pas un compte connecté.
 */
const USER_SCOPED_STORAGE_KEYS = [
  'offline.categories.actions.v1',
  'offline.notification-settings.mutations.v1',
  'offline.profile.mutations.v1',
  'offline.push-token.actions.v1',
  'offline.recipes.actions.v1',
  'offline.recipes.replay-conflicts.v1',
  'offline.recipes.form-submissions.v1',
  'offline.shopping-list.actions.v1',
  'offline.stock.form-submissions.v1',
  'offline.stock.item-actions.v1',
  'notifications.push.enabled.v1',
  'notifications.push.token.v1',
  'stock-mobile.react-query-cache.v1',
];

const PUSH_TOKEN_STORAGE_KEY = 'notifications.push.token.v1';

/** Jeton push enregistré pour ce compte sur cet appareil, à désenregistrer à la déconnexion. */
export async function getStoredPushToken(): Promise<string | null> {
  const token = await AsyncStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
  return token?.trim() ? token.trim() : null;
}

export async function clearUserScopedData(): Promise<void> {
  await AsyncStorage.multiRemove(USER_SCOPED_STORAGE_KEYS);
}

/** Compte auquel appartiennent les données ci-dessus (conservé après une déconnexion). */
const DATA_OWNER_STORAGE_KEY = 'session.data-owner.v1';

/**
 * À appeler à chaque connexion. Une session peut se terminer sans déconnexion explicite (session
 * expirée, jeton révoqué) : les actions hors ligne restent alors sur l'appareil pour être rejouées
 * à la reconnexion. Si c'est un autre compte qui se connecte, elles sont effacées au lieu d'être
 * rejouées sur ce compte-là.
 */
export async function claimUserScopedData(userId: string | null | undefined): Promise<void> {
  if (!userId) {
    return;
  }

  const previousOwner = await AsyncStorage.getItem(DATA_OWNER_STORAGE_KEY);
  if (previousOwner && previousOwner !== userId) {
    await clearUserScopedData();
  }
  await AsyncStorage.setItem(DATA_OWNER_STORAGE_KEY, userId);
}
