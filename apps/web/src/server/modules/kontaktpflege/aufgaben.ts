import { berlinInstant, germanDay } from "@haben/core";
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lte, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { BELEG_ARTEN, MAX_AUFGABE_TEXT, MAX_AUFGABE_TITEL } from "../../../openbuch/verlauf/arten.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { aufgaben as a, tagLinks } from "../../db/openbuch/kontaktpflege.ts";
import { UserError } from "../../errors.ts";
import { zugangName } from "../../zugang-name.ts";
import { benachrichtige, erledigeMeldungen, personen } from "../benachrichtigung/index.ts";
import { setzeObjektTags, tagsVonObjekten } from "../tags/index.ts";
import { belegBezugSchema, bezugAngaben, bezugAus, bezugSpalten, bezugVon } from "./bezug.ts";

/*
 * Aufgaben mit Fälligkeit, Erinnerung und Zuständigen, an einem Kontakt, einem Beleg oder ohne Bezug. Wer sie sieht, kann sie
 * ändern und abhaken. Fragen an die Steuerberatung sind keine Aufgaben, dafür gibt es den Austausch.
 */

export const aufgabeSchema = z.object({
  titel: z.string().trim().min(1, "Trag ein, was zu tun ist.").max(MAX_AUFGABE_TITEL, `Höchstens ${MAX_AUFGABE_TITEL} Zeichen.`),
  text: z.string().trim().max(MAX_AUFGABE_TEXT, `Höchstens ${MAX_AUFGABE_TEXT} Zeichen.`),
  faelligAm: z.iso.date("Das Datum gibt es nicht.").nullable(),
  erinnern: z.object({ date: z.iso.date("Das Datum gibt es nicht."), hour: z.int().min(0).max(23) }).nullable(),
  zustaendig: z.string().max(200).nullable(),
  contactId: z.uuid().nullable(),
  beleg: belegBezugSchema.nullable(),
  tags: z.array(z.string().max(200)).max(20),
});
export type AufgabeEingabe = z.input<typeof aufgabeSchema>;

export class AufgabeError extends UserError {}
const WEG = "Diese Aufgabe gibt es nicht mehr.";

/** Welche Aufgaben ein Zugang sieht: alle, oder nur die ihm gegebenen und selbst angelegten */
export interface Sicht {
  userId: string;
  alle: boolean;
}
const sichtbar = ({ userId, alle }: Sicht): SQL | undefined => (alle ? undefined : or(eq(a.zustaendig, userId), eq(a.erstelltVon, userId)));

const erinnernAt = ({ erinnern }: z.output<typeof aufgabeSchema>): Date | null => {
  if (!erinnern) return null;
  const zeitpunkt = berlinInstant(erinnern.date, erinnern.hour);
  if (!zeitpunkt) throw new AufgabeError(`Am ${formatDate(erinnern.date)} gibt es ${erinnern.hour} Uhr nicht (Zeitumstellung).`);
  return zeitpunkt;
};

/** Prüft Zuständige und Bezug; ohne eigenen Kontakt gilt der des Belegs, damit die Aufgabe in dessen Zeitleiste steht */
async function werte(tx: Tx, eingabe: z.output<typeof aufgabeSchema>) {
  const { titel, text, faelligAm, zustaendig, beleg } = eingabe;
  if (zustaendig && !(await personen(tx)).some(({ id }) => id === zustaendig))
    throw new AufgabeError("Dieser Zugang kann keine Aufgaben bekommen.", { felder: ["zustaendig"] });
  const contactId = beleg ? (await bezugVon(beleg, tx)).contactId : eingabe.contactId;
  if (contactId) {
    const [kontakt] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.id, contactId)).for("key share");
    if (!kontakt) throw new AufgabeError("Kontakt nicht gefunden.");
  }
  return { titel, text, faelligAm, erinnernAt: erinnernAt(eingabe), zustaendig, contactId, ...bezugSpalten(beleg) };
}

async function meldeZuteilung(
  tx: Tx,
  actor: string,
  id: string,
  { titel, faelligAm, zustaendig }: { titel: string; faelligAm: string | null; zustaendig: string | null },
) {
  if (!zustaendig || zustaendig === actor) return;
  const [wer] = await tx.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, actor));
  await benachrichtige(tx, [zustaendig], {
    art: "aufgabe",
    // Mit der Person: Geht die Aufgabe zurück an jemanden, der sie schon hatte, erfährt er es trotzdem nur einmal
    schluessel: `aufgabe:${id}`,
    titel: `Neue Aufgabe: ${titel}`,
    text: [wer && `Von ${wer.name}`, faelligAm && `fällig am ${formatDate(faelligAm)}`].filter(Boolean).join(", "),
    pfad: `/aufgaben?aufgabe=${id}`,
  });
}

export async function legeAufgabeAn(actor: string, eingabe: AufgabeEingabe): Promise<string> {
  const aufgabe = aufgabeSchema.parse(eingabe);
  return withActor(actor, async (tx) => {
    const zeile = await werte(tx, aufgabe);
    const [neu] = await tx
      .insert(a)
      .values({ ...zeile, erstelltVon: actor })
      .returning({ id: a.id });
    await setzeObjektTags(tx, "aufgabe", neu!.id, aufgabe.tags);
    await meldeZuteilung(tx, actor, neu!.id, zeile);
    return neu!.id;
  });
}

async function gesperrt(tx: Tx, id: string, sicht: Sicht) {
  const [zeile] = await tx
    .select()
    .from(a)
    .where(and(eq(a.id, id), sichtbar(sicht)))
    .for("update");
  if (!zeile) throw new AufgabeError(WEG);
  return zeile;
}

export async function aendereAufgabe(sicht: Sicht, id: string, eingabe: AufgabeEingabe): Promise<void> {
  const aufgabe = aufgabeSchema.parse(eingabe);
  await withActor(sicht.userId, async (tx) => {
    const vorher = await gesperrt(tx, id, sicht);
    const zeile = await werte(tx, aufgabe);
    await tx
      .update(a)
      .set({ ...zeile, geaendertAt: sql`now()` })
      .where(eq(a.id, id));
    await setzeObjektTags(tx, "aufgabe", id, aufgabe.tags);
    if (vorher.zustaendig !== zeile.zustaendig) await meldeZuteilung(tx, sicht.userId, id, zeile);
  });
}

/** Abhaken oder wieder öffnen; zweimal dasselbe ändert nichts. Mit der Aufgabe erledigen sich ihre Benachrichtigungen */
export async function setzeErledigt(sicht: Sicht, id: string, erledigt: boolean): Promise<void> {
  await withActor(sicht.userId, async (tx) => {
    const { erledigtAt } = await gesperrt(tx, id, sicht);
    if ((erledigtAt !== null) === erledigt) return;
    await tx
      .update(a)
      .set({ erledigtAt: erledigt ? sql`now()` : null, erledigtVon: erledigt ? sicht.userId : null })
      .where(eq(a.id, id));
    if (erledigt) await erledigeMeldungen(tx, [`aufgabe:${id}`, `erinnerung:${id}`]);
  });
}

/** Der letzte Stand bleibt im Änderungsprotokoll; Kommentare und Tags gehen mit */
export async function loescheAufgabe(sicht: Sicht, id: string): Promise<void> {
  await withActor(sicht.userId, async (tx) => {
    await gesperrt(tx, id, sicht);
    await tx.delete(a).where(eq(a.id, id));
    await erledigeMeldungen(tx, [`aufgabe:${id}`, `erinnerung:${id}`]);
  });
}

const zustaendige = alias(schema.user, "zustaendige");
const erledigte = alias(schema.user, "erledigte");
const angelegte = alias(schema.user, "angelegte");

async function lade(wo: SQL | undefined, ordnung: SQL[], limit: number, q: Db | Tx = db) {
  const zeilen = await q
    .select({
      id: a.id,
      titel: a.titel,
      text: a.text,
      faelligAm: a.faelligAm,
      erinnernAt: a.erinnernAt,
      zustaendig: a.zustaendig,
      zustaendigName: zugangName(a.zustaendig, zustaendige.name),
      contactId: a.contactId,
      kontakt: schema.contacts.name,
      quoteId: a.quoteId,
      orderConfirmationId: a.orderConfirmationId,
      deliveryNoteId: a.deliveryNoteId,
      invoiceId: a.invoiceId,
      documentId: a.documentId,
      erstelltAt: a.erstelltAt,
      erstelltVonName: zugangName(a.erstelltVon, angelegte.name),
      erledigtAt: a.erledigtAt,
      erledigtVonName: zugangName(a.erledigtVon, erledigte.name),
      kommentare: sql<number>`(select count(*)::int from openbuch_kommentare k where k.aufgabe_id = ${a.id})`,
    })
    .from(a)
    .leftJoin(schema.contacts, eq(schema.contacts.id, a.contactId))
    .leftJoin(zustaendige, eq(zustaendige.id, a.zustaendig))
    .leftJoin(erledigte, eq(erledigte.id, a.erledigtVon))
    .leftJoin(angelegte, eq(angelegte.id, a.erstelltVon))
    .where(wo)
    .orderBy(...ordnung)
    .limit(limit);
  const belege = zeilen.map((zeile) => bezugAus(zeile, BELEG_ARTEN));
  const [angaben, tags] = await Promise.all([
    bezugAngaben(
      belege.flatMap((beleg) => beleg ?? []),
      q,
    ),
    tagsVonObjekten(
      zeilen.map(({ id }) => id),
      q,
    ),
  ]);
  return zeilen.map(({ quoteId: _q, orderConfirmationId: _o, deliveryNoteId: _d, invoiceId: _i, documentId: _b, ...zeile }, index) => {
    const beleg = belege[index];
    const zuBeleg = beleg && angaben.get(beleg.id);
    return { ...zeile, beleg: beleg && zuBeleg ? { ...beleg, titel: zuBeleg.titel, pfad: zuBeleg.pfad } : null, tags: tags.get(zeile.id) ?? [] };
  });
}

export type Aufgabe = Awaited<ReturnType<typeof lade>>[number];

const NACH_FRIST = [sql`${a.faelligAm} asc nulls last`, asc(a.erstelltAt), asc(a.id)];
const ZULETZT_ERLEDIGT = [desc(a.erledigtAt), desc(a.id)];
/** Mehr offene zeigt keine Liste; so viele hat ein kleiner Betrieb nicht */
const OFFENE_MAX = 500;
const ERLEDIGTE_MAX = 100;

export interface AufgabenFilter {
  stand: "offen" | "erledigt";
  /** Nur diese Person; null zeigt alle, die der Zugang sieht */
  zustaendig: string | null;
  tags: readonly string[];
  suche: string;
}

export function listeAufgaben(sicht: Sicht, { stand, zustaendig, tags, suche }: AufgabenFilter): Promise<Aufgabe[]> {
  const muster = `%${suche.replace(/[\\%_]/g, "\\$&")}%`;
  const wo = and(
    sichtbar(sicht),
    stand === "offen" ? isNull(a.erledigtAt) : isNotNull(a.erledigtAt),
    zustaendig ? eq(a.zustaendig, zustaendig) : undefined,
    tags.length > 0
      ? inArray(
          a.id,
          db
            .select({ id: tagLinks.aufgabeId })
            .from(tagLinks)
            .where(inArray(tagLinks.tagId, [...tags])),
        )
      : undefined,
    suche ? or(ilike(a.titel, muster), ilike(a.text, muster), ilike(schema.contacts.name, muster)) : undefined,
  );
  return stand === "offen" ? lade(wo, NACH_FRIST, OFFENE_MAX) : lade(wo, ZULETZT_ERLEDIGT, ERLEDIGTE_MAX);
}

export async function ladeAufgabe(sicht: Sicht, id: string): Promise<Aufgabe | null> {
  const [aufgabe] = await lade(and(eq(a.id, id), sichtbar(sicht)), [asc(a.id)], 1);
  return aufgabe ?? null;
}

export const offeneAufgabenZuKontakt = (contactId: string): Promise<Aufgabe[]> =>
  lade(and(eq(a.contactId, contactId), isNull(a.erledigtAt)), NACH_FRIST, OFFENE_MAX);

const BELEG_SPALTE = {
  angebot: a.quoteId,
  auftragsbestaetigung: a.orderConfirmationId,
  lieferschein: a.deliveryNoteId,
  rechnung: a.invoiceId,
  beleg: a.documentId,
};

export const offeneAufgabenZuBeleg = (sicht: Sicht, { art, id }: { art: keyof typeof BELEG_SPALTE; id: string }): Promise<Aufgabe[]> =>
  lade(and(eq(BELEG_SPALTE[art], id), isNull(a.erledigtAt), sichtbar(sicht)), NACH_FRIST, OFFENE_MAX);

const KARTE_MAX = 5;

/** Für die Übersicht: was einer Person gehört oder noch niemandem, die nächsten zuerst und wie viele es sind; oder zuletzt Erledigtes */
export async function aufgabenKarte(sicht: Sicht, stand: "offen" | "erledigt"): Promise<{ aufgaben: Aufgabe[]; offen: number }> {
  const eigene = and(sichtbar(sicht), or(eq(a.zustaendig, sicht.userId), isNull(a.zustaendig)));
  const offene = and(isNull(a.erledigtAt), eigene);
  const [aufgaben, offen] = await Promise.all([
    stand === "offen" ? lade(offene, NACH_FRIST, KARTE_MAX) : lade(and(isNotNull(a.erledigtAt), eigene), ZULETZT_ERLEDIGT, KARTE_MAX),
    db.$count(a, offene),
  ]);
  return { aufgaben, offen };
}

/**
 * Für den Lauf: Erinnerungen, deren Zeitpunkt vorbei ist, je Aufgabe und Zeitpunkt einmal. Was über eine Woche her ist, weil
 * der Server aus war, erinnert nicht mehr.
 */
export async function erinnereAnAufgaben(jetzt = new Date()): Promise<void> {
  const faellig = await db
    .select({
      id: a.id,
      titel: a.titel,
      faelligAm: a.faelligAm,
      an: sql<string | null>`coalesce(${a.zustaendig}, ${a.erstelltVon})`,
      erinnernAt: a.erinnernAt,
      kontakt: schema.contacts.name,
    })
    .from(a)
    .leftJoin(schema.contacts, eq(schema.contacts.id, a.contactId))
    .where(and(isNull(a.erledigtAt), lte(a.erinnernAt, jetzt), gt(a.erinnernAt, new Date(jetzt.getTime() - 7 * 86_400_000))));
  const heute = germanDay(jetzt);
  for (const { id, titel, faelligAm, an, erinnernAt: zeitpunkt, kontakt } of faellig) {
    if (!an) continue;
    await benachrichtige(db, [an], {
      art: "erinnerung",
      schluessel: `erinnerung:${id}:${zeitpunkt!.getTime()}`,
      titel: `Aufgabe: ${titel}`,
      text: [kontakt, faelligAm && `${faelligAm < heute ? "war fällig" : "fällig"} am ${formatDate(faelligAm)}`].filter(Boolean).join(", "),
      pfad: `/aufgaben?aufgabe=${id}`,
    });
  }
}
