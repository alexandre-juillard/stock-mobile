import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import {
  forgotPassword,
  login,
  register,
  resolveOAuth2LinkDecision as resolveOAuth2LinkDecisionRequest,
  resendConfirmation,
} from '@/services/api/generated/authentification/authentification';
import type {
  ForgotPasswordRequest,
  LinkDecisionRequest,
  LoginRequest,
  LoginResponse,
  RegisterRequest,
  ResendConfirmationRequest,
} from '@/services/api/generated/model';
import i18n from '@/i18n';
import { apiFetch, getApiBaseUrl } from '@/services/api/http-client';
import { createPkcePair } from '@/services/auth/pkce';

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


function buildOAuthGoogleUrl(codeChallenge: string): string {
  return `${getApiBaseUrl()}/api/auth/oauth2/google?code_challenge=${encodeURIComponent(codeChallenge)}`;
}

// Le code reçu par deep link n'est échangeable qu'avec le secret PKCE de cette instance de l'app
// (voir pkce.ts) ; il part dans le corps d'une requête POST, jamais dans une URL.
async function exchangeOAuthCode(code: string, codeVerifier: string): Promise<OAuthExchangeResult> {
  const response = await apiFetch<unknown>('/api/auth/oauth2/exchange', {
    method: 'POST',
    body: JSON.stringify({ code, codeVerifier }),
  });
  const payload = unwrapData(response as { data?: unknown } | unknown);

  if (isLinkRequiredResponse(payload)) {
    return { linkRequired: payload };
  }

  if (isLoginResponse(payload)) {
    return { tokens: payload };
  }

  throw new Error(i18n.t('auth.login.googleFailed'));
}

function extractOAuthCodeFromCallback(url: string): string {
  const { queryParams } = Linking.parse(url);

  const error = queryParams?.error;
  if (error === 'email_not_verified') {
    throw new Error(i18n.t('auth.login.googleEmailNotVerified'));
  }
  if (typeof error === 'string' && error.length > 0) {
    throw new Error(i18n.t('auth.login.googleFailed'));
  }

  const code = queryParams?.code;
  if (typeof code !== 'string' || code.length === 0) {
    throw new Error(i18n.t('auth.login.googleMissingCode'));
  }

  return code;
}

export async function loginWithPassword(request: LoginRequest): Promise<LoginResponse> {
  const response = await login(request);
  const payload = unwrapData(response);

  if (!isLoginResponse(payload)) {
    throw new Error(i18n.t('errors.unexpected'));
  }

  return payload;
}

// L'API répond de la même façon que l'adresse soit libre ou déjà prise (son titulaire est alors
// prévenu par email) : l'écran suivant invite simplement à consulter sa boîte mail.
export async function registerWithEmail(request: RegisterRequest): Promise<void> {
  await register(request);
}

export async function resendConfirmationEmail(request: ResendConfirmationRequest): Promise<void> {
  await resendConfirmation(request);
}

export async function forgotPasswordWithEmail(request: ForgotPasswordRequest): Promise<void> {
  await forgotPassword(request);
}

export async function resolveOAuth2LinkDecisionWithTokens(
  request: LinkDecisionRequest
): Promise<LoginResponse> {
  const response = await resolveOAuth2LinkDecisionRequest(request);
  const payload = unwrapData(response);

  if (!isLoginResponse(payload)) {
    throw new Error(i18n.t('auth.login.googleFailed'));
  }

  return payload;
}

export async function loginWithGoogle(): Promise<OAuthExchangeResult> {
  const { codeVerifier, codeChallenge } = createPkcePair();
  const authUrl = buildOAuthGoogleUrl(codeChallenge);

  const authResult = await WebBrowser.openAuthSessionAsync(authUrl, OAUTH_REDIRECT_URI);

  if (authResult.type === 'cancel' || authResult.type === 'dismiss') {
    throw new Error(i18n.t('auth.login.googleCancelled'));
  }

  if (authResult.type !== 'success') {
    throw new Error(i18n.t('auth.login.googleInterrupted'));
  }

  const code = extractOAuthCodeFromCallback(authResult.url);

  return exchangeOAuthCode(code, codeVerifier);
}

