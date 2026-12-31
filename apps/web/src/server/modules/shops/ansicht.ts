import { and, asc, desc, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { SHOP_ANBIETER, shopDaten, shops, shopVorgaenge, VORGANG_FREIGABEN } from "../../db/openbuch/shops.ts";
import { UserError } from "../../errors.ts";
import { today } from "../../today.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { SHOP_FELDER } from "../zahlungsdienstleister/index.ts";
import { AUFTEILUNG_ANTEILIG, AUFTEILUNG_OFFEN } from "./erstattung.ts";
import { ANBIETER_NAME } from "./verbindung.ts";
import { ERSTATTUNG_UNKLAR, GEMELDET, GEMELDET_ERSTATTUNG, vorgangSetzen } from "./vorgang.ts";

/* Was die Seite „Webshops“ zeigt, ohne Zugänge, und was der Nutzer zu einem Vorgang entscheidet */

const ZU_KLAEREN_MAX = 200;
const LETZTE_MAX = 20;
const [t, i] = [shopVorgaenge, schema.invoices];

/** Auch ein gebuchter Vorgang mit Grund: Der Shop hat ihn danach geändert */
const zuKlaeren = or(eq(t.status, "klaeren"), and(eq(t.status, "gebucht"), ne(t.grund, "")));

const vorgangSpalten = {
  id: t.id,
  shop: shops.name,
  art: t.art,
  nummer: t.nummer,
  tag: t.tag,
  brutto: t.brutto,
  waehrung: t.waehrung,
  land: t.land,
  status: t.status,
  grund: t.grund,
  zahlungFehler: t.zahlungFehler,
  invoiceId: t.invoiceId,
  belegNummer: i.number,
  belegEntwurf: sql<boolean>`coalesce(${i.status} = 'draft', false)`,
  bezahlt: sql<boolean>`${t.transactionId} is not null`,
};

const vorgaenge = () => db.select(vorgangSpalten).from(t).innerJoin(shops, eq(shops.id, t.shopId)).leftJoin(i, eq(i.id, t.invoiceId));

async function zahlen(): Promise<Map<string, { offen: number; klaeren: number; gebucht: number }>> {
  const zeilen = await db
    .select({
      shopId: t.shopId,
      offen: sql<number>`count(*) filter (where ${t.status} = 'offen')::int`,
      klaeren: sql<number>`count(*) filter (where ${zuKlaeren})::int`,
      gebucht: sql<number>`count(*) filter (where ${t.status} = 'gebucht')::int`,
    })
    .from(t)
    .groupBy(t.shopId);
  return new Map(zeilen.map(({ shopId, ...zahl }) => [shopId, zahl]));
}

/** Welche Entscheidung einem Vorgang weiterhilft */
const WAHL = {
  [GEMELDET]: "gemeldet",
  [GEMELDET_ERSTATTUNG]: "gemeldet",
  [AUFTEILUNG_OFFEN]: "aufteilung",
  [AUFTEILUNG_ANTEILIG]: "anteilig",
  [ERSTATTUNG_UNKLAR]: "zusaetzlich",
} as const;
const wahlZu = (grund: string) => (WAHL as Partial<Record<string, (typeof WAHL)[keyof typeof WAHL]>>)[grund] ?? null;

export async function shopUebersicht() {
  const c = schema.pspConnections;
  const [zeilen, anzahl, klaeren, letzte, firma] = await Promise.all([
    db
      .select({ shop: shops, konto: schema.bankAccounts.name, kontoId: schema.bankAccounts.id, kontoFehler: c.lastError })
      .from(shops)
      .leftJoin(c, eq(c.id, shops.pspConnectionId))
      .leftJoin(schema.bankAccounts, eq(schema.bankAccounts.id, c.bankAccountId))
      .orderBy(asc(shops.angelegtAm)),
    zahlen(),
    vorgaenge().where(zuKlaeren).orderBy(asc(t.tag), asc(t.nummer)).limit(ZU_KLAEREN_MAX),
    vorgaenge()
      .where(and(eq(t.status, "gebucht"), eq(t.grund, "")))
      .orderBy(desc(t.geaendertAm))
      .limit(LETZTE_MAX),
    loadCompany(),
  ]);
  return {
    heute: today(),
    /** „Sobald verschickt“ gibt es nur, wenn die Steuer mit der Zahlung entsteht */
    versandMoeglich: firma.versteuerung === "ist" || firma.kleinunternehmer,
    anbieter: SHOP_ANBIETER.map((wert) => ({ wert, name: ANBIETER_NAME[wert], felder: SHOP_FELDER[wert] })),
    shops: zeilen.map(({ shop, konto, kontoId, kontoFehler }) => {
      const { ciphertext, laeuftSeit, stand: _stand, ...rest } = shop;
      return {
        ...rest,
        verbunden: ciphertext !== null,
        laeuft: laeuftSeit !== null,
        konto: konto && kontoId ? { id: kontoId, name: konto, fehler: kontoFehler ?? "" } : null,
        ...(anzahl.get(shop.id) ?? { offen: 0, klaeren: 0, gebucht: 0 }),
      };
    }),
    klaeren: klaeren.map((v) => ({ ...v, wahl: wahlZu(v.grund) })),
    letzte,
  };
}

export const entscheidungSchema = z.object({ id: z.uuid(), aktion: z.enum(["erneut", "uebergehen", "erledigt", "gemeldet", ...VORGANG_FREIGABEN]) });

export async function vorgangEntscheiden(actor: string, input: z.infer<typeof entscheidungSchema>): Promise<void> {
  const { id, aktion } = entscheidungSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [vorgang] = await tx.select().from(t).where(eq(t.id, id)).for("update");
    if (!vorgang) throw new UserError("Den Vorgang gibt es nicht mehr.");
    if (vorgang.status === "gebucht") {
      if (aktion !== "erledigt") throw new UserError("Der Vorgang ist schon gebucht.");
      return vorgangSetzen(tx, id, { grund: "", erledigt: vorgang.grund });
    }
    if (vorgang.status !== "klaeren") throw new UserError("Der Vorgang ist nicht mehr zu klären.");
    if (aktion === "uebergehen") return vorgangSetzen(tx, id, { status: "uebergangen" });
    if (aktion === "erledigt") throw new UserError("Ein Vorgang ohne Beleg lässt sich nur übergehen.");
    const [daten] = await tx.select({ id: shopDaten.vorgangId }).from(shopDaten).where(eq(shopDaten.vorgangId, id));
    if (!daten) throw new UserError("Die Angaben aus dem Shop fehlen. Übergeh den Vorgang und buche ihn von Hand.");
    const entscheidung = aktion === "erneut" ? {} : aktion === "gemeldet" ? { trotzMeldung: true } : { freigabe: aktion };
    return vorgangSetzen(tx, id, { status: "offen", grund: "", ...entscheidung });
  });
}
