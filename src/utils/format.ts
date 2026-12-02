import i18n from '@/i18n';

// Instancier un Intl.*Format est coûteux : on réutilise les instances (par langue),
// notamment pour les listes qui formatent à chaque rendu d'élément.
const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function getNumberFormatter(maximumFractionDigits: number): Intl.NumberFormat {
  const key = `${i18n.language}-${maximumFractionDigits}`;
  let formatter = numberFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(i18n.language, { maximumFractionDigits });
    numberFormatters.set(key, formatter);
  }

  return formatter;
}

function getDateFormatter(): Intl.DateTimeFormat {
  let formatter = dateFormatters.get(i18n.language);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(i18n.language, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    dateFormatters.set(i18n.language, formatter);
  }

  return formatter;
}

export function formatNumber(value: number, maximumFractionDigits = 2): string {
  return getNumberFormatter(maximumFractionDigits).format(value);
}

/** Retourne 0 pour une valeur absente ou NaN. */
export function normalizeQuantity(value: number | undefined): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }

  return value;
}

/** Accepte la virgule comme séparateur décimal (saisie clavier FR). */
export function parseDecimalInput(value: string): number {
  return Number.parseFloat(value.replace(',', '.'));
}

/**
 * Formate une date ISO selon la langue (JJ/MM/AAAA en français), ou retourne null si elle est
 * invalide. Une date seule (AAAA-MM-JJ) est lue en heure locale pour ne pas décaler le jour.
 */
export function formatDate(value: string): string | null {
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = isDateOnly ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return getDateFormatter().format(date);
}
