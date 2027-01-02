import type { Cents } from "@haben/core";
import { type Tx, finish, indexed } from "../common.ts";
import { IMPORT_CONTRACT_VERSION, type ImportBatch, type ImportMovement, type MovementKind } from "../importvertrag/types.ts";
import type { ParsedStatement, StatementFormat } from "../types.ts";
import type { ShopAnbieter } from "./types.ts";

/*
 * Bewegungen auf dem Guthaben eines Shops als Auszug des Verrechnungskontos und zugleich als Lieferung des Importvertrags (#306):
 * Bruttobetrag und Gebühr getrennt, wie beim CSV-Export von Shopify Payments (`parseShopify`).
 */

export interface ShopBewegung {
  id: string;
  art: MovementKind;
  datum: string;
  zeit: string;
  brutto: Cents;
  /** Einbehaltene Gebühr, positiv; negativ, wenn der Anbieter sie zurückgibt */
  gebuehr: Cents;
  waehrung: string;
  gegenpartei: string;
  zweck: string;
  /** Buchungsart des Anbieters */
  typ: string;
  bestellung?: string;
  auszahlung?: string;
}

export interface ShopLieferung {
  provider: ShopAnbieter;
  format: StatementFormat;
  name: string;
  konto: string;
  von: string;
  bis: string;
  jetzt: Date;
  /** `jetzt` mit deutschem Offset; sein Tag darf nicht vor `bis` liegen */
  abgerufen: string;
  bewegungen: ShopBewegung[];
  offen: ImportBatch["unsupported"];
}

const FREMD = "nicht in Euro, nicht übernommen";

function umsaetze({ name }: ShopLieferung, b: ShopBewegung): Tx[] {
  const gemeinsam = { bookingDate: b.datum, currency: "EUR" };
  return [
    ...(b.brutto === 0 ? [] : [{ ...gemeinsam, amount: b.brutto, counterpartyName: b.gegenpartei, purpose: b.zweck, type: b.typ, bankReference: b.id }]),
    ...(b.gebuehr === 0
      ? []
      : [{ ...gemeinsam, amount: -b.gebuehr, counterpartyName: name, purpose: `Gebühr · ${b.zweck}`, type: "Gebühr", bankReference: `${b.id}#fee` }]),
  ];
}

function bewegung(name: string, b: ShopBewegung): ImportMovement[] {
  const gemeinsam = {
    sourceEventId: b.id,
    kind: b.art,
    bookingDate: b.datum,
    sourceTimestamp: b.zeit,
    currency: "EUR",
    references: {
      providerReference: b.id,
      eventCode: b.typ,
      ...(b.bestellung ? { orderId: b.bestellung } : {}),
      ...(b.auszahlung ? { payoutId: b.auszahlung } : {}),
    },
  };
  return [
    ...(b.brutto === 0 ? [] : [{ ...gemeinsam, component: "main" as const, amount: b.brutto, counterpartyName: b.gegenpartei, purpose: b.zweck }]),
    ...(b.gebuehr === 0 ? [] : [{ ...gemeinsam, component: "fee" as const, amount: -b.gebuehr, counterpartyName: name, purpose: `Gebühr · ${b.zweck}` }]),
  ];
}

export function shopLieferung(lieferung: ShopLieferung): {
  batch: ImportBatch;
  statement: ParsedStatement;
  eventOf: (t: { bankReference?: string }) => string | undefined;
} {
  const { provider, format, name, konto, von, bis, jetzt, abgerufen, offen } = lieferung;
  const fremd = lieferung.bewegungen.filter((b) => b.waehrung !== "EUR");
  const bewegungen = lieferung.bewegungen.filter((b) => b.waehrung === "EUR").toSorted((a, b) => a.datum.localeCompare(b.datum));
  const fetchId = `${provider}-${von}-${jetzt.toISOString()}`;
  const statement = finish({
    format,
    currency: "EUR",
    transactions: indexed(bewegungen.flatMap((b) => umsaetze(lieferung, b))),
    warnings: fremd.length > 0 ? [`${fremd.length} ${fremd.length === 1 ? "Bewegung" : "Bewegungen"} ${FREMD}.`] : [],
  });
  const batch: ImportBatch = {
    contractVersion: IMPORT_CONTRACT_VERSION,
    provider,
    externalAccountId: konto,
    idempotencyKey: fetchId,
    fetchedAt: abgerufen,
    coverage: { from: von, to: bis },
    part: { fetchId, index: 0, last: true },
    movements: bewegungen.flatMap((b) => bewegung(name, b)),
    balances: [],
    unsupported: [...offen, ...fremd.map((b) => ({ sourceEventId: b.id, bookingDate: b.datum, reason: FREMD, final: true as const }))],
  };
  // Die Referenz des Umsatzes ist die Kennung der Bewegung, die Gebühr trägt den Zusatz „#fee“ (eventKey im Modul bank)
  return { batch, statement, eventOf: (t) => t.bankReference };
}
