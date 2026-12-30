import { bigint, boolean, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/** Zweite, bestätigte Adresse je Zugang (drizzle-openbuch/rechte_0005_anmeldung.sql); `id` ist die des Zugangs */
export const openbuchZweitadressen = pgTable("openbuch_zweitadressen", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  bestaetigtAt: zeit("bestaetigt_at").notNull().defaultNow(),
});

export type KontoLinkArt = "passwort" | "email" | "email-zurueck" | "zweitadresse";

/** Einmalige Links an eine E-Mail-Adresse, nur mit dem Hash des Tokens */
export const openbuchKontoLinks = pgTable("openbuch_konto_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull(),
  userId: text("user_id").notNull(),
  art: text("art").$type<KontoLinkArt>().notNull(),
  email: text("email").notNull(),
  ablaufAt: zeit("ablauf_at").notNull(),
  eingeloestAt: zeit("eingeloest_at"),
  /** Ging über eine Firma mit einem weiteren Inhaber, der ihn im Postausgang lesen kann */
  mitlesbar: boolean("mitlesbar").notNull().default(false),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});

/** Browser, in denen der zweite Faktor bis zum Ablauf entfällt */
export const openbuchVertrauteBrowser = pgTable("openbuch_vertraute_browser", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull(),
  userId: text("user_id").notNull(),
  geraet: text("geraet").notNull().default(""),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
  zuletztAt: zeit("zuletzt_at").notNull().defaultNow(),
  ablaufAt: zeit("ablauf_at").notNull(),
});

/** Warteschlange der Sicherheitshinweise und der letzte dafür ausgewertete Eintrag des Änderungsprotokolls */
export const openbuchSicherheitsmails = pgTable("openbuch_sicherheitsmails", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  an: text("an").notNull(),
  /** Um wessen Zugang es geht, danach richtet sich der Weg; null bei Hinweisen der Firma an ihre Inhaber */
  konto: text("konto"),
  betreff: text("betreff").notNull(),
  text: text("text").notNull(),
  versuche: integer("versuche").notNull().default(0),
  naechsterAt: zeit("naechster_at").notNull().defaultNow(),
  erstelltAt: zeit("erstellt_at").notNull().defaultNow(),
});
export const openbuchSicherheitStand = pgTable("openbuch_sicherheit_stand", {
  id: integer("id").primaryKey().default(1),
  bisSeq: bigint("bis_seq", { mode: "number" }).notNull(),
});
