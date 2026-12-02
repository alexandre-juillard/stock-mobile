import { Platform } from 'react-native';

export interface LocalFileSelection {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
}

const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const DEFAULT_MIME_TYPE = 'image/jpeg';

/**
 * Prépare un fichier local (image choisie dans la galerie) pour un envoi multipart.
 * Le nom porte toujours une extension : l'API s'en sert pour valider le format.
 */
export async function toUploadFile(selection: LocalFileSelection, baseName: string): Promise<Blob> {
  const type = selection.mimeType || DEFAULT_MIME_TYPE;
  const name = selection.fileName || `${baseName}.${EXTENSION_BY_MIME_TYPE[type] ?? 'jpg'}`;

  if (Platform.OS === 'web') {
    const response = await fetch(selection.uri);
    if (!response.ok) {
      throw new Error('Impossible de lire l image selectionnee');
    }

    return new File([await response.blob()], name, { type });
  }

  // Le FormData de React Native n'envoie pas un Blob lu via fetch() : il attend ce
  // descripteur { uri, name, type } et lit lui-même le fichier sur l'appareil.
  return { uri: selection.uri, name, type } as unknown as Blob;
}
