import { kalenderjahr, MONTHS } from "@haben/core";
import { and, desc, eq, gte, isNotNull, lt, ne } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { datevBelege, datevStapelbuchungen, datevUebertragungen, type DatevUmgebung, datevVerbindungen } from "../../../db/openbuch/datev-verbindung.ts";
import { buchungstextSql, sichtDerAnfrage } from "../../../rechte/sicht.ts";
import { loadFile } from "../../../storage.ts";
import { zugangName } from "../../../zugang-name.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { ledgerRangeDerFirma } from "../../buchhaltung/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { art, belegname, dateienMitStand, type Monatsdatei } from "./belege.ts";
import { vermerkbar } from "./entscheidung.ts";
import { DatevError, verbindung } from "./konto.ts";
import { type Vergabe, vergaben, type Ziel } from "./stapelbuchungen.ts";
import { buchungenIm, type Monatsbuchung, monatVon, type Monatswahl, zeitraumVon } from "./uebertragung.ts";

/* Je Monat, was DATEV hat und was fehlt */

const u = datevUebertragungen;

export type Monatsstand =
  /** Keine Buchung und kein Beleg */
  | "leer"
  /** Noch nie etwas gesendet */
  | "offen"
  | "laeuft"
  /** Seit der letzten Übertragung kam etwas dazu */
  | "neu"
  /** Die letzte Übertragung ging nicht an DATEV */
  | "fehler"
  /** Belege fehlen oder sind nicht verknüpft */
  | "unvollstaendig"
  /** DATEV gab keine klare Antwort; ein Mensch muss nachsehen */
  | "ungewiss"
  /** DATEV hat dieselben Buchungen zweimal */
  | "doppelt"
  /** Nichts fehlt, aber nicht alles ist bei DATEV bewiesen: Den Rest hat ein Mensch bestätigt */
  | "bestaetigt"
  | "vollstaendig";

/** Was ein Mensch gesagt hat, mit Kennung und Zeit */
interface Aussage {
  von: string;
  am: Date;
}

export interface Monatszahlen {
  buchungen: number;
  buchungenOffen: number;
  /** In einer Übertragung ohne Ergebnis */
  unterwegs: number;
  /** Bei der Kanzlei laut einem Menschen */
  buchungenBestaetigt: number;
  belege: number;
  belegeOffen: number;
  /** Davon solche, die DATEV nicht annimmt */
  belegeFehler: number;
  belegeBestaetigt: number;
  /** Bei DATEV, aber kein Stapel verweist darauf */
  belegeOhneVerweis: number;
}

type Lauf = Pick<typeof u.$inferSelect, "status" | "fertigAm" | "entschiedenVon">;

/**
 * „Vollständig“ heißt bewiesen: DATEV hat jede Buchung, jeden Beleg und die Verweise darauf. Hängt davon etwas am Wort eines Menschen
 * (`aussagen`), steht dort er. `laeufe`: die jüngste Übertragung zuerst.
 */
export function monatsstand(zahlen: Monatszahlen, laeufe: readonly Lauf[], aussagen: number): Monatsstand {
  const { buchungen, buchungenOffen, unterwegs, belege, belegeOffen, belegeFehler, belegeOhneVerweis } = zahlen;
  if (laeufe.some((l) => l.fertigAm === null)) return "laeuft";
  if (laeufe.some((l) => l.status === "doppelt" && l.entschiedenVon === null)) return "doppelt";
  if (unterwegs > 0 || laeufe.some((l) => l.status === "ungewiss")) return "ungewiss";
  if (buchungen === 0 && belege === 0) return "leer";
  if (buchungenOffen === 0 && belegeOffen === 0) {
    if (belegeOhneVerweis > 0) return "unvollstaendig";
    return aussagen > 0 ? "bestaetigt" : "vollstaendig";
  }
  if (laeufe[0]?.status === "fehler") return "fehler";
  if (buchungenOffen === buchungen && belegeOffen === belege && belegeFehler === 0) return "offen";
  return buchungenOffen === 0 && belegeFehler === belegeOffen ? "unvollstaendig" : "neu";
}

/**
 * Belege, die bei DATEV liegen, auf die kein Stapel mit ihrer Buchung verweist: Sie kamen erst nach ihm an, oder die Kanzlei bekam die
 * Buchungen als Datei. Sie fände die Buchung ohne Bild und das Bild ohne Buchung.
 */
function ohneVerweis(buchungen: readonly Monatsbuchung[], schon: ReadonlyMap<string, Vergabe>, dateien: readonly Monatsdatei[]): Monatsdatei[] {
  const ohne = buchungen.filter((e) => {
    const vergabe = schon.get(e.id);
    return (vergabe?.stand === "bewiesen" || vergabe?.stand === "bestaetigt") && vergabe.mitVerweis !== true;
  });
  const quellen = new Set(belegbildQuellen(ohne).map((q) => q.id));
  return dateien.filter((d) => d.nr === 0 && d.zeile?.status === "gesendet" && quellen.has(d.beleg.id));
}

const aussage = (von: string | null | undefined, am: Date | null | undefined): Aussage[] => (von && am ? [{ von, am }] : []);

/** Zahlen und Stand eines Monats und wer zuletzt etwas davon bestätigt hat */
function monatslage(buchungen: readonly Monatsbuchung[], schon: ReadonlyMap<string, Vergabe>, dateien: readonly Monatsdatei[], laeufe: readonly Ganz[]) {
  const vergeben = buchungen.flatMap((e) => schon.get(e.id) ?? []);
  const offen = dateien.filter((d) => !d.fertig);
  const unverknuepft = ohneVerweis(buchungen, schon, dateien);
  const werte: Monatszahlen = {
    ...{ buchungen: buchungen.length, buchungenOffen: buchungen.length - vergeben.length },
    unterwegs: vergeben.filter((v) => v.stand === "unterwegs" || v.stand === "ungewiss").length,
    buchungenBestaetigt: vergeben.filter((v) => v.stand === "bestaetigt").length,
    ...{ belege: dateien.length, belegeOffen: offen.length, belegeBestaetigt: dateien.filter((d) => d.vermerk).length },
    belegeFehler: offen.filter((d) => d.zeile?.status === "geht_nicht" || d.zeile?.status === "fehler").length,
    belegeOhneVerweis: unverknuepft.filter((d) => !d.zeile!.bestaetigtVon).length,
  };
  const aussagen = [
    ...vergeben.flatMap((v) => (v.stand === "bestaetigt" ? aussage(v.von, v.am) : [])),
    ...dateien.flatMap((d) => d.vermerk ?? []),
    ...unverknuepft.flatMap((d) => aussage(d.zeile!.bestaetigtVon, d.zeile!.bestaetigtAm)),
    ...laeufe.flatMap((l) => (l.status === "doppelt" ? aussage(l.entschiedenVon, l.entschiedenAm) : [])),
  ];
  const stand = monatsstand(werte, laeufe, aussagen.length);
  const letzte = aussagen.toSorted((x, y) => y.am.getTime() - x.am.getTime())[0];
  return { ...werte, stand, letzte: stand === "bestaetigt" ? letzte : undefined };
}
type Ganz = Lauf & Pick<typeof u.$inferSelect, "entschiedenAm">;

/** Wer etwas bestätigt hat, für die Person, die es gerade liest */
export interface Bestaetigung {
  name: string;
  vonDir: boolean;
  am: Date;
}

/** Namen zu allen, die etwas bestätigt haben, auch zu entfernten Zugängen */
export async function bestaetigungen(leser: string) {
  const { user } = schema;
  const [s, b] = [datevStapelbuchungen, datevBelege];
  const zeilen = await Promise.all([
    db
      .selectDistinct({ id: s.bestaetigtVon, name: zugangName(s.bestaetigtVon) })
      .from(s)
      .leftJoin(user, eq(user.id, s.bestaetigtVon))
      .where(isNotNull(s.bestaetigtVon)),
    db
      .selectDistinct({ id: b.bestaetigtVon, name: zugangName(b.bestaetigtVon) })
      .from(b)
      .leftJoin(user, eq(user.id, b.bestaetigtVon))
      .where(isNotNull(b.bestaetigtVon)),
    db
      .selectDistinct({ id: u.entschiedenVon, name: zugangName(u.entschiedenVon) })
      .from(u)
      .leftJoin(user, eq(user.id, u.entschiedenVon))
      .where(isNotNull(u.entschiedenVon)),
  ]);
  const namen = new Map(zeilen.flat().map((z) => [z.id, z.name]));
  return (von: string | null | undefined, am: Date | null | undefined): Bestaetigung | null =>
    von && am ? { name: namen.get(von) ?? "Unbekannt", vonDir: von === leser, am } : null;
}

const diese = ({ umgebung, mandant }: Ziel) => and(eq(u.umgebung, umgebung), eq(u.mandant, mandant));

/** Alle Monate eines Wirtschaftsjahres in ihrer Reihenfolge */
export async function datevMonate(umgebung: DatevUmgebung, jahr: number, leser: string) {
  const row = await verbindung(umgebung);
  if (!row?.mandant) return null;
  const ziel = { umgebung, mandant: row.mandant, dienst: row.dienst };
  const { from } = await ledgerRangeDerFirma(jahr);
  const [{ wirtschaftsjahrBeginn }, buchungen, schon, dateien, laeufe, bestaetigt] = await Promise.all([
    loadCompany(),
    row.dienst === "buchungen" ? buchungenIm(jahr) : [],
    vergaben(ziel),
    dateienMitStand(ziel, jahr),
    db
      .select({ monat: u.monat, status: u.status, fertigAm: u.fertigAm, entschiedenVon: u.entschiedenVon, entschiedenAm: u.entschiedenAm })
      .from(u)
      .where(and(diese(ziel), eq(u.jahr, jahr)))
      .orderBy(desc(u.erstelltAm)),
    bestaetigungen(leser),
  ]);
  const monate = Array.from({ length: 12 }, (_, i) => {
    const nr = ((Number(from.slice(5, 7)) - 1 + i) % 12) + 1;
    const imJahr = kalenderjahr(from) + (nr < Number(from.slice(5, 7)) ? 1 : 0);
    const monat = `${imJahr}-${String(nr).padStart(2, "0")}`;
    const eigene = buchungen.filter((e) => e.date.startsWith(monat));
    // Mit Stapel gehört ein Beleg zu den Monaten seiner Buchungen, sonst zu seinem Datum
    const quellen = new Set(belegbildQuellen(eigene).map((q) => q.id));
    const ihre = dateien.filter((d) => (row.dienst === "buchungen" ? quellen.has(d.beleg.id) : d.beleg.datum.startsWith(monat)));
    const { letzte, ...lage } = monatslage(
      eigene,
      schon,
      ihre,
      laeufe.filter((l) => l.monat === monat),
    );
    return { monat, zeitraum: `m${nr}`, titel: `${MONTHS[nr - 1]} ${imJahr}`, ...lage, bestaetigt: bestaetigt(letzte?.von, letzte?.am) };
  });
  return {
    umgebung,
    mandant: row.mandant,
    mandantName: row.mandantName ?? "",
    dienst: row.dienst,
    entzogen: row.entzogenAm !== null,
    wirtschaftsjahrBeginn,
    monate,
  };
}
export type DatevMonate = NonNullable<Awaited<ReturnType<typeof datevMonate>>>;

/** Quellen der Buchungen zum Lohn in einem Kalendermonat; ihr Text nennt die Person, für die ohne den Bereich „Lohn“ nichts steht */
async function lohnquellen(jahr: number, zeitraum: string): Promise<Set<string>> {
  if (sichtDerAnfrage()("lohn")) return new Set();
  const { journalEntries: j } = schema;
  const { from, to } = await ledgerRangeDerFirma(jahr, zeitraum);
  const zeilen = await db
    .select({ quelle: j.sourceId })
    .from(j)
    .where(and(gte(j.date, from), lt(j.date, to), ne(j.description, buchungstextSql(j.description))));
  return new Set(zeilen.map((z) => z.quelle));
}

export const laufspalten = {
  ...{ id: u.id, art: u.art, status: u.status, buchungen: u.buchungen, saetze: u.saetze, belege: u.belege, belegeOffen: u.belegeOffen },
  ...{ code: u.code, meldung: u.meldung, hilfe: u.hilfe, erstelltAm: u.erstelltAm, fertigAm: u.fertigAm, naechsterLauf: u.naechsterLauf },
  ...{ dateiname: u.dateiname, nachsehenBis: u.nachsehenBis, entschiedenVon: u.entschiedenVon, entschiedenAm: u.entschiedenAm },
  person: zugangName(u.erstelltVon),
};
type Laufzeile = Pick<typeof u.$inferSelect, "nachsehenBis" | "entschiedenVon" | "entschiedenAm">;

/** Was die Seite über eine Übertragung wissen muss: wer entschieden hat und ob sich die Frage an DATEV noch lohnt */
export const laufAngaben = <T extends Laufzeile>(
  { nachsehenBis, entschiedenVon, entschiedenAm, ...z }: T,
  wer: Awaited<ReturnType<typeof bestaetigungen>>,
) => ({
  ...z,
  fragbar: nachsehenBis !== null,
  entschieden: wer(entschiedenVon, entschiedenAm),
});

/** Protokoll eines Monats: jede Übertragung und jeder Beleg mit seinem Stand */
export async function datevMonat(wahl: Monatswahl, leser: string) {
  const row = await verbindung(wahl.umgebung);
  if (!row?.mandant) return null;
  const ziel = { umgebung: wahl.umgebung, mandant: row.mandant, dienst: row.dienst };
  const monat = await monatVon(wahl);
  const [dateien, laeufe, buchungen, schon, lohn, bestaetigt] = await Promise.all([
    dateienMitStand(ziel, wahl.jahr, wahl.zeitraum),
    db
      .select(laufspalten)
      .from(u)
      .leftJoin(schema.user, eq(schema.user.id, u.erstelltVon))
      .where(and(diese(ziel), eq(u.monat, monat)))
      .orderBy(desc(u.erstelltAm)),
    row.dienst === "buchungen" ? buchungenIm(wahl.jahr, wahl.zeitraum) : [],
    vergaben(ziel),
    lohnquellen(wahl.jahr, wahl.zeitraum),
    bestaetigungen(leser),
  ]);
  const vermerk = row.entzogenAm || laeufe.some((l) => l.fertigAm === null) ? null : await vermerkbar(wahl);
  const ohne = new Set(ohneVerweis(buchungen, schon, dateien));
  return {
    uebertragungen: laeufe.map((l) => laufAngaben(l, bestaetigt)),
    /** Der gesendete Stapel nennt Personen aus dem Lohn, die diese Person nicht sehen darf */
    stapelGesperrt: lohn.size > 0,
    /** Was „Schon anders übergeben“ vermerken würde; null, solange das nicht geht */
    vermerk: vermerk && { am: vermerk.am, buchungen: vermerk.buchungen.length, spaeter: vermerk.spaeter },
    belege: dateien.map((d) => {
      const { beleg, datei, nr, zeile, fertig, vermerk: anders } = d;
      const verknuepft = ohne.has(d) ? bestaetigt(zeile?.bestaetigtVon, zeile?.bestaetigtAm) : null;
      return {
        ...{ id: `${beleg.id}-${nr}`, quelleId: beleg.id, art: beleg.art, datum: beleg.datum, endung: datei.endung, nr, fertig },
        name: lohn.has(beleg.id) ? art[beleg.art] : belegname(beleg),
        ohneVerweis: ohne.has(d) && !verknuepft,
        /** Von einem Menschen mit der Buchung verknüpft */
        verknuepft,
        /** Laut einem Menschen auf anderem Weg übergeben */
        bestaetigt: bestaetigt(anders?.von, anders?.am),
        status: zeile?.status ?? (anders ? ("erledigt" as const) : fertig ? ("gesendet" as const) : null),
        ...{ fehler: zeile?.fehler ?? null, code: zeile?.code ?? null, hilfe: zeile?.hilfe ?? null, am: zeile?.gesendetAm ?? null },
      };
    }),
  };
}
export type DatevMonat = NonNullable<Awaited<ReturnType<typeof datevMonat>>>;

export class StapelGesperrt extends DatevError {}

/** Der Stapel, wie er an DATEV ging, mit allen Buchungstexten; im Export als Datei fehlen die Namen dann */
export async function gesendeterStapel(id: string): Promise<{ bytes: Uint8Array; filename: string }> {
  const [zeile] = await db.select().from(u).where(eq(u.id, id));
  if (!zeile?.sha256 || !zeile.dateiname) throw new DatevError("Zu dieser Übertragung gibt es keinen Stapel.");
  if ((await lohnquellen(zeile.jahr, zeitraumVon(zeile))).size > 0)
    throw new StapelGesperrt("Der gesendete Stapel nennt Namen aus dem Lohn. Dafür brauchst du das Recht für den Bereich Lohn.");
  return { bytes: new Uint8Array(await loadFile(zeile.sha256)), filename: zeile.dateiname };
}

/** In welchen Umgebungen es einen Mandanten gibt; ohne einen erscheint der Bereich nur in den Einstellungen */
export async function datevUmgebungen(): Promise<DatevUmgebung[]> {
  const v = datevVerbindungen;
  const zeilen = await db.select({ id: v.id, mandant: v.mandant }).from(v);
  return (["produktion", "sandbox"] as const).filter((id) => zeilen.some((z) => z.id === id && z.mandant));
}
