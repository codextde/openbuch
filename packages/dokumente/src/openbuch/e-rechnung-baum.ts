import type { DocumentElement } from "@speicherstadt/einvoice/read-document";

/*
 * Zugriff auf eine gelesene E-Rechnung über die Kennungen der EN 16931 (BT-…, BG-…), gleich für CII und UBL. Beträge
 * rechnen als ganze Zahlen mit fester Nachkommazahl, nie als Gleitkommazahl.
 */

export type Knoten = DocumentElement;

function* alle(knoten: Knoten): Generator<Knoten> {
  yield knoten;
  for (const kind of knoten.children) yield* alle(kind);
}

/** Alle Knoten mit der Kennung unterhalb, in der Reihenfolge der Datei */
export const suche = (knoten: Knoten, term: string): Knoten[] => [...alle(knoten)].filter((k) => k.term === term);

/** Der erste nicht leere Wert der Kennung; ein Code am Attribut (Einheit) zählt mit */
export function wert(knoten: Knoten, term: string): string | undefined {
  for (const k of alle(knoten)) {
    if (k.term === term && k.value) return k.value;
    const attribut = Object.entries(k.attributeTerms ?? {}).find(([, t]) => t === term)?.[0];
    if (attribut && k.attributes[attribut]) return k.attributes[attribut];
  }
  return undefined;
}

export const vorhanden = (knoten: Knoten, term: string) => wert(knoten, term) !== undefined;

const STELLEN = 10;
const EINS = 10n ** BigInt(STELLEN);

/** Zahl mit zehn Nachkommastellen als ganze Zahl; undefined, wenn der Text keine Dezimalzahl ist */
export function zahl(text: string | undefined): bigint | undefined {
  const treffer = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text?.trim() ?? "");
  if (!treffer || (!treffer[2] && !treffer[3])) return undefined;
  const betrag = BigInt(`${treffer[2] || "0"}${(treffer[3] ?? "").slice(0, STELLEN).padEnd(STELLEN, "0")}`);
  return treffer[1] === "-" ? -betrag : betrag;
}

export const zahlVon = (knoten: Knoten, term: string) => zahl(wert(knoten, term));

const abrunden = (zaehler: bigint, nenner: bigint) => (zaehler + nenner / 2n) / nenner;

/** Kaufmännisch gerundete Division, bei negativen Zahlen von der Null weg */
function teilen(zaehler: bigint, nenner: bigint): bigint {
  const negativ = zaehler < 0n !== nenner < 0n;
  const [z, n] = [zaehler < 0n ? -zaehler : zaehler, nenner < 0n ? -nenner : nenner];
  return negativ ? -abrunden(z, n) : abrunden(z, n);
}

export const mal = (a: bigint, b: bigint) => teilen(a * b, EINS);
export const durch = (a: bigint, b: bigint) => teilen(a * EINS, b);

const CENT = EINS / 100n;
export const aufCent = (a: bigint) => teilen(a, CENT) * CENT;
export const cents = (anzahl: number) => BigInt(anzahl) * CENT;
export const summe = (werte: readonly (bigint | undefined)[]) => werte.reduce<bigint>((s, w) => s + (w ?? 0n), 0n);
export const abstand = (a: bigint, b: bigint) => (a > b ? a - b : b - a);

/** Nachkommastellen, wie sie in der Datei stehen, ohne Nullen am Ende */
export const nachkommastellen = (text: string | undefined) => (/\.(\d*?)0*$/.exec(text?.trim() ?? "")?.[1] ?? "").length;

/** Deutsche Schreibweise mit Tausenderpunkten; mindestens `stellen` Nachkommastellen, weitere nur, wenn sie nicht null sind */
export function zahlText(a: bigint, stellen = 0): string {
  const ziffern = (a < 0n ? -a : a).toString().padStart(STELLEN + 1, "0");
  const ganze = ziffern.slice(0, -STELLEN).replace(/\B(?=(\d{3})+$)/g, ".");
  const rest = ziffern.slice(-STELLEN).replace(/0+$/, "").padEnd(stellen, "0");
  return `${a < 0n ? "-" : ""}${ganze}${rest ? `,${rest}` : ""}`;
}

export const betragText = (a: bigint, waehrung: string) => `${zahlText(a, 2)}\u00a0${waehrung === "EUR" ? "€" : waehrung}`;

/** Datum in CII (JJJJMMTT) oder UBL (JJJJ-MM-TT) als ISO-Datum; undefined, wenn es das Datum nicht gibt */
export function datum(text: string | undefined): string | undefined {
  const treffer = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(text?.trim() ?? "");
  if (!treffer) return undefined;
  const iso = `${treffer[1]}-${treffer[2]}-${treffer[3]}`;
  const tag = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(tag.getTime()) && tag.toISOString().startsWith(iso) ? iso : undefined;
}

export const datumText = (text: string | undefined): string | undefined => {
  const iso = datum(text);
  return iso ? iso.split("-").reverse().join(".") : text;
};
