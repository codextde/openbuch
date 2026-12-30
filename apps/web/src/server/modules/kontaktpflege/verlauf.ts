import type { TagRef } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import {
  BELEG_ARTEN,
  type Bezug,
  KOMMENTAR_ARTEN,
  type KommentarArt,
  VERLAUF_GRUPPEN_LISTE,
  VERLAUF_SEITE,
  type VerlaufGruppe,
} from "../../../openbuch/verlauf/arten.ts";
import { db } from "../../db/index.ts";
import { angebotsStaende, listInvoicesByIds } from "../rechnungen/index.ts";
import { OBJEKT_SPALTE, tagsVonObjekten, type TagObjekt } from "../tags/index.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";
import { ueberweisungenZu } from "../zahlungen/index.ts";
import { bezugAngaben } from "./bezug.ts";
import { darfTaggen } from "./tags.ts";
import { type Beschreibung, beschreibe, type Daten, type EintragArt } from "./verlauf-texte.ts";
import { eintraegeCte } from "./verlauf-quellen.ts";

export type { EintragArt, VerlaufStatus } from "./verlauf-texte.ts";

/*
 * Zeitleiste eines Kontakts: Belege, Zahlungen, E-Mails, Kundenportal, Notizen, Dateien, erledigte Aufgaben und Kommentare in
 * einer Reihenfolge, seitenweise. Nur lesend; geschrieben wird über die Module, denen die Einträge gehören.
 */

type Zeile = { gruppe: VerlaufGruppe; art: EintragArt; id: string; tag: string; zeit: string; daten: Daten };

export interface VerlaufEintrag extends Beschreibung {
  /** Eindeutig über alle Arten */
  key: string;
  id: string;
  art: EintragArt;
  gruppe: VerlaufGruppe;
  /** Tag, an dem der Eintrag steht, JJJJ-MM-TT */
  tag: string;
  /** Wann er entstand */
  zeit: Date;
  tags: TagRef[];
  /** Zahl der Kommentare an diesem Eintrag */
  kommentare: number;
  /** Ob sich hier Kommentare schreiben und Tags vergeben lassen */
  kommentierbar: Bezug<KommentarArt> | null;
  taggbar: TagObjekt | null;
}

export interface VerlaufFilter {
  gruppe: VerlaufGruppe | null;
  tags: readonly string[];
  /** Stelle des letzten Eintrags der vorigen Seite */
  nach: string | null;
}

export interface Verlauf {
  eintraege: VerlaufEintrag[];
  /** Für „Mehr anzeigen“; null am Ende */
  weiter: string | null;
  /** Einträge je Gruppe ohne Filter; nur auf der ersten Seite */
  anzahl: Partial<Record<VerlaufGruppe, number>> | null;
}

const TAG_ART: Partial<Record<EintragArt, TagObjekt>> = {
  notiz: "notiz",
  unterlage: "unterlage",
  aufgabe: "aufgabe",
  angebot: "angebot",
  auftragsbestaetigung: "auftragsbestaetigung",
  lieferschein: "lieferschein",
  rechnung: "rechnung",
};

const STELLE = /^(\d{4}-\d{2}-\d{2})\|([^|]{10,40})\|([0-9a-f-]{36})$/;
export const istStelle = (text: string) => STELLE.test(text);
const stelleVon = ({ tag, zeit, id }: Zeile) => `${tag}|${zeit}|${id}`;

function bedingungen({ tags, nach }: VerlaufFilter): SQL {
  const mitTag =
    tags.length > 0
      ? sql`id in (select coalesce(${sql.join(
          Object.values(OBJEKT_SPALTE).map((spalte) => sql`l.${sql.identifier(spalte)}`),
          sql`, `,
        )}) from openbuch_tag_links l where l.tag_id = any(${sql.param([...tags])}::uuid[]))`
      : sql`true`;
  const treffer = nach?.match(STELLE);
  const danach = treffer ? sql`(tag, zeit, id) < (${treffer[1]}::date, ${treffer[2]}::timestamptz, ${treffer[3]}::uuid)` : sql`true`;
  return sql`${mitTag} and ${danach}`;
}

export async function ladeVerlauf(wer: Betrachter, contactId: string, filter: VerlaufFilter, heute: string): Promise<Verlauf> {
  const gruppen = filter.gruppe ? [filter.gruppe] : VERLAUF_GRUPPEN_LISTE;
  const [zeilen, anzahl] = await Promise.all([
    db.execute<Zeile>(sql`${eintraegeCte(wer, contactId, gruppen)}
      select gruppe, art, id, tag::text as tag, zeit::text as zeit, daten from eintraege where ${bedingungen(filter)}
      order by eintraege.tag desc, eintraege.zeit desc, eintraege.id desc limit ${VERLAUF_SEITE + 1}`),
    filter.nach ? null : zaehle(wer, contactId),
  ]);
  const seite = [...zeilen].slice(0, VERLAUF_SEITE);
  return {
    eintraege: await ausgestalten(wer, seite, heute),
    weiter: zeilen.length > VERLAUF_SEITE ? stelleVon(seite.at(-1)!) : null,
    anzahl,
  };
}

async function zaehle(wer: Betrachter, contactId: string): Promise<Partial<Record<VerlaufGruppe, number>>> {
  const zeilen = await db.execute<{ gruppe: VerlaufGruppe; n: number }>(
    sql`${eintraegeCte(wer, contactId, VERLAUF_GRUPPEN_LISTE)} select gruppe, count(*)::int as n from eintraege group by gruppe`,
  );
  return Object.fromEntries(zeilen.map(({ gruppe, n }) => [gruppe, n]));
}

/** Titel, Status, Tags und Kommentare zu den Zeilen einer Seite */
async function ausgestalten(wer: Betrachter, zeilen: readonly Zeile[], heute: string): Promise<VerlaufEintrag[]> {
  const { intern } = wer;
  const ids = zeilen.map(({ id }) => id);
  const idsVon = (art: EintragArt) => zeilen.filter((zeile) => zeile.art === art).map(({ id }) => id);
  const kommentierte = zeilen.flatMap(({ art, daten }) => (art === "kommentar" ? (bezugDesKommentars(daten) ?? []) : []));
  const [rechnungen, angebote, tags, kommentare, angaben, ueberweisungen] = await Promise.all([
    idsVon("rechnung").length > 0 ? listInvoicesByIds(heute, idsVon("rechnung")) : [],
    angebotsStaende(idsVon("angebot"), heute),
    tagsVonObjekten(ids),
    intern ? zaehleKommentare(ids) : new Map<string, number>(),
    bezugAngaben(kommentierte),
    ueberweisungenZu(zeilen.flatMap(({ art, daten }) => (art === "ueberweisung" && typeof daten.referenz === "string" ? [daten.referenz] : []))),
  ]);
  const rechnung = new Map(rechnungen.map((r) => [r.id, r]));
  return zeilen.map(({ gruppe, art, id, tag, zeit, daten }) => {
    const bezug = art === "kommentar" ? bezugDesKommentars(daten) : null;
    const r = rechnung.get(id);
    const beschreibung = beschreibe(art, id, daten, {
      bezug: (bezug && angaben.get(bezug.id)) ?? null,
      posten: ueberweisungen.get(String(daten.referenz)) ?? null,
      unterlagen: wer.sieht("kontakte"),
    });
    const tagArt = TAG_ART[art];
    return {
      ...beschreibung,
      status: r
        ? {
            art: "rechnung",
            rechnung: {
              listStatus: r.listStatus,
              dueDate: r.dueDate,
              gross: r.gross,
              paid: r.paid,
              open: r.open,
              settledOn: r.settledOn,
              cancelledBy: r.cancelledBy,
              correctsNumber: r.correctsNumber,
              raten: r.raten,
            },
          }
        : angebote.has(id)
          ? { art: "angebot", angebot: angebote.get(id)! }
          : beschreibung.status,
      key: `${art}:${id}`,
      id,
      art,
      gruppe,
      tag,
      zeit: new Date(zeit),
      tags: tags.get(id) ?? [],
      kommentare: kommentare.get(id) ?? 0,
      kommentierbar: intern && istKommentierbar(art) ? { art, id } : null,
      taggbar: tagArt && darfTaggen(wer, tagArt) ? tagArt : null,
    };
  });
}

const istKommentierbar = (art: EintragArt): art is KommentarArt & EintragArt => (KOMMENTAR_ARTEN as readonly string[]).includes(art);

function bezugDesKommentars(daten: Daten): Bezug<KommentarArt> | null {
  for (const art of [...BELEG_ARTEN, "unterlage", "aufgabe"] as const) {
    const id = daten[art];
    if (typeof id === "string") return { art, id };
  }
  return null;
}

async function zaehleKommentare(ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const zeilen = await db.execute<{ id: string; n: number }>(sql`
    select id, count(*)::int as n from (select coalesce(quote_id, order_confirmation_id, delivery_note_id, invoice_id, document_id, contact_file_id, aufgabe_id) as id
      from openbuch_kommentare) k where id = any(${sql.param([...ids])}::uuid[]) group by id`);
  return new Map(zeilen.map(({ id, n }) => [id, n]));
}
