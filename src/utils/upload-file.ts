import { File } from 'expo-file-system';

export interface LocalFileSelection {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
}

/**
 * Prépare un fichier local (image choisie dans la galerie) pour un envoi multipart.
 * Le fetch d'Expo (SDK 58) n'accepte plus le descripteur React Native `{ uri, name, type }` :
 * il lui faut un objet de type Blob, ce qu'est le `File` d'expo-file-system (lu sur l'appareil).
 * Le chemin fourni par le sélecteur d'image porte l'extension utilisée par l'API pour valider le
 * format.
 */
export function toUploadFile(selection: LocalFileSelection): Blob {
  return new File(selection.uri);
}
