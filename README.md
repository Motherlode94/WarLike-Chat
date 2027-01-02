# WarLike Chat

L'espace de travail d'équipe de WarLike, dans l'esprit de Teams : canaux, messages directs, présence, appels audio/vidéo et réunions. Les comptes et sessions sont vérifiés par WarLike Server ; les messages sont enregistrés dans une base D1 dédiée ; contacts, réunions, permissions et notifications passent par WarLike Networks.

## Ce que fait l'application

- **Canaux et messages directs** séparés dans la colonne de gauche, avec pastille de non-lus et compteur dans le titre de l'onglet.
- **Présence et statut** : Disponible, Occupé, Absent, En réunion, Ne pas déranger, En appel — choisi depuis le chat ou la page d'appels.
- **Conversation** : ouverture sur les messages les plus récents, messages plus anciens à la demande, saisie multiligne (Entrée envoie, Maj+Entrée va à la ligne), réponse avec citation, recherche dans la conversation.
- **Réactions, mentions, modification, suppression** : réactions par émoji (👍 ❤️ 😂 🎉 👀 ✅), mentions `@Nom` mises en évidence chez la personne citée, modification de ses propres messages (marqués « modifié ») et suppression pour tout le monde.
- **Appels** : boutons « Appel audio » et « Appel vidéo » dans l'en-tête d'un message direct ; alerte d'appel entrant affichée dans le chat ; bureau d'appels sur `/calls.html`, avec la même barre que les conversations (WebRTC, correspondant en grand et sa propre image en incrustation, choix du micro et de la caméra, partage d'écran pendant un appel vidéo, sonnerie mémorisée, historique).
- **Modération** : le propriétaire retire un message d'un canal ; il disparaît chez les membres connectés en une quinzaine de secondes, sans rechargement.
- **Création de canaux** par le propriétaire, depuis la colonne de gauche.
- **Notifications** : Web Push des messages privés ; onglet en arrière-plan, une notification locale signale un nouveau message ou une mention (sans jamais afficher le texte), si les notifications sont autorisées.
- **Réunions à plusieurs** : salle audio et vidéo sur `/meeting.html`, ouverte depuis la liste des réunions du chat (hôte et invités), quatre participants au plus, micro, caméra et partage d'écran.
- **Contacts synchronisés.**
- `/local.html` : prototype hors ligne, données conservées dans le navigateur uniquement.

- **AI Office** (/office.html) : bureau privé du propriétaire, quatre salons, profils avec avatars personnalisables (PNG/JPEG/WebP validés côté serveur, métadonnées EXIF retirées, initiales en secours, images servies en privé par ce site ; migration `0013_office_avatars.sql` à appliquer avant déploiement) et relais manuels ; connecteurs MCP (HTTP stateless), OAuth avec consentement propriétaire pour Best/Claude et accès API individuels et révocables pour les assistants Best, Ambroise et Claude. Aucune connexion automatique à ces assistants sans configuration d’un client compatible. Chaque message du bureau peut être écouté grâce à la synthèse vocale du navigateur, uniquement avec une voix française locale (`localService`) : le texte ne part jamais vers un service distant, et sans voix locale française le bouton « Écouter » est désactivé avec une explication. Lecture sur geste explicite uniquement (pause/reprise/arrêt, arrêt au changement de salon ou à la déconnexion), messages longs découpés en segments enchaînés. Voir [TEAM.md](docs/ai-office/TEAM.md) et [CONNECT.md](docs/ai-office/CONNECT.md).

## Limites actuelles

- Actualisation par interrogation HTTP (3 s onglet visible, 15 s en arrière-plan), pas encore de WebSocket.
- Appels à deux, réunions jusqu'à quatre : les participants sont reliés directement entre eux (maillage), sans serveur média, donc pas de grandes réunions ni d'enregistrement. Les relais TURN sont demandés à Networks (`/api/ice`) ; s'il n'en fournit pas, la connexion retombe sur un STUN public et peut échouer derrière certains pare-feu. Le partage d'écran demande une caméra active.
- Images PNG/JPEG/WebP jointes dans AI Office (1 Mio/2048 px, migration 0014 requise) ; pas encore de pièces jointes dans le chat public ni de fils de réponses ; une mention ne notifie que si l'onglet est ouvert en arrière-plan.
- Les non-lus sont mémorisés par navigateur, pas synchronisés entre appareils.

## Tests

```sh
node tests/smoke.mjs
node --test tests/networks-proxy.test.mjs tests/chat.test.mjs tests/office-audio.test.mjs
# Navigateur (playwright) : servir le dossier sur le port 8765 puis
python3 -m http.server 8765 --bind 127.0.0.1 &
node tests/browser-smoke.mjs && node tests/browser-multi-account.mjs && node tests/browser-calls.mjs
```

Détails serveur : `BACKEND.md`.

## Version et politique de sécurité

Version 0.3.5 (`package.json`). Le site est servi avec la politique de `_headers` : scripts de ce site uniquement, et l'application ne parle qu'à sa propre API. `tests/policy.test.mjs` vérifie que les sept pages la respectent.
