import type { AuthTokens } from './token-storage';

export type { AuthTokens } from './token-storage';

// Version web (expo-secure-store n'existe pas dans un navigateur). Elle sert
// surtout aux liens des emails (activation du compte, nouveau mot de passe),
// ouverts sur ordinateur. Les jetons restent en mémoire, jamais dans
// localStorage (exposé aux scripts) : recharger la page déconnecte l'utilisateur.
let tokens: AuthTokens | null = null;

export async function getAccessToken(): Promise<string | null> {
  return tokens?.accessToken ?? null;
}

export async function getRefreshToken(): Promise<string | null> {
  return tokens?.refreshToken ?? null;
}

export async function setTokens(nextTokens: AuthTokens): Promise<void> {
  tokens = nextTokens;
}

export async function clearTokens(): Promise<void> {
  tokens = null;
}