import type { AuthTokens } from './token-storage';

type UnauthorizedListener = () => void;
type SessionRefreshedListener = (tokens: AuthTokens) => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();
const sessionRefreshedListeners = new Set<SessionRefreshedListener>();

/**
 * S'abonne aux évènements "session invalide" (token expiré ou invalide).
 * Retourne une fonction de désabonnement.
 */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

/**
 * Déclenché par le client HTTP lorsqu'une requête authentifiée reçoit une
 * réponse 401 (token invalide/expiré), afin que la session locale soit
 * effacée et que l'utilisateur soit redirigé vers l'écran de connexion.
 */
export function emitUnauthorized(): void {
  unauthorizedListeners.forEach((listener) => listener());
}

/** S'abonne au renouvellement automatique des jetons par le client HTTP. */
export function onSessionRefreshed(listener: SessionRefreshedListener): () => void {
  sessionRefreshedListeners.add(listener);
  return () => {
    sessionRefreshedListeners.delete(listener);
  };
}

/**
 * Déclenché après un rafraîchissement réussi : l'API fait tourner le refresh
 * token, l'ancien n'est donc plus valide (ex. pour la déconnexion).
 */
export function emitSessionRefreshed(tokens: AuthTokens): void {
  sessionRefreshedListeners.forEach((listener) => listener(tokens));
}
