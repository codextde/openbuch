import { BelegdateiZuGross } from "@haben/import";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { belegUmsatz } from "../../../db/openbuch/bankabgleich.ts";
import { anbieterBelege, geltenderUmsatzSql, kartenGedreht } from "../../../db/openbuch/karten.ts";
import { UserError } from "../../../errors.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { MAX_DOCUMENT_SIZE } from "../../../grenzen.ts";
import type { UploadOptions } from "../beleg-anlegen.ts";
import { uploadDocument } from "../documents.ts";
import { fuelleAusUmsatz, ladeBelegZumUmsatz } from "../umsatz-beleg.ts";
import { merkeEigenbeleg } from "./eigenbeleg-steuer.ts";
import { VoruebergehenderFehler } from "./voruebergehend.ts";

/*
 * Belegdateien eines Anbieters als Belege zum Prüfen, mit ihrem Umsatz verbunden. Jede Datei kommt einmal, erkannt an ihrer Kennung
 * beim Anbieter; liegt derselbe Inhalt schon in OpenBuch, entsteht kein zweiter Beleg. Was der Anbieter wissen muss (Liste, Adresse,
 * Zugang), bleibt bei ihm: Hier kommt nur `laden` an.
 */

type Optionen = Pick<UploadOptions, "background">;

/** Offen ist ein Umsatz ohne Zuordnung: Zu einem gebuchten verbindet OpenBuch nichts mehr */
async function nochOffen(transactionId: string): Promise<boolean> {
  return (await db.$count(schema.allocations, eq(schema.allocations.transactionId, transactionId))) === 0;
}

/**
 * Legt eine Datei als Beleg ab und verbindet sie mit ihrem Umsatz, wenn er noch offen ist. Ein Grund statt der Kennung, wenn OpenBuch sie
 * nie annehmen wird. Netzfehler wirft es: Der nächste Abruf versucht es wieder
 */
export async function dateiAlsBeleg(
  actor: string,
  filename: string,
  laden: (maxBytes: number) => Promise<Uint8Array>,
  umsatzId: string | null,
  optionen: Optionen,
): Promise<{ documentId: string; duplicate: boolean; anderswo?: true } | { hinweis: string }> {
  try {
    const file = { bytes: await laden(MAX_DOCUMENT_SIZE), filename };
    if (!umsatzId || !(await nochOffen(umsatzId))) {
      const beleg = await uploadDocument(actor, file, optionen);
      return { documentId: beleg.id, duplicate: beleg.duplicate };
    }
    const beleg = await ladeBelegZumUmsatz(actor, umsatzId, file, { ...optionen, verbindungBehalten: true });
    return { documentId: beleg.id, duplicate: beleg.duplicate, ...(beleg.verbundenMit === umsatzId ? {} : { anderswo: true as const }) };
  } catch (error) {
    if (error instanceof BelegdateiZuGross) return { hinweis: "Die Datei ist größer als 20 MB." };
    if (error instanceof UserError && !(error instanceof VoruebergehenderFehler)) return { hinweis: fehlertext(error) };
    throw error;
  }
}

export interface AnbieterBeleg {
  dateiId: string;
  buchungId: string;
  name: string;
  /** Umsatz in OpenBuch; null, wenn es keinen gibt oder er ein Eingang ist */
  umsatzId: string | null;
  /** Vom Anbieter geschriebener Ersatz für einen verlorenen Beleg: keine Rechnung, also kein Vorsteuerabzug */
  ersatzbeleg: boolean;
  laden: (maxBytes: number) => Promise<Uint8Array>;
}

/** Welche dieser Dateien OpenBuch schon geholt oder mit Grund ausgelassen hat */
export async function bekannteDateien(anbieter: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const b = anbieterBelege;
  const zeilen = await db
    .select({ id: b.dateiId })
    .from(b)
    .where(and(eq(b.anbieter, anbieter), inArray(b.dateiId, [...ids])));
  return new Set(zeilen.map((z) => z.id));
}

type Datei = Pick<AnbieterBeleg, "dateiId" | "buchungId" | "name">;

async function merke(actor: string, anbieter: string, { dateiId, buchungId, name }: Datei, documentId: string | null, hinweis: string) {
  const zeile = { anbieter, dateiId, buchungId, name: name.slice(0, 300), documentId, hinweis: hinweis.slice(0, 500) };
  await withActor(actor, (tx) => tx.insert(anbieterBelege).values(zeile).onConflictDoNothing());
}

/** Vergisst ausgelassene Dateien mit diesem Grund; der nächste Abruf fragt wieder nach ihnen */
export const vergissAusgelassene = (actor: string, anbieter: string, hinweis: string) =>
  withActor(actor, (tx) =>
    tx.delete(anbieterBelege).where(and(eq(anbieterBelege.anbieter, anbieter), isNull(anbieterBelege.documentId), eq(anbieterBelege.hinweis, hinweis))),
  );

/** Ein Beleg zu einem Umsatz, der erst nach einer geänderten Antwort eine Ausgabe ist, bekommt dessen Angaben wie jeder andere beim Holen */
export async function ergaenzeGedrehte(actor: string, anbieter: string): Promise<void> {
  const [b, d, t] = [anbieterBelege, schema.documents, schema.bankTransactions];
  const leere = await db
    .selectDistinct({ documentId: d.id, umsatzId: t.id })
    .from(b)
    .innerJoin(d, eq(d.id, b.documentId))
    .innerJoin(belegUmsatz, eq(belegUmsatz.documentId, d.id))
    .innerJoin(kartenGedreht, eq(kartenGedreht.transactionId, belegUmsatz.transactionId))
    .innerJoin(t, eq(t.id, belegUmsatz.transactionId))
    .where(
      and(
        ...[eq(b.anbieter, anbieter), eq(d.status, "neu"), eq(d.extractionStatus, "keine"), isNull(d.extractedBy)],
        ...[eq(d.supplierName, ""), isNull(d.documentDate), lt(t.amount, 0)],
      ),
    );
  for (const { documentId, umsatzId } of leere) if (await nochOffen(umsatzId)) await fuelleAusUmsatz(actor, documentId, umsatzId);
}

/** Hält fest, warum eine Datei kein Beleg wird; der nächste Abruf fragt nicht mehr nach ihr */
export const merkeOhneBeleg = (actor: string, anbieter: string, datei: Datei, hinweis: string) => merke(actor, anbieter, datei, null, hinweis);

export interface BuchungsUmsatz {
  id: string;
  tag: string;
  name: string;
  amount: number;
}

/** Der Umsatz in OpenBuch zu einer Buchung beim Anbieter, erkannt an ihrer Kennung */
export async function umsatzZurBuchung(anbieter: string, buchungId: string): Promise<BuchungsUmsatz | null> {
  const [m, t, s] = [schema.importMovements, schema.bankTransactions, schema.importSources];
  const [umsatz] = await db
    .select({ id: t.id, tag: t.bookingDate, name: t.counterpartyName, amount: t.amount })
    .from(m)
    .innerJoin(s, eq(s.id, m.sourceId))
    .innerJoin(t, sql`${t.id} = ${geltenderUmsatzSql}`)
    .where(and(eq(s.provider, anbieter), eq(m.sourceEventId, buchungId), eq(m.component, "main")));
  return umsatz ?? null;
}

/** Die KI-Auslesung läuft nach dem Abruf weiter; Fehler landen am Beleg */
const imHintergrund = (work: Promise<void>) => void work.catch((error) => console.error("Belegauslesung", error));

/** Holt eine Datei als Beleg. „neu“, „schon da“ oder ein Hinweis, etwa warum sie keiner wurde */
export async function holeAnbieterBeleg(actor: string, anbieter: string, beleg: AnbieterBeleg): Promise<"neu" | "vorhanden" | { hinweis: string }> {
  const laden = async (maxBytes: number) => {
    const bytes = await beleg.laden(maxBytes);
    if (beleg.ersatzbeleg) await withActor(actor, (tx) => merkeEigenbeleg(tx, bytes));
    return bytes;
  };
  const ergebnis = await dateiAlsBeleg(actor, beleg.name, laden, beleg.umsatzId, { background: imHintergrund });
  if ("hinweis" in ergebnis) {
    await merkeOhneBeleg(actor, anbieter, beleg, ergebnis.hinweis);
    return ergebnis;
  }
  const hinweis = ergebnis.anderswo ? "Dieselbe Datei hängt schon an einem anderen Umsatz und bleibt dort." : "";
  await merke(actor, anbieter, beleg, ergebnis.documentId, hinweis);
  if (hinweis) return { hinweis };
  return ergebnis.duplicate ? "vorhanden" : "neu";
}
