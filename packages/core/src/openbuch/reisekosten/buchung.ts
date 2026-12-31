import type { Kontenrahmen } from "../../kontenplan.ts";
import type { Cents } from "../../money.ts";
import { PAUSCHALE_KONTEN } from "../../pauschalen.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type PostingLine } from "../../posting.ts";
import { LOHNBUERO_KONTEN } from "../../lohnbuero/arten.ts";
import { kalenderjahr } from "../../wirtschaftsjahr.ts";
import { openbuchKonto } from "../konten.ts";
import { type Reiseabrechnung, reisebetraege, type Reiseposten, REISEPOSTEN_KEYS } from "./abrechnung.ts";
import type { Reise, Reisender } from "./reise.ts";

/*
 * Buchungssätze einer Reise. Inhaber: Reisekosten Unternehmer an Privateinlage; Kilometer und Verpflegung stehen auf den Konten der Pauschalen
 * und in denselben Zeilen der EÜR. Beschäftigte und Gesellschafter: Reisekosten Arbeitnehmer an das Lohn- und Gehaltsverrechnungskonto bzw. die
 * Verbindlichkeit gegenüber Gesellschaftern, bis das Geld ausgezahlt ist. Ohne Vorsteuer: Pauschalen haben keine (§ 15 Abs. 1 UStG), Auslagen
 * mit Rechnung gehören als Beleg erfasst.
 */

function aufwandskonto(reisender: Reisender, posten: Reiseposten, kontenrahmen: Kontenrahmen): string {
  if (reisender === "inhaber") {
    if (posten === "kilometer") return PAUSCHALE_KONTEN.fahrt[kontenrahmen].konto;
    if (posten === "verpflegung") return PAUSCHALE_KONTEN.verpflegung[kontenrahmen].konto;
    return EXPENSE_CATEGORIES[posten === "unterkunft" ? "uebernachtung" : "reisenebenkosten"][kontenrahmen];
  }
  const lohn = LOHNBUERO_KONTEN[kontenrahmen];
  return {
    verpflegung: openbuchKonto("reiseVerpflegung", kontenrahmen),
    kilometer: lohn.kilometergeld,
    fahrkarte: openbuchKonto("reiseFahrtkosten", kontenrahmen),
    unterkunft: openbuchKonto("reiseUebernachtung", kontenrahmen),
    nebenkosten: lohn.reisekosten,
  }[posten];
}

/** Das Konto, auf dem steht, was die Person bekommt; beim Inhaber die Privateinlage */
export function reiseGegenkonto(reisender: Reisender, kontenrahmen: Kontenrahmen): string {
  const { privateinlagen, gesellschafter } = ACCOUNTS[kontenrahmen];
  return { inhaber: privateinlagen, gesellschafter, mitarbeiter: openbuchKonto("reiseVerbindlichkeit", kontenrahmen) }[reisender];
}

export interface Reisebuchung {
  datum: string;
  gesamt: Cents;
  lines: PostingLine[];
}

const soll = (account: string, debit: Cents): PostingLine => ({ account, debit, credit: 0, taxCode: null, basis: null });

/**
 * Eine Buchung je Kalenderjahr, denn jeder Reisetag und jede Auslage gehört in ihr Jahr: am letzten Tag der Reise, für das Jahr davor am 31. Dezember
 */
export function reisebuchungen(r: Pick<Reise, "reisender" | "ende">, a: Reiseabrechnung, kontenrahmen: Kontenrahmen): Reisebuchung[] {
  const betraege = reisebetraege(a);
  const endjahr = kalenderjahr(r.ende);
  return [...new Set(betraege.map((b) => kalenderjahr(b.datum)))]
    .sort((x, y) => x - y)
    .map((jahr) => {
      const imJahr = betraege.filter((b) => kalenderjahr(b.datum) === jahr);
      const jeKonto = REISEPOSTEN_KEYS.reduce((konten, posten) => {
        const betrag = imJahr.filter((x) => x.posten === posten).reduce((s, x) => s + x.betrag, 0);
        const account = aufwandskonto(r.reisender, posten, kontenrahmen);
        return betrag === 0 ? konten : konten.set(account, (konten.get(account) ?? 0) + betrag);
      }, new Map<string, Cents>());
      const lines = [...jeKonto].map(([account, betrag]) => soll(account, betrag));
      const gesamt = imJahr.reduce((s, b) => s + b.betrag, 0);
      const spaet = imJahr
        .map((b) => b.datum)
        .sort()
        .at(-1)!;
      return {
        datum: jahr < endjahr ? `${jahr}-12-31` : jahr === endjahr ? r.ende : spaet,
        gesamt,
        lines: [...lines, { account: reiseGegenkonto(r.reisender, kontenrahmen), debit: 0, credit: gesamt, taxCode: null, basis: null }],
      };
    });
}
