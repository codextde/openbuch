import type { DirectSuggestion } from "./direkt-vorschlag.ts";
import type { DirektKategorie } from "./direkt-kategorie.ts";
import type { Cents } from "./money.ts";

/*
 * Eigene Regeln im Bankabgleich: Ein Umsatz ohne Rechnung wird an Name, Verwendungszweck, Betrag und Konto erkannt und
 * bekommt immer dieselbe Buchung vorgeschlagen, auf Wunsch gleich gebucht. Dazu mitgelieferte Vorlagen für häufige Fälle.
 */

export type RegelArt = "kategorie" | "gebuehren" | "zinsertrag" | "privat";

export interface RegelMerkmale {
  richtung: "eingang" | "ausgang";
  /** Teile des Namens, mit Komma getrennt: Einer davon genügt. Leer: jeder Name */
  gegenpartei: string;
  /** Wie `gegenpartei`, für den Verwendungszweck */
  zweck: string;
  /** Ohne Vorzeichen; null heißt ohne Grenze */
  betragVon: Cents | null;
  betragBis: Cents | null;
  bankAccountId: string | null;
}

export interface RegelUmsatz {
  bankAccountId: string;
  amount: Cents;
  counterpartyName: string;
  purpose: string;
}

const glatt = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Die Suchtexte eines Felds, ohne leere */
export const regelTexte = (feld: string): string[] => feld.split(",").map(glatt).filter(Boolean);

/** Ganze Wörter am Anfang: „O2“ trifft „O2 Germany“, aber nicht „CO2 Ausgleich“ */
function enthaelt(text: string, teil: string): boolean {
  // let: Stelle des Treffers; ein Treffer mitten im Wort zählt nicht, danach wird weitergesucht
  let stelle = text.indexOf(teil);
  while (stelle >= 0) {
    if (stelle === 0 || !/[\p{L}\p{N}]/u.test(text[stelle - 1]!)) return true;
    stelle = text.indexOf(teil, stelle + 1);
  }
  return false;
}

const trifft = (feld: string, text: string) => {
  const teile = regelTexte(feld);
  const inhalt = glatt(text);
  return teile.length === 0 || teile.some((teil) => enthaelt(inhalt, teil));
};

export function regelPasst(regel: RegelMerkmale, umsatz: RegelUmsatz): boolean {
  // Ohne jeden Text träfe die Regel alle Umsätze
  if (regelTexte(regel.gegenpartei).length === 0 && regelTexte(regel.zweck).length === 0) return false;
  if (umsatz.amount === 0 || umsatz.amount > 0 !== (regel.richtung === "eingang")) return false;
  if (regel.bankAccountId !== null && regel.bankAccountId !== umsatz.bankAccountId) return false;
  const betrag = Math.abs(umsatz.amount);
  if (regel.betragVon !== null && betrag < regel.betragVon) return false;
  if (regel.betragBis !== null && betrag > regel.betragBis) return false;
  return trifft(regel.gegenpartei, umsatz.counterpartyName) && trifft(regel.zweck, umsatz.purpose);
}

/** Je enger, desto eher: Von mehreren passenden Regeln gilt die mit den meisten Merkmalen */
export function regelRang({ gegenpartei, zweck, betragVon, betragBis, bankAccountId }: RegelMerkmale): number {
  return [regelTexte(gegenpartei).length > 0, regelTexte(zweck).length > 0, betragVon !== null || betragBis !== null, bankAccountId !== null].filter(Boolean)
    .length;
}

/** Woran ein abgelehnter Vorschlag ohne Rechnung wiederzuerkennen ist: Buchungsart, Kategorie, Satz und eigenes Konto */
export function buchungsSchluessel({ kind, kategorie, ownAccount }: Pick<DirectSuggestion, "kind" | "kategorie" | "ownAccount">): string {
  const konto = kategorie?.ownAccount?.id ?? ownAccount?.id;
  return [kind, ...(kategorie ? [kategorie.kategorie, kategorie.steuersatz] : []), ...(konto ? [konto] : [])].join(":");
}

export interface RegelVorlage {
  key: string;
  name: string;
  hinweis: string;
  richtung: "eingang" | "ausgang";
  gegenpartei: string;
  zweck: string;
  art: RegelArt;
  kategorie?: DirektKategorie;
}

const OHNE_VORSTEUER = "Gebucht ohne Vorsteuer. Die gibt es nur mit der Rechnung als Beleg.";

/** Mitgelieferte Regeln. Sie gelten erst, wenn jemand sie übernimmt, und schlagen dann vor, statt selbst zu buchen */
export const REGEL_VORLAGEN: readonly RegelVorlage[] = [
  {
    key: "kontofuehrung",
    name: "Kontoführung",
    hinweis: "Monatspreis, Abschluss und Buchungsposten der Bank.",
    richtung: "ausgang",
    gegenpartei: "",
    zweck: "Kontoführung, Kontofuehrung, Kontoabschluss, Entgeltabrechnung, Kontoentgelt, Kontogebühr, Kontogebuehr, Buchungsposten",
    art: "gebuehren",
  },
  {
    key: "kartenentgelt",
    name: "Kartenentgelte",
    hinweis: "Jahrespreis der Karte und Entgelte für Zahlungen im Ausland.",
    richtung: "ausgang",
    gegenpartei: "",
    zweck: "Kartenentgelt, Kartenpreis, Jahresgebühr Karte, Auslandseinsatzentgelt, Fremdwährungsentgelt, Währungsumrechnungsentgelt",
    art: "gebuehren",
  },
  {
    key: "cashback",
    name: "Karten-Cashback",
    hinweis: "Gutschriften des Kartenanbieters, ohne Umsatzsteuer.",
    richtung: "eingang",
    gegenpartei: "",
    zweck: "Cashback, Cash Back",
    art: "kategorie",
    kategorie: "kartenCashback",
  },
  {
    key: "software",
    name: "Software im Abo",
    hinweis: OHNE_VORSTEUER,
    richtung: "ausgang",
    gegenpartei: "Adobe, Microsoft, Google Workspace, Slack, Notion, Zoom, GitHub, Dropbox, Canva, Figma, Atlassian, 1Password",
    zweck: "",
    art: "kategorie",
    kategorie: "software",
  },
  {
    key: "hosting",
    name: "Hosting und Domains",
    hinweis: OHNE_VORSTEUER,
    richtung: "ausgang",
    gegenpartei: "Hetzner, IONOS, Strato, netcup, All-Inkl, Host Europe, united-domains, Amazon Web Services",
    zweck: "",
    art: "kategorie",
    kategorie: "edv",
  },
  {
    key: "telefon",
    name: "Telefon und Mobilfunk",
    hinweis: OHNE_VORSTEUER,
    richtung: "ausgang",
    gegenpartei: "Telekom Deutschland, Vodafone, Telefonica, O2, 1&1, congstar, freenet",
    zweck: "",
    art: "kategorie",
    kategorie: "telefon",
  },
  {
    key: "beitraege",
    name: "Kammer und Rundfunkbeitrag",
    hinweis: "Beiträge ohne Umsatzsteuer.",
    richtung: "ausgang",
    gegenpartei: "Industrie- und Handelskammer, IHK, Handwerkskammer, Rundfunk ARD, ARD ZDF",
    zweck: "",
    art: "kategorie",
    kategorie: "beitraege",
  },
];
