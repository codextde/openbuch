import { type AmazonBusinessClient, AmazonBusinessError, einkaufKennung } from "@haben/import";
import { and, asc, eq, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { amazonEinkaeufe, amazonEinkauf } from "../../db/openbuch/amazon-einkauf.ts";
import { reportInternalError, UserError, userMessage } from "../../errors.ts";
import { belegMitRechnungsnummer, DocumentError, leereAngabenFuellen, uploadDocument } from "../belege/index.ts";
import { type Einkaufszugang, einkaufsclient, zugangLaden } from "./zugang.ts";

/*
 * Einmal am Tag die neuen Umsätze lesen, dann je Lieferung die Rechnung als Report anfordern und abholen, sobald Amazon sie fertig hat.
 * Amazon lässt je Minute sechs Anforderungen zu; mehr nimmt ein Lauf nicht, der nächste macht weiter. Bricht etwas ab, erkennt der
 * nächste Lauf die Lieferung am eindeutigen Schlüssel und den Beleg an seiner Referenz.
 */

export const EINKAUF_ACTOR = "system:amazon-business";
const JE_LAUF = 6;
/** Umsätze trägt Amazon nach, meist binnen eines Tages */
const UEBERLAPP_MS = 3 * 86_400_000;
const TAG_MS = 86_400_000;
/** So viele Tage fragt OpenBuch nach einer Rechnung, die Amazon noch nicht hat */
const VERSUCHE = 7;
const OHNE_RECHNUNG = "Amazon hat zu dieser Lieferung keine Rechnung. Händler auf dem Marktplatz schicken sie oft selbst.";
const NUR_BEKANNTE = "Amazon hat zu dieser Lieferung nur Gutschriften, die schon da sind, aber keine zu dieser Erstattung.";

const e = amazonEinkaeufe;
type Einkauf = typeof amazonEinkaeufe.$inferSelect;

const setzen = (id: string, werte: Partial<typeof amazonEinkaeufe.$inferInsert>) =>
  withActor(EINKAUF_ACTOR, (tx) => tx.update(e).set(werte).where(eq(e.id, id)));
const merken = (werte: Partial<typeof amazonEinkauf.$inferInsert>) => withActor(EINKAUF_ACTOR, (tx) => tx.update(amazonEinkauf).set(werte));

async function umsaetzeLesen(client: AmazonBusinessClient, zugang: Einkaufszugang): Promise<void> {
  const jetzt = new Date();
  const von = new Date(Math.max(zugang.stand.getTime() - UEBERLAPP_MS, Date.parse(`${zugang.ab}T00:00:00Z`) - TAG_MS));
  const neu = (await client.einkaeufe(von, jetzt)).filter((einkauf) => einkauf.tag >= zugang.ab);
  await withActor(EINKAUF_ACTOR, async (tx) => {
    for (const einkauf of neu)
      await tx
        .insert(e)
        .values(einkauf)
        .onConflictDoUpdate({
          target: [e.bestellung, e.sendung, e.art, e.umsatz],
          set: { rechnungsnummer: sql`coalesce(excluded.rechnungsnummer, ${e.rechnungsnummer})`, brutto: sql`excluded.brutto` },
          setWhere: eq(e.status, "offen"),
        });
  });
  await merken({ stand: jetzt, letzterAbruf: jetzt });
}

/** Amazon hat (noch) keine Rechnung: morgen wieder, nach einer Woche aufgeben */
async function vertagen({ id, versuche }: Einkauf, grund: string): Promise<void> {
  const werte = { reportId: null, versuche: versuche + 1 };
  if (versuche + 1 >= VERSUCHE) await setzen(id, { ...werte, status: "fehlt", grund });
  else await setzen(id, { ...werte, status: "offen", naechsterVersuch: new Date(Date.now() + TAG_MS) });
}

const faellig = (status: "offen" | "angefordert"): Promise<Einkauf[]> =>
  db
    .select()
    .from(e)
    .where(and(eq(e.status, status), lte(e.naechsterVersuch, sql`now()`)))
    .orderBy(asc(e.naechsterVersuch), asc(e.tag), asc(e.id))
    .limit(JE_LAUF);

/** Die übrigen Gutschriften derselben Lieferung */
const geschwister = ({ id, bestellung, sendung, art }: Einkauf): Promise<Einkauf[]> =>
  db
    .select()
    .from(e)
    .where(and(eq(e.bestellung, bestellung), eq(e.sendung, sendung), eq(e.art, art), ne(e.id, id)));

/** Die Nummer aus dem eigenen Abruf, wenn sie eindeutig zu diesem Beleg gehört; welche Gutschrift zu welcher Erstattung, sagt Amazon nicht */
async function nummerZu(einkauf: Einkauf, genannt: readonly string[]): Promise<string | null> {
  if (genannt.length === 0) return null;
  const andere = await geschwister(einkauf);
  const frei = genannt.filter((nummer) => !andere.some((a) => a.rechnungsnummer === nummer));
  return frei.length === 1 && andere.every((a) => a.rechnungsnummer) ? frei[0]! : null;
}

async function anfordern(client: AmazonBusinessClient, { contactId }: Einkaufszugang): Promise<void> {
  const offen = await faellig("offen");
  const nummern = await client.rechnungsnummern(offen.filter((einkauf) => !einkauf.rechnungsnummer));
  for (const einkauf of offen) {
    const rechnungsnummer = einkauf.rechnungsnummer ?? (await nummerZu(einkauf, nummern.get(einkaufKennung(einkauf)) ?? []));
    // Schon da, meist als E-Rechnung aus dem Postfach oder von Hand hochgeladen: Das PDF dazu wäre ein zweiter Beleg
    const vorhanden = rechnungsnummer && (await belegMitRechnungsnummer(rechnungsnummer, { kontakt: contactId, name: einkauf.verkaeufer }));
    if (vorhanden) await setzen(einkauf.id, { status: "vorhanden", rechnungsnummer, documentId: vorhanden });
    else await setzen(einkauf.id, { status: "angefordert", rechnungsnummer, reportId: await client.anfordern(einkauf), naechsterVersuch: new Date() });
  }
}

/** Gibt den neuen Beleg zurück; null, wenn der Report nur Gutschriften zu anderen Erstattungen der Lieferung enthält */
async function alsBeleg(einkauf: Einkauf, dateien: { name: string; bytes: Uint8Array }[], contactId: string | null): Promise<string | null> {
  const { bestellung, sendung, art, umsatz, rechnungsnummer, verkaeufer, tag } = einkauf;
  const vergeben = new Set((await geschwister(einkauf)).map((g) => g.documentId));
  const ids: string[] = [];
  for (const [i, { bytes }] of dateien.entries()) {
    const zusatz = dateien.length > 1 ? `-${i + 1}` : "";
    const { id } = await uploadDocument(
      EINKAUF_ACTOR,
      { bytes, filename: `Amazon-${art === "rechnung" ? "Rechnung" : "Gutschrift"}-${rechnungsnummer ?? bestellung}${zusatz}.pdf` },
      {
        note: `Amazon-Bestellung ${bestellung}${verkaeufer ? `, verkauft von ${verkaeufer}` : ""}`,
        // Der führende Unterstrich ist in der REST-API unzulässig: So schiebt kein Token vorab einen Beleg unter
        reference: { externalSource: "_amazon-business", externalId: [bestellung, sendung, art, umsatz, i + 1].filter(Boolean).join("/").slice(-100) },
      },
    );
    // Amazon legt alle Gutschriften einer Lieferung in einen Report: Was zu einer anderen Erstattung gehört, ist schon da
    if (!vergeben.has(id)) ids.push(id);
  }
  for (const id of ids)
    await leereAngabenFuellen(EINKAUF_ACTOR, id, {
      supplierContactId: contactId,
      supplierName: verkaeufer,
      // Mehrere Dateien haben je eine eigene Nummer; welche zu welcher gehört, sagt Amazon nicht
      invoiceNumber: ids.length === 1 ? (rechnungsnummer ?? "") : "",
      documentDate: tag,
    });
  return ids[0] ?? null;
}

async function abholen(client: AmazonBusinessClient, { contactId }: Einkaufszugang): Promise<number> {
  // let: neue Belege in diesem Lauf
  let neu = 0;
  for (const einkauf of await faellig("angefordert")) {
    const stand = await client.reportStand(einkauf.reportId!);
    if (stand.stand === "laeuft") await setzen(einkauf.id, { naechsterVersuch: new Date(Date.now() + 60_000) });
    else if (stand.stand === "leer") await vertagen(einkauf, OHNE_RECHNUNG);
    else {
      try {
        const documentId = await alsBeleg(einkauf, await client.laden(stand.dokument), contactId);
        if (documentId === null) await vertagen(einkauf, NUR_BEKANNTE);
        else {
          await setzen(einkauf.id, { status: "uebernommen", reportId: null, documentId, grund: "" });
          neu++;
        }
      } catch (error) {
        // Ein Fehler mit dieser einen Datei; alles andere (Anmeldung, Netz) hält den Lauf an
        if (!(error instanceof DocumentError) && !(error instanceof AmazonBusinessError && error.status === 0)) throw error;
        await vertagen(einkauf, error.message);
      }
    }
  }
  return neu;
}

async function belegen(): Promise<boolean> {
  const frei = or(isNull(amazonEinkauf.laeuftSeit), lt(amazonEinkauf.laeuftSeit, sql`now() - interval '1 hour'`));
  const zeilen = await withActor(EINKAUF_ACTOR, (tx) =>
    tx
      .update(amazonEinkauf)
      .set({ laeuftSeit: sql`now()` })
      .where(and(sql`${amazonEinkauf.ciphertext} is not null`, frei))
      .returning({ id: amazonEinkauf.id }),
  );
  return zeilen.length > 0;
}

async function lauf(zugang: Einkaufszugang, umsaetze: boolean): Promise<{ neu: number; fehler: string }> {
  try {
    const client = einkaufsclient(zugang);
    if (umsaetze) await umsaetzeLesen(client, zugang);
    const neu = await abholen(client, zugang);
    await anfordern(client, zugang);
    await merken({ letzterFehler: "" });
    return { neu, fehler: "" };
  } catch (error) {
    const fehler = error instanceof AmazonBusinessError ? error.message : (userMessage(error) ?? reportInternalError("Amazon Business", error));
    await merken({ letzterFehler: fehler.slice(0, 500), letzterAbruf: new Date() });
    return { neu: 0, fehler };
  } finally {
    await merken({ laeuftSeit: null });
  }
}

/** „Jetzt abrufen“: liest die Umsätze neu und fordert Rechnungen an; sie kommen in den Minuten danach */
export async function einkaeufeAbrufen(): Promise<void> {
  const zugang = await zugangLaden();
  if (!zugang?.ciphertext) throw new UserError("Amazon Business ist nicht verbunden.");
  if (!(await belegen())) throw new UserError("OpenBuch ruft gerade schon bei Amazon ab. Versuch es gleich noch einmal.");
  const { fehler } = await lauf(zugang, true);
  if (fehler) throw new UserError(fehler);
}

/** Läuft im Minutentakt; ohne fällige Rechnung und vor dem nächsten Tag geschieht nichts */
export async function runDueAmazonEinkaeufe(): Promise<{ neu: number; fehler: string[] }> {
  const zugang = await zugangLaden();
  if (!zugang?.ciphertext) return { neu: 0, fehler: [] };
  const umsaetze = !zugang.letzterAbruf || Date.now() - zugang.letzterAbruf.getTime() >= TAG_MS;
  // Nach einem Fehler erst morgen wieder: Ein widerrufener Zugang wird nicht jede Minute versucht
  if (!umsaetze && zugang.letzterFehler) return { neu: 0, fehler: [] };
  const wartet = umsaetze || (await faellig("angefordert")).length > 0 || (await faellig("offen")).length > 0;
  if (!wartet || !(await belegen())) return { neu: 0, fehler: [] };
  const { neu, fehler } = await lauf(zugang, umsaetze);
  return { neu, fehler: fehler ? [`Amazon Business: ${fehler}`] : [] };
}
