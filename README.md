# stock-mobile

Application mobile **PantryFlow** (Android / iOS) : stock du garde-manger, dates d'expiration,
recettes et liste de courses. Elle consomme l'API `stock-api`.

## Stack

Expo SDK 58 · React Native · Expo Router · React Native Paper · TanStack Query (cache persistant et
file d'actions hors ligne) · react-hook-form + zod · i18next (français / anglais) · client API
généré par Orval depuis l'OpenAPI de `stock-api`.

## Prérequis

- Node.js 22.13+ et npm 10+
- `stock-api` lancée (voir son README)
- Pour l'émulateur ou un APK local : Android Studio (SDK, émulateur) et un JDK 17 à 21

## Configuration

```powershell
Copy-Item .env.example .env
```

`EXPO_PUBLIC_API_BASE_URL` : adresse de l'API vue depuis le téléphone.

| Contexte | Valeur |
|---|---|
| Émulateur Android | `http://localhost:8080` (réécrit automatiquement en `10.0.2.2`) |
| Téléphone sur le même Wi-Fi que le PC | `http://<IP LAN du PC>:8080` |
| Connexion Google en développement | URL HTTPS d'un tunnel vers l'API (voir README de `stock-api`) |

Sur Android 16+, au premier lancement, **autoriser l'accès aux appareils à proximité / au réseau
local** : sans cette autorisation, l'application ne peut pas joindre une API hébergée sur le PC.

## Installer et lancer

```powershell
npm install
```

L'application utilise des modules natifs (notifications, sélecteur de date, stockage sécurisé) :
elle se lance dans un **build de développement**, pas dans Expo Go.

1. Installer le build de développement sur l'émulateur ou un téléphone branché en USB :

```powershell
npx expo run:android
```

2. Les fois suivantes, seul le serveur JavaScript est nécessaire :

```powershell
npm run start
```

Puis ouvrir PantryFlow sur l'appareil. Après une mise à jour du SDK ou des dépendances natives,
refaire l'étape 1. Pour vider le cache de Metro : `npm run start -- --clear`.

> Windows : la compilation native échoue si le chemin du projet est trop long (limite de 260
> caractères, erreur `ninja: error: mkdir ... No such file or directory`). Cloner le projet dans un
> dossier court (ex. `C:\dev\stock-mobile`) ou activer les chemins longs de Windows.

## Builds EAS (APK et stores)

Nécessite un compte expo.dev. Une seule fois :

```powershell
npx eas-cli login
```

```powershell
npx eas-cli init
```

`eas init` ajoute le `projectId` dans `app.json` : il est indispensable aux notifications push.
Pour Android, déposer ensuite la clé de compte de service Firebase (FCM V1) dans expo.dev
(Credentials > Android > FCM V1 service account key).

| Profil (`eas.json`) | Usage | Commande |
|---|---|---|
| `development` | APK de développement (se connecte à Metro) | `npx eas-cli build -p android --profile development` |
| `preview` | APK autonome à installer sur un téléphone | `npx eas-cli build -p android --profile preview` |
| `production` | Bundle pour le Play Store / l'App Store | `npx eas-cli build -p android --profile production` |

Un APK `preview` embarque l'URL de l'API au moment du build : la renseigner dans `.env` avant.

## Vérifications

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm run check:contrast
```

## Client API

Le dossier `src/services/api/generated` est généré : ne pas le modifier à la main. Après un
changement de l'API (lancée en local) :

```powershell
npm run api:generate
```

## Organisation

| Dossier | Contenu |
|---|---|
| `src/app` | Écrans (routes Expo Router) : `(auth)` connexion/inscription, `(tabs)` stock, recettes, courses, profil |
| `src/components/ui` | Composants réutilisables |
| `src/i18n` | Traductions `fr` / `en` (langue du téléphone par défaut, choix dans le Profil) |
| `src/services/api` | Client HTTP (jetons, renouvellement de session), requêtes générées |
| `src/services/offline` | Files d'actions rejouées au retour du réseau |
| `src/services/auth` | Session et stockage sécurisé des jetons |

Les liens des emails (activation, nouveau mot de passe) ouvrent des pages servies par l'API, pas
l'application.

## Contribuer

Convention de commit `[REF]type: message`, vérifiée par Husky et Commitlint :

```powershell
npm run commit
```
