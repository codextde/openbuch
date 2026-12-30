import { TAX_TREATMENTS } from "@haben/core";
import type { ShopBestellung, ShopPosition } from "@haben/import";
import { formatDate } from "../../../lib/format.ts";
import { today } from "../../today.ts";
import { createDraftForReference, type DraftInput, finalizeExternalDraft, type UmsatzStand } from "../rechnungen/index.ts";
import type { Urteil } from "./einordnung.ts";
import { kundeDerBestellung, lieferanschrift } from "./kunde.ts";
import { quelleVon, type Shop, SHOP_ACTOR, VorgangProblem } from "./vorgang.ts";

/*
 * Rechnung zu einer Bestellung: bezahlt, mit der Steuer, die der Kunde bezahlt hat. Die Bestellnummer steht als Referenz darauf, daran
 * findet der Bankabgleich die Zahlung. Dieselbe Bestellung ergibt nie eine zweite Rechnung (externe Referenz).
 */

const DEUTSCHSPRACHIG = new Set(["DE", "AT", "CH", "LI"]);

/** Lässt sich der Preis nicht glatt auf die Stücke verteilen, steht die Menge im Text und der Preis für alle zusammen */
function zeile(p: ShopPosition): DraftInput["lines"][number] {
  const glatt = Number.isInteger(p.menge) && p.menge > 0 && p.brutto % p.menge === 0;
  const text = p.bezeichnung.slice(0, 480) || "Artikel";
  return {
    description: glatt || p.menge === 1 ? text : `${p.menge} × ${text}`,
    quantity: glatt ? p.menge * 1000 : 1000,
    unit: "Stk.",
    unitPrice: glatt ? p.brutto / p.menge : p.brutto,
    taxRate: p.satz ?? 0,
    itemNumber: p.artikelnummer.slice(0, 50),
  };
}

const hinweis = (b: ShopBestellung): string =>
  [`Bestellung ${b.nummer} vom ${formatDate(b.bestelltAm)}.`, b.geliefertAm ? `Verschickt am ${formatDate(b.geliefertAm)}.` : ""].filter(Boolean).join(" ");

function entwurf(b: ShopBestellung, urteil: Extract<Urteil, { ok: true }>, tag: string, shop: Shop): Omit<DraftInput, "contactId"> {
  const { behandlung, steuerangaben } = urteil;
  return {
    issueDate: today(),
    serviceFrom: tag,
    serviceTo: tag,
    paymentTermDays: 0,
    skonto: [],
    format: "zugferd",
    note: hinweis(b),
    buyerOrderReference: b.nummer.slice(0, 100),
    taxTreatment: behandlung,
    taxDetails: steuerangaben,
    priceMode: TAX_TREATMENTS[behandlung].showsVat ? "brutto" : "netto",
    language: DEUTSCHSPRACHIG.has(b.rechnung.land) || !b.rechnung.land ? "de" : "en",
    lines: b.positionen.filter((p) => p.brutto !== 0 || p.art === "artikel").map(zeile),
    paymentMethod: "bereits_bezahlt",
    paidVia: (b.zahlungsart.name || shop.name).slice(0, 120),
    paidOn: b.bezahltAm,
    deliveryAddress: lieferanschrift(b) ?? null,
  };
}

export interface Gebucht {
  invoiceId: string;
  /** Der Entwurf wartet auf eine Person */
  pruefen: string | null;
}

export async function rechnungZurBestellung(
  shop: Shop,
  b: ShopBestellung,
  urteil: Extract<Urteil, { ok: true }>,
  tag: string,
  umsatzStand: UmsatzStand,
): Promise<Gebucht> {
  const source = quelleVon(shop);
  const input = { ...entwurf(b, urteil, tag, shop), ...(await kundeDerBestellung(SHOP_ACTOR, b)) };
  const { invoice } = await createDraftForReference(SHOP_ACTOR, input, { externalSource: source, externalId: b.id }, { checkContact: false });
  if (invoice.status === "final") return { invoiceId: invoice.id, pruefen: null };
  if (urteil.pruefen) return { invoiceId: invoice.id, pruefen: urteil.pruefen };
  const ergebnis = await finalizeExternalDraft(SHOP_ACTOR, invoice.id, { source, senden: shop.senden, umsatzStand });
  if (!ergebnis.ok) throw new VorgangProblem(ergebnis.message, invoice.id);
  return { invoiceId: invoice.id, pruefen: null };
}
