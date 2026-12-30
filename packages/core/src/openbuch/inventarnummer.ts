/**
 * Vorschlag für die nächste Inventarnummer: die Zahl am Ende der höchsten vergebenen plus eins, mit Vorsatz und führenden
 * Nullen wie dort („INV-0009“ → „INV-0010“). Ohne eine Nummer mit Zahl am Ende beginnt die Zählung bei „0001“.
 */
export function naechsteInventarnummer(vergeben: readonly string[]): string {
  const teile = vergeben.flatMap((nummer) => {
    const treffer = /^(.*?)(\d{1,15})$/.exec(nummer);
    return treffer ? [{ vorsatz: treffer[1]!, ziffern: treffer[2]!, zahl: Number(treffer[2]) }] : [];
  });
  const hoechste = teile.reduce<(typeof teile)[number] | null>((h, t) => (h === null || t.zahl > h.zahl ? t : h), null);
  if (!hoechste) return "0001";
  return `${hoechste.vorsatz}${String(hoechste.zahl + 1).padStart(hoechste.ziffern.length, "0")}`;
}
