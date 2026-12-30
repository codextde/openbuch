import { berlinInstant, germanDay } from "@haben/core";
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lte, notInArray, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { BELEG_ARTEN, MAX_AUFGABE_TEXT, MAX_AUFGABE_TITEL } from "../../../openbuch/verlauf/arten.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { aufgaben as a, tagLinks } from "../../db/openbuch/kontaktpflege.ts";
import { UserError } from "../../errors.ts";
import { BELEG_SPALTE, sichtbareAufgaben, siehtBeleg } from "../../rechte/aufgaben-sicht.ts";
import { type Betrachter, verlange } from "../../rechte/betrachter.ts";
import { zugangName } from "../../zugang-name.ts";
import { benachrichtige, erledigeMeldungen, nimmZurueck, type Person, personen } from "../benachrichtigung/index.ts";
import { setzeObjektTags, tagsVonObjekten } from "../tags/index.ts";
import { belegBezugSchema, bezugAngaben, bezugAus, bezugSpalten, bezugVon, siehtKontakte } from "./bezug.ts";

/*
 * Aufgaben mit Fälligkeit, Erinnerung und Zuständigen, an einem Kontakt, einem Beleg oder ohne Bezug. Wer sie sieht, kann sie
 * ändern und abhaken: Inhaber jede, andere ihre eigenen und die zu Belegen und Kontakten, die sie sehen. Fragen an die
 * Steuerberatung sind keine Aufgaben, dafür gibt es den Austausch.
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
const UEBERHOLT = "Diese Aufgabe hat inzwischen jemand geändert. Schließ das Fenster und öffne sie neu, sonst ginge die andere Änderung verloren.";

/** Kontakt einer Aufgabe; an einem Beleg der, dem er heute gehört, auch nach einer Korrektur des Lieferanten (crm_0004) */
const kontaktSql = sql<string | null>`haben_openbuch_aufgabe_kontakt(${a})`;

/** Zugänge, die Aufgaben haben können. Wer gesperrt ist oder nur noch lesen darf, gehört nicht dazu; was er hatte, zählt als offen für alle */
const aktive = async (q: Tx | typeof db = db): Promise<Person[]> => (await personen(q)).filter(({ schreibt }) => schreibt);

/** Hat niemand, oder jemand, der sie nicht mehr erledigen kann */
export const ohneZustaendige = async (): Promise<SQL | undefined> =>
  or(
    isNull(a.zustaendig),
    notInArray(
      a.zustaendig,
      (await aktive()).map(({ id }) => id),
    ),
  );

const erinnernAt = ({ erinnern }: z.output<typeof aufgabeSchema>): Date | null => {
  if (!erinnern) return null;
  const zeitpunkt = berlinInstant(erinnern.date, erinnern.hour);
  if (!zeitpunkt) throw new AufgabeError(`Am ${formatDate(erinnern.date)} gibt es ${erinnern.hour} Uhr nicht (Zeitumstellung).`);
  return zeitpunkt;
};

/** Prüft Bezug und Zuständige; bleibt die Aufgabe bei jemandem, der inzwischen gesperrt ist, lässt sie sich trotzdem ändern */
async function werte(tx: Tx, wer: Betrachter, eingabe: z.output<typeof aufgabeSchema>, bisher: string | null) {
  const { titel, text, faelligAm, zustaendig, beleg } = eingabe;
  verlange((!beleg || siehtBeleg(wer, beleg.art)) && (!eingabe.contactId || siehtKontakte(wer)));
  if (zustaendig && zustaendig !== bisher && !(await aktive(tx)).some(({ id }) => id === zustaendig))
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
    schluessel: `aufgabe:${id}`,
    titel: `Neue Aufgabe: ${titel}`,
    text: [wer && `Von ${wer.name}`, faelligAm && `fällig am ${formatDate(faelligAm)}`].filter(Boolean).join(", "),
    pfad: `/aufgaben?aufgabe=${id}`,
  });
}

export async function legeAufgabeAn(wer: Betrachter, eingabe: AufgabeEingabe): Promise<string> {
  const aufgabe = aufgabeSchema.parse(eingabe);
  verlange(wer.intern);
  return withActor(wer.id, async (tx) => {
    const zeile = await werte(tx, wer, aufgabe, null);
    const [neu] = await tx
      .insert(a)
      .values({ ...zeile, erstelltVon: wer.id })
      .returning({ id: a.id });
    await setzeObjektTags(tx, "aufgabe", neu!.id, aufgabe.tags);
    await meldeZuteilung(tx, wer.id, neu!.id, zeile);
    return neu!.id;
  });
}

async function gesperrt(tx: Tx, id: string, wer: Betrachter) {
  const [zeile] = await tx
    .select()
    .from(a)
    .where(and(eq(a.id, id), sichtbareAufgaben(wer)))
    .for("update");
  if (!zeile) throw new AufgabeError(WEG);
  return zeile;
}

/** Kontakt und Beleg, die jemand an seiner Aufgabe nicht sieht, stehen auch nicht in seinem Formular; sie bleiben, wie sie sind */
function verdeckt(wer: Betrachter, vorher: typeof a.$inferSelect) {
  const beleg = bezugAus(vorher, BELEG_ARTEN);
  if (beleg && !siehtBeleg(wer, beleg.art)) return { contactId: vorher.contactId, ...bezugSpalten(beleg) };
  return vorher.contactId && !siehtKontakte(wer) ? { contactId: vorher.contactId } : {};
}

/** `stand` ist der, den die Person im Formular sah: Hat seitdem jemand anderes gespeichert, geht dessen Änderung nicht verloren */
export async function aendereAufgabe(wer: Betrachter, id: string, eingabe: AufgabeEingabe, stand: Date): Promise<void> {
  const aufgabe = aufgabeSchema.parse(eingabe);
  await withActor(wer.id, async (tx) => {
    const vorher = await gesperrt(tx, id, wer);
    if ((vorher.geaendertAt ?? vorher.erstelltAt).getTime() !== stand.getTime()) throw new AufgabeError(UEBERHOLT);
    const zeile = { ...(await werte(tx, wer, aufgabe, vorher.zustaendig)), ...verdeckt(wer, vorher) };
    await tx
      .update(a)
      .set({ ...zeile, geaendertAt: sql`now()` })
      .where(eq(a.id, id));
    await setzeObjektTags(tx, "aufgabe", id, aufgabe.tags);
    if (vorher.zustaendig === zeile.zustaendig) return;
    await nimmZurueck(tx, [`aufgabe:${id}`, `erinnerung:${id}`], zeile.zustaendig);
    await meldeZuteilung(tx, wer.id, id, zeile);
  });
}

/** Abhaken oder wieder öffnen; zweimal dasselbe ändert nichts. Mit der Aufgabe erledigen sich ihre Benachrichtigungen */
export async function setzeErledigt(wer: Betrachter, id: string, erledigt: boolean): Promise<void> {
  await withActor(wer.id, async (tx) => {
    const { erledigtAt } = await gesperrt(tx, id, wer);
    if ((erledigtAt !== null) === erledigt) return;
    await tx
      .update(a)
      .set({ erledigtAt: erledigt ? sql`now()` : null, erledigtVon: erledigt ? wer.id : null })
      .where(eq(a.id, id));
    if (erledigt) await erledigeMeldungen(tx, [`aufgabe:${id}`, `erinnerung:${id}`]);
  });
}

/** Der letzte Stand bleibt im Änderungsprotokoll; Kommentare und Tags gehen mit */
export async function loescheAufgabe(wer: Betrachter, id: string): Promise<void> {
  await withActor(wer.id, async (tx) => {
    await gesperrt(tx, id, wer);
    await tx.delete(a).where(eq(a.id, id));
    await erledigeMeldungen(tx, [`aufgabe:${id}`, `erinnerung:${id}`]);
  });
}

const zustaendige = alias(schema.user, "zustaendige");
const erledigte = alias(schema.user, "erledigte");
const angelegte = alias(schema.user, "angelegte");

/** Beleg und Kontakt an einer Aufgabe nennt sie nur dem, der sie sehen darf */
async function lade(wer: Betrachter, wo: SQL | undefined, ordnung: SQL[], limit: number) {
  const zeilen = await db
    .select({
      id: a.id,
      titel: a.titel,
      text: a.text,
      faelligAm: a.faelligAm,
      erinnernAt: a.erinnernAt,
      zustaendig: a.zustaendig,
      zustaendigName: zugangName(a.zustaendig, zustaendige.name),
      zustaendigGesperrt: sql<boolean>`${zustaendige.lockedAt} is not null`,
      contactId: kontaktSql,
      kontakt: schema.contacts.name,
      quoteId: a.quoteId,
      orderConfirmationId: a.orderConfirmationId,
      deliveryNoteId: a.deliveryNoteId,
      invoiceId: a.invoiceId,
      documentId: a.documentId,
      erstelltAt: a.erstelltAt,
      /** Zuletzt gespeichert; das Formular schickt es zurück (aendereAufgabe) */
      stand: sql<Date>`coalesce(${a.geaendertAt}, ${a.erstelltAt})`.mapWith(a.erstelltAt),
      erstelltVonName: zugangName(a.erstelltVon, angelegte.name),
      erledigtAt: a.erledigtAt,
      erledigtVonName: zugangName(a.erledigtVon, erledigte.name),
      kommentare: sql<number>`(select count(*)::int from openbuch_kommentare k where k.aufgabe_id = ${a.id})`,
    })
    .from(a)
    .leftJoin(schema.contacts, eq(schema.contacts.id, kontaktSql))
    .leftJoin(zustaendige, eq(zustaendige.id, a.zustaendig))
    .leftJoin(erledigte, eq(erledigte.id, a.erledigtVon))
    .leftJoin(angelegte, eq(angelegte.id, a.erstelltVon))
    .where(and(wo, sichtbareAufgaben(wer)))
    .orderBy(...ordnung)
    .limit(limit);
  const belege = zeilen.map((zeile) => {
    const beleg = bezugAus(zeile, BELEG_ARTEN);
    return beleg && siehtBeleg(wer, beleg.art) ? beleg : null;
  });
  const [angaben, tags] = await Promise.all([bezugAngaben(belege.flatMap((beleg) => beleg ?? [])), tagsVonObjekten(zeilen.map(({ id }) => id))]);
  const mitKontakt = siehtKontakte(wer);
  return zeilen.map(({ quoteId: _q, orderConfirmationId: _o, deliveryNoteId: _d, invoiceId: _i, documentId: _b, ...zeile }, index) => {
    const beleg = belege[index];
    const zuBeleg = beleg && angaben.get(beleg.id);
    return {
      ...zeile,
      ...(mitKontakt ? {} : { contactId: null, kontakt: null }),
      beleg: beleg && zuBeleg ? { ...beleg, titel: zuBeleg.titel, pfad: zuBeleg.pfad } : null,
      tags: tags.get(zeile.id) ?? [],
    };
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

export function listeAufgaben(wer: Betrachter, { stand, zustaendig, tags, suche }: AufgabenFilter): Promise<Aufgabe[]> {
  const muster = `%${suche.replace(/[\\%_]/g, "\\$&")}%`;
  const wo = and(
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
    suche ? or(ilike(a.titel, muster), ilike(a.text, muster), siehtKontakte(wer) ? ilike(schema.contacts.name, muster) : undefined) : undefined,
  );
  return stand === "offen" ? lade(wer, wo, NACH_FRIST, OFFENE_MAX) : lade(wer, wo, ZULETZT_ERLEDIGT, ERLEDIGTE_MAX);
}

export async function ladeAufgabe(wer: Betrachter, id: string): Promise<Aufgabe | null> {
  const [aufgabe] = await lade(wer, eq(a.id, id), [asc(a.id)], 1);
  return aufgabe ?? null;
}

export const offeneAufgabenZuKontakt = (wer: Betrachter, contactId: string): Promise<Aufgabe[]> =>
  lade(wer, and(sql`${kontaktSql} = ${contactId}`, isNull(a.erledigtAt)), NACH_FRIST, OFFENE_MAX);

export const offeneAufgabenZuBeleg = (wer: Betrachter, { art, id }: { art: keyof typeof BELEG_SPALTE; id: string }): Promise<Aufgabe[]> =>
  lade(wer, and(eq(BELEG_SPALTE[art], id), isNull(a.erledigtAt)), NACH_FRIST, OFFENE_MAX);

const KARTE_MAX = 5;

/** Für die Übersicht: was einer Person gehört oder noch niemandem, die nächsten zuerst und wie viele es sind; oder zuletzt Erledigtes */
export async function aufgabenKarte(wer: Betrachter, stand: "offen" | "erledigt"): Promise<{ aufgaben: Aufgabe[]; offen: number }> {
  const eigene = and(sichtbareAufgaben(wer), or(eq(a.zustaendig, wer.id), await ohneZustaendige()));
  const offene = and(isNull(a.erledigtAt), eigene);
  const [aufgaben, offen] = await Promise.all([
    stand === "offen" ? lade(wer, offene, NACH_FRIST, KARTE_MAX) : lade(wer, and(isNotNull(a.erledigtAt), eigene), ZULETZT_ERLEDIGT, KARTE_MAX),
    db.$count(a, offene),
  ]);
  return { aufgaben, offen };
}

/** Wer an eine Aufgabe erinnert wird: wer sie hat, sonst wer sie angelegt hat, sonst die Inhaber */
function zuErinnern(alle: readonly Person[], { zustaendig, erstelltVon }: { zustaendig: string | null; erstelltVon: string | null }): Person[] {
  for (const id of [zustaendig, erstelltVon]) {
    const person = alle.find((moeglich) => moeglich.id === id);
    if (person) return [person];
  }
  return alle.filter(({ sieht }) => sieht("inhaber"));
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
      zustaendig: a.zustaendig,
      hatName: zugangName(a.zustaendig, zustaendige.name),
      erstelltVon: a.erstelltVon,
      erinnernAt: a.erinnernAt,
      kontakt: schema.contacts.name,
    })
    .from(a)
    .leftJoin(schema.contacts, eq(schema.contacts.id, kontaktSql))
    .leftJoin(zustaendige, eq(zustaendige.id, a.zustaendig))
    .where(and(isNull(a.erledigtAt), lte(a.erinnernAt, jetzt), gt(a.erinnernAt, new Date(jetzt.getTime() - 7 * 86_400_000))));
  if (faellig.length === 0) return;
  const heute = germanDay(jetzt);
  const alle = await aktive();
  for (const aufgabe of faellig) {
    const { id, titel, faelligAm, zustaendig, hatName, erinnernAt: zeitpunkt, kontakt } = aufgabe;
    const verwaist = zustaendig !== null && !alle.some((person) => person.id === zustaendig);
    for (const person of zuErinnern(alle, aufgabe)) {
      await benachrichtige(db, [person.id], {
        art: "erinnerung",
        schluessel: `erinnerung:${id}:${zeitpunkt!.getTime()}`,
        titel: `Aufgabe: ${titel}`,
        text: [
          siehtKontakte(person) && kontakt,
          faelligAm && `${faelligAm < heute ? "war fällig" : "fällig"} am ${formatDate(faelligAm)}`,
          verwaist && `${hatName ?? "Wer sie hatte,"} kann sie nicht mehr erledigen`,
        ]
          .filter(Boolean)
          .join(", "),
        pfad: `/aufgaben?aufgabe=${id}`,
      });
    }
  }
}
