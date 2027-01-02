import { and, eq, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { datevBelege, type DatevDienst, type datevUebertragungen, type Mandantenpruefung } from "../../../db/openbuch/datev-verbindung.ts";
import { belegablage, type PaketBeleg, type PaketBelegDatei, paketBelege, safeName } from "../../archiv/index.ts";
import { bildAlsPdf, GehtNichtError } from "../bild-als-pdf.ts";
import { type Belegbild, festeGuid, sendeBeleg, type Zugang } from "./api.ts";
import { type DatevFehler, textZu } from "./fehler.ts";
import { SYSTEM } from "./konto.ts";
import type { Ziel } from "./stapelbuchungen.ts";

/*
 * Belegbilder an DATEV. Die GUID vergibt OpenBuch: die erste Datei trägt die Kennung ihres Belegs, auf die der Stapel verweist, jede
 * weitere eine feste eigene. Ein zweiter Versuch trifft so dieselbe GUID, und DATEV legt nichts doppelt ab.
 */

const b = datevBelege;
export type Belegzeile = typeof datevBelege.$inferSelect;
export type Uebertragung = typeof datevUebertragungen.$inferSelect;

const MAX_BYTES = 20 * 1024 * 1024;
/** So oft in einer Übertragung, wenn DATEV an genau dieser Datei scheitert; öfter will DATEV es nicht */
const MAX_VERSUCHE = 2;
/** Liegen am Mandanten oder am Zugang, nicht am Beleg: Der Rest scheiterte genauso */
const FUER_ALLE = new Set(["DCO01005", "DCO01009", "DCO01013", "DCO01019"]);

export interface Monatsdatei {
  beleg: PaketBeleg;
  datei: PaketBelegDatei;
  /** Welche Datei des Belegs, auch nach einem Neustart dieselbe */
  kennung: string;
  nr: number;
  zeile: Belegzeile | null;
  /** DATEV hat sie, oder die Kanzlei bekam sie laut `vermerk` auf anderem Weg */
  fertig: boolean;
  vermerk: { von: string; am: Date } | null;
}

export const art: Record<PaketBeleg["art"], string> = {
  rechnung: "Ausgangsrechnung",
  beleg: "Eingangsbeleg",
  direktbuchung: "Beleg zur Bankbuchung",
  kasse: "Kassenbeleg",
};
export const belegname = (beleg: PaketBeleg) => [art[beleg.art], beleg.nummer, beleg.name].filter(Boolean).join(" ").slice(0, 160);

const schluessel = (quelle: string, datei: string) => `${quelle} ${datei}`;

/** Nach Storno und neuer Erfassung trägt ein Beleg dieselbe Datei; ohne Stapel hätte die Kanzlei sie sonst zweimal */
async function beimVorgaenger({ umgebung, mandant }: Ziel, ids: readonly string[]): Promise<Map<string, Monatsdatei["vermerk"]>> {
  if (ids.length === 0) return new Map();
  const zeilen = await db.execute<{ id: string; datei: string; von: string | null; am: string | null }>(sql`
    with recursive vorgaenger (id, alt) as (
      select d.id, d.replaces_document_id from documents d where d.id = any(${sql.param([...ids])}::uuid[]) and d.replaces_document_id is not null
      union
      select v.id, d.replaces_document_id from vorgaenger v join documents d on d.id = v.alt where d.replaces_document_id is not null
    )
    select v.id, z.datei, case when z.status = 'erledigt' then z.bestaetigt_von end as von, z.bestaetigt_am as am from vorgaenger v
    join openbuch_datev_belege z on z.quelle_id = v.alt and z.umgebung = ${umgebung} and z.mandant = ${mandant} and z.status in ('gesendet', 'erledigt')
    order by z.status = 'gesendet'`);
  return new Map([...zeilen].map(({ id, datei, von, am }) => [schluessel(id, datei), von && am ? { von, am: new Date(am) } : null]));
}

/** Alle Dateien eines Zeitraums mit ihrem Stand: im Buchungsdatenservice die der Buchungen, sonst alle mit Datum darin */
export async function dateienMitStand(
  ziel: Ziel & { dienst: DatevDienst },
  jahr: number,
  zeitraum?: string,
  quellen?: readonly string[] | null,
): Promise<Monatsdatei[]> {
  const nur = quellen ? { nur: ({ id }: { id: string }) => quellen.includes(id) } : {};
  const belege = await paketBelege({ year: jahr, zeitraum, modus: ziel.dienst === "buchungen" ? "stapel" : "vorschlag", ...nur });
  const zeilen = await db
    .select()
    .from(b)
    .where(and(eq(b.umgebung, ziel.umgebung), eq(b.mandant, ziel.mandant)));
  const stand = new Map(zeilen.map((z) => [schluessel(z.quelleId, z.datei), z]));
  const ids = ziel.dienst === "belege" ? belege.filter((x) => x.art === "beleg").map((x) => x.id) : [];
  const schonDa = await beimVorgaenger(ziel, ids);
  return belege.flatMap((beleg) =>
    beleg.dateien.map((datei, nr): Monatsdatei => {
      const kennung = datei.sha256 ?? datei.endung;
      const zeile = stand.get(schluessel(beleg.id, kennung)) ?? null;
      const vorher = zeile ? undefined : schonDa.get(schluessel(beleg.id, kennung));
      const fertig = zeile?.status === "gesendet" || zeile?.status === "erledigt" || vorher !== undefined;
      const vermerk = zeile?.status === "erledigt" ? { von: zeile.bestaetigtVon!, am: zeile.bestaetigtAm! } : (vorher ?? null);
      return { beleg, datei, kennung, nr, zeile, fertig, vermerk };
    }),
  );
}

const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png", xml: "application/xml" };
const GLEICH: Record<string, string[]> = { jpg: ["jpg", "jpeg"] };

const KATEGORIE: Record<PaketBeleg["art"], string> = {
  rechnung: "outgoing_invoices",
  beleg: "invoices_received",
  direktbuchung: "other_documents",
  kasse: "other_documents",
};

/** Belegtyp aus der Liste des Mandanten; für die Kasse zuerst einer, der so heißt */
export function belegtyp(typen: Mandantenpruefung["belegtypen"], beleg: Pick<PaketBeleg, "art">): string | null {
  const kasse = beleg.art === "kasse" ? typen.find((t) => /kasse/i.test(t.name)) : undefined;
  return (kasse ?? typen.find((t) => t.kategorie === KATEGORIE[beleg.art]) ?? typen[0])?.name ?? null;
}

/**
 * Was zur Datei mitgeht. Mit Buchungsstapel verlangt DATEV alle drei Ebenen der Ablage, der Beleg gilt dann als gebucht. Bucht die
 * Kanzlei selbst, darf keine davon stehen, dafür ein Belegtyp.
 */
function angaben(dienst: DatevDienst, beleg: PaketBeleg, nr: number, typen: Mandantenpruefung["belegtypen"]): Record<string, string> {
  const notiz = [belegname(beleg), nr > 0 && `Datei ${nr + 1}`].filter(Boolean).join(", ");
  if (dienst === "belege") {
    const typ = belegtyp(typen, beleg);
    return { note: notiz, ...(typ ? { document_type: typ } : {}) };
  }
  const [category, folder, register] = belegablage(beleg);
  return { note: notiz, category, folder, register };
}

/** Die Datei, wie DATEV sie nimmt; Fotos in neuen Formaten werden PDF, verkleinert wird nichts */
async function belegbild({ beleg, datei, nr }: Monatsdatei, guid: string, dienst: DatevDienst, pruefung: Mandantenpruefung): Promise<Belegbild> {
  const roh = await datei.laden();
  const alsPdf = datei.endung === "webp" || datei.endung === "heic";
  const bytes = alsPdf ? await bildAlsPdf(roh) : roh;
  const endung = alsPdf ? "pdf" : datei.endung;
  const mimeType = MIME[endung];
  const nimmtDatev = pruefung.endungen.length === 0 || (GLEICH[endung] ?? [endung]).some((e) => pruefung.endungen.includes(e));
  if (!mimeType || !nimmtDatev) throw new GehtNichtError(`Dateien im Format ${endung.toUpperCase()} nimmt DATEV nicht an. Häng den Beleg als PDF an.`);
  if (bytes.byteLength > MAX_BYTES) throw new GehtNichtError(textZu("DCO01016")!);
  const stamm = `${beleg.datum}_${safeName(beleg.nummer || beleg.name, 40, "Beleg")}_${beleg.id.slice(0, 8)}`;
  return { guid, dateiname: `${stamm}${nr === 0 ? "" : `_${nr + 1}`}.${endung}`, mimeType, bytes, angaben: angaben(dienst, beleg, nr, pruefung.belegtypen) };
}

/** Vermerkt die Datei vor dem Senden; bricht OpenBuch danach ab, geht sie unter derselben GUID noch einmal hinaus */
async function vermerke({ umgebung, mandant }: Ziel, datei: Monatsdatei, uebertragungId: string): Promise<Belegzeile> {
  return withActor(SYSTEM, async (tx) => {
    const guid = datei.zeile?.guid ?? (await freieGuid(tx, { umgebung, mandant }, datei));
    const [zeile] = await tx
      .insert(b)
      .values({
        ...{ umgebung, mandant, art: datei.beleg.art, quelleId: datei.beleg.id, datei: datei.kennung, guid, name: belegname(datei.beleg) },
        ...{ status: "laeuft", versuche: 1, uebertragungId },
      })
      .onConflictDoUpdate({
        target: [b.umgebung, b.mandant, b.quelleId, b.datei],
        set: {
          ...{ status: "laeuft", code: null, fehler: null, hilfe: null, uebertragungId, bestaetigtVon: null, bestaetigtAm: null, geaendertAm: sql`now()` },
          versuche: sql`case when ${b.uebertragungId} = ${uebertragungId} then ${b.versuche} + 1 else 1 end`,
        },
      })
      .returning();
    return zeile!;
  });
}

async function freieGuid(tx: Tx, { umgebung, mandant }: Ziel, { beleg, kennung, nr }: Monatsdatei): Promise<string> {
  const vergeben = await tx
    .select({ id: b.id })
    .from(b)
    .where(and(eq(b.umgebung, umgebung), eq(b.mandant, mandant), eq(b.guid, beleg.id)));
  return nr === 0 && vergeben.length === 0 ? beleg.id : festeGuid(schluessel(beleg.id, kennung));
}

type Werte = Partial<typeof datevBelege.$inferInsert>;
const halteFest = (id: string, werte: Werte) =>
  withActor(SYSTEM, (tx) =>
    tx
      .update(b)
      .set({ ...werte, geaendertAm: new Date() })
      .where(eq(b.id, id)),
  );

export type Belegausgang =
  | { ende: "fertig" }
  /** DATEV bremst oder ist gestört; `etwasGesendet`: Seit der letzten Störung ging es voran */
  | { ende: "warten"; fehler: DatevFehler; etwasGesendet: boolean }
  /** Am Zugang oder Mandanten stimmt etwas nicht */
  | { ende: "abbruch"; fehler: DatevFehler }
  /** Ein anderer Lauf oder ein Mensch hat die Übertragung übernommen */
  | { ende: "verloren" };

/** Was in dieser Übertragung noch hinaus muss. Abgelehnte Dateien gehen nur, wenn jemand den Beleg einzeln noch einmal sendet */
export const gehtHinaus = (u: Pick<Uebertragung, "id" | "quellen">, { zeile, fertig }: Monatsdatei): boolean => {
  if (fertig) return false;
  const inDieser = zeile?.uebertragungId === u.id;
  if (zeile?.status === "geht_nicht") return !inDieser && u.quellen !== null;
  return !(zeile?.status === "fehler" && inDieser && zeile.versuche >= MAX_VERSUCHE);
};

type Einzelausgang = { ende: "gesendet" | "weiter" } | Extract<Belegausgang, { fehler: DatevFehler }>;

async function sendeDatei(zugang: Zugang, u: Uebertragung, pruefung: Mandantenpruefung, datei: Monatsdatei): Promise<Einzelausgang> {
  const zeile = await vermerke(u, datei, u.id);
  const bild = await belegbild(datei, zeile.guid, u.dienst, pruefung).catch((error: unknown) => {
    if (!(error instanceof GehtNichtError)) console.error("DATEV-Beleg", error);
    return error instanceof GehtNichtError ? error.message : "Die Datei ließ sich nicht lesen oder umwandeln. Die Ursache steht im Server-Log.";
  });
  if (typeof bild === "string") {
    await halteFest(zeile.id, { status: "geht_nicht", fehler: bild });
    return { ende: "weiter" };
  }
  const ergebnis = await sendeBeleg(zugang, u.mandant, bild);
  // 409 mit einer anderen Kennung: DATEV hat die Datei, aber nicht unter unserer GUID, kein Stapel fände sie
  if (ergebnis.ok || ergebnis.fehler.code === "DCO01012" || ergebnis.fehler.code === "HTTP 409") {
    await halteFest(zeile.id, { status: "gesendet", code: ergebnis.ok ? null : "DCO01012", fehler: null, gesendetAm: new Date() });
    return { ende: "gesendet" };
  }
  const { fehler } = ergebnis;
  const { code, text, hilfe } = fehler;
  const fuerAlle = fehler.art === "abgelehnt" && (fehler.status === 403 || fehler.status === 404 || FUER_ALLE.has(code));
  if (fehler.art === "abgelehnt" && !fuerAlle) {
    await halteFest(zeile.id, { status: "geht_nicht", code, fehler: text, hilfe });
    return { ende: "weiter" };
  }
  // Bremse, Anmeldung und Störung des ganzen Dienstes zählen nicht als Versuch dieser Datei
  const anDieserDatei = fehler.status === 500;
  await halteFest(zeile.id, { status: "fehler", code, fehler: text, hilfe, versuche: anDieserDatei ? zeile.versuche : zeile.versuche - 1 });
  if (fuerAlle) return { ende: "abbruch", fehler };
  return anDieserDatei && zeile.versuche >= MAX_VERSUCHE ? { ende: "weiter" } : { ende: "warten", fehler, etwasGesendet: false };
}

/** Sendet, was fehlt, der Reihe nach. `meins` verlängert die Frist des Laufs und sagt, ob die Übertragung noch ihm gehört */
export async function sendeBelege(
  zugang: Zugang,
  u: Uebertragung,
  pruefung: Mandantenpruefung,
  zeitraum: string,
  meins: () => Promise<boolean>,
): Promise<Belegausgang> {
  const offen = (await dateienMitStand(u, u.jahr, zeitraum, u.quellen)).filter((datei) => gehtHinaus(u, datei));
  // let: ob seit Beginn des Laufs etwas ankam
  let etwasGesendet = false;
  for (const datei of offen) {
    if (!(await meins())) return { ende: "verloren" };
    const ausgang = await sendeDatei(zugang, u, pruefung, datei);
    if (ausgang.ende === "warten") return { ...ausgang, etwasGesendet };
    if (ausgang.ende === "abbruch") return ausgang;
    etwasGesendet ||= ausgang.ende === "gesendet";
  }
  return { ende: "fertig" };
}
