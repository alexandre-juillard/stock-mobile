# stock-mobile

Application mobile Expo / React Native pour PantryFlow, connectee a `stock-api`.

## Prerequis

- Node.js 22.13+ (branche 22), 24.3+ (branche 24), ou 26+
- npm 10+
- Expo Go compatible SDK 58 (device) ou emulateur Android/iOS

## Configuration locale

1. Copier le fichier d'environnement:

```powershell
Copy-Item .env.example .env
```

2. Adapter `EXPO_PUBLIC_API_BASE_URL` dans `.env` selon ton contexte:

- `http://localhost:8080` depuis un navigateur desktop,
- `http://10.0.2.2:8080` depuis emulateur Android,
- IP LAN de ta machine depuis device physique.

3. Redirection OAuth2 mobile (optionnelle) : voir « Connexion Google en developpement ».

## Commandes utiles

```powershell
npm install
npm run start
npm run typecheck
npm run lint
npm run check:contrast
```

Apres une mise a jour du SDK Expo, arreter le serveur Metro existant et le
relancer en vidant son cache:

```powershell
npm run start -- --clear
```

Le SDK du projet et celui pris en charge par Expo Go doivent correspondre.

## Liens des emails (activation du compte, nouveau mot de passe)

`stock-api` construit ces liens avec `FRONTEND_BASE_URL` (par defaut `http://localhost:3000`) :
`/confirm-account?token=...` et `/reset-password?token=...`. Ces deux ecrans existent dans
l'app ; pour ouvrir les liens depuis le navigateur du PC, lancer la version web sur ce port :

```powershell
npm run web:mail-links
```

Sur le web, la session n'est conservee qu'en memoire : recharger la page deconnecte.

## Connexion Google en developpement

Google refuse les adresses IP privees (`192.168.x.x`) comme URL de redirection OAuth2
(erreur `device_id and device_name are required for private IP`). En developpement,
exposer l'API via un tunnel HTTPS public, par exemple avec Cloudflare :

```powershell
cloudflared tunnel --url http://localhost:8080
```

1. Dans `.env` de stock-mobile : `EXPO_PUBLIC_API_BASE_URL=https://<sous-domaine>.trycloudflare.com`.
2. Dans Google Cloud Console (identifiants OAuth), ajouter l'URI de redirection autorisee
   `https://<sous-domaine>.trycloudflare.com/api/auth/oauth2/callback`.
3. Dans `stock-api`, le conteneur `api` doit recevoir ces deux variables (a ajouter dans
   `environment:` de `docker-compose.yaml`, puis `docker compose up -d api`) :
   - `SERVER_FORWARD_HEADERS_STRATEGY: framework` : Spring construit alors l'URL de callback
     en `https://` a partir des en-tetes du tunnel ;
   - `OAUTH2_MOBILE_REDIRECT_URI: exp://<IP LAN>:8081/--/oauth2/callback` avec Expo Go
     (`stockshop://oauth2/callback` avec un build de l'app). Dans ce cas, retirer
     `EXPO_PUBLIC_OAUTH_REDIRECT_URI` du `.env` de stock-mobile pour garder la valeur par defaut.

L'URL `trycloudflare.com` change a chaque lancement du tunnel : reporter la nouvelle valeur
aux etapes 1 et 2 (ou utiliser un tunnel nomme / un domaine fixe).

## Generation du client API

Le client est genere depuis l'OpenAPI de `stock-api` via Orval.

```powershell
$env:ORVAL_OPENAPI_URL="http://localhost:8080/v3/api-docs"
npm run api:generate
```

Sortie cible: `src/services/api/generated`.
