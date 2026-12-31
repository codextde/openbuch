import { addDays, type BasisPoints, type Cents, germanDay, istOss, type OssBehandlung, ossGiltAm } from "@haben/core";
import type { ShopBestellung } from "@haben/import";
import { and, asc, eq, exists, isNotNull, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { ossEinnahmen } from "../../db/openbuch/oss.ts";
import { type ShopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { reportInternalError, userMessage } from "../../errors.ts";
import { today } from "../../today.ts";
import { allocateIn, allocateSplitIn, AUTO_ZUORDNUNG_ACTOR } from "../bank/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";
import { alleVerbindungen, kommtAufsShopkonto } from "../zahlungsdienstleister/index.ts";
import { betraegeJeSatz, einordnen, leistungVon } from "./einordnung.ts";
import { teileDerErstattung } from "./erstattung.ts";
import { offeneVorgaenge, WARTET_ZAHLUNG } from "./uebernehmen.ts";
import {
  GEMELDET,
  GEMELDET_ERSTATTUNG,
  gescheitert,
  leistungstag,
  offeneSperren,
  setzen,
  type Shop,
  type Vorgang,
  VorgangProblem,
  vorgangSetzen,
  type Weiter,
} from "./vorgang.ts";

/*
 * Ordnet Zahlungen und Erstattungen auf dem Verrechnungskonto des Shops ihren Belegen zu. Die Kennung der Bestellung an der Bewegung sagt,
 * was zusammengehört, geraten wird nichts. Gebühren und Auszahlungen bucht der Bankabgleich wie bei jedem Zahlungsdienstleister.
 */

const ZAHLUNG_GEMELDET = "Der Monat der Zahlung ist schon ans Finanzamt gemeldet. Ordne sie in der Bank von Hand zu.";

interface Umsatz {
  id: string;
  tag: string;
  betrag: number;
  zugeordnet: boolean;
}

/** Bewegungen zu diesem Vorgang auf dem Konto der Verbindung; ihre Kennung ist die des Vorgangs, nur Shopify nennt an der Bewegung die Bestellung */
async function umsaetzeZu(shop: Shop, vorgang: Vorgang): Promise<Umsatz[]> {
  const [m, s, t, c, a] = [schema.importMovements, schema.importSources, schema.bankTransactions, schema.pspConnections, schema.allocations];
  const erstattung = vorgang.art === "erstattung";
  const passt =
    shop.anbieter !== "shopify"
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
async function zuordnen(vorgang: Vorgang, umsaetze: Umsatz[], buchen: (tx: Tx, umsatz: Umsatz) => Promise<void>) {
  await withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    for (const umsatz of umsaetze) if (!umsatz.zugeordnet) await buchen(tx, umsatz);
    await vorgangSetzen(tx, vorgang.id, { transactionId: umsaetze.at(-1)!.id, zahlungFehler: "" });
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
    if (vorgang.zahlungFehler !== ZAHLUNG_GEMELDET) await setzen(vorgang.id, { zahlungFehler: ZAHLUNG_GEMELDET });
    return null;
  }
  return versuchen(vorgang, () =>
    zuordnen(vorgang, offen, (tx, u) =>
      allocateIn(tx, { kind: "invoice", transactionId: u.id, invoiceId: vorgang.invoiceId!, amount: u.betrag } as Parameters<typeof allocateIn>[1]),
    ),
  );
}

/* Verkauf mit der Steuer des Ziellands, den der Shop selbst berechnet: Er steht nur in der Bank, je Satz ein Teil, und so auch in der Meldung */

type Verbindung = Awaited<ReturnType<typeof alleVerbindungen>>[number];
type Verkauf = { behandlung: OssBehandlung; oss: { land: string; leistungstag: string } };

/** So lange darf die Zahlung auf sich warten lassen; das Konto ruft OpenBuch in der Regel einmal am Tag ab */
const FRIST_TAGE = 5;
const VON_HAND =
  "Buche die Zahlung von Hand, wo sie eingeht: Direkt buchen, Kategorie mit der Steuer des Ziellands, Land, Satz und Leistungsdatum. Übernimm den Vorgang danach nicht.";

/** Warum die Bewegung nicht oder nicht mehr zu erwarten ist; null: Sie kann noch kommen */
function bleibtAus(vorgang: Vorgang, verbindung: Verbindung | undefined, zahlungsart?: ShopBestellung["zahlungsart"]): string | null {
  if (!verbindung)
    return `Der Shop holt keine Zahlungen ab, und ohne sie kann OpenBuch Verkäufe mit der Steuer des Ziellands nicht buchen. Schalte den Abruf am Shop ein und versuch es noch einmal. Sonst: ${VON_HAND}`;
  if (zahlungsart && !kommtAufsShopkonto(verbindung, zahlungsart.id))
    return `Die Zahlung mit ${zahlungsart.name || zahlungsart.id} kommt nicht auf das Verrechnungskonto des Shops. ${VON_HAND}`;
  if (vorgang.tag < verbindung.abrufStart) return `Die Zahlung liegt vor dem ersten Tag, den OpenBuch auf dem Verrechnungskonto abruft. ${VON_HAND}`;
  const seit = [vorgang.tag, germanDay(vorgang.erfasstAm)].sort().at(-1)!;
  return addDays(seit, FRIST_TAGE) < today()
    ? `Das Geld ist nach ${FRIST_TAGE} Tagen noch nicht auf dem Verrechnungskonto. Prüf den Abruf des Kontos und versuch es noch einmal. Sonst: ${VON_HAND}`
    : null;
}

async function direktZuordnen(
  vorgang: Vorgang,
  umsatz: Umsatz,
  { behandlung, oss }: Verkauf,
  teile: { satz: BasisPoints; brutto: Cents }[],
  grund = "",
): Promise<void> {
  const parts = teile.map((t) => ({ kind: "kategorie" as const, amount: t.brutto, kategorie: { kategorie: behandlung, steuersatz: t.satz, oss } }));
  await withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    if (!(await offeneSperren(tx, [vorgang.id]))) return;
    if (parts.length === 1) await allocateIn(tx, { ...parts[0]!, transactionId: umsatz.id } as Parameters<typeof allocateIn>[1]);
    else await allocateSplitIn(tx, { transactionId: umsatz.id, parts } as Parameters<typeof allocateSplitIn>[1]);
    await vorgangSetzen(tx, vorgang.id, { status: "gebucht", grund, transactionId: umsatz.id, zahlungFehler: "" });
  });
}

/** Der Umsatz zum Vorgang; null, solange er noch kommen kann */
async function direkterUmsatz(shop: Shop, vorgang: Vorgang, verbindung: Verbindung | undefined, zahlungsart?: ShopBestellung["zahlungsart"]) {
  const alle = verbindung ? await umsaetzeZu(shop, vorgang) : [];
  // Bei Shopify nennt die Bewegung nur die Bestellung: von mehreren gleichen Erstattungen die erste freie
  const umsaetze = vorgang.art === "erstattung" && shop.anbieter === "shopify" ? alle.filter((u) => !u.zugeordnet).slice(0, 1) : alle;
  const [umsatz, ...weitere] = umsaetze;
  if (!umsatz) {
    const grund = bleibtAus(vorgang, verbindung, zahlungsart);
    if (grund) throw new VorgangProblem(grund);
    return null;
  }
  if (weitere.length > 0 || umsatz.betrag !== vorgang.brutto || umsatz.zugeordnet)
    throw new VorgangProblem(
      "Der Umsatz auf dem Verrechnungskonto passt nicht genau dazu oder ist schon zugeordnet. Buche ihn in der Bank von Hand und übernimm den Vorgang nicht.",
    );
  return umsatz;
}

const schonGemeldet = async (vorgang: Vorgang, ...tage: string[]): Promise<boolean> => {
  if (vorgang.trotzMeldung) return false;
  for (const tag of tage) if (await periodReported(db, tag)) return true;
  return false;
};

async function direktBuchen(shop: Shop, vorgang: Vorgang, b: ShopBestellung, verbindung: Verbindung | undefined): Promise<void> {
  const umsatz = await direkterUmsatz(shop, vorgang, verbindung, b.zahlungsart);
  if (!umsatz) return;
  const leistungsdatum = leistungstag(shop, b)!;
  const lage = { leistung: shop.leistung, kleinunternehmer: false, zielland: ossGiltAm(await ladeOssWechsel(db), leistungsdatum), tag: leistungsdatum };
  const urteil = einordnen(b, lage);
  // Seit dem Einordnen geändert: Der nächste Lauf ordnet neu ein
  if (!urteil.ok || !istOss(urteil.behandlung) || leistungVon(b, shop.leistung) === "gemischt") return;
  if (await schonGemeldet(vorgang, umsatz.tag)) throw new VorgangProblem(GEMELDET);
  const oss = { land: urteil.steuerangaben!.foreignPlace!.country, leistungstag: leistungsdatum };
  await direktZuordnen(vorgang, umsatz, { behandlung: urteil.behandlung, oss }, betraegeJeSatz(b), b.hinweis);
}

/** Land, Leistungstag und Kategorie, mit denen der Verkauf in der Bank gebucht ist; null, wenn jemand die Buchung aufgehoben hat */
async function gebuchterVerkauf(transactionId: string | null): Promise<Verkauf | null> {
  if (!transactionId) return null;
  const a = schema.allocations;
  const [zeile] = await db
    .select({ kategorie: a.category, land: ossEinnahmen.land, leistungstag: ossEinnahmen.leistungstag })
    .from(ossEinnahmen)
    .innerJoin(a, eq(a.id, ossEinnahmen.allocationId))
    .where(and(eq(a.transactionId, transactionId), sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`))
    .limit(1);
  if (!zeile?.kategorie || !istOss(zeile.kategorie)) return null;
  return { behandlung: zeile.kategorie, oss: { land: zeile.land, leistungstag: zeile.leistungstag } };
}

/** Mindert den Verkauf mit seinem Land und Leistungstag; die Meldung zum One-Stop-Shop berichtigt damit sein Quartal (docs/one-stop-shop.md) */
async function direktErstatten(
  shop: Shop,
  vorgang: Vorgang,
  daten: Extract<ShopDaten, { art: "erstattung" }>,
  verkaufsUmsatz: string | null,
  verbindung: Verbindung | undefined,
): Promise<void> {
  const umsatz = await direkterUmsatz(shop, vorgang, verbindung);
  if (!umsatz) return;
  const verkauf = await gebuchterVerkauf(verkaufsUmsatz);
  if (!verkauf) throw new VorgangProblem("Die Buchung des Verkaufs dazu ist aufgehoben. Buche die Erstattung in der Bank von Hand und übernimm sie nicht.");
  if (await schonGemeldet(vorgang, umsatz.tag, verkauf.oss.leistungstag)) throw new VorgangProblem(GEMELDET_ERSTATTUNG);
  const teile = teileDerErstattung(daten, vorgang.freigabe).map((t) => ({ satz: t.satz, brutto: -t.brutto }));
  await direktZuordnen(vorgang, umsatz, verkauf, teile);
}

/** Erstattungen zu Verkäufen ohne Beleg, die direkt mit der Zahlung gebucht sind */
async function direkteErstattungen(shopId: string) {
  const t = shopVorgaenge;
  const verkaeufe = await db
    .select({ bestellung: t.externId, transactionId: t.transactionId })
    .from(t)
    .where(and(eq(t.shopId, shopId), eq(t.art, "bestellung"), eq(t.status, "gebucht"), isNull(t.invoiceId)));
  const umsatzZu = new Map(verkaeufe.map((v) => [v.bestellung, v.transactionId]));
  const offen = await offeneVorgaenge(shopId, "erstattung");
  return offen.flatMap(({ vorgang, daten }) =>
    daten.art === "erstattung" && umsatzZu.has(vorgang.bestellung) ? [{ vorgang, daten, verkaufsUmsatz: umsatzZu.get(vorgang.bestellung)! }] : [],
  );
}

async function direkteVerkaeufe(shop: Shop, weiter: Weiter): Promise<string[]> {
  const verbindung = shop.pspConnectionId ? (await alleVerbindungen()).find((v) => v.id === shop.pspConnectionId) : undefined;
  const fehler: (string | null)[] = [];
  const versuch = async (vorgang: Vorgang, tun: () => Promise<void>) => {
    await weiter();
    try {
      await tun();
    } catch (error) {
      fehler.push(await gescheitert([vorgang.id], error));
    }
  };
  for (const { vorgang, daten } of await offeneVorgaenge(shop.id, "bestellung"))
    if (daten.art === "bestellung" && vorgang.grund === WARTET_ZAHLUNG) await versuch(vorgang, () => direktBuchen(shop, vorgang, daten.bestellung, verbindung));
  for (const { vorgang, daten, verkaufsUmsatz } of await direkteErstattungen(shop.id))
    await versuch(vorgang, () => direktErstatten(shop, vorgang, daten, verkaufsUmsatz, verbindung));
  return fehler.filter((f) => f !== null);
}

async function belegeZahlen(shop: Shop, weiter: Weiter): Promise<string[]> {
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
  for (const { vorgang } of mitBeleg) {
    await weiter();
    meldungen.push(await belegZahlen(shop, vorgang));
  }
  return meldungen.filter((m) => m !== null);
}

export const zahlungenZuordnen = async (shop: Shop, weiter: Weiter): Promise<string[]> => [
  ...(await belegeZahlen(shop, weiter)),
  ...(await direkteVerkaeufe(shop, weiter)),
];
