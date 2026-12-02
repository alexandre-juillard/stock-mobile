import Constants from 'expo-constants';
import { Platform } from 'react-native';

import i18n from '@/i18n';
import { emitSessionRefreshed, emitUnauthorized } from '@/services/auth/auth-events';
import {
  getAccessToken,
  getRefreshToken,
  setTokens,
  type AuthTokens,
} from '@/services/auth/token-storage';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL;

interface ApiRequestConfig extends RequestInit {
  url: string;
  method?: string;
  params?: Record<string, unknown>;
  data?: unknown;
}

export interface ApiErrorPayload {
  timestamp?: string;
  status?: number;
  error?: string;
  message?: string;
  path?: string;
  fieldErrors?: Record<string, string>;
  [key: string]: unknown;
}

export class ApiClientError extends Error {
  status: number;
  path: string;
  fieldErrors: Record<string, string>;
  details: ApiErrorPayload;

  constructor(payload: ApiErrorPayload, fallbackStatus: number, fallbackPath: string) {
    super(payload.message ?? i18n.t('errors.unexpected'));
    this.name = 'ApiClientError';
    this.status = payload.status ?? fallbackStatus;
    this.path = payload.path ?? fallbackPath;
    this.fieldErrors = payload.fieldErrors ?? {};
    this.details = payload;
  }
}

/** Serveur injoignable (hors ligne, mauvaise adresse d'API...) : la requête peut être rejouée. */
export class NetworkError extends Error {
  constructor(baseUrl: string) {
    super(`Connexion API impossible (${baseUrl})`);
    this.name = 'NetworkError';
  }
}

function normalizeBaseUrl(baseUrl: string | undefined): string {
  if (!baseUrl) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is missing');
  }

  const normalizedBaseUrl = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  return rewriteLocalhostBaseUrl(normalizedBaseUrl);
}

function isLocalhostHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

function extractHostFromUri(rawHostUri: string | undefined): string | null {
  if (!rawHostUri) {
    return null;
  }

  const [host] = rawHostUri.split(':');
  if (!host || isLocalhostHost(host)) {
    return null;
  }

  return host;
}

function resolveExpoPackagerHost(): string | null {
  const expoHostFromConfig = extractHostFromUri(
    (Constants.expoConfig as { hostUri?: string } | null | undefined)?.hostUri
  );

  if (expoHostFromConfig) {
    return expoHostFromConfig;
  }

  const expoHostFromManifest = extractHostFromUri(
    (
      Constants.manifest2 as
        | {
            extra?: {
              expoClient?: {
                hostUri?: string;
              };
            };
          }
        | null
        | undefined
    )?.extra?.expoClient?.hostUri
  );

  return expoHostFromManifest;
}

function rewriteLocalhostBaseUrl(baseUrl: string): string {
  let parsedBaseUrl: URL;

  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    return baseUrl;
  }

  if (!isLocalhostHost(parsedBaseUrl.hostname)) {
    return baseUrl;
  }

  const expoPackagerHost = resolveExpoPackagerHost();
  if (expoPackagerHost) {
    parsedBaseUrl.hostname = expoPackagerHost;
    return parsedBaseUrl.toString().replace(/\/$/, '');
  }

  if (Platform.OS === 'android') {
    parsedBaseUrl.hostname = '10.0.2.2';
    return parsedBaseUrl.toString().replace(/\/$/, '');
  }

  return baseUrl;
}

let cachedApiBaseUrl: string | null = null;

/**
 * URL de base de l'API, avec `localhost` réécrit vers l'hôte joignable depuis
 * l'appareil (IP LAN du packager Expo ou 10.0.2.2 sur émulateur Android).
 * Calculée une seule fois : la configuration ne change pas pendant l'exécution.
 */
export function getApiBaseUrl(): string {
  if (cachedApiBaseUrl === null) {
    cachedApiBaseUrl = normalizeBaseUrl(API_BASE_URL);
  }

  return cachedApiBaseUrl;
}

function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

/**
 * Convertit un chemin renvoyé par l'API (ex. photo produit) en URL absolue
 * utilisable par un composant Image. Les URL déjà absolues sont conservées.
 */
export function resolveApiAssetUri(pathOrUrl: string): string {
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://') || !API_BASE_URL) {
    return pathOrUrl;
  }

  return `${getApiBaseUrl()}${normalizePath(pathOrUrl)}`;
}

function appendParams(path: string, params: Record<string, unknown> | undefined): string {
  if (!params || Object.keys(params).length === 0) {
    return path;
  }

  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, rawValue]) => {
    if (rawValue === undefined || rawValue === null) {
      return;
    }

    if (Array.isArray(rawValue)) {
      rawValue.forEach((arrayValue) => searchParams.append(key, String(arrayValue)));
      return;
    }

    searchParams.append(key, String(rawValue));
  });

  const queryString = searchParams.toString();
  if (!queryString) {
    return path;
  }

  return `${path}?${queryString}`;
}

function resolveRequest(
  pathOrConfig: string | ApiRequestConfig,
  init: RequestInit
): { path: string; init: RequestInit } {
  if (typeof pathOrConfig === 'string') {
    return {
      path: pathOrConfig,
      init,
    };
  }

  const { url, method, params, data, body, ...rest } = pathOrConfig;
  const resolvedBody = data ?? body;

  return {
    path: appendParams(url, params),
    init: {
      ...rest,
      method,
      body:
        resolvedBody && typeof resolvedBody === 'object' && !(resolvedBody instanceof FormData)
          ? JSON.stringify(resolvedBody)
          : (resolvedBody as BodyInit | null | undefined),
    },
  };
}

function isApiErrorPayload(value: unknown): value is ApiErrorPayload {
  return typeof value === 'object' && value !== null;
}

async function parseErrorPayload(response: Response): Promise<ApiErrorPayload> {
  // Le corps n'est lu qu'une fois : un JSON invalide ou non-objet ne doit pas
  // empêcher de remonter une ApiClientError (et donc la gestion du 401).
  const rawText = await response.text().catch(() => '');
  const contentType = response.headers.get('content-type') ?? '';

  if (rawText && contentType.includes('application/json')) {
    try {
      const jsonPayload: unknown = JSON.parse(rawText);

      if (isApiErrorPayload(jsonPayload)) {
        return jsonPayload;
      }

      if (typeof jsonPayload === 'string') {
        return { message: jsonPayload || undefined };
      }
    } catch {
      // Corps non JSON malgré l'en-tête : on garde le texte brut.
    }
  }

  return { message: rawText || undefined };
}

/**
 * Mutator Orval : renvoie l'enveloppe `{ data, status, headers }` attendue par
 * les types générés (`getProfileResponse`, etc.) — les écrans lisent `query.data?.data`.
 */
export async function apiFetch<T>(
  pathOrConfig: string | ApiRequestConfig,
  init: RequestInit = {}
): Promise<T> {
  const resolvedRequest = resolveRequest(pathOrConfig, init);
  const normalizedPath = normalizePath(resolvedRequest.path);
  const accessToken = await getAccessToken();

  let response = await sendRequest(normalizedPath, resolvedRequest.init, accessToken);

  // Jeton d'accès expiré (durée de vie courte) : on le renouvelle avec le refresh
  // token puis on rejoue une seule fois la requête, sans déconnecter l'utilisateur.
  if (response.status === 401 && accessToken && !normalizedPath.startsWith(AUTH_PATH_PREFIX)) {
    const refreshedAccessToken = await refreshAccessToken();
    if (refreshedAccessToken) {
      response = await sendRequest(normalizedPath, resolvedRequest.init, refreshedAccessToken);
    }
  }

  if (!response.ok) {
    const payload = await parseErrorPayload(response);

    // Le token attaché à la requête est invalide/expiré et n'a pas pu être
    // renouvelé : on notifie le reste de l'appli (voir auth-context) pour effacer
    // la session locale et rediriger automatiquement vers l'écran de connexion.
    if (response.status === 401 && accessToken) {
      emitUnauthorized();
    }

    throw new ApiClientError(payload, response.status, normalizedPath);
  }

  return { data: await readResponseBody(response), status: response.status, headers: response.headers } as T;
}

const AUTH_PATH_PREFIX = '/api/auth/';

async function sendRequest(
  normalizedPath: string,
  init: RequestInit,
  accessToken: string | null
): Promise<Response> {
  const baseUrl = getApiBaseUrl();
  const headers = new Headers(init.headers ?? {});
  const isFormDataBody = typeof FormData !== 'undefined' && init.body instanceof FormData;

  if (!isFormDataBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (accessToken) {
    headers.set('Authorization', 'Bearer ' + accessToken);
  }

  // Messages d'erreur et emails de l'API dans la langue de l'application.
  headers.set('Accept-Language', i18n.language);

  try {
    return await fetch(`${baseUrl}${normalizedPath}`, { ...init, headers });
  } catch (error) {
    // fetch() ne rejette que si le serveur est injoignable (ou si la requête est annulée).
    if (error instanceof Error && error.name === 'AbortError') {
      throw error;
    }

    throw new NetworkError(baseUrl);
  }
}

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Renouvelle la paire de jetons. Les appels concurrents partagent la même
 * requête : l'API fait tourner le refresh token, un second appel avec l'ancien
 * jeton échouerait et déconnecterait l'utilisateur à tort.
 * Retourne null si le refresh token est absent, expiré ou révoqué ; une erreur
 * réseau est propagée (hors ligne ≠ session invalide).
 */
function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= requestNewTokens().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

async function requestNewTokens(): Promise<string | null> {
  const refreshToken = await getRefreshToken();
  if (!refreshToken) {
    return null;
  }

  const response = await sendRequest(
    `${AUTH_PATH_PREFIX}refresh`,
    { method: 'POST', body: JSON.stringify({ refreshToken }) },
    null
  );

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json()) as Partial<AuthTokens>;
  if (!payload.accessToken || !payload.refreshToken) {
    return null;
  }

  const tokens: AuthTokens = { accessToken: payload.accessToken, refreshToken: payload.refreshToken };
  await setTokens(tokens);
  emitSessionRefreshed(tokens);
  return tokens.accessToken;
}

async function readResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) {
    return undefined;
  }

  const responseContentType = response.headers.get('content-type') ?? '';

  if (responseContentType.includes('application/json')) {
    return response.json();
  }

  return response.text();
}


