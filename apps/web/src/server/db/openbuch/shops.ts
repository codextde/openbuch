import type { Cents } from "@haben/core";
import type { ShopBestellung, ShopErstattung } from "@haben/import";
import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { bankTransactions, invoices, pspConnections } from "../schema.ts";

/*
 * Webshops; angelegt in drizzle-openbuch/firmen_0002_shops.sql, mit Sperren und Audit-Triggern dort; Anbieter: anbindungen_0001_shops.sql,
 * Abdrucke: anbindungen_0003_shop_gesehen.sql
 */

const zeit = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const SHOP_ANBIETER = ["woocommerce", "shopify", "shopware", "epages"] as const;
export const SHOP_BELEGARTEN = ["rechnung", "sammel", "shop"] as const;
export const SHOP_ZEITPUNKTE = ["zahlung", "versand"] as const;
export const SHOP_LEISTUNGEN = ["ware", "digital"] as const;
export const VORGANG_STATUS = ["offen", "klaeren", "gebucht", "uebergangen"] as const;
export const VORGANG_FREIGABEN = ["anteilig", "satz_19", "satz_7"] as const;
export type VorgangStatus = (typeof VORGANG_STATUS)[number];
export type VorgangFreigabe = (typeof VORGANG_FREIGABEN)[number];

export const shops = pgTable(
  "openbuch_shops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    anbieter: text("anbieter", { enum: SHOP_ANBIETER }).notNull(),
    name: text("name").notNull(),
    adresse: text("adresse").notNull(),
    /** null: getrennt */
    ciphertext: bytea("ciphertext"),
    keyHint: text("key_hint").notNull().default(""),
    ab: date("ab", { mode: "string" }).notNull(),
    /** rechnung: je Bestellung eine; sammel: Privatkunden im Inland je Tag ein Beleg; shop: der Shop schreibt die Rechnungen selbst */
    belegart: text("belegart", { enum: SHOP_BELEGARTEN }).notNull(),
    zeitpunkt: text("zeitpunkt", { enum: SHOP_ZEITPUNKTE }).notNull().default("zahlung"),
    leistung: text("leistung", { enum: SHOP_LEISTUNGEN }).notNull().default("ware"),
    /** Fertige Rechnungen dem Kunden per E-Mail schicken */
    senden: boolean("senden").notNull().default(false),
    pspConnectionId: uuid("psp_connection_id").references(() => pspConnections.id, { onDelete: "set null" }),
    /** Letzte Änderung im Shop, bis zu der alles geholt ist */
    stand: zeit("stand").notNull(),
    letzterAbruf: zeit("letzter_abruf"),
    /** Gesetzt, solange ein Lauf den Shop hat; nach einer Stunde gilt er als abgebrochen */
    laeuftSeit: zeit("laeuft_seit"),
    letzterFehler: text("letzter_fehler").notNull().default(""),
    angelegtAm: zeit("angelegt_am").notNull().defaultNow(),
  },
  (t) => [unique("openbuch_shops_anbieter_adresse_key").on(t.anbieter, t.adresse)],
);

export const shopVorgaenge = pgTable(
  "openbuch_shop_vorgaenge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => shops.id),
    art: text("art", { enum: ["bestellung", "erstattung"] }).notNull(),
    externId: text("extern_id").notNull(),
    bestellung: text("bestellung").notNull(),
    nummer: text("nummer").notNull(),
    /** Tag der Zahlung, bei einer Erstattung ihr Tag */
    tag: date("tag", { mode: "string" }).notNull(),
    brutto: bigint("brutto", { mode: "number" }).$type<Cents>().notNull(),
    waehrung: text("waehrung").notNull(),
    land: text("land").notNull().default(""),
    status: text("status", { enum: VORGANG_STATUS }).notNull().default("offen"),
    /** Warum er wartet oder zu klären ist */
    grund: text("grund").notNull().default(""),
    /** Zuletzt abgehakter Hinweis an einem gebuchten Vorgang; derselbe kommt nicht wieder */
    erledigt: text("erledigt").notNull().default(""),
    /** Auf welchen Steuersatz eine Erstattung entfällt */
    freigabe: text("freigabe", { enum: VORGANG_FREIGABEN }),
    /** Auch in einen gemeldeten Zeitraum buchen */
    trotzMeldung: boolean("trotz_meldung").notNull().default(false),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    transactionId: uuid("transaction_id").references(() => bankTransactions.id, { onDelete: "set null" }),
    zahlungFehler: text("zahlung_fehler").notNull().default(""),
    erfasstAm: zeit("erfasst_am").notNull().defaultNow(),
    geaendertAm: zeit("geaendert_am").notNull().defaultNow(),
  },
  (t) => [
    unique("openbuch_shop_vorgaenge_shop_id_art_extern_id_key").on(t.shopId, t.art, t.externId),
    index("openbuch_shop_vorgaenge_status").on(t.shopId, t.status),
    index("openbuch_shop_vorgaenge_invoice").on(t.invoiceId),
    index("openbuch_shop_vorgaenge_transaction").on(t.transactionId),
  ],
);

/** Eine Bestellung, oder eine Erstattung mit den Sätzen ihrer Bestellung */
export type ShopDaten =
  | { art: "bestellung"; bestellung: ShopBestellung }
  | { art: "erstattung"; erstattung: ShopErstattung; bestellungBrutto: Cents; saetze: { satz: number; brutto: Cents }[] };

export const shopDaten = pgTable("openbuch_shop_daten", {
  vorgangId: uuid("vorgang_id")
    .primaryKey()
    .references(() => shopVorgaenge.id, { onDelete: "cascade" }),
  daten: jsonb("daten").$type<ShopDaten>().notNull(),
});

/** Zeitpunkte einer Bestellung beim letzten Abruf, je Shop oder je Verbindung seines Verrechnungskontos (nur ePages) */
export const shopGesehen = pgTable(
  "openbuch_shop_gesehen",
  {
    shopId: uuid("shop_id").references(() => shops.id, { onDelete: "cascade" }),
    pspConnectionId: uuid("psp_connection_id").references(() => pspConnections.id, { onDelete: "cascade" }),
    bestellung: text("bestellung").notNull(),
    abdruck: text("abdruck").notNull(),
  },
  (t) => [
    check("openbuch_shop_gesehen_quelle", sql`num_nonnulls(${t.shopId}, ${t.pspConnectionId}) = 1`),
    unique("openbuch_shop_gesehen_key").on(t.shopId, t.pspConnectionId, t.bestellung).nullsNotDistinct(),
    index("openbuch_shop_gesehen_verbindung").on(t.pspConnectionId),
  ],
);
