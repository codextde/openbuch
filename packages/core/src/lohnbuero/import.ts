import { ACCOUNTS, type Kontenrahmen } from "../kontenplan.ts";
import { formatEuro, taxIncluded, taxOf, type BasisPoints, type Cents } from "../money.ts";
import { LOHNBUERO_ART_KEYS, LOHNBUERO_KONTEN, lohnbueroArt, lohnbueroSeite, type LohnbueroArt } from "./arten.ts";
import type { LohnbueroZeile } from "./buchung.ts";

/*
 * Aus der Datei eines Lohnbüros (DATEV-Buchungsstapel oder CSV, packages/import/src/lohnbuero) werden Zeilen der Lohnbuchung:
 * Jede Summe eines Kontos bekommt eine Zeilenart. Die üblichen Konten kennt Haben, den Rest ordnet der Mensch zu.
 */

/** Summe eines Kontos aus der Datei, ohne die Umsatzsteuer, die auf dem Steuerkonto steht */
export interface LohnbueroPosten {
  /** Kontonummer; ohne Kontenspalte die Bezeichnung */
  schluessel: string;
  konto: string | null;
  bezeichnung: string | null;
  /** Soll − Haben in Cent */
  saldo: Cents;
  kost1?: string | null;
  kost2?: string | null;
}

export type LohnbueroZiel = LohnbueroArt | "weglassen";

/** Zuordnung je Schlüssel, wie sie für den nächsten Monat gemerkt wird */
export type LohnbueroZuordnung = Readonly<Record<string, LohnbueroZiel>>;

/** Weitere Konten, auf die Lohnbüros buchen, und die Zeilenart mit derselben Bedeutung (DATEV-Kontenrahmen 2026) */
const WEITERE: Record<Kontenrahmen, Readonly<Record<string, LohnbueroArt>>> = {
  SKR03: {
    "4100": "gehaelter",
    "4146": "freiwilligPflichtig",
    "4147": "freiwilligPflichtig",
    "4151": "sachzuwendung",
    "4153": "sachzuwendung",
    "4160": "altersversorgung",
    "4166": "altersversorgung",
    "4663": "reisekosten",
    "4664": "reisekosten",
    "4666": "reisekosten",
    "1531": "vorschuss",
    "1743": "sozialversicherung",
    "1751": "vermoegensbildung",
    "1759": "sozialversicherung",
    "8590": "sachbezugFrei",
    "8610": "sachbezugFrei",
  },
  SKR04: {
    "6000": "gehaelter",
    "6066": "freiwilligPflichtig",
    "6067": "freiwilligPflichtig",
    "6071": "sachzuwendung",
    "6073": "sachzuwendung",
    "6149": "altersversorgung",
    "6150": "altersversorgung",
    "6660": "reisekosten",
    "6663": "reisekosten",
    "6664": "reisekosten",
    "1341": "vorschuss",
    "3741": "sozialversicherung",
    "3759": "sozialversicherung",
    "3771": "vermoegensbildung",
    "4940": "sachbezugFrei",
    "4946": "sachbezugFrei",
  },
};

export function lohnbueroArtVonKonto(kontenrahmen: Kontenrahmen, konto: string): LohnbueroArt | null {
  return LOHNBUERO_ART_KEYS.find((art) => LOHNBUERO_KONTEN[kontenrahmen][art] === konto) ?? WEITERE[kontenrahmen][konto] ?? null;
}

/** Zeilenart nach der Bezeichnung, für Dateien ohne Kontonummer; der erste Treffer gilt. Die Seite trennt Aufwand und Schuld */
const STICHWORTE: readonly [RegExp, soll: LohnbueroArt | null, haben: LohnbueroArt | null][] = [
  [/pausch.*(minijob|gering)|(minijob|gering).*pausch.*steuer/, "pauschsteuerMinijob", "sozialversicherung"],
  [/pausch.*direktvers/, "pauschsteuerVersicherung", "lohnsteuer"],
  [/pausch.*(steuer|lst)/, "pauschsteuerBezuege", "lohnsteuer"],
  [/lohnsteuer|kirchensteuer|solidarit|finanzamt/, null, "lohnsteuer"],
  [/(erstattung|aufwendungsausgleich|lohnfortzahlung).*(kasse|u1|u2|aag|gesetz)/, "aagForderung", "aagErstattung"],
  [/minijob.*(abgab|beitr|sozial|umlage)|(abgab|beitr|sozial|umlage).*minijob|knappschaft/, "minijobSozial", "sozialversicherung"],
  // Die Umlagen U1, U2 und für das Insolvenzgeld zahlt der Arbeitgeber (§ 7 AAG, § 358 SGB III); im Haben ohne „Umlage“ ist es die Erstattung
  [/umlage|insolvenzgeld/, "sozial", "sozialversicherung"],
  [/^(aag|u1|u2)\b/, "sozial", "aagErstattung"],
  [/minijob|geringf/, "minijob", null],
  [
    /krankenkasse|sozialvers|sozial.*(aufwend|abgab|beitr|sicherheit)|(ag|arbeitgeber)-?\s?anteil|\b(aok|barmer|dak|tk|ikk|bkk)\b/,
    "sozial",
    "sozialversicherung",
  ],
  [/verm(ö|oe)gensbildung|verm(ö|oe)genswirksam|\bvwl\b|\bvl\b/, "vwlZuschuss", "vermoegensbildung"],
  [/direktvers|altersvers|pensionskasse|\bbav\b/, "altersversorgung", "einbehalt"],
  [/pf(ä|ae)ndung|einbehalt/, null, "einbehalt"],
  [/vorschu(ss|ß)|abschlagszahlung|(ü|ue)berzahlung/, "vorschuss", "vorschuss"],
  [/firmenwagen|dienstwagen|fahrzeug-?\s?gestellung|kfz|pkw/, null, "sachbezugKfz"],
  [/sachbez/, "sachzuwendung", "sachbezugSonstige19"],
  [/gesellschafter|(gf|gesch(ä|ae)ftsf(ü|ue)hrer).*beteilig/, "ggf", null],
  [/gesch(ä|ae)ftsf(ü|ue)hrer/, "geschaeftsfuehrer", null],
  [/ehegatt/, "ehegatte", null],
  [/aushilf/, "aushilfen", null],
  [/tantieme|gewinnbeteiligung/, "tantieme", null],
  [/fahrgeld|fahrtkosten|jobticket|wohnung.*arbeit/, "fahrtkostenArbeit", null],
  [/kilometer/, "kilometergeld", null],
  [/reisekosten|verpflegung/, "reisekosten", null],
  [/netto|auszahl|(ü|ue)berweisung|verb.*(lohn|gehalt)/, null, "netto"],
  [/gehalt|geh(ä|ae)lter|festbez/, "gehaelter", "netto"],
  [/lohn|l(ö|oe)hne/, "loehne", "netto"],
];

/** Umsatzsteuerkonto der Sachbezüge: seine Summe gehört in den Bruttobetrag der Sachbezüge und bekommt keine eigene Zeile */
export function lohnbueroUstKonto(kontenrahmen: Kontenrahmen, konto: string | null): 1900 | 700 | null {
  const { ust } = ACCOUNTS[kontenrahmen];
  return konto === ust[1900] ? 1900 : konto === ust[700] ? 700 : null;
}

/** Vorschlag für eine Summe: gemerkt, nach dem Konto, sonst nach der Bezeichnung; null, wenn keiner passt */
export function lohnbueroVorschlag(posten: LohnbueroPosten, kontenrahmen: Kontenrahmen, gemerkt: LohnbueroZuordnung = {}): LohnbueroZiel | null {
  const bekannt = gemerkt[posten.schluessel];
  if (bekannt) return bekannt;
  if (posten.konto) return lohnbueroArtVonKonto(kontenrahmen, posten.konto);
  const text = (posten.bezeichnung ?? "").toLowerCase();
  const treffer = STICHWORTE.find(([muster]) => muster.test(text));
  return treffer ? (posten.saldo >= 0 ? treffer[1] : treffer[2]) : null;
}

/** Zeilenarten, bei denen der Text der Datei den Empfänger nennt: Krankenkasse, Gläubiger, Bausparkasse */
export const MIT_EMPFAENGER: readonly LohnbueroZiel[] = ["sozialversicherung", "einbehalt", "vermoegensbildung"];

/** Aufrunden auf ganze Cent weicht je Zeile höchstens so weit ab */
const TOLERANZ = 2;

/** Verteilt die Steuer der Datei auf die Sachbezüge eines Satzes; weicht sie vom Satz ab, steht der Bruttowert für die Steuer dabei */
function mitUst(zeilen: LohnbueroZeile[], ust: Cents, satz: BasisPoints): LohnbueroZeile[] {
  if (ust === 0) return zeilen;
  const netto = zeilen.reduce((s, z) => s + z.betrag, 0);
  const erwartet = zeilen.map((z) => taxOf(z.betrag, satz));
  const passt = Math.abs(erwartet.reduce((s, e) => s + e, 0) - ust) <= TOLERANZ * zeilen.length;
  const anteile = passt ? erwartet : zeilen.map((z) => (netto === 0 ? 0 : Math.round((ust * z.betrag) / netto)));
  const rest = ust - anteile.slice(0, -1).reduce((s, a) => s + a, 0);
  return zeilen.map((z, i) => {
    const steuer = i === zeilen.length - 1 ? rest : anteile[i]!;
    const betrag = z.betrag + steuer;
    if (Math.abs(taxIncluded(betrag, satz) - steuer) <= TOLERANZ) return { ...z, betrag };
    return { ...z, betrag, ustBrutto: Math.round((steuer * (10_000 + satz)) / satz) };
  });
}

export interface LohnbueroImport {
  zeilen: LohnbueroZeile[];
  /** Summen ohne Zeilenart */
  offen: LohnbueroPosten[];
  hinweise: string[];
}

/** Zeilen der Lohnbuchung aus den Summen der Datei. Gleiche Zeilenarten bleiben je Konto und Kostenstelle getrennt */
export function lohnbueroAusImport(posten: readonly LohnbueroPosten[], zuordnung: LohnbueroZuordnung, kontenrahmen: Kontenrahmen): LohnbueroImport {
  const offen: LohnbueroPosten[] = [];
  const zeilen: LohnbueroZeile[] = [];
  const ust: Record<1900 | 700, Cents> = { 1900: 0, 700: 0 };
  for (const p of posten) {
    const satz = lohnbueroUstKonto(kontenrahmen, p.konto);
    if (satz && !zuordnung[p.schluessel]) {
      ust[satz] -= p.saldo;
      continue;
    }
    const ziel = lohnbueroVorschlag(p, kontenrahmen, zuordnung);
    if (ziel === null) offen.push(p);
    if (ziel === null || ziel === "weglassen" || p.saldo === 0) continue;
    zeilen.push({
      art: ziel,
      betrag: lohnbueroSeite(ziel) === "soll" ? p.saldo : -p.saldo,
      ...(p.bezeichnung && MIT_EMPFAENGER.includes(ziel) ? { text: p.bezeichnung } : {}),
      kost1: p.kost1 ?? null,
      kost2: p.kost2 ?? null,
    });
  }
  const hinweise: string[] = [];
  const ohne = zeilen.filter((z) => !lohnbueroArt(z.art).ust);
  const mit = ([1900, 700] as const).flatMap((satz) => {
    const sachbezuege = zeilen.filter((z) => lohnbueroArt(z.art).ust === satz);
    if (sachbezuege.length === 0 && ust[satz] !== 0) {
      hinweise.push(`Auf dem Konto für ${satz / 100} % Umsatzsteuer stehen ${formatEuro(ust[satz])}, es gibt aber keinen Sachbezug dazu.`);
    }
    return mitUst(sachbezuege, ust[satz], satz);
  });
  return { zeilen: [...ohne, ...mit], offen, hinweise };
}
