import { randomBytes } from "node:crypto";
import { addDays } from "@haben/core";
import { PspApiError, qontoAbruf, qontoClient, type QontoClient, type QontoKonto } from "@haben/import";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { ausgehend } from "../../../ausgehend.ts";
import { decrypt, encrypt } from "../../../crypto.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { qonto, type QontoKontoStand } from "../../../db/openbuch/qonto.ts";
import { env } from "../../../env.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { sha256Of } from "../../../storage.ts";
import type { AbrufBezug } from "../../abrufprotokoll/index.ts";
import { accountForIban } from "../accounts.ts";
import { abgedecktBis } from "../andere-importe.ts";
import { BankError } from "../bank-error.ts";
import { zustimmungenBeenden } from "../eb-verbindungen.ts";
import { storeBatch } from "../import-batch.ts";
import { recordRefusedBatch } from "../import-konflikt.ts";
import { kontoZurFrueherenIban } from "../konto-ibans.ts";
import { kontenUebernehmen, neuAngelegt, verbindungenSperren } from "../konto-uebernahme.ts";
import { berlinTimestamp } from "../vertrag-abruf.ts";

/*
 * Qonto mit dem eigenen API-Schlüssel: verbinden und Umsätze abrufen. Belegdateien holt belege/openbuch/qonto-belege.ts mit
 * demselben Zugang. Umsätze sind freiwillig: Wer sein Konto schon über Enable Banking abruft, nimmt nur die Belege dazu.
 */

export type QontoVerbindung = typeof qonto.$inferSelect;

/** Für Tests austauschbar */
export const qontoClients = {
  neu: (login: string, zugang: string): QontoClient => {
    const baseUrl = env().QONTO_API_URL;
    return qontoClient({ login, zugang, baseUrl, ...(baseUrl ? {} : { dateiFetch: (adresse, init) => ausgehend(adresse, init, false) }) });
  },
};

const zugangSchema = z.object({ login: z.string(), schluessel: z.string() });

export const qontoSchema = z.object({
  /** Beide leer: Der gespeicherte Zugang bleibt */
  login: z.string().trim().max(200),
  schluessel: z.string().trim().max(500),
  ab: z.iso.date(),
  belege: z.boolean(),
  umsaetze: z.boolean(),
  rhythmus: z.enum(["stuendlich", "taeglich"]),
});
export type QontoEingabe = z.infer<typeof qontoSchema>;

export async function qontoVerbindung(): Promise<QontoVerbindung | null> {
  const [row] = await db.select().from(qonto);
  return row ?? null;
}

export function qontoClientVon({ ciphertext }: Pick<QontoVerbindung, "ciphertext">): QontoClient {
  const { login, schluessel } = zugangSchema.parse(JSON.parse(decrypt(ciphertext).toString("utf8")));
  return qontoClients.neu(login, schluessel);
}

function neuerZugang({ login, schluessel }: QontoEingabe, vorhanden: boolean) {
  if (!login && !schluessel && vorhanden) return null;
  if (!login || /[\s:]/.test(login)) throw new BankError("Trag den Login ein, der bei Qonto über dem geheimen Schlüssel steht.", { felder: ["login"] });
  if (!schluessel || /[\s:]/.test(schluessel)) throw new BankError("Trag den geheimen Schlüssel aus Qonto ein.", { felder: ["schluessel"] });
  return { login, schluessel };
}

async function abrufbareKonten(client: QontoClient) {
  try {
    const { slug, bank_accounts } = await client.organisation();
    const konten = bank_accounts.filter((k) => k.iban && k.currency === "EUR" && k.status !== "closed" && !k.is_external_account);
    if (konten.length === 0) throw new BankError("Qonto nennt kein Konto in Euro mit IBAN.");
    return { organisation: slug, konten };
  } catch (error) {
    if (error instanceof BankError) throw error;
    const abgelehnt = error instanceof PspApiError && (error.status === 401 || error.status === 403);
    throw new BankError(`${abgelehnt ? "Qonto nimmt den Zugang nicht an" : "OpenBuch konnte den Zugang nicht prüfen"}: ${fehlertext(error)}`, {
      ...(abgelehnt ? { felder: ["schluessel"] } : {}),
    });
  }
}

interface LokalesKonto {
  id: string;
  name: string;
  neu: boolean;
  /** Das Konto ist inzwischen zu einer anderen Bank gezogen; Qonto nennt noch seine alte IBAN */
  umgezogen: boolean;
}

async function kontoZu(tx: Tx, { iban, name }: QontoKonto, anlegen: boolean): Promise<LokalesKonto | null> {
  const b = schema.bankAccounts;
  const [bekannt] = await tx.select({ id: b.id, name: b.name }).from(b).where(eq(b.iban, iban!));
  if (bekannt) return { ...bekannt, neu: false, umgezogen: false };
  const frueher = await kontoZurFrueherenIban(tx, iban!);
  if (frueher) return { id: frueher.id, name: frueher.name, neu: false, umgezogen: true };
  if (!anlegen) return null;
  const konto = await accountForIban(tx, iban!, `Qonto${name ? ` ${name}` : ""} …${iban!.slice(-4)}`.slice(0, 100));
  return { id: konto.id, name: konto.name, neu: true, umgezogen: false };
}

/** Prüft den Zugang bei Qonto und speichert ihn mit den Einstellungen; Konten, deren Umsätze bisher anders kommen, gehen auf Qonto über */
export async function speichereQonto(actor: string, eingabe: QontoEingabe, heute: string): Promise<{ hinweis: string | null }> {
  const data = qontoSchema.parse(eingabe);
  if (data.ab > heute) throw new BankError("Der erste Tag liegt in der Zukunft.", { felder: ["ab"] });
  if (!data.belege && !data.umsaetze) throw new BankError("Wähle Belege, Umsätze oder beides.", { felder: ["belege"] });
  const vorhanden = await qontoVerbindung();
  const zugang = neuerZugang(data, vorhanden !== null);
  const client = zugang ? qontoClients.neu(zugang.login, zugang.schluessel) : qontoClientVon(vorhanden!);
  const { organisation, konten } = await abrufbareKonten(client);
  const neu: string[] = [];
  const umgezogen: string[] = [];
  const beenden = await withActor(actor, async (tx) => {
    await verbindungenSperren(tx);
    const [bisher] = await tx.select().from(qonto);
    const stand: QontoKontoStand[] = [];
    for (const k of konten) {
      const lokal = await kontoZu(tx, k, data.umsaetze);
      if (lokal?.neu) neu.push(lokal.name);
      const vorher = bisher?.konten.find((b) => b.uid === k.id && b.bankAccountId === lokal?.id);
      // Nach einem Bankwechsel gehört der Abruf der neuen Bank: Qonto holt nur weiter, was es bis dahin schon geholt hat
      const umsaetze = data.umsaetze && (!lokal?.umgezogen || vorher?.umsaetze === true);
      if (data.umsaetze && !umsaetze) umgezogen.push(lokal!.name);
      stand.push({
        uid: k.id,
        iban: k.iban!,
        name: lokal?.name ?? k.name ?? "Qonto",
        bankAccountId: lokal?.id ?? null,
        umsaetze,
        syncedTo: vorher?.syncedTo ?? null,
      });
    }
    const ids = stand.flatMap((k) => (k.umsaetze && k.bankAccountId ? [k.bankAccountId] : []));
    const sitzungen = await kontenUebernehmen(tx, new Set(ids));
    const werte = { organisation, ab: data.ab, belege: data.belege, rhythmus: data.rhythmus, konten: stand, lastError: "" };
    const ciphertext = zugang ? encrypt(Buffer.from(JSON.stringify(zugang), "utf8")) : bisher?.ciphertext;
    if (!ciphertext) throw new BankError("Die Verbindung wurde inzwischen getrennt. Trag den Zugang neu ein.", { felder: ["login"] });
    if (bisher)
      await tx
        .update(qonto)
        .set({ ...werte, ciphertext })
        .where(eq(qonto.id, bisher.id));
    else await tx.insert(qonto).values({ ...werte, ciphertext });
    return sitzungen;
  });
  await zustimmungenBeenden(beenden);
  const ohneUmsaetze = umgezogen.length > 0 ? `Inzwischen bei einer anderen Bank: ${umgezogen.join(", ")}. Umsätze holt OpenBuch dafür nicht aus Qonto.` : null;
  return { hinweis: [neuAngelegt(neu), ohneUmsaetze].filter(Boolean).join(" ") || null };
}

/** Löscht den Zugang. Umsätze und Belege bleiben; bei Qonto gilt der Schlüssel weiter, bis man ihn dort löscht. */
export async function trenneQonto(actor: string): Promise<void> {
  const weg = await withActor(actor, (tx) => tx.delete(qonto).returning({ id: qonto.id }));
  if (weg.length === 0) throw new BankError("Qonto ist nicht verbunden.");
}

export interface QontoUmsaetzeErgebnis {
  neu: number;
  hinweise: string[];
  fehler: string[];
  bezug: AbrufBezug[];
  unvollstaendig: boolean;
}

/** So weit greift jeder Abruf zurück: Was Qonto nachträglich bucht, trägt sonst einen schon abgerufenen Tag */
const UEBERLAPPUNG_TAGE = 7;

async function startTag({ ab }: Pick<QontoVerbindung, "ab">, { bankAccountId, syncedTo }: QontoKontoStand, heute: string): Promise<string> {
  const andere = await abgedecktBis(db, bankAccountId!, "qonto", syncedTo);
  const start = [ab, ...(syncedTo ? [addDays(syncedTo, -UEBERLAPPUNG_TAGE)] : []), ...(andere ? [addDays(andere, 1)] : [])].sort().at(-1)!;
  return [start, heute].sort()[0]!;
}

/** Ruft die Umsätze der Konten ab, für die das eingeschaltet ist; ein Konflikt hält nur sein Konto an */
export async function holeQontoUmsaetze(
  actor: string,
  row: QontoVerbindung,
  client: QontoClient,
  { now, heute, ohneAbruf }: { now: Date; heute: string; ohneAbruf: ReadonlySet<string> },
): Promise<QontoUmsaetzeErgebnis> {
  const ergebnis: QontoUmsaetzeErgebnis = { neu: 0, hinweise: [], fehler: [], bezug: [], unvollstaendig: false };
  for (const konto of row.konten.filter((k) => k.umsaetze && k.bankAccountId && !ohneAbruf.has(k.bankAccountId))) {
    const von = await startTag(row, konto, heute);
    const umsaetze = await client.umsaetze(konto.uid, von, heute);
    const angaben = { id: konto.uid, iban: konto.iban, name: konto.name, currency: "EUR" };
    const fetchId = randomBytes(8).toString("hex");
    const input = {
      ...qontoAbruf({ konto: angaben, umsaetze, von, bis: heute, fetchedAt: berlinTimestamp(now), fetchId }),
      binding: { provider: "qonto", externalAccountId: konto.uid, accountKind: "bank" as const },
      source: { filename: `Qonto-Abruf ${heute}`, sha256: sha256Of(Buffer.from(JSON.stringify(umsaetze), "utf8")) },
    };
    try {
      const stored = await withActor(actor, async (tx) => {
        await nochVerbunden(tx, row.id, konto.uid);
        const s = await storeBatch(tx, input, konto.bankAccountId);
        await merkeStand(tx, row.id, konto.uid, heute);
        return s;
      });
      ergebnis.neu += stored.added;
      ergebnis.hinweise.push(...[stored.gap, stored.complete ? null : stored.reason, stored.quelle].filter((h): h is string => Boolean(h)));
      ergebnis.unvollstaendig ||= Boolean(stored.gap) || !stored.complete;
      const { accountId: kontoId, accountName: kontoName, periodFrom, periodTo, added } = stored;
      ergebnis.bezug.push({ art: "konto", kontoId, kontoName, von: periodFrom, bis: periodTo, neu: added });
    } catch (error) {
      if (!(error instanceof BankError)) throw error;
      await withActor(actor, (tx) => recordRefusedBatch(tx, konto.bankAccountId!, input, error));
      ergebnis.fehler.push(`${konto.name}: ${error.message}`);
    }
  }
  return ergebnis;
}

/** Sperrt die Verbindung bis zum Ende: Getrennt oder von einer anderen übernommen, darf der Abruf nichts mehr schreiben */
async function nochVerbunden(tx: Tx, id: string, uid: string): Promise<void> {
  const [jetzt] = await tx.select({ konten: qonto.konten }).from(qonto).where(eq(qonto.id, id)).for("update");
  if (!jetzt?.konten.some((k) => k.uid === uid && k.umsaetze)) throw new BankError("Die Verbindung wurde während des Abrufs geändert; übernommen ist nichts.");
}

async function merkeStand(tx: Tx, id: string, uid: string, heute: string): Promise<void> {
  const [jetzt] = await tx.select({ konten: qonto.konten }).from(qonto).where(eq(qonto.id, id));
  await tx
    .update(qonto)
    .set({ konten: jetzt!.konten.map((k) => (k.uid === uid ? { ...k, syncedTo: heute } : k)) })
    .where(eq(qonto.id, id));
}

/** Der Umsatz in OpenBuch zu einem bei Qonto: über seine Kennung, sonst der einzige offene mit Betrag und Tag, etwa aus Enable Banking */
export async function umsatzZuQonto(umsatz: { id: string; tag: string; betrag: number }, bankAccountId: string | null): Promise<string | null> {
  const [m, t, s] = [schema.importMovements, schema.bankTransactions, schema.importSources];
  const [direkt] = await db
    .select({ id: m.transactionId })
    .from(m)
    .innerJoin(s, eq(s.id, m.sourceId))
    .where(and(eq(s.provider, "qonto"), eq(m.sourceEventId, umsatz.id)));
  if (direkt?.id) return direkt.id;
  if (!bankAccountId) return null;
  const passend = await db
    .select({ id: t.id })
    .from(t)
    .leftJoin(schema.allocations, eq(schema.allocations.transactionId, t.id))
    .where(and(eq(t.bankAccountId, bankAccountId), eq(t.amount, umsatz.betrag), eq(t.bookingDate, umsatz.tag), isNull(schema.allocations.id)))
    .limit(2);
  return passend.length === 1 ? passend[0]!.id : null;
}
