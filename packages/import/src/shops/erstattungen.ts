import type { Cents } from "@haben/core";
import type { ShopErstattung } from "./types.ts";

/*
 * Welche Erstattungen eines Shops dieselben sind. Ihre Kennung genügt nicht: Shopware nennt dieselbe Erstattung erst als Gutschrift an der
 * Bestellung, dann als Rückzahlung der Zahlungserweiterung oder nur als „erstattet“, jedes Mal mit einer anderen. Es zählt deshalb der Betrag.
 */

const summe = (betraege: readonly Cents[]): Cents => betraege.reduce((s, betrag) => s + betrag, 0);

/** Teilt in die, zu denen es drüben eine mit demselben Betrag gibt, und den Rest; jede drüben zählt nur einmal */
function ohnePartner<T extends { brutto: Cents }>(posten: readonly T[], drueben: readonly Cents[]): { uebrig: T[]; frei: Cents[] } {
  const frei = [...drueben];
  const uebrig = posten.filter(({ brutto }) => {
    const stelle = frei.indexOf(brutto);
    if (stelle >= 0) frei.splice(stelle, 1);
    return stelle < 0;
  });
  return { uebrig, frei };
}

/**
 * Gutschriften an der Bestellung und Rückzahlungen der Zahlungserweiterung zusammen. Über denselben Betrag sind sie dieselbe Erstattung, und
 * die Rückzahlung zählt. Passt auf beiden Seiten etwas nicht zusammen, bleibt die Rückzahlung, denn das Geld ist geflossen; ob die Gutschrift
 * dazukommt oder darin steckt, ist unklar.
 */
export function erstattungenVereinen(rueckzahlungen: readonly ShopErstattung[], gutschriften: readonly ShopErstattung[]): ShopErstattung[] {
  const { uebrig, frei } = ohnePartner(
    gutschriften,
    rueckzahlungen.map((e) => e.brutto),
  );
  const offen = summe(frei);
  if (summe(uebrig.map((e) => e.brutto)) === offen) return [...rueckzahlungen];
  return [...rueckzahlungen, ...(offen === 0 ? uebrig : uebrig.map((e) => ({ ...e, unklar: true as const })))];
}

/**
 * Was der Shop über das hinaus nennt, was schon übernommen ist. `bekannt` sind alle früher übernommenen Erstattungen der Bestellung mit
 * Kennung und Betrag. Nennt der Shop eine davon nicht mehr, dafür eine andere über denselben Betrag, ist es dieselbe unter neuem Namen.
 * Lässt sich nicht sagen, ob eine neue in einer übernommenen schon steckt, ist sie unklar.
 */
export function neueErstattungen(
  bekannt: readonly { id: string; brutto: Cents }[],
  jetzt: readonly ShopErstattung[],
): { neu: ShopErstattung[]; unklar: ShopErstattung[] } {
  const vorher = new Set(bekannt.map((e) => e.id));
  const heute = new Map(jetzt.map((e) => [e.id, e.brutto]));
  // Was davon der Shop so nicht mehr nennt, ganz oder zum Teil
  const weg = bekannt.map((e) => e.brutto - (heute.get(e.id) ?? 0)).filter((rest) => rest > 0);
  const { uebrig, frei } = ohnePartner(
    jetzt.filter((e) => !vorher.has(e.id)),
    weg,
  );
  const offen = summe(frei);
  if (offen > 0 && summe(uebrig.map((e) => e.brutto)) === offen) return { neu: [], unklar: [] };
  const strittig = offen > 0 || jetzt.some((e) => e.unklar && vorher.has(e.id));
  return { neu: uebrig.filter((e) => !strittig && !e.unklar), unklar: uebrig.filter((e) => strittig || e.unklar) };
}
