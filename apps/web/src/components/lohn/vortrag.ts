import { amountError, formatDecimal, monatsname, parseEuro } from "@haben/core";
import type { VortragWerte } from "../../server/db/openbuch/lohnbezuege.ts";
import type { LohnVortrag } from "../../server/modules/lohn/index.ts";
import type { FieldErrors } from "../../lib/use-submit-check.ts";

/* Felder eines Vortrags: Werte seit Jahresbeginn aus dem bisherigen Programm oder von einem früheren Arbeitgeber */

export interface VortragPerson {
  id: string;
  name: string;
  art: "ggf" | "minijob" | "beschaeftigt";
  /** Lohn nach den Steuermerkmalen, nicht pauschal besteuert */
  nachElstam: boolean;
  privat: boolean;
  eintritt: string;
  /** Hat einen Vertrag zur Betriebsrente */
  betriebsrente?: boolean;
}

export type Vortrag = Pick<LohnVortrag, "id" | "jahr" | "art" | "bisMonat" | "bescheinigung" | "werte">;

export type VortragKey = keyof VortragWerte;
/** Teiler von der gespeicherten Zahl zur Eingabe: Cent, Hundertstel, Zehntel oder ganze Zahlen */
type Einheit = "euro" | "zahl" | "stunden" | "tage" | "prozent";

interface VortragFeld {
  key: VortragKey;
  label: string;
  hint?: string;
  einheit: Einheit;
  /** Meldung, wenn das Feld leer bleibt */
  pflicht?: string;
}

const euro = (key: VortragKey, label: string, hint?: string): VortragFeld => ({ key, label, einheit: "euro", ...(hint ? { hint } : {}) });

/** Zeilen nach dem Muster der Lohnsteuerbescheinigung 2026 */
const BESCHEINIGUNG: VortragFeld[] = [
  { ...euro("arbeitslohn", "Bruttoarbeitslohn (Zeile 3)"), pflicht: "Trag den Bruttoarbeitslohn ein, 0 ohne Lohn." },
  euro("lohnsteuer", "Lohnsteuer (Zeile 4)"),
  euro("soli", "Solidaritätszuschlag (Zeile 5)"),
  euro("kirchensteuer", "Kirchensteuer (Zeile 6)"),
  euro("mehrjaehrig", "Davon Abfindung oder Lohn für mehrere Jahre (Zeile 10, bis 2025 Zeile 19)"),
  euro("rvArbeitgeber", "Rentenversicherung, Anteil der Firma (Zeile 22 a)"),
  euro("rvArbeitnehmer", "Rentenversicherung, Anteil der Person (Zeile 23 a)"),
  euro("kvArbeitnehmer", "Krankenversicherung, Anteil der Person (Zeile 25)"),
  euro("pvArbeitnehmer", "Pflegeversicherung, Anteil der Person (Zeile 26)"),
  euro("avArbeitnehmer", "Arbeitslosenversicherung, Anteil der Person (Zeile 27)"),
];
const PRIVAT = euro("pkvBasis", "Basisbeiträge zur privaten Kranken- und Pflegeversicherung", "Summe der Monate");
const EINMAL: VortragFeld[] = [
  { key: "svTage", label: "Sozialversicherungstage", hint: "30 je vollem Monat", einheit: "zahl" },
  euro("svKv", "Beitragspflichtiges Entgelt, Krankenversicherung"),
  euro("svPv", "Beitragspflichtiges Entgelt, Pflegeversicherung", "Leer lassen, wenn wie Krankenversicherung"),
  euro("svRvAv", "Beitragspflichtiges Entgelt, Renten- und Arbeitslosenversicherung"),
  euro("einmalig", "Davon Einmalzahlungen", "Weihnachtsgeld, Bonus und Ähnliches"),
];
const ZUSATZ: VortragFeld = { key: "zusatzbeitrag", label: "Zusatzbeitrag der Kasse im Dezember in Prozent", einheit: "prozent" };
/** Vorjahr für die Märzklausel: Ein fehlender Wert ist nicht 0, er machte die Beiträge falsch */
const VORJAHR = (privat: boolean): VortragFeld[] =>
  [...EINMAL.filter((f) => f.key !== "einmalig"), ...(privat ? [] : [ZUSATZ])].map((f) =>
    f.key === "svPv" ? f : { ...f, pflicht: "Trag den Wert aus dem Lohnkonto ein, 0 ohne Lohn." },
  );
const UV: VortragFeld[] = [
  euro("uvEntgelt", "Entgelt zur Unfallversicherung"),
  { key: "uvStunden", label: "Geleistete Arbeitsstunden", hint: "Wie 640 oder 640,5", einheit: "stunden" },
];
const VORSORGE: VortragFeld[] = [
  euro("bavNr63", "Steuerfreie Beiträge nach § 3 Nr. 63 EStG"),
  euro("bavSvFrei", "Beitragsfreie Beiträge", "Leer lassen, wenn wie die steuerfreien"),
  euro("bavGefoerdert", "Geförderter Beitrag der Firma nach § 100 EStG"),
  euro("bavFoerderbetrag", "Förderbetrag", "30 % vom geförderten Beitrag"),
];
export const VORSORGE_KEYS = VORSORGE.map((f) => f.key);
const URLAUB: VortragFeld[] = [
  { key: "urlaubGenommen", label: "Genommene Urlaubstage", einheit: "tage" },
  { key: "resturlaub", label: "Resturlaub aus dem Vorjahr", einheit: "tage" },
];

export interface VortragGruppe {
  titel: string;
  text: string;
  felder: VortragFeld[];
}

/** Welche Gruppen die Person braucht; ein ganzes Vorjahr zählt nur für die Märzklausel (§ 23a Abs. 4 SGB IV) */
export function vortragGruppen(p: VortragPerson, bisMonat: number, jahr: number): VortragGruppe[] {
  const ganzesJahr = bisMonat === 12;
  return [
    ...(p.nachElstam && !ganzesJahr
      ? [
          {
            titel: "Lohnsteuerbescheinigung",
            text: "Die Summen stehen im Lohnkonto des bisherigen Programms.",
            felder: p.privat ? [...BESCHEINIGUNG, PRIVAT] : BESCHEINIGUNG,
          },
        ]
      : []),
    ...(p.art === "beschaeftigt"
      ? [
          {
            titel: "Sozialversicherung",
            text: ganzesJahr
              ? `Für Einmalzahlungen von Januar bis März ${jahr + 1}, die noch zu ${jahr} zählen können (Märzklausel).`
              : "Für die Beiträge auf spätere Einmalzahlungen und für die Jahresmeldung. Bleiben Tage oder Entgelt leer, rechnet OpenBuch keine Einmalzahlung.",
            felder: ganzesJahr ? VORJAHR(p.privat) : EINMAL,
          },
        ]
      : []),
    ...(p.art !== "ggf" && !ganzesJahr ? [{ titel: "Unfallversicherung", text: "Für die UV-Jahresmeldung, die das ganze Jahr umfasst.", felder: UV }] : []),
    ...(p.betriebsrente && !ganzesJahr
      ? [{ titel: "Betriebsrente", text: "Seit Jahresbeginn gezahlte Beiträge. Sie zählen auf die freien Beträge des Jahres.", felder: VORSORGE }]
      : []),
    ...(ganzesJahr ? [] : [{ titel: "Urlaub", text: "Seit Jahresbeginn in Tagen, auch halbe.", felder: URLAUB }]),
  ];
}

const TEILER: Record<Exclude<Einheit, "euro">, number> = { zahl: 1, stunden: 100, tage: 10, prozent: 100 };

function lies(text: string, einheit: Einheit): number | null {
  if (einheit === "euro") return parseEuro(text);
  const treffer = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!treffer) return null;
  const wert = Number(`${treffer[1]}.${treffer[2] ?? "0"}`) * TEILER[einheit];
  return Number.isInteger(Math.round(wert * 1000) / 1000) ? Math.round(wert) : null;
}

const zeige = (wert: number, einheit: Einheit): string => (einheit === "euro" ? formatDecimal(wert) : String(wert / TEILER[einheit]).replace(".", ","));

export type VortragTexte = Partial<Record<VortragKey, string>>;

const ALLE = [...BESCHEINIGUNG, PRIVAT, ...EINMAL, ZUSATZ, ...UV, ...VORSORGE, ...URLAUB];

/** Gespeicherte Werte, wie sie in den Feldern stehen */
export const vortragTexte = ({ werte }: Pick<Vortrag, "werte">): VortragTexte =>
  Object.fromEntries(ALLE.flatMap(({ key, einheit }) => (werte[key] === undefined ? [] : [[key, zeige(werte[key], einheit)]])));

/** Sozialversicherungstage der vorgetragenen Monate, wenn durchgehend beschäftigt */
export function vorschlagTage(p: VortragPerson, jahr: number, bisMonat: number): number {
  if (!p.eintritt.startsWith(String(jahr))) return bisMonat * 30;
  const [, monat, tag] = p.eintritt.split("-").map(Number);
  return Math.max((bisMonat - monat!) * 30 + (31 - Math.min(tag!, 30)), 0);
}

export function vortragLesen(texte: VortragTexte, gruppen: readonly VortragGruppe[]): { werte: VortragWerte; fehler: FieldErrors<VortragKey> } {
  const felder = gruppen.flatMap((g) => g.felder);
  const gelesen = felder.map((f) => ({ f, text: (texte[f.key] ?? "").trim(), wert: lies(texte[f.key] ?? "", f.einheit) }));
  return {
    werte: { arbeitslohn: 0, ...Object.fromEntries(gelesen.filter((g) => g.text !== "" && g.wert !== null).map((g) => [g.f.key, g.wert])) },
    fehler: Object.fromEntries(
      gelesen.map(({ f, text, wert }) => [
        f.key,
        text === ""
          ? (f.pflicht ?? null)
          : wert === null
            ? f.einheit === "euro"
              ? amountError("den Betrag", undefined, { optional: true })
              : f.pflicht
                ? "Trag eine Zahl ein."
                : "Trag eine Zahl ein, oder lass das Feld leer."
            : null,
      ]),
    ) as FieldErrors<VortragKey>,
  };
}

export const vortragTitel = (v: Pick<Vortrag, "art" | "jahr" | "bisMonat">): string => {
  if (v.art === "vorarbeitgeber") return `Früherer Arbeitgeber ${v.jahr}`;
  if (v.art === "nach_austritt") return `Lohn bei anderen nach dem Austritt ${v.jahr}`;
  return v.bisMonat === 1 ? `Bisheriges Programm, ${monatsname(v.jahr, 1)}` : `Bisheriges Programm, Januar bis ${monatsname(v.jahr, v.bisMonat!)}`;
};
