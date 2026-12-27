/** « 20/12/2026 à 12:30 » dans le fuseau de l’établissement ; vide quand la valeur n’est pas une date. */
export function formatDateTimeFr(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('fr-FR', {
      timeZone, day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.day}/${values.month}/${values.year} à ${values.hour}:${values.minute}`;
  } catch {
    return '';
  }
}
