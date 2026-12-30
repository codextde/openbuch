import { jeSchluessel } from "../bwa-plan-bekannt.ts";
import { nameCore } from "../own-invoice/company-match.ts";
import { normalizeText } from "../own-invoice/terms.ts";
import { normalizeUstId } from "../zm.ts";
import { compactIban } from "../sepa-text.ts";
import { ohneUnsichtbares } from "../unsichtbar.ts";

/*
 * Kontakte, die wahrscheinlich dieselbe Firma oder Person meinen. Nur ein Vorschlag: Zusammenführen muss sie jemand selbst,
 * denn eine IBAN können auch zwei Kontakte teilen (Eheleute, Mutter und Tochter).
 */

export interface DublettenKontakt {
  id: string;
  name: string;
  plz: string;
  ustId: string;
  ibans: readonly string[];
}

export type DublettenGrund = "ustId" | "iban" | "name";
export const DUBLETTEN_GRUND: Record<DublettenGrund, string> = {
  ustId: "gleiche USt-IdNr.",
  iban: "gleiche IBAN",
  name: "ähnlicher Name, gleiche PLZ",
};

export interface Dublette {
  a: string;
  b: string;
  gruende: DublettenGrund[];
}

/** Name ohne Rechtsform, Umlaute, Satzzeichen und unsichtbare Zeichen, „ue“ wie „ü“: Müller GmbH und Mueller sind gleich */
export function namensschluessel(name: string): string {
  const sichtbar = ohneUnsichtbares(name);
  return (nameCore(sichtbar) || normalizeText(sichtbar)).replace(/([aou])e/g, "$1").trim();
}

/** Zahl der Buchstaben, die man ändern, einfügen oder streichen muss (Levenshtein) */
export function schreibabstand(a: string, b: string): number {
  const anderes = [...b];
  const letzte = [...a].reduce(
    (zeile, zeichen, i) => {
      const neu = [i + 1];
      for (const [j, buchstabe] of anderes.entries()) neu.push(Math.min(neu[j]! + 1, zeile[j + 1]! + 1, zeile[j]! + (zeichen === buchstabe ? 0 : 1)));
      return neu;
    },
    [0, ...anderes.map((_, j) => j + 1)],
  );
  return letzte.at(-1)!;
}

/** Gleich bis auf Reihenfolge, Zusätze oder einen Tippfehler; Namen unter vier Zeichen nur, wenn sie gleich sind */
export function aehnlicherName(eins: string, zwei: string): boolean {
  const [a, b] = [namensschluessel(eins), namensschluessel(zwei)];
  if (!a || !b) return false;
  if (a === b) return true;
  const [kurz, lang] = a.length <= b.length ? [a, b] : [b, a];
  if (kurz.length < 4) return false;
  const woerter = new Set(lang.split(" "));
  if (kurz.length >= 6 && kurz.split(" ").every((wort) => woerter.has(wort))) return true;
  const erlaubt = Math.min(2, Math.floor(kurz.length / 6));
  return lang.length - kurz.length <= erlaubt && schreibabstand(a, b) <= erlaubt;
}

function gruppen(kontakte: readonly DublettenKontakt[], schluessel: (kontakt: DublettenKontakt) => readonly string[]): DublettenKontakt[][] {
  const eintraege = kontakte.flatMap((kontakt) => [...new Set(schluessel(kontakt))].filter(Boolean).map((key) => ({ key, kontakt })));
  return [...jeSchluessel(eintraege, ({ key }) => key).values()].filter((liste) => liste.length > 1).map((liste) => liste.map(({ kontakt }) => kontakt));
}

const paare = (liste: readonly DublettenKontakt[]) => liste.flatMap((a, i) => liste.slice(i + 1).map((b) => [a, b] as const));

/** Paare mit ihren Gründen, die sichersten zuerst: erst USt-IdNr. und IBAN, dann der Name am selben Ort */
export function dubletten(kontakte: readonly DublettenKontakt[]): Dublette[] {
  const treffer = [
    ...gruppen(kontakte, (k) => [normalizeUstId(k.ustId)]).flatMap((g) => paare(g).map((paar) => ({ paar, grund: "ustId" as const }))),
    ...gruppen(kontakte, (k) => k.ibans.map(compactIban)).flatMap((g) => paare(g).map((paar) => ({ paar, grund: "iban" as const }))),
    ...gruppen(kontakte, (k) => [k.plz.trim()]).flatMap((g) =>
      paare(g)
        .filter(([a, b]) => aehnlicherName(a.name, b.name))
        .map((paar) => ({ paar, grund: "name" as const })),
    ),
  ];
  return [...jeSchluessel(treffer, ({ paar: [a, b] }) => [a.id, b.id].sort().join(" ")).values()]
    .map((liste) => ({ a: liste[0]!.paar[0].id, b: liste[0]!.paar[1].id, gruende: [...new Set(liste.map(({ grund }) => grund))] }))
    .sort((x, y) => y.gruende.length - x.gruende.length);
}

/** Nur die Paare mit diesem Kontakt */
export function dublettenVon(kontakt: DublettenKontakt, andere: readonly DublettenKontakt[]): Dublette[] {
  const ustId = normalizeUstId(kontakt.ustId);
  const ibans = new Set(kontakt.ibans.map(compactIban));
  const nahe = andere.filter(
    (k) =>
      k.id !== kontakt.id &&
      ((kontakt.plz.trim() !== "" && k.plz.trim() === kontakt.plz.trim()) ||
        (ustId !== "" && normalizeUstId(k.ustId) === ustId) ||
        k.ibans.some((iban) => ibans.has(compactIban(iban)))),
  );
  return nahe.flatMap((k) => dubletten([kontakt, k]));
}
