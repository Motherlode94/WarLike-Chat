// Erreur d'accès au micro ou à la caméra → explication utile, plutôt que le message brut du navigateur.
const WORDS = {
  micro: {to: 'au micro', none: 'Aucun micro détecté', the: 'Le micro'},
  caméra: {to: 'à la caméra', none: 'Aucune caméra détectée', the: 'La caméra'},
  both: {to: 'au micro et à la caméra', none: 'Micro ou caméra introuvable', the: 'Le micro ou la caméra'},
};

/** @param device 'micro', 'caméra' ou 'both' (demande conjointe d'un appel vidéo) */
export function mediaErrorMessage(error, device = 'micro') {
  const words = WORDS[device] || WORDS.micro;
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Accès ' + words.to + ' refusé. Autorise-le pour ce site dans le navigateur (icône près de l’adresse), puis réessaie.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return words.none + '. Vérifie le branchement ou choisis un autre périphérique.';
    case 'NotReadableError':
    case 'AbortError':
      return words.the + ' ne répond pas : un autre logiciel l’utilise peut-être.';
    default:
      return error?.message || 'Accès ' + words.to + ' impossible.';
  }
}
