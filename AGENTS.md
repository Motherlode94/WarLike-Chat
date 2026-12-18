# Règles du dépôt — WarLike Chat

## Ce dépôt

L'espace de travail d'équipe de WarLike : canaux, messages directs, présence, appels audio et vidéo, réunions. Les comptes et sessions sont vérifiés par WarLike Server ; les messages vivent dans une base D1 dédiée (`functions/api/`).

## Avant de proposer un changement

```sh
node tests/smoke.mjs
node --test tests/*.test.mjs
for t in tests/browser-*.mjs; do node "$t"; done     # site servi sur le port 8765, Playwright installé
```

## Interdit ici

- Affaiblir une vérification côté serveur : session, appartenance à un canal ou à une réunion, auteur d'un message. Une route nouvelle a ses tests de refus.
- Créer un compte local ou garder un mot de passe : l'identité vient de WarLike Server.
- Vrais comptes, vrais noms ou vrais messages dans les tests, les exemples ou les captures.
- Journaliser le contenu d'un message, un jeton de session ou une description de session WebRTC ; enregistrer un appel ou une réunion.
- Activer le micro, la caméra ou le partage d'écran sans geste de l'utilisateur, ou les laisser ouverts après avoir quitté (WL-WEB-007).
- Envoyer une notification dont le texte révèle le contenu d'un message à l'écran verrouillé sans que l'utilisateur l'ait choisi.
- Modifier une migration déjà appliquée ; supprimer des messages pour corriger un défaut d'affichage (WL-DATA-001).
- Un script écrit dans une page, un `onclick="…"` ou une ressource d'un autre site : la politique est `script-src 'self'`, `connect-src 'self'` (WL-WEB-004).

## Autorisations

- Travail sur branche dédiée ; cinq pull requests ouvertes au plus (WL-PR-005).
- Ouvrir une PR, fusionner, modifier `main`, déployer ou toucher à Cloudflare : autorisation explicite du propriétaire (WL-PR-006).

## Règles communes

Ce dépôt suit la bible de production WarLike (dépôt `WarLike-Bible-`). Quand les capacités changent, le README et la version changent dans la même PR (WL-WORK-004).
