import { istOss, ossGiltAm } from "@haben/core";
import type { ShopBestellung } from "@haben/import";
import { and, asc, eq, exists, isNotNull, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { shopVorgaenge } from "../../db/openbuch/shops.ts";
import { reportInternalError, userMessage } from "../../errors.ts";
import { allocateIn, allocateSplitIn, AUTO_ZUORDNUNG_ACTOR } from "../bank/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";
import { betraegeJeSatz, einordnen, leistungVon } from "./einordnung.ts";
import { offeneVorgaenge, WARTET_ZAHLUNG } from "./uebernehmen.ts";
import { klaeren, leistungstag, setzen, type Shop, type Vorgang, vorgangSetzen } from "./vorgang.ts";

/*
 * Ordnet Zahlungen und Erstattungen auf dem Verrechnungskonto des Shops ihren Belegen zu. Die Kennung der Bestellung an der Bewegung sagt,
 * was zusammengehört, geraten wird nichts. Gebühren und Auszahlungen bucht der Bankabgleich wie bei jedem Zahlungsdienstleister.
 */

const GEMELDET = "Der Monat der Zahlung ist schon ans Finanzamt gemeldet. Ordne sie in der Bank von Hand zu.";

interface Umsatz {
  id: string;
  tag: string;
  betrag: number;
  zugeordnet: boolean;
}

/** Bewegungen zu diesem Vorgang auf dem Konto der Verbindung; WooCommerce nennt die Kennung selbst, Shopify an der Bewegung die Bestellung */
async function umsaetzeZu(shop: Shop, vorgang: Vorgang): Promise<Umsatz[]> {
  const [m, s, t, c, a] = [schema.importMovements, schema.importSources, schema.bankTransactions, schema.pspConnections, schema.allocations];
  const erstattung = vorgang.art === "erstattung";
  const passt =
    shop.anbieter === "woocommerce"
      ? eq(m.sourceEventId, erstattung ? `refund-${vorgang.externId}` : vorgang.externId)
      : and(
          sql`${m.refs}->>'orderId' = ${vorgang.bestellung}`,
          eq(m.kind, erstattung ? "refund" : "payment"),
          erstattung ? eq(m.amount, vorgang.brutto) : undefined,
        );
  return db
    .select({
      id: t.id,
      tag: t.bookingDate,
      betrag: t.amount,
      zugeordnet: sql<boolean>`${exists(db.select({ id: a.id }).from(a).where(eq(a.transactionId, t.id)))}`,
    })
    .from(m)
    .innerJoin(s, eq(s.id, m.sourceId))
    .innerJoin(t, eq(t.id, m.transactionId))
    .innerJoin(c, and(eq(c.provider, s.provider), eq(c.accountId, s.externalAccountId)))
    .where(and(eq(c.id, shop.pspConnectionId!), eq(m.component, "main"), passt))
    .orderBy(asc(t.bookingDate), asc(t.id));
}

/** Bucht im selben Schritt, in dem der Vorgang abgehakt wird */
async function zuordnen(
  vorgang: Vorgang,
  umsaetze: Umsatz[],
  buchen: (tx: Tx, umsatz: Umsatz) => Promise<void>,
  erledigt: Parameters<typeof vorgangSetzen>[2] = {},
) {
  await withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    for (const umsatz of umsaetze) if (!umsatz.zugeordnet) await buchen(tx, umsatz);
    await vorgangSetzen(tx, vorgang.id, { transactionId: umsaetze.at(-1)!.id, zahlungFehler: "", ...erledigt });
  });
}

async function versuchen(vorgang: Vorgang, tun: () => Promise<void>): Promise<string | null> {
  try {
    await tun();
    return null;
  } catch (error) {
    const zahlungFehler = (userMessage(error) ?? reportInternalError("Webshop-Zahlung", error)).slice(0, 500);
    if (vorgang.zahlungFehler === zahlungFehler) return null;
    await setzen(vorgang.id, { zahlungFehler });
    return `Bestellung ${vorgang.nummer}: ${zahlungFehler}`;
  }
}

const gemeldet = async (umsaetze: Umsatz[]): Promise<boolean> => {
  for (const { tag, zugeordnet } of umsaetze) if (!zugeordnet && (await periodReported(db, tag))) return true;
  return false;
};

async function belegZahlen(shop: Shop, vorgang: Vorgang): Promise<string | null> {
  const umsaetze = await umsaetzeZu(shop, vorgang);
  // Bei Shopify gehören zu einer Bestellung womöglich mehrere Erstattungen über denselben Betrag: je Vorgang nur die erste freie
  const offen = vorgang.art === "erstattung" && shop.anbieter === "shopify" ? umsaetze.filter((u) => !u.zugeordnet).slice(0, 1) : umsaetze;
  if (offen.length === 0) return null;
  if (await gemeldet(offen)) {
    if (vorgang.zahlungFehler !== GEMELDET) await setzen(vorgang.id, { zahlungFehler: GEMELDET });
    return null;
  }
  return versuchen(vorgang, () =>
    zuordnen(vorgang, offen, (tx, u) =>
      allocateIn(tx, { kind: "invoice", transactionId: u.id, invoiceId: vorgang.invoiceId!, amount: u.betrag } as Parameters<typeof allocateIn>[1]),
    ),
  );
}

/** Verkauf mit der Steuer des Ziellands, den der Shop selbst berechnet: Er steht nur in der Bank, je Satz ein Teil, und so auch in der Meldung */
async function direktBuchen(shop: Shop, vorgang: Vorgang, b: ShopBestellung): Promise<string | null> {
  const [umsatz, ...weitere] = await umsaetzeZu(shop, vorgang);
  if (!umsatz) return null;
  const leistungsdatum = leistungstag(shop, b)!;
  const lage = { leistung: shop.leistung, kleinunternehmer: false, zielland: ossGiltAm(await ladeOssWechsel(db), leistungsdatum), tag: leistungsdatum };
  const urteil = einordnen(b, lage);
  if (!urteil.ok || !istOss(urteil.behandlung) || leistungVon(b, shop.leistung) === "gemischt") return null;
  if (weitere.length > 0 || umsatz.betrag !== b.brutto || umsatz.zugeordnet || (await gemeldet([umsatz]))) {
    await klaeren(
      vorgang.id,
      "Buche die Zahlung in der Bank von Hand: Sie passt nicht genau zur Bestellung, ist schon zugeordnet oder ihr Monat ist schon gemeldet.",
    );
    return null;
  }
  const { behandlung, steuerangaben } = urteil;
  const oss = { land: steuerangaben!.foreignPlace!.country, leistungstag: leistungsdatum };
  const teile = betraegeJeSatz(b).map((t) => ({ kind: "kategorie" as const, amount: t.brutto, kategorie: { kategorie: behandlung, steuersatz: t.satz, oss } }));
  return versuchen(vorgang, () =>
    zuordnen(
      vorgang,
      [umsatz],
      async (tx, u) => {
        const [einer, ...rest] = teile;
        if (rest.length === 0) await allocateIn(tx, { ...einer!, transactionId: u.id } as Parameters<typeof allocateIn>[1]);
        else await allocateSplitIn(tx, { transactionId: u.id, parts: teile } as Parameters<typeof allocateSplitIn>[1]);
      },
      { status: "gebucht", grund: "" },
    ),
  );
}

export async function zahlungenZuordnen(shop: Shop): Promise<string[]> {
  if (!shop.pspConnectionId) return [];
  const [t, i] = [shopVorgaenge, schema.invoices];
  const mitBeleg = await db
    .select({ vorgang: t })
    .from(t)
    .innerJoin(i, and(eq(i.id, t.invoiceId), eq(i.status, "final")))
    .where(and(eq(t.shopId, shop.id), eq(t.status, "gebucht"), isNotNull(t.invoiceId), isNull(t.transactionId)))
    // Zahlungen vor Erstattungen: Zurückgezahlt wird nur, was bezahlt ist
    .orderBy(asc(t.art), asc(t.tag), asc(t.externId));
  const meldungen: (string | null)[] = [];
  for (const { vorgang } of mitBeleg) meldungen.push(await belegZahlen(shop, vorgang));
  for (const { vorgang, daten } of await offeneVorgaenge(shop.id, "bestellung"))
    if (daten.art === "bestellung" && vorgang.grund === WARTET_ZAHLUNG) meldungen.push(await direktBuchen(shop, vorgang, daten.bestellung));
  return meldungen.filter((m) => m !== null);
}
