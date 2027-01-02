import { type Cents, formatEuro } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";
import { normalizeText } from "../text.ts";
import {
  artSchluessel,
  AUSGELASSEN,
  type Entscheidung,
  festeArt,
  fremdbetrag,
  gekuerzt,
  type KartenBuchung,
  type KartenWissen,
  type Richtung,
  wirkung,
} from "./karten-lesart.ts";
import type { PliantBuchung } from "./pliant.ts";
import type { PspBewegung } from "./psp-lieferung.ts";

/*
 * Richtung der Buchungen von Pliant. Nach jeder Buchung nennt Pliant das Guthaben, und die Anleitung legt fest, wie es läuft: Eine
 * Aufladung erhöht es, ein Kauf senkt es. Der Unterschied zur Buchung davor belegt Betrag und Richtung. Passt er nicht zum Betrag,
 * wartet die Buchung, auch nach einer Antwort. Nur wo Pliant kein Guthaben nennt, zählen die beschriebene Art und die Antwort dazu.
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
  /** Was die Buchung am Guthaben änderte; null, wenn Pliant es nicht nennt */
  unterschied: Cents | null;
  /** Gebühr für eine andere Währung, ohne Vorzeichen */
  waehrungsgebuehr: Cents;
}

const euro = (wert: { value: number; currency: string } | null | undefined): Cents | null => (wert?.currency === "EUR" ? wert.value : null);

/** Buchungen, die das Guthaben bewegen; eine über 0 wie die Prüfung einer Karte zählt nicht */
export function pliantKarten(buchungen: readonly PliantBuchung[]): PliantKarte[] {
  return buchungen.flatMap((b): PliantKarte[] => {
    const [danach, genannt, { umsatz: u }] = [euro(b.balanceAfter), euro(b.amount), b];
    const unterschied = danach === null || b.vorher === null ? null : danach - b.vorher;
    if (b.amount.value === 0 && !unterschied) return [];
    const haendler = u?.merchantData?.displayName || u?.merchantRawData?.merchantLegalName || u?.merchantRawData?.merchantNameOther || "";
    const original = u?.transactionAmount ? fremdbetrag(u.transactionAmount.currency, u.transactionAmount.value) : "";
    const art = artVon(b);
    return [
      {
        ...{ buchung: b, id: b.accountEntryId, tag: b.bookingDate, name: gekuerzt(normalizeText(haendler), 200), genannt, unterschied },
        ...{ art: artSchluessel(schluessel(b), genannt ?? 1), richtung: art.richtung, unbekannt: Boolean(art.unbekannt), bezeichnung: art.text },
        waehrungsgebuehr: Math.abs(euro(b.fxFee?.fxFeeAmount) ?? 0),
        als: (betrag) => {
          const { kind, text } = benannt(b, betrag);
          return { kind, text: normalizeText([text, gekuerzt(u?.comment ?? "", 300), original].filter(Boolean).join(" · ")) };
        },
      },
    ];
  });
}

function amGuthaben(b: PliantKarte): Entscheidung | null {
  const { unterschied, genannt, waehrungsgebuehr } = b;
  if (unterschied === null || genannt === null || genannt === 0) return null;
  const extra = [0, waehrungsgebuehr].find((g) => Math.abs(unterschied + g) === Math.abs(genannt));
  return extra === undefined ? null : { ergebnis: "gebucht", beleg: "guthaben", betrag: unterschied + extra, gebuehr: 0 - extra };
}

/** Warum das Guthaben eine Buchung nicht belegt */
function widerspruch(b: PliantKarte, unterschied: Cents): string {
  const nennt = b.genannt === null ? `einen Betrag in ${b.buchung.amount.currency.slice(0, 10)}` : formatEuro(b.genannt);
  const bewegt = unterschied === 0 ? "blieb das Guthaben gleich" : `änderte sich das Guthaben um ${formatEuro(unterschied)}`;
  return `Pliant nennt für „${b.bezeichnung}“ ${nennt}, dabei ${bewegt}.`;
}

/** Entscheidet jede Buchung für sich; was das Guthaben nicht belegt, wartet, auch wenn eine Antwort zu seiner Art vorliegt */
export function pliantEntscheide(karten: readonly PliantKarte[], wissen: KartenWissen): Map<string, Entscheidung> {
  const entscheide = (b: PliantKarte): Entscheidung => {
    const belegt = amGuthaben(b);
    const imKonto = wissen.uebernommen.get(b.id);
    if (imKonto !== undefined) {
      const gebuehr = belegt?.ergebnis === "gebucht" && Math.sign(belegt.betrag) === Math.sign(imKonto) ? belegt.gebuehr : 0;
      const betrag = wissen.einzeln.get(b.id)?.unterschied ?? (b.genannt === null ? imKonto : Math.sign(imKonto) * Math.abs(b.genannt));
      return { ergebnis: "gebucht", beleg: b.unterschied === null ? "art" : "guthaben", betrag, gebuehr };
    }
    const einzeln = wissen.einzeln.get(b.id);
    if (einzeln?.richtung === 0) return { ergebnis: "ausgelassen", grund: AUSGELASSEN };
    if (belegt) return belegt;
    if (b.unterschied !== null) {
      // Die Antwort galt dem, was das Guthaben damals zeigte
      if (einzeln && einzeln.unterschied === b.unterschied && b.unterschied !== 0)
        return { ergebnis: "gebucht", beleg: "antwort", betrag: b.unterschied, gebuehr: 0 };
      return { ergebnis: "wartet", braucht: "guthaben", grund: widerspruch(b, b.unterschied), unterschied: b.unterschied };
    }
    if (b.genannt === null) {
      return { ergebnis: "wartet", braucht: "hand", grund: `Pliant nennt für eine Buchung keinen Betrag in Euro (${b.buchung.amount.currency.slice(0, 10)}).` };
    }
    const nachArt = festeArt(b) ? wirkung(b, "minus") : null;
    if (nachArt !== null) return { ergebnis: "gebucht", beleg: "art", betrag: nachArt, gebuehr: 0 };
    const antwort = wissen.antworten[b.art];
    if (antwort === 0) return { ergebnis: "ausgelassen", grund: AUSGELASSEN };
    if (antwort) return { ergebnis: "gebucht", beleg: "antwort", betrag: antwort * Math.abs(b.genannt), gebuehr: 0 };
    const grund = b.unbekannt
      ? `Pliant nennt die Art „${lesbar(schluessel(b.buchung))}“, die OpenBuch nicht kennt.`
      : festeArt(b)
        ? `„${b.bezeichnung}“ kommt hier ${b.genannt < 0 ? "mit" : "ohne"} Minus. Das passt nicht zur Art, und ein Guthaben nennt Pliant nicht.`
        : `Pliant beschreibt bei „${b.bezeichnung}“ nicht, in welche Richtung das Geld geht, und nennt kein Guthaben.`;
    return { ergebnis: "wartet", braucht: "art", grund };
  };
  return new Map(karten.map((b) => [b.id, entscheide(b)]));
}

/** `karten`: alle gelesenen, um eine Erstattung mit ihrem Kauf zu verbinden */
export function pliantBewegung(b: PliantKarte, { betrag, gebuehr }: { betrag: Cents; gebuehr: Cents }, karten: readonly PliantKarte[]): PspBewegung {
  const { buchung, waehrungsgebuehr: fx, name } = b;
  const { kind, text } = b.als(betrag);
  const enthalten = gebuehr === 0 && fx !== 0 ? ` · Währungsgebühr ${formatEuro(fx)}` : "";
  const kauf = buchung.umsatz?.linkedTransactionId;
  // Liegt der Kauf vor dem Zeitraum, steht hier die Nummer seines Umsatzes bei Pliant
  const bezug = kauf ? (karten.find((k) => k.buchung.transactionId === kauf)?.id ?? kauf) : undefined;
  return {
    ...{ id: b.id, kind, tag: b.tag!, betrag, gebuehr, text: `${text}${enthalten}` },
    ...(name ? { name } : {}),
    referenzen: { providerReference: buchung.transactionId ?? b.id, eventCode: schluessel(buchung), ...(bezug ? { relatedEventId: bezug } : {}) },
  };
}
