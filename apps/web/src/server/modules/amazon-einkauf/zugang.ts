import { AmazonBusinessError, type AmazonBusinessClient, amazonBusinessClient, type AmazonBusinessZugang } from "@haben/import";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { ausgehend } from "../../ausgehend.ts";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { amazonEinkaeufe, amazonEinkauf } from "../../db/openbuch/amazon-einkauf.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { today } from "../../today.ts";

/*
 * Zugang zur Amazon Business API. Wer OpenBuch betreibt, registriert sich dort selbst als Entwickler mit der Rolle „Business Purchase
 * Reconciliation“ und gibt der eigenen App das Konto frei (docs/amazon-business.md). Die drei Schlüssel liegen zusammen verschlüsselt
 * in ciphertext und gehen nie an den Browser zurück.
 */

export type Einkaufszugang = typeof amazonEinkauf.$inferSelect;

export const einkaufszugangSchema = z.object({
  /** leer: gespeicherte behalten */
  clientId: z.string().trim().max(300).default(""),
  clientSecret: z.string().trim().max(300).default(""),
  refreshToken: z.string().trim().max(2000).default(""),
  ab: z.iso.date("Trag den ersten Tag ein."),
  contactId: z.uuid().nullable().default(null),
});

type Abruf = (url: string, init?: RequestInit) => Promise<Response>;

// let: für Tests austauschbar, eine nachgebaute API statt des Netzes
let abruf: Abruf = ausgehend;
export function setAmazonEinkaufAbruf(neu: Abruf | null) {
  abruf = neu ?? ausgehend;
}

const clientVon = (zugang: AmazonBusinessZugang): AmazonBusinessClient =>
  amazonBusinessClient(zugang, { basis: env().AMAZON_BUSINESS_API_URL, tokenUrl: env().AMAZON_LWA_TOKEN_URL, fetch: abruf as typeof fetch });

export async function zugangLaden(): Promise<Einkaufszugang | null> {
  const [zeile] = await db.select().from(amazonEinkauf);
  return zeile ?? null;
}

function schluesselAus(zeile: Einkaufszugang | null): AmazonBusinessZugang | null {
  if (!zeile?.ciphertext) return null;
  const text = gespeicherterZugang(zeile.ciphertext);
  if (text === null) throw new UserError(ZUGANG_UNLESBAR);
  return JSON.parse(text) as AmazonBusinessZugang;
}

export function einkaufsclient(zeile: Einkaufszugang): AmazonBusinessClient {
  const zugang = schluesselAus(zeile);
  if (!zugang) throw new UserError("Amazon Business ist nicht verbunden.");
  return clientVon(zugang);
}

const NAMEN = { clientId: "die Client-ID", clientSecret: "das Client-Secret", refreshToken: "das Refresh-Token" } as const;
const SCHLUESSEL = Object.keys(NAMEN) as (keyof typeof NAMEN)[];

/** Neue Schlüssel, nur die leeren Felder aus dem gespeicherten Zugang; null, wenn sich nichts ändert */
function neueSchluessel(data: z.output<typeof einkaufszugangSchema>, zeile: Einkaufszugang | null): AmazonBusinessZugang | null {
  const eingetragen = SCHLUESSEL.filter((feld) => data[feld] !== "");
  if (eingetragen.length === 0 && zeile?.ciphertext) return null;
  const bisher = eingetragen.length === SCHLUESSEL.length ? null : schluesselAus(zeile);
  const zugang = Object.fromEntries(SCHLUESSEL.map((feld) => [feld, data[feld] || (bisher?.[feld] ?? "")])) as unknown as AmazonBusinessZugang;
  const fehlt = SCHLUESSEL.find((feld) => !zugang[feld]);
  if (fehlt) throw new UserError(`Trag ${NAMEN[fehlt]} ein.`, { felder: [fehlt] });
  return zugang;
}

async function pruefen(zugang: AmazonBusinessZugang): Promise<void> {
  try {
    await clientVon(zugang).pruefen(new Date());
  } catch (error) {
    if (!(error instanceof AmazonBusinessError)) throw error;
    throw new UserError(error.message, error.status === 401 || error.status === 403 ? { felder: ["refreshToken"] } : {});
  }
}

const anfang = (tag: string) => new Date(`${tag}T00:00:00Z`);

export async function einkaufszugangSpeichern(actor: string, input: z.input<typeof einkaufszugangSchema>): Promise<void> {
  const data = einkaufszugangSchema.parse(input);
  if (data.ab > today()) throw new UserError("Der erste Tag liegt in der Zukunft.", { felder: ["ab"] });
  const zeile = await zugangLaden();
  const neu = neueSchluessel(data, zeile);
  if (neu) await pruefen(neu);
  const werte = {
    ...{ ab: data.ab, contactId: data.contactId },
    ...(neu
      ? { ciphertext: encrypt(new TextEncoder().encode(JSON.stringify(neu))), keyHint: `…${neu.clientId.slice(-4)}`, letzterFehler: "", letzterAbruf: null }
      : {}),
    // Ein früherer Start liest alles seither noch einmal; was schon da ist, erkennt OpenBuch an Bestellung und Lieferung
    ...(!zeile || data.ab < zeile.ab ? { stand: anfang(data.ab), letzterAbruf: null } : {}),
  };
  await withActor(actor, async (tx) => {
    if (data.contactId) {
      const [kontakt] = await tx
        .select({ id: schema.contacts.id })
        .from(schema.contacts)
        .where(and(eq(schema.contacts.id, data.contactId), eq(schema.contacts.isSupplier, true)));
      if (!kontakt) throw new UserError("Der gewählte Kontakt ist kein Lieferant.", { felder: ["contactId"] });
    }
    await tx
      .insert(amazonEinkauf)
      .values({ id: 1, stand: anfang(data.ab), ...werte })
      .onConflictDoUpdate({ target: amazonEinkauf.id, set: werte });
  });
}

/** Löscht nur den Zugang: Belege und Einkäufe bleiben, damit nach dem Wiederverbinden nichts doppelt kommt */
export const einkaufszugangTrennen = (actor: string): Promise<unknown> =>
  withActor(actor, (tx) => tx.update(amazonEinkauf).set({ ciphertext: null, keyHint: "", letzterFehler: "", laeuftSeit: null }));

const LETZTE = 50;

export async function einkaufsuebersicht() {
  const e = amazonEinkaeufe;
  const doc = schema.documents;
  const auswahl = () =>
    db
      .select({
        ...{ id: e.id, bestellung: e.bestellung, art: e.art, rechnungsnummer: e.rechnungsnummer, verkaeufer: e.verkaeufer },
        ...{ brutto: e.brutto, waehrung: e.waehrung, tag: e.tag, status: e.status, grund: e.grund, documentId: e.documentId, belegStatus: doc.status },
      })
      .from(e)
      .leftJoin(doc, eq(doc.id, e.documentId));
  const [zeile, letzte, fehlend, anzahl, lieferanten] = await Promise.all([
    zugangLaden(),
    auswahl()
      .where(inArray(e.status, ["offen", "angefordert", "uebernommen", "vorhanden"]))
      .orderBy(desc(e.tag), desc(e.angelegtAm))
      .limit(LETZTE),
    auswahl().where(eq(e.status, "fehlt")).orderBy(desc(e.tag)).limit(LETZTE),
    db.select({ status: e.status, anzahl: sql<number>`count(*)::int` }).from(e).groupBy(e.status),
    db
      .select({ id: schema.contacts.id, name: schema.contacts.name })
      .from(schema.contacts)
      .where(eq(schema.contacts.isSupplier, true))
      .orderBy(schema.contacts.name),
  ]);
  return {
    heute: today(),
    zugang: zeile && {
      verbunden: zeile.ciphertext !== null,
      ...{ keyHint: zeile.keyHint, ab: zeile.ab, contactId: zeile.contactId, letzterAbruf: zeile.letzterAbruf, letzterFehler: zeile.letzterFehler },
    },
    letzte,
    fehlend,
    anzahl: Object.fromEntries(anzahl.map((a) => [a.status, a.anzahl])) as Partial<Record<(typeof letzte)[number]["status"], number>>,
    lieferanten,
  };
}

/** Ein Einkauf ohne Rechnung: noch einmal versuchen */
export async function einkaufNochmal(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .update(amazonEinkaeufe)
      .set({ status: "offen", versuche: 0, grund: "", naechsterVersuch: new Date() })
      .where(and(eq(amazonEinkaeufe.id, id), eq(amazonEinkaeufe.status, "fehlt"))),
  );
}
