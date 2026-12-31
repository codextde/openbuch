import { addDays, type Cents, formatEuro, targetTagAb } from "@haben/core";
import type { Abgleich } from "@haben/import";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { ueberweisungen, ueberweisungPosten, ueberweisungVermerke } from "../../db/openbuch/zahlungen.ts";
import { type AuftragStand, type Dauerauftragsangaben, zahlungsauftraege as a, zahlungsauftragSchritte as s } from "../../db/openbuch/zahlungsauftraege.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { ueberweisungPosten as postenMitStand } from "./posten.ts";
import { erstattungUebernehmen } from "./reiseerstattung.ts";
import { belegeJetzt, seitVorbereitung, type Vorbereitung } from "./seit-vorbereitung.ts";
import { topfUebernehmen } from "./topf.ts";
import { postenSchluessel, verschiedeneVergessen } from "./verschieden.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Stand eines Zahlungsauftrags. Jeder Schritt ist eine neue Zeile; welche auf welche folgen darf, prüft die Datenbank
 * (zahlungen_0004_senden.sql). „gesendet“ steht fest, bevor die Nachricht hinausgeht, und der Auftrag selbst geht höchstens
 * einmal hinaus: Zwei Klicks, ein Neustart oder ein Netzfehler führen so nie zu einer zweiten Überweisung.
 */

export type Zahlungsauftrag = typeof a.$inferSelect;
export type Auftragsschritt = typeof s.$inferSelect;
type NeuerSchritt = Pick<Auftragsschritt, "stand"> & Partial<Omit<typeof s.$inferInsert, "stand" | "auftragId" | "nr" | "createdBy">>;

/** Hier endet ein Auftrag, ohne dass Geld floss: Was darin stand, ist danach wieder offen */
const OHNE_ZAHLUNG = new Set<AuftragStand>(["abgelehnt", "abgebrochen", "nicht_ausgefuehrt"]);

/** Aufträge mit Lohn sieht und führt nur, wer das Recht „Lohn“ hat: Sie nennen Namen und Beträge */
const sichtbar = () =>
  sichtDerAnfrage()("lohn")
    ? undefined
    : sql`not exists (select 1 from openbuch_ueberweisung_posten p where p.transfer_id = ${a.transferId} and (p.art = 'lohn' or p.lohn))
        and not coalesce((${a.dauerauftrag} ->> 'lohn')::boolean, false)`;

const MIT_TERMIN: readonly Zahlungsauftrag["art"][] = ["termin", "sammler_termin", "dauerauftrag", "dauerauftrag_loeschen"];

/**
 * Wann die Bank ausführt, wenn der Auftrag heute hinausgeht: Ohne Termin ist das heute, auch wenn er für einen früheren Tag
 * angelegt ist. In der Datei steht dann kein Datum, sie bleibt dieselbe.
 */
export const ausfuehrungstag = ({ art, ausfuehrung }: Pick<Zahlungsauftrag, "art" | "ausfuehrung">, heute: string): string =>
  !MIT_TERMIN.includes(art) && ausfuehrung < heute ? heute : ausfuehrung;

export async function auftragLaden(id: string, q: Db | Tx = db): Promise<{ auftrag: Zahlungsauftrag; schritt: Auftragsschritt }> {
  const [row] = await q
    .select({ auftrag: a, schritt: s })
    .from(a)
    .innerJoin(s, eq(s.auftragId, a.id))
    .where(and(eq(a.id, id), sichtbar()))
    .orderBy(desc(s.nr))
    .limit(1);
  if (!row) throw new ZahlungError("Diesen Zahlungsauftrag gibt es nicht.");
  return row;
}

/** Gibt frei, was im Auftrag stand: Die Überweisungen gelten als nicht ausgeführt, eigene stehen wieder unter „Vorbereitet“ */
async function wiederOeffnen(tx: Tx, actor: string, transferId: string): Promise<void> {
  const posten = await tx.select().from(ueberweisungPosten).where(eq(ueberweisungPosten.transferId, transferId));
  if (posten.length === 0) return;
  await verschiedeneVergessen(tx, posten.map(postenSchluessel));
  await tx.insert(ueberweisungVermerke).values(posten.map((p) => ({ endToEndId: p.endToEndId, nichtAusgefuehrt: true, createdBy: actor })));
  const ids = posten.flatMap((p) => p.ueberweisungId ?? []);
  if (ids.length === 0) return;
  const vorher = await tx.select().from(ueberweisungen).where(inArray(ueberweisungen.id, ids));
  for (const { id, status: __, createdAt: ___, updatedAt: ____, ...werte } of vorher) {
    const [neu] = await tx.insert(ueberweisungen).values(werte).onConflictDoNothing().returning({ id: ueberweisungen.id });
    if (!neu) continue;
    await erstattungUebernehmen(tx, id, neu.id);
    await topfUebernehmen(tx, id, neu.id);
  }
}

/** Hält den nächsten Schritt fest; scheitert, wenn er auf den letzten nicht folgen darf */
export async function schrittSchreiben(tx: Tx, actor: string, auftrag: Zahlungsauftrag, neu: NeuerSchritt): Promise<void> {
  const [letzter] = await tx.select({ nr: s.nr }).from(s).where(eq(s.auftragId, auftrag.id)).orderBy(desc(s.nr)).limit(1);
  await tx.insert(s).values({ ...neu, auftragId: auftrag.id, nr: (letzter?.nr ?? 0) + 1, createdBy: actor });
  if (OHNE_ZAHLUNG.has(neu.stand) && auftrag.transferId) await wiederOeffnen(tx, actor, auftrag.transferId);
}

/** 23514: Folge, die der Trigger nicht erlaubt; 23505: Ein anderes Fenster hat denselben Schritt schon geschrieben */
const zuSpaet = (error: unknown) => ["23514", "23505"].includes((error as { cause?: { code?: string } } | null)?.cause?.code ?? "");

/** Wie `schrittSchreiben` in eigener Transaktion, `vorher` prüft darin; ein zweites Fenster, das schneller war, wird zur Meldung */
export async function schrittFesthalten(actor: string, auftrag: Zahlungsauftrag, neu: NeuerSchritt, vorher?: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await withActor(actor, async (tx) => {
      await vorher?.(tx);
      await schrittSchreiben(tx, actor, auftrag, neu);
    });
  } catch (error) {
    if (zuSpaet(error))
      throw new ZahlungError("Der Auftrag ist schon einen Schritt weiter, vielleicht in einem anderen Fenster. Lade die Seite neu.", { cause: error });
    throw error;
  }
}

/** So lange wartet ein Schritt auf die Person (fints-vorgang.ts), dazu eine Minute für die letzte Antwort der Bank */
const LIEGEN_MS = 11 * 60 * 1000;
export const AUFTRAG_AKTEUR = "system:zahlungsauftrag";

/** Letzter Schritt je Auftrag */
const letzte = sql`(select distinct on (auftrag_id) id from openbuch_zahlungsauftrag_schritte order by auftrag_id, nr desc)`;

/**
 * Aufträge, deren Ablauf niemand zu Ende führte: Fenster geschlossen, Server neu gestartet. Ging nach der letzten Antwort der
 * Bank nichts mehr hinaus, ist nichts passiert; sonst und bei einer Freigabe in der App bleibt offen, ob die Bank ausführt.
 * Gibt zurück, wie viele es waren.
 */
export async function liegengebliebeneAuftraege(now = new Date()): Promise<number> {
  const alt = await db
    .select({ auftrag: a, schritt: s })
    .from(s)
    .innerJoin(a, eq(a.id, s.auftragId))
    .where(and(sql`${s.id} in ${letzte}`, inArray(s.stand, ["gesendet", "abgleich", "tan"]), lt(s.createdAt, new Date(now.getTime() - LIEGEN_MS))));
  for (const { auftrag, schritt } of alt) {
    await schrittFesthalten(AUFTRAG_AKTEUR, auftrag, abgebrochenOderUnklar(schritt)).catch((error: unknown) => {
      // Ein anderer Aufruf war schneller
      if (!(error instanceof ZahlungError)) throw error;
    });
  }
  return alt.length;
}

/** Was aus einem Auftrag wird, den niemand weiterführt */
export function abgebrochenOderUnklar({ stand, entkoppelt }: Pick<Auftragsschritt, "stand" | "entkoppelt">): NeuerSchritt {
  if (stand === "gesendet")
    return { stand: "unklar", meldung: "OpenBuch hat keine Antwort der Bank mehr bekommen. Ob sie den Auftrag ausführt, steht erst in deinen Umsätzen." };
  if (entkoppelt)
    return { stand: "unklar", meldung: "Der Auftrag wartete auf die Freigabe in der App deiner Bank. Hast du dort zugestimmt, führt sie ihn aus." };
  return { stand: "abgebrochen", meldung: "Nicht freigegeben, die Bank führt nichts aus." };
}

/**
 * Beendet einen Auftrag, den niemand mehr weiterführen kann, etwa weil die Verbindung zur Bank getrennt ist. Was noch nicht
 * gesendet oder schon beantwortet ist, bleibt, wie es ist.
 */
export async function ohneBankBeenden(actor: string, { id }: Pick<Zahlungsauftrag, "id">, grund: string): Promise<NeuerSchritt> {
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand !== "abgleich" && schritt.stand !== "tan") return schritt;
  const neu = abgebrochenOderUnklar(schritt);
  const mitGrund = { ...neu, meldung: `${grund} ${neu.meldung}` };
  try {
    await schrittFesthalten(actor, auftrag, mitGrund);
    return mitGrund;
  } catch (error) {
    // Die andere Person war schneller: Es gilt, was sie festgehalten hat
    if (!(error instanceof ZahlungError)) throw error;
    return (await auftragLaden(id)).schritt;
  }
}

const OFFEN: AuftragStand[] = ["vorbereitet", "gesendet", "abgleich", "tan", "unklar"];

/** Aufträge, die noch zu senden, zu verwerfen oder zu klären sind */
export async function offeneAuftraege(): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s)
    .innerJoin(a, eq(a.id, s.auftragId))
    .where(and(sql`${s.id} in ${letzte}`, inArray(s.stand, OFFEN), sichtbar()));
  return row!.n;
}

/** Eine Überweisung im Auftrag, wie die freigebende Person sie sieht: wohin, wie viel, wofür und was dabei auffiel */
export interface AuftragPosten {
  endToEndId: string;
  empfaenger: string;
  iban: string;
  betrag: Cents;
  zweck: string;
  hinweise: string[];
  /** Am Beleg ist inzwischen weniger offen, als diese Überweisung zahlt, oder Lieferant, IBAN oder Betrag sind andere */
  anders?: string;
  /** Ausgeführt, aber das Geld kam zurück */
  zurueck?: boolean;
  /** Wer die freie Überweisung vorbereitet hat, wenn es nicht die Person ist, die den Auftrag angelegt hat */
  vorbereitetVon?: string;
}

export interface AuftragZeile {
  id: string;
  art: Zahlungsauftrag["art"];
  kontoId: string;
  kontoName: string;
  summe: Cents;
  anzahl: number;
  /** Tag, an dem die Bank ausgeführt hat oder ausführt, wenn der Auftrag heute hinausgeht */
  ausfuehrung: string;
  /** Angelegt war er für diesen früheren Tag */
  verschobenVon: string | null;
  empfaenger: string;
  zweitePerson: boolean;
  erstelltVon: string;
  erstelltVonId: string;
  erstelltAm: Date;
  /** Wer ihn an die Bank gesendet und damit freigegeben hat; leer, solange nichts hinausging */
  freigegebenVon: string;
  stand: AuftragStand;
  meldung: string;
  antworten: { code: number; text: string }[];
  abgleich: Abgleich | null;
  auftragsnummer: string | null;
  standSeit: Date;
  /** Alle Überweisungen stehen im Kontoauszug */
  imKontoauszug: boolean;
  posten: AuftragPosten[];
  /** Die Person hat beim Anlegen auf den Namensabgleich verzichtet */
  ohneAbgleich: boolean;
  /** Rhythmus eines Dauerauftrags */
  plan: Dauerauftragsangaben["plan"] | null;
  /** Unklar: ab wann „Nicht ausgeführt“ geht, wenn bis dahin Umsätze abgerufen sind */
  klaerbarAb: string | null;
}

type Belegposten = AuftragPosten & { documentId: string | null; vorbereitung?: Vorbereitung | null };

async function auftragsposten(transferIds: readonly string[]): Promise<Map<string, Belegposten[]>> {
  if (transferIds.length === 0) return new Map();
  const p = ueberweisungPosten;
  const rows = await db
    .select({ posten: p, von: schema.user.name, vorbereitung: ueberweisungen })
    .from(p)
    .innerJoin(a, eq(a.transferId, p.transferId))
    .leftJoin(ueberweisungen, eq(ueberweisungen.id, p.ueberweisungId))
    .leftJoin(schema.user, and(eq(schema.user.id, ueberweisungen.createdBy), ne(ueberweisungen.createdBy, a.createdBy)))
    .where(inArray(p.transferId, [...transferIds]))
    .orderBy(asc(p.empfaenger), asc(p.endToEndId));
  const mitStand = await postenMitStand(inArray(sql`u.transfer_id`, [...transferIds]), { limit: rows.length });
  const zurueck = new Set(mitStand.filter((x) => x.stand === "zurueck").map((x) => x.endToEndId));
  const zu = new Map<string, Belegposten[]>();
  for (const { posten, von, vorbereitung } of rows) {
    const { transferId, endToEndId, empfaenger, iban, betrag, zweck, hinweise, documentId } = posten;
    const zeile = {
      endToEndId,
      empfaenger,
      iban,
      betrag,
      zweck,
      hinweise,
      documentId,
      vorbereitung,
      zurueck: zurueck.has(endToEndId),
      ...(von && { vorbereitetVon: von }),
    };
    zu.set(transferId, [...(zu.get(transferId) ?? []), zeile]);
  }
  return zu;
}

function dauerauftragsposten({ dauerauftrag: d, summe }: Zahlungsauftrag): Belegposten[] {
  return d ? [{ documentId: null, endToEndId: "", empfaenger: d.empfaenger, iban: d.iban, betrag: summe, zweck: d.zweck, hinweise: d.hinweise ?? [] }] : [];
}

/**
 * Der Tag nach dem Bankarbeitstag, der auf den Ausführungstag folgt. Was nach Annahmeschluss kommt, bucht die Bank erst am
 * nächsten Bankarbeitstag, und ein Abruf an diesem Tag zeigt ihn noch nicht ganz. Fehlt die Abbuchung in einem späteren Abruf,
 * hat die Bank nicht ausgeführt.
 */
export const klaerbarAb = (ausfuehrung: string): string => addDays(targetTagAb(addDays(targetTagAb(ausfuehrung), 1)), 1);

type Beleg = Awaited<ReturnType<typeof belegeJetzt>>[number];

const kommtNoch = ({ stand, ausfuehrung }: Pick<AuftragZeile, "stand" | "ausfuehrung">, heute: string) =>
  stand === "vorbereitet" || (["angenommen", "unklar"].includes(stand) && ausfuehrung > heute);

/** Zu einem Auftrag, der noch nicht ausgeführt sein kann: Reicht, was am Beleg offen ist, dafür noch, und ist es noch derselbe Beleg? */
function andersAmBeleg(stand: AuftragStand, p: Belegposten, beleg: Beleg | undefined): string | null {
  const offen = beleg?.open ?? 0;
  if (offen < p.betrag) {
    const rat = stand === "vorbereitet" ? "Verwirf den Auftrag." : "Lösche die Überweisung im Online-Banking, sonst zahlst du doppelt.";
    return `Am Beleg sind nur noch ${formatEuro(Math.max(offen, 0))} offen. ${rat}`;
  }
  if (stand !== "vorbereitet" || !beleg || !p.vorbereitung) return null;
  // Was beim Anlegen schon anders war, hat die Person bestätigt
  const neu = seitVorbereitung(p.vorbereitung, beleg).filter((text) => !p.hinweise.includes(text));
  return neu.length > 0 ? `${neu.join(". ")}. Verwirf den Auftrag und lege ihn neu an.` : null;
}

/** Die letzten Aufträge mit ihrem Stand, neueste zuerst; `ids`: nur diese */
export async function auftragszeilen({ ids, limit = 100 }: { ids?: string[]; limit?: number } = {}): Promise<AuftragZeile[]> {
  const rows = await db
    .select({
      auftrag: a,
      schritt: s,
      kontoName: schema.bankAccounts.name,
      person: schema.user.name,
      nummer: sql<
        string | null
      >`(select x.auftragsnummer from openbuch_zahlungsauftrag_schritte x where x.auftrag_id = ${a.id} and x.auftragsnummer is not null order by x.nr desc limit 1)`,
      gesendetFuer: sql<string | null>`(select max(x.ausfuehrung) from openbuch_zahlungsauftrag_schritte x where x.auftrag_id = ${a.id})`,
      freigegebenVon: sql<
        string | null
      >`(select n.name from openbuch_zahlungsauftrag_schritte x join "user" n on n.id = x.created_by where x.auftrag_id = ${a.id} and x.stand = 'gesendet' order by x.nr limit 1)`,
      empfaenger: sql<
        string | null
      >`(select string_agg(p.empfaenger, ', ' order by p.empfaenger) from openbuch_ueberweisung_posten p where p.transfer_id = ${a.transferId})`,
      fehlen: sql<number>`(select count(*)::int from openbuch_ueberweisung_posten p where p.transfer_id = ${a.transferId} and not exists (
        select 1 from bank_transactions x where x.bank_account_id = ${a.bankAccountId} and x.amount < 0 and (x.end_to_end_id = p.end_to_end_id or position(p.end_to_end_id in x.purpose) > 0)))`,
    })
    .from(s)
    .innerJoin(a, eq(a.id, s.auftragId))
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, a.bankAccountId))
    .leftJoin(schema.user, eq(schema.user.id, a.createdBy))
    .where(and(sql`${s.id} in ${letzte}`, ids && inArray(a.id, ids), sichtbar()))
    .orderBy(desc(a.createdAt))
    .limit(limit);
  const postenZu = await auftragsposten(rows.flatMap((r) => r.auftrag.transferId ?? []));
  const heute = today();
  const zeilen = rows.map(({ auftrag, schritt, kontoName, person, freigegebenVon, gesendetFuer, nummer, empfaenger, fehlen }) => {
    const ausfuehrung = gesendetFuer ?? (schritt.stand === "vorbereitet" ? ausfuehrungstag(auftrag, heute) : auftrag.ausfuehrung);
    return {
      id: auftrag.id,
      art: auftrag.art,
      kontoId: auftrag.bankAccountId,
      kontoName,
      summe: auftrag.summe,
      anzahl: auftrag.anzahl,
      ausfuehrung,
      verschobenVon: ausfuehrung === auftrag.ausfuehrung ? null : auftrag.ausfuehrung,
      empfaenger: auftrag.dauerauftrag?.empfaenger ?? empfaenger ?? "",
      zweitePerson: auftrag.zweitePerson,
      erstelltVon: person ?? "",
      erstelltVonId: auftrag.createdBy,
      erstelltAm: auftrag.createdAt,
      freigegebenVon: freigegebenVon ?? "",
      stand: schritt.stand,
      meldung: schritt.meldung,
      antworten: schritt.antworten,
      abgleich: schritt.abgleich,
      auftragsnummer: nummer,
      standSeit: schritt.createdAt,
      imKontoauszug: auftrag.transferId !== null && fehlen === 0,
      posten: auftrag.transferId ? (postenZu.get(auftrag.transferId) ?? []) : dauerauftragsposten(auftrag),
      ohneAbgleich: auftrag.ohneAbgleich,
      plan: auftrag.dauerauftrag?.plan ?? null,
      klaerbarAb: schritt.stand === "unklar" ? klaerbarAb(ausfuehrung) : null,
    };
  });
  const belegIds = zeilen.filter((z) => kommtNoch(z, heute)).flatMap((z) => z.posten.flatMap((p) => p.documentId ?? []));
  const belege = new Map((belegIds.length > 0 ? await belegeJetzt(belegIds) : []).map((b) => [b.documentId, b]));
  return zeilen.map((z) => ({
    ...z,
    posten: z.posten.map(({ documentId, vorbereitung, ...p }) => {
      const anders = documentId && kommtNoch(z, heute) ? andersAmBeleg(z.stand, { ...p, documentId, vorbereitung }, belege.get(documentId)) : null;
      return { ...p, ...(anders && { anders }) };
    }),
  }));
}
