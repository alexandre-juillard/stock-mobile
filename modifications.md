A la suite de tests fonctionnels, voici les retours que je fais qui seront à corriger :
Voici les informations que j'utilise pour me connecter à l'API :
Prenom : Alexandre
Nom : Juillard
Email : xelaj@test.com
Mot de passe : Azerty123!
Les mails reçus pendant les tests sont orientés vers MailTrap pour le développement.

# Connexion / inscription

- inscription : OK
- connexion : OK
- se souvenir de moi : à vérifier
- mot de passe oublié : à vérifier
- connexion sur compte non vérifié : OK
- connexion avec Google : KO

Améliorations sur connexion et inscription : 
- avoir des champs comme ceux dans le profil, c'est à dire le placeholder devient le label avec une animation lorsque le focus est dans le champ (reprendre la même animation que les champs dans le profil)

- rajouter un champ de validation mot de passe supplémentaire sur l'écran Inscription, avec le règle suivante : tant que le deuxième champ mot de passe ne contient pas la même valeur que le premier, un message d'erreur doit apparaitre (contrôle à chaque caractère). Ce nouveau champ contient un oeil pour afficher le mot de passe comme le premier.

- sur l'écran Vérification email, rajouter un texte à la suite de "Ton compte est presque pret.", indiquant qu'un mail a été envoyé à l'adresse suivante et qu'il faut cliquer sur le lien pour activer le compte. Rajouter un bouton "Retour inscription".

- en cliquant sur le lien dans le mail de vérification du compte, cela renvoie actuellement vers l'url http://localhost:3000/confirm-account?token=xxx (xxx pour token complet). Choisir si cela doit amener vers une page indiquant que le compte est activé avec bouton pour se connecter sur l'application, ou si cela connecte directement l'utilisateur (à arbitrer). Vérifier en BDD si le compte devient bien actif.

- pour mot de passe oublié, lorsque je clique sur le lien de reset du mot de passe, cela renvoie vers l'url http://localhost:3000/reset-password?token=xxx (xxx pour token complet). Créer un écran pour cette adresse dans lequel l'utilisateur peut modifier son mot de passe, avec deux champs comme à l'inscription. Un message de succès doit apparaitre après validation du formulaire, puis inviter l'utilisateur à se connecter sur la page de connexion. Vérifier sur le mot de passe est bien modifié en BDD.

- message d'erreur sur la connexion Google : "Accès bloqué : erreur d'autorisation. devide_id and device_name are required for private IP:http://192.168.1.115:8080/api/auth/oauth2/callback. Si vous avez développé Stock&Shop, consultez les détails de l'erreur. Erreur 400 : invalid_request. Détails de la requête : flowName=GeneralOAuthFlow"

# Mon stock

- lors de la création d'un produit, il faut obligatoirement avoir une catégorie de créer, sinon cela bloque la création. De même pour l'unité de base. Il faut revoir ce modèle. 

- il faudrait enlever les codes hexadecimaux des couleurs dans la création d'une catégorie
- les catégories créées affichées occupe trop d'espace et leur couleur ne s'affiche pas

- Bouton Gerer les categories ne fonctionne pas

# Recettes

- bouton Creer une recette ne fonctionne pas et renvoie vers Stock

# Courses

- bouton Verifier seuils affiche le message "Reseau instable : verification en file hors ligne"

# Profil

- Informations et Enregistrer le profil : OK en restant sur l'écran avec message de succès, mais les informations disparaissent si je change d'écran et revient sur le profil.

- Langue preferee : la sélection fonctionne mais le changement de langue ne se fait pas sur l'application.

- Theme : la sélection fonctionne mais le changement de thème n'est pas appliqué sur l'application.

- Avatar : lorsque je choisis une image pour mettre un avatar, celle ci s'affiche à côté du nom et email dans l'écran Profil, mais cela apparait aussi en file d'attente de synchronisation. Si je clique sur le bouton Synchroniser, le message "0 action(s) profil synchronisee(s), 1 encore en attente" s'affiche.

-bouton Parametres de notifications renvoie vers Stock.