import { SONDERBETRIEB_UNTERARTEN, type VerguetungUnterart } from "../gbr.ts";
import type { Kontenrahmen } from "../posting.ts";

/*
 * Konten je Gesellschafter einer Personengesellschaft nach den DATEV-Kontenrahmen 2026 (SKR03 Art.-Nr. 11174 S. 4, 11 f., 32 ff.;
 * SKR04 Art.-Nr. 11175 S. 1, 6 ff., 32 ff.). „Vollhafter“ sind Gesellschafter von GbR, PartG und OHG und der Komplementär,
 * „Teilhafter“ die Kommanditisten. DATEV führt alle Gesellschafter auf demselben Konto und trennt sie mit der
 * Beteiligtennummer; hier trägt sie die Buchung (journal_entries.gbr_partner_number).
 */

export type GesellschafterRolle = "vollhafter" | "teilhafter";

export const GESELLSCHAFTER_ROLLEN: Record<GesellschafterRolle, string> = { vollhafter: "Persönlich haftend", teilhafter: "Kommanditist" };

/** Kapitalkonten eines Gesellschafters: feste Einlage (I), Gewinne und Entnahmen (II), Verluste und Darlehen */
export type Kapitalkonto = "fest" | "variabel" | "verlust" | "darlehen";

export const KAPITALKONTEN: Record<Kapitalkonto, Record<GesellschafterRolle, string>> = {
  fest: { vollhafter: "Festkapital", teilhafter: "Kommanditkapital" },
  variabel: { vollhafter: "Variables Kapital", teilhafter: "Variables Kapital" },
  verlust: { vollhafter: "Verlustvortragskonto", teilhafter: "Verlustausgleichskonto" },
  darlehen: { vollhafter: "Darlehenskonto", teilhafter: "Verrechnungskonto" },
};

interface RollenKonten extends Record<Kapitalkonto, string> {
  entnahme: string;
  einlage: string;
  /** Ausstehende Einlage, eingefordert und nicht eingefordert (§ 272 Abs. 1 Satz 2 HGB entsprechend) */
  ausstehend: string;
  nichtEingefordert: string;
  /** „Anteil für Konto …“: Hier schreibt die Ergebnisverwendung des Jahres zu und ab; im neuen Jahr steht es auf dem Konto selbst */
  anteil: Record<Kapitalkonto, string>;
}

export const GESELLSCHAFTERKONTEN: Record<Kontenrahmen, Record<GesellschafterRolle, RollenKonten>> = {
  SKR03: {
    vollhafter: {
      fest: "0870",
      variabel: "0880",
      verlust: "9820",
      darlehen: "0890",
      entnahme: "1800",
      einlage: "1890",
      ausstehend: "9930",
      nichtEingefordert: "9920",
      anteil: { fest: "9570", variabel: "9580", verlust: "9560", darlehen: "9590" },
    },
    teilhafter: {
      fest: "0900",
      variabel: "9141",
      verlust: "0910",
      darlehen: "0920",
      entnahme: "1900",
      einlage: "1990",
      ausstehend: "9950",
      nichtEingefordert: "9940",
      anteil: { fest: "9500", variabel: "9142", verlust: "9510", darlehen: "9520" },
    },
  },
  SKR04: {
    vollhafter: {
      fest: "2000",
      variabel: "2010",
      verlust: "9820",
      darlehen: "2020",
      entnahme: "2100",
      einlage: "2180",
      ausstehend: "0060",
      nichtEingefordert: "0050",
      anteil: { fest: "9500", variabel: "9510", verlust: "9580", darlehen: "9520" },
    },
    teilhafter: {
      fest: "2050",
      variabel: "9141",
      verlust: "2060",
      darlehen: "2070",
      entnahme: "2500",
      einlage: "2580",
      ausstehend: "0080",
      nichtEingefordert: "0070",
      anteil: { fest: "9550", variabel: "9142", verlust: "9560", darlehen: "9570" },
    },
  },
};

/** Privatkonten der Vollhafter; die der Teilhafter liegen in beiden Kontenrahmen gleich gegliedert dahinter */
const PRIVAT: Record<Kontenrahmen, { von: number; bis: number; versatz: number }> = {
  SKR03: { von: 1800, bis: 1899, versatz: 100 },
  SKR04: { von: 2100, bis: 2399, versatz: 400 },
};

/** Konto für einen Kommanditisten: Privatkonten des Vollhafters werden zu seinen (1800 → 1900, 2180 → 2580), andere bleiben */
export function teilhafterKonto(kontenrahmen: Kontenrahmen, account: string): string {
  const { von, bis, versatz } = PRIVAT[kontenrahmen];
  const n = Number(account);
  return n >= von && n <= bis && account.length === 4 ? String(n + versatz) : account;
}

/** Umkehrung von teilhafterKonto: Privatkonto des Vollhafters zu einem des Kommanditisten; null = keines */
export function vollhafterPrivatkonto(kontenrahmen: Kontenrahmen, account: string): string | null {
  const { von, bis, versatz } = PRIVAT[kontenrahmen];
  const n = Number(account) - versatz;
  return n >= von && n <= bis && account.length === 4 ? String(n) : null;
}

/** Gegenseite der Ergebnisverwendung („Gutschrift auf Kapitalkonten“), in beiden Kontenrahmen gleich */
export type Verwendungsart = "taetigkeit" | "verzinsung" | "haftung" | "sonstig" | "rest";

export const VERWENDUNG: Record<Verwendungsart, { label: string } & Record<GesellschafterRolle, string>> = {
  taetigkeit: { label: "Tätigkeitsvergütung", vollhafter: "9610", teilhafter: "9710" },
  verzinsung: { label: "Kapitalverzinsung", vollhafter: "9650", teilhafter: "9750" },
  haftung: { label: "Haftungsvergütung", vollhafter: "9660", teilhafter: "9760" },
  sonstig: { label: "Sonstiger Vorabgewinn", vollhafter: "9670", teilhafter: "9770" },
  rest: { label: "Restgewinn", vollhafter: "9690", teilhafter: "9790" },
};

/**
 * Vergütungen an Mitunternehmer (§ 15 Abs. 1 Satz 1 Nr. 2 EStG) je Unterart wie im Sonderbetrieb: in der Gesellschaft Aufwand, beim
 * Gesellschafter Teil seiner Einkünfte. Lizenzen haben kein eigenes Konto, sie stehen unter den sonstigen Vergütungen.
 */
export const MITUNTERNEHMER_KONTEN: Record<Kontenrahmen, Record<VerguetungUnterart, string>> = {
  SKR03: { taetigkeit: "4128", darlehen: "2128", unbeweglich: "4219", beweglich: "4959", rechte: "4948" },
  SKR04: { taetigkeit: "6028", darlehen: "7328", unbeweglich: "6314", beweglich: "6834", rechte: "6823" },
};

/** Weitere Konten für Mitunternehmer, die nur aus übernommenen Buchhaltungen oder einer manuellen Buchung kommen */
const WEITERE_VERGUETUNGEN: Record<Kontenrahmen, Record<string, VerguetungUnterart>> = {
  SKR03: {
    "4137": "taetigkeit",
    "4148": "taetigkeit",
    "4158": "taetigkeit",
    "4168": "taetigkeit",
    "4197": "taetigkeit",
    "4229": "unbeweglich",
    "4949": "taetigkeit",
  },
  SKR04: { "6118": "taetigkeit", "6068": "taetigkeit", "6078": "taetigkeit", "6148": "taetigkeit", "6319": "unbeweglich", "6824": "taetigkeit" },
};

/** Unterart der Sondervergütung, die auf dem Konto steht; null = kein Konto für Mitunternehmer */
export function verguetungsart(kontenrahmen: Kontenrahmen, account: string): VerguetungUnterart | null {
  const [art] = (Object.entries(MITUNTERNEHMER_KONTEN[kontenrahmen]) as [VerguetungUnterart, string][]).find(([, konto]) => konto === account) ?? [];
  return art ?? WEITERE_VERGUETUNGEN[kontenrahmen][account] ?? null;
}

/** Gewinn- und Verlustvortrag vor Verwendung „mit Aufteilung für Kapitalkontenentwicklung“: Ergebnis ohne Verteilung */
export const ERGEBNISVORTRAG: Record<Kontenrahmen, { gewinn: string; verlust: string }> = {
  SKR03: { gewinn: "0865", verlust: "0867" },
  SKR04: { gewinn: "2975", verlust: "2977" },
};

/** Bezeichnungen der Konten, die nur Personengesellschaften bebuchen, für Journal, Saldenliste und Kontennachweis */
export const GESELLSCHAFTER_KONTO_NAMEN: Record<Kontenrahmen, Readonly<Record<string, string>>> = { SKR03: kontoNamen("SKR03"), SKR04: kontoNamen("SKR04") };

function kontoNamen(kontenrahmen: Kontenrahmen): Record<string, string> {
  const namen: Record<string, string> = {};
  for (const [rolle, zusatz] of [
    ["vollhafter", ""],
    ["teilhafter", " Kommanditist"],
  ] as const) {
    const konten = GESELLSCHAFTERKONTEN[kontenrahmen][rolle];
    for (const art of Object.keys(KAPITALKONTEN) as Kapitalkonto[]) {
      const name = `${KAPITALKONTEN[art][rolle]}${rolle === "teilhafter" && art !== "fest" ? zusatz : ""}`;
      namen[konten[art]] = name;
      namen[konten.anteil[art]] = `Ergebnisanteil: ${name}`;
    }
    namen[konten.entnahme] = `Privatentnahmen${zusatz}`;
    namen[konten.einlage] = `Privateinlagen${zusatz}`;
    namen[konten.ausstehend] = `Ausstehende Einlage${zusatz}, eingefordert`;
    namen[konten.nichtEingefordert] = `Ausstehende Einlage${zusatz}, nicht eingefordert`;
    for (const verwendung of Object.values(VERWENDUNG)) namen[verwendung[rolle]] = `Ergebnisverwendung${zusatz}: ${verwendung.label}`;
  }
  for (const [art, konto] of Object.entries(MITUNTERNEHMER_KONTEN[kontenrahmen]) as [VerguetungUnterart, string][])
    namen[konto] = `Vergütung an Mitunternehmer: ${SONDERBETRIEB_UNTERARTEN[art]}`;
  return namen;
}
