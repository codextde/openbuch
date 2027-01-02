import { type Cents, germanDay } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import { fremdbetrag, gekuerzt, type KartenBuchung, type Richtung } from "./karten-lesart.ts";
import type { PleoBuchung } from "./pleo.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Was OpenBuch aus den Buchungen von Pleo liest. Welches Vorzeichen `totalBillValue` trägt, sagt die Dokumentation nicht; es gilt aber
 * für alle Beträge. karten-lesart.ts liest es am Guthaben ab.
 */

interface Art {
  kind: MovementKind;
  text: string;
  richtung: Richtung;
  /** Kommt Geld unter derselben Art zurück, heißt es so */
  zurueck?: { kind: MovementKind; text: string };
}

const KAUF: Art = { kind: "payment", text: "Kartenzahlung", richtung: -1, zurueck: { kind: "refund", text: "Kartenzahlung, erstattet" } };

/**
 * Buchungen, die das Guthaben bewegen, nach `family/subFamily` mit der Richtung, die ihre Beschreibung im Datenmodell nennt. Steht dort
 * keine (BILL_INVOICE_PAYMENT_RECEIVED), bleibt sie offen.
 */
const ARTEN: Record<string, Art> = {
  "CARD_PURCHASE/ATM": { ...KAUF, text: "Bargeldabhebung" },
  "CARD_PURCHASE/IN_STORE": KAUF,
  "CARD_PURCHASE/ONLINE": KAUF,
  "CASHBACK/": { kind: "adjustment", text: "Cashback von Pleo", richtung: 1 },
  "PLEO_INVOICE/PLEO_INVOICE": { kind: "payment", text: "Rechnung von Pleo", richtung: -1 },
  "PLEO_INVOICE/PLEO_INVOICE_REFUND": { kind: "refund", text: "Rechnung von Pleo, erstattet", richtung: 1 },
  "OVERDRAFT/FEE": { kind: "fee", text: "Überziehungsrahmen", richtung: -1 },
  "OVERDRAFT/INTEREST": { kind: "payment", text: "Zinsen für Überziehung", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE": { kind: "payment", text: "Auslagen erstattet", richtung: -1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE_REFUND": { kind: "refund", text: "Erstattete Auslagen zurückbekommen", richtung: 1 },
  "REIMBURSEMENT/REIMBURSEMENT_TO_COMPANY": { kind: "payment", text: "Rückzahlung an die Firma", richtung: 1 },
  "BILL_INVOICE_PAYMENT/": { kind: "payment", text: "Rechnung bezahlt", richtung: -1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RETURNED": { kind: "refund", text: "Rechnungszahlung zurückgekommen", richtung: 1 },
  "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RECEIVED": { kind: "payment", text: "Rechnungszahlung", richtung: 0 },
  "WALLET/LOAD": { kind: "adjustment", text: "Aufladung vom Bankkonto", richtung: 1 },
  "WALLET/UNLOAD": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "WALLET/WITHDRAWAL": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "BALANCE_AMENDMENT/LOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: 1 },
  "BALANCE_AMENDMENT/UNLOAD": { kind: "adjustment", text: "Korrektur durch Pleo", richtung: -1 },
};
/** `null` als Unterart steht laut Datenmodell etwa an einer Rückbelastung; neue Unterarten soll man hinnehmen */
const KAUF_OHNE_UNTERART: Art = { ...KAUF, richtung: 0, zurueck: { kind: "chargeback", text: "Kartenzahlung, rückabgewickelt" } };

/** Ansprüche und Eingangsrechnungen: Bewegt wird das Guthaben erst mit ihrer Zahlung, die als eigene Buchung kommt */
const OHNE_GUTHABEN = ["BILL_INVOICE", "CREDIT_NOTE", "MILEAGE", "OUT_OF_POCKET", "PER_DIEM"];

/** Gehört die Buchung zum Guthaben, steht sie also als Umsatz im Konto? */
export const pleoImGuthaben = ({ family, status }: Pick<PleoBuchung, "family" | "status">) =>
  !OHNE_GUTHABEN.includes(family) && status !== "COMPLETED_EXTERNALLY";

export const pleoTag = ({ settledAt }: Pick<PleoBuchung, "settledAt">) => (settledAt ? germanDay(new Date(settledAt)) : null);

const schluessel = (b: PleoBuchung) => `${b.family}/${b.subFamily ?? ""}`;
const lesbar = (art: string) => gekuerzt(art.replace(/\/$/, ""), 80);

const artVon = (b: PleoBuchung): Art & { unbekannt?: true } =>
  ARTEN[schluessel(b)] ??
  (b.family === "CARD_PURCHASE"
    ? KAUF_OHNE_UNTERART
    : { kind: "adjustment", text: `Buchung der Art „${lesbar(schluessel(b))}“`, richtung: 0, unbekannt: true });

export interface PleoKarte extends KartenBuchung {
  buchung: PleoBuchung;
}

/** Was OpenBuch an einer Buchung nicht lesen kann oder nicht kennt */
function hinweis(b: PleoBuchung, art: Art & { unbekannt?: true }): string {
  const wert = b.totalBillValue ?? b.transactionValue;
  if (wert?.currency !== "EUR") return `Pleo nennt für diese Buchung keinen Betrag in Euro${wert ? ` (${wert.currency.slice(0, 10)})` : ""}.`;
  if (!b.settledAt) return "Pleo nennt für diese Buchung keinen Tag.";
  return art.unbekannt ? `Pleo nennt die Art „${lesbar(schluessel(b))}“, die OpenBuch nicht kennt.` : "";
}

const benannt = (art: Art, betrag: Cents) => (betrag > 0 && art.zurueck ? art.zurueck : art);

/** Buchungen des Guthabens, jede einmal; eine über 0 bewegt nichts */
export function pleoKarten(buchungen: readonly PleoBuchung[]): PleoKarte[] {
  return [...new Map(buchungen.map((b) => [b.id, b])).values()].filter(pleoImGuthaben).flatMap((b): PleoKarte[] => {
    const [art, wert] = [artVon(b), b.totalBillValue ?? b.transactionValue];
    if (wert?.minors === 0) return [];
    const genannt = wert?.currency === "EUR" ? wert.minors : null;
    const original = b.transactionValue ? fremdbetrag(b.transactionValue.currency, b.transactionValue.minors) : "";
    const zusatz = [gekuerzt(b.note ?? "", 300), original].filter(Boolean);
    return [
      {
        ...{ buchung: b, id: b.id, tag: pleoTag(b), name: gekuerzt(normalizeText(b.merchant?.name ?? ""), 200), genannt },
        ...{ richtung: art.richtung, umkehrbar: Boolean(art.zurueck), bewegt: null, gebuehr: 0, hinweis: hinweis(b, art) },
        als: (betrag) => ({ kind: benannt(art, betrag).kind, text: normalizeText([benannt(art, betrag).text, ...zusatz].join(" · ")) }),
      },
    ];
  });
}

export const pleoBewegung = ({ buchung: b, id, tag, name, als }: PleoKarte, betrag: Cents): PspBewegung => ({
  ...{ id, tag: tag!, zeit: b.settledAt!, betrag, gebuehr: 0, ...als(betrag) },
  ...(name ? { name } : {}),
  referenzen: { providerReference: id, eventCode: schluessel(b) },
});
