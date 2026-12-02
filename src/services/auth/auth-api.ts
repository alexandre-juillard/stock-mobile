import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import {
  confirmEmail,
  forgotPassword,
  login,
  register,
  resolveOAuth2LinkDecision as resolveOAuth2LinkDecisionRequest,
  resetPassword,
  resendConfirmation,
} from '@/services/api/generated/authentification/authentification';
import type {
  ForgotPasswordRequest,
  LinkDecisionRequest,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  ResetPasswordRequest,
  ResendConfirmationRequest,
  UserResponse,
} from '@/services/api/generated/model';
import { apiFetch, getApiBaseUrl } from '@/services/api/http-client';

// Deep link de retour après Google. Par défaut, Linking.createURL donne
// `stockshop://oauth2/callback` dans un build de l'app et `exp://<ip>:8081/--/oauth2/callback`
// dans Expo Go. Doit être identique à OAUTH2_MOBILE_REDIRECT_URI côté stock-api.
const OAUTH_REDIRECT_URI = process.env.EXPO_PUBLIC_OAUTH_REDIRECT_URI || Linking.createURL('oauth2/callback');

WebBrowser.maybeCompleteAuthSession();

interface LinkRequiredResponse {
  status: 'LINK_REQUIRED';
  linkContext: string;
}

export interface OAuthExchangeResult {
  tokens?: LoginResponse;
  linkRequired?: LinkRequiredResponse;
}

function unwrapData<T>(value: T | { data?: T }): T {
  if (typeof value === 'object' && value !== null && 'data' in value) {
    const wrapped = value as { data?: T };
    if (wrapped.data !== undefined) {
      return wrapped.data;
    }
  }

  return value as T;
}

function isLinkRequiredResponse(value: unknown): value is LinkRequiredResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const payload = value as Partial<LinkRequiredResponse>;
  return payload.status === 'LINK_REQUIRED' && typeof payload.linkContext === 'string';
}

function isLoginResponse(value: unknown): value is LoginResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const payload = value as Partial<LoginResponse>;
  return typeof payload.accessToken === 'string' && typeof payload.refreshToken === 'string';
}

function isUserResponse(value: unknown): value is UserResponse {
  return typeof value === 'object' && value !== null;
}

function buildOAuthGoogleUrl(): string {
  return `${getApiBaseUrl()}/api/auth/oauth2/google`;
}

async function exchangeOAuthCode(code: string): Promise<OAuthExchangeResult> {
  const response = await apiFetch<unknown>(`/api/auth/oauth2/exchange?code=${encodeURIComponent(code)}`);
  const payload = unwrapData(response as { data?: unknown } | unknown);

  if (isLinkRequiredResponse(payload)) {
    return { linkRequired: payload };
  }

  if (isLoginResponse(payload)) {
    return { tokens: payload };
  }

  throw new Error('Reponse OAuth2 inattendue');
}

function extractOAuthCodeFromCallback(url: string): string {
  const { queryParams } = Linking.parse(url);

  const error = queryParams?.error;
  if (typeof error === 'string' && error.length > 0) {
    throw new Error('Connexion Google echouee');
  }

  const code = queryParams?.code;
  if (typeof code !== 'string' || code.length === 0) {
    throw new Error('Code OAuth2 manquant dans la redirection');
  }

  return code;
}

export async function loginWithPassword(request: LoginRequest): Promise<LoginResponse> {
  const response = await login(request);
  const payload = unwrapData(response);

  if (!isLoginResponse(payload)) {
    throw new Error('Reponse de connexion invalide');
  }

  return payload;
}

export async function registerWithEmail(request: RegisterRequest): Promise<UserResponse> {
  const response = await register(request);
  const payload = unwrapData(response);

  if (!isUserResponse(payload)) {
    throw new Error('Reponse d inscription invalide');
  }

  return payload;
}

export async function resendConfirmationEmail(request: ResendConfirmationRequest): Promise<void> {
  await resendConfirmation(request);
}

export async function forgotPasswordWithEmail(request: ForgotPasswordRequest): Promise<void> {
  await forgotPassword(request);
}

/** Active le compte avec le jeton reçu dans l'email de confirmation (usage unique). */
export async function confirmAccountWithToken(token: string): Promise<void> {
  await confirmEmail({ token });
}

export async function resetPasswordWithToken(request: ResetPasswordRequest): Promise<void> {
  await resetPassword(request);
}

export async function resolveOAuth2LinkDecisionWithTokens(
  request: LinkDecisionRequest
): Promise<LoginResponse> {
  const response = await resolveOAuth2LinkDecisionRequest(request);
  const payload = unwrapData(response);

  if (!isLoginResponse(payload)) {
    throw new Error('Reponse de liaison OAuth2 invalide');
  }

  return payload;
}

export async function loginWithGoogle(): Promise<OAuthExchangeResult> {
  const authUrl = buildOAuthGoogleUrl();

  const authResult = await WebBrowser.openAuthSessionAsync(authUrl, OAUTH_REDIRECT_URI);

  if (authResult.type === 'cancel' || authResult.type === 'dismiss') {
    throw new Error('Connexion Google annulee');
  }

  if (authResult.type !== 'success') {
    throw new Error('Connexion Google interrompue');
  }

  const code = extractOAuthCodeFromCallback(authResult.url);

  const exchangeResult = await exchangeOAuthCode(code);

  if (Platform.OS === 'web') {
    await WebBrowser.dismissAuthSession();
  }

  return exchangeResult;
}

