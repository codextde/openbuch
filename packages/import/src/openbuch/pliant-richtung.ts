import { type Cents, formatEuro } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import { fremdbetrag, gekuerzt, type KartenBuchung, type Richtung } from "./karten-lesart.ts";
import type { PliantBuchung } from "./pliant.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Was OpenBuch aus den Buchungen von Pliant liest. Nach jeder Buchung nennt Pliant das Guthaben, und die Anleitung legt fest, wie es
 * läuft: Eine Aufladung erhöht es, ein Kauf senkt es. Der Unterschied zur Buchung davor belegt Betrag und Richtung.
 */

interface Art {
  kind: MovementKind;
  text: string;
  richtung: Richtung;
}

/**
 * Buchungen nach `type/transactionType` und `type/billPaymentType`, mit der Richtung aus der Beschreibung der Art. 0 steht, wo sie keine
 * nennt: Eine Nachbelastung darf beides sein, und zu Überweisungen und Umbuchungen gehören zwei Seiten. DIRECT_DEBIT_REVERSAL sind laut
 * Anleitung die Kosten einer zurückgegebenen Zahlung; die Zahlung selbst kommt als BILL_PAYMENT_REVERSAL.
 */
const ARTEN: Record<string, Art> = {
  "TRANSACTION/PURCHASE": { kind: "payment", text: "Kartenzahlung", richtung: -1 },
  "TRANSACTION/CASH_WITHDRAWAL": { kind: "payment", text: "Bargeldabhebung", richtung: -1 },
  "TRANSACTION/STATUS_INQUIRY": { kind: "payment", text: "Kartenprüfung", richtung: -1 },
  "TRANSACTION/REFUND": { kind: "refund", text: "Kartenzahlung, erstattet", richtung: 1 },
  "TRANSACTION/CHARGEBACK": { kind: "chargeback", text: "Kartenzahlung, rückabgewickelt", richtung: 1 },
  "TRANSACTION/RECHARGE": { kind: "payment", text: "Nachbelastung nach einer Rückabwicklung", richtung: 0 },
  "BILL_PAYMENT/BILL": { kind: "adjustment", text: "Abrechnung vom Bankkonto bezahlt", richtung: 1 },
  "BILL_PAYMENT/TOPUP": { kind: "adjustment", text: "Aufladung vom Bankkonto", richtung: 1 },
  "BILL_PAYMENT/PAY_IN": { kind: "payment", text: "Zahlungseingang", richtung: 1 },
  "BILL_PAYMENT/PAYOUT": { kind: "payout", text: "Auszahlung aufs Bankkonto", richtung: -1 },
  "BILL_PAYMENT/BILL_PAYMENT_REVERSAL": { kind: "adjustment", text: "Zahlung der Abrechnung zurückgegeben", richtung: -1 },
  "BILL_PAYMENT/DIRECT_DEBIT_REVERSAL": { kind: "fee", text: "Kosten einer zurückgegebenen Lastschrift", richtung: -1 },
  "BILL_PAYMENT/INTERNAL_TRANSFER": { kind: "adjustment", text: "Umbuchung zwischen Kartenkonten", richtung: 0 },
  "BILL_PAYMENT/INTERNAL_TRANSFER_REVERSAL": { kind: "adjustment", text: "Umbuchung zwischen Kartenkonten, zurückgenommen", richtung: 0 },
  "BILL_PAYMENT/OTHER": { kind: "adjustment", text: "Sonstige Zahlung", richtung: 0 },
  "CARD_ACCOUNT_LOAD/": { kind: "adjustment", text: "Aufladung des Kartenkontos", richtung: 1 },
  "REIMBURSEMENT/": { kind: "payment", text: "Auslagen erstattet", richtung: 0 },
  "EXTERNAL_TRANSFER/": { kind: "payment", text: "Überweisung", richtung: 0 },
  "OTHER/": { kind: "adjustment", text: "Sonstige Buchung", richtung: 0 },
};
/** Belegt das Guthaben die Gegenrichtung, heißt ein Kauf so */
const GUTSCHRIFT: Art = { kind: "refund", text: "Kartenzahlung, gutgeschrieben", richtung: 1 };

const schluessel = (b: PliantBuchung) => `${b.type}/${b.transactionType ?? b.billPaymentType ?? ""}`;
const lesbar = (art: string) => gekuerzt(art.replace(/\/$/, ""), 80);

const artVon = (b: PliantBuchung): Art & { unbekannt?: true } =>
  ARTEN[schluessel(b)] ?? { kind: "adjustment", text: `Buchung der Art „${lesbar(schluessel(b))}“`, richtung: 0, unbekannt: true };

/** Art und Name zu der Richtung, die im Konto steht */
function benannt(b: PliantBuchung, betrag: Cents): Pick<Art, "kind" | "text"> {
  const art = artVon(b);
  if (art.richtung === 0 || Math.sign(betrag) === art.richtung) return art;
  return art === ARTEN["TRANSACTION/PURCHASE"] ? GUTSCHRIFT : { kind: "adjustment", text: `${art.text}, andersherum` };
}

export interface PliantKarte extends KartenBuchung {
  buchung: PliantBuchung;
  /** Gebühr für eine andere Währung, ohne Vorzeichen; `gebuehr` ist sie nur, wenn das Guthaben zusätzlich um sie sank */
  waehrungsgebuehr: Cents;
}

const euro = (wert: { value: number; currency: string } | null | undefined): Cents | null => (wert?.currency === "EUR" ? wert.value : null);

/** Warum das Guthaben eine Buchung nicht belegt oder was OpenBuch an ihr nicht kennt */
function hinweis(b: PliantBuchung, art: Art & { unbekannt?: true }, genannt: Cents | null, bewegt: Cents | null, passt: boolean): string {
  const waehrung = b.amount.currency.slice(0, 10);
  if (bewegt !== null && !passt) {
    const nennt = genannt === null ? `einen Betrag in ${waehrung}` : formatEuro(genannt);
    return `Pliant nennt für „${art.text}“ ${nennt}, dabei ${bewegt === 0 ? "blieb das Guthaben gleich" : `änderte sich das Guthaben um ${formatEuro(bewegt)}`}.`;
  }
  if (genannt === null) return `Pliant nennt für diese Buchung keinen Betrag in Euro (${waehrung}).`;
  return art.unbekannt ? `Pliant nennt die Art „${lesbar(schluessel(b))}“, die OpenBuch nicht kennt.` : "";
}

/** Buchungen, die das Guthaben bewegen; eine über 0 wie die Prüfung einer Karte zählt nicht */
export function pliantKarten(buchungen: readonly PliantBuchung[]): PliantKarte[] {
  return buchungen.flatMap((b): PliantKarte[] => {
    const [danach, genannt, { umsatz: u }] = [euro(b.balanceAfter), euro(b.amount), b];
    const bewegt = danach === null || b.vorher === null ? null : danach - b.vorher;
    if (b.amount.value === 0 && !bewegt) return [];
    const haendler = u?.merchantData?.displayName || u?.merchantRawData?.merchantLegalName || u?.merchantRawData?.merchantNameOther || "";
    const original = u?.transactionAmount ? fremdbetrag(u.transactionAmount.currency, u.transactionAmount.value) : "";
    const art = artVon(b);
    const waehrungsgebuehr = Math.abs(euro(b.fxFee?.fxFeeAmount) ?? 0);
    const gebuehr = bewegt === null || !genannt ? undefined : [0, waehrungsgebuehr].find((g) => Math.abs(bewegt + g) === Math.abs(genannt));
    return [
      {
        ...{ buchung: b, id: b.accountEntryId, tag: b.bookingDate, name: gekuerzt(normalizeText(haendler), 200), genannt, bewegt, waehrungsgebuehr },
        ...{ richtung: art.richtung, umkehrbar: art === ARTEN["TRANSACTION/PURCHASE"], gebuehr: gebuehr ?? 0 },
        hinweis: hinweis(b, art, genannt, bewegt, gebuehr !== undefined),
        als: (betrag) => {
          const { kind, text } = benannt(b, betrag);
          return { kind, text: normalizeText([text, gekuerzt(u?.comment ?? "", 300), original].filter(Boolean).join(" · ")) };
        },
      },
    ];
  });
}

/** `karten`: alle gelesenen, um eine Erstattung mit ihrem Kauf zu verbinden */
export function pliantBewegung(b: PliantKarte, betrag: Cents, karten: readonly PliantKarte[]): PspBewegung {
  const { buchung, waehrungsgebuehr: fx, gebuehr, name } = b;
  const { kind, text } = b.als(betrag);
  const enthalten = gebuehr === 0 && fx !== 0 ? ` · Währungsgebühr ${formatEuro(fx)}` : "";
  const kauf = buchung.umsatz?.linkedTransactionId;
  // Liegt der Kauf vor dem Zeitraum, steht hier die Nummer seines Umsatzes bei Pliant
  const bezug = kauf ? (karten.find((k) => k.buchung.transactionId === kauf)?.id ?? kauf) : undefined;
  return {
    ...{ id: b.id, kind, tag: b.tag!, betrag, gebuehr: 0 - gebuehr, text: `${text}${enthalten}` },
    ...(name ? { name } : {}),
    referenzen: { providerReference: buchung.transactionId ?? b.id, eventCode: schluessel(buchung), ...(bezug ? { relatedEventId: bezug } : {}) },
  };
}
