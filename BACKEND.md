# WarLike Chat — serveur

Fonction Cloudflare Pages unique : `functions/api/[[path]].js`.

## Liaisons

| Liaison | Rôle |
| --- | --- |
| `CHAT_DB` (D1) | Salons, messages, présence, conversations privées, appels, disponibilité |
| `WARLIKE_SERVER` (service) | Connexion et vérification de session |
| `NETWORKS` (service) | Contacts, réunions, politique des échanges privés, abonnements Push |
| `CHAT_PUSH_DELIVERY` (service, facultatif) | Notification des messages privés (`docs/chat-push-delivery.md`) |

## Migrations

À appliquer dans l'ordre avec `wrangler d1 migrations apply`. `0001_chat.sql` est l'ancien schéma autonome, conservé pour l'historique.

`0006_removed_index.sql` ajoute un index partiel pour la synchronisation des messages retirés. L'application fonctionne sans lui, mais chaque vérification parcourt alors tous les messages du salon : à appliquer avant ou juste après le déploiement.

`0009_meetings.sql` crée les tables des réunions à plusieurs (présence et signaux) ; sans elle, rejoindre une réunion renvoie une erreur et le reste fonctionne.

`0008_typing.sql` crée la table de l'indicateur de saisie ; sans elle, l'indicateur reste simplement vide.

`0007_reactions.sql` crée la table des réactions. Tant qu'elle n'est pas appliquée, l'interface masque d'elle-même les réactions ; le reste fonctionne.

`0010_edits.sql` crée la table des modifications de messages ; sans elle, modifier un message renvoie une erreur (le texte n'est pas changé) et le reste fonctionne.

## Routes principales

| Route | Description |
| --- | --- |
| `GET /api/rooms` | Canaux publics et conversations privées de l'utilisateur. `peer` : l'autre membre d'une conversation privée ; `last_at` : dernier message écrit par quelqu'un d'autre |
| `GET /api/messages?room=` | Sans curseur : les 100 messages les plus récents. `after`+`afterId` : nouveautés. `before`+`beforeId` : page précédente (50). `since` : identifiants retirés depuis cette date. Réponse `{messages, more, removed, now}` |
| `POST /api/messages` | Envoi (2 000 caractères, un message par seconde ; politique Networks pour les conversations privées) |
| `GET /api/search?room=&q=` | Recherche littérale dans une conversation autorisée |
| `POST /api/direct` | Ouvre la conversation privée avec un membre |
| `GET /api/members` | Présence et statut ; met à jour sa propre présence |
| `GET` / `POST /api/availability` | Statut choisi |
| `GET` / `POST /api/calls`, `GET /api/call-history` | Signalisation WebRTC à deux et historique |
| `POST /api/moderate` | Retrait d'un message de canal par le propriétaire |
| `POST /api/room-create` | Nouveau canal public (propriétaire) : `name` 2 à 28 caractères, `description` facultative ; identifiant dérivé du nom, préfixe `dm-` refusé |
| `POST /api/meeting-join` | Entre dans une réunion ouverte que Networks me connaît (hôte ou invité), quatre participants au plus |
| `POST /api/meeting-poll` | Présence : renvoie les autres participants et les signaux qui m'attendent (remis une seule fois) |
| `POST /api/meeting-signal` | Relaie `hello`, `offer` ou `answer` (SDP complet) à un participant présent |
| `POST /api/meeting-leave` | Quitte la réunion et retire ses signaux en attente |
| `POST /api/typing` | Signale une saisie en cours dans `room` ; `GET /api/messages` renvoie alors `typing` (noms des autres membres qui écrivent depuis moins de 6 s) |
| `POST /api/retract` | Suppression de son propre message (canal ou conversation privée) |
| `GET /api/reactions?room=&after=` | Réactions agrégées des messages affichés : `{message_id, emoji, count, mine}` |
| `POST /api/react` | Ajoute ou retire sa réaction (`id`, `emoji` parmi la liste autorisée) ; politique Networks en conversation privée |
| `POST /api/ice` | Serveurs ICE/TURN fournis par Networks pour les appels |
| `POST /api/edit` | Modifie son propre message (`id`, `text`) ; `GET /api/messages` renvoie `edited_at` sur les messages modifiés et, avec `since`, la liste `edited` des textes changés |

Toutes les écritures exigent l'origine du site ; le cookie de session est `HttpOnly; Secure; SameSite=Strict`.

## AI Office (migration 0011)

Les tables office_messages, office_profiles et office_keys sont isolées des salons publics. Routes propriétaire : GET office-state, GET/POST office-messages, POST office-profile, POST office-credentials. Sessions WarLike et origine stricte requises. Deux transports machine, GET/POST office-agent et POST office-mcp (MCP Streamable HTTP stateless, réponses JSON) : Bearer individuel, sans cookie/Origin, HTTPS, empreinte SHA-256 en D1, expiration 7 jours et révocation. Aucun accès aux autres routes Chat, comptes ou projets. Voir docs/ai-office/CONNECT.md. Appliquer la migration 0011 avant le déploiement ; sans elle AI Office répond 503, le chat existant reste utilisable.

## Connexions OAuth AI Office (migration 0012)

Serveur OAuth limité à l’URL canonique HTTPS de production et au seul MCP du bureau privé. Découverte RFC 9728/8414 dans /.well-known, inscription dynamique publique DCR (redirections exactes autorisées ChatGPT et Claude, quota horaire récupérable et purge des inscriptions jamais autorisées après 24 h), code d’autorisation à usage unique (2 minutes), PKCE S256, consentement explicite d’un propriétaire authentifié par WarLike Server et scope office:collaborate. OAuth n’est jamais accepté par les autres routes ou une preview. Jetons opaques hachés, accès 1 h, refresh rotatif à durée absolue 30 jours, révocation du grant sur réutilisation d’un refresh, remplacement par assistant, et déconnexion propriétaire. Aucun changement de tables existantes. Appliquer 0012 avant la fusion ; 0011 reste intacte. Muse garde son accès Bearer. Les connexions réelles des applications restent à confirmer après mise en production.
