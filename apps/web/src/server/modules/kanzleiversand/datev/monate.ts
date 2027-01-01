import { kalenderjahr, MONTHS } from "@haben/core";
import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { datevUebertragungen, type DatevUmgebung, datevVerbindungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import { loadFile } from "../../../storage.ts";
import { zugangName } from "../../../zugang-name.ts";
import { belegbildQuellen } from "../../auswertungen/index.ts";
import { ledgerRangeDerFirma } from "../../buchhaltung/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { belegname, dateienMitStand, type Monatsdatei } from "./belege.ts";
import { DatevError, verbindung } from "./konto.ts";
import { uebergebene, type Ziel } from "./stapelbuchungen.ts";
import { buchungenIm, type Monatsbuchung, type Monatswahl } from "./uebertragung.ts";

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
  /** Die letzte Übertragung hat DATEV abgelehnt */
  | "fehler"
  /** Belege fehlen, die DATEV nicht annimmt, oder nicht jede Buchung kam an */
  | "unvollstaendig"
  /** DATEV gab keine klare Antwort; ein Mensch muss nachsehen */
  | "ungewiss"
  | "vollstaendig";

export interface Monatszahlen {
  buchungen: number;
  buchungenOffen: number;
  belege: number;
  belegeOffen: number;
  /** Davon solche, die DATEV nicht annimmt */
  belegeFehler: number;
}

type Letzte = Pick<typeof u.$inferSelect, "status" | "fertigAm">;

/** Grün steht ein Monat nur, wenn DATEV jede Buchung und jeden Beleg bestätigt hat. `laeufe`: die jüngste Übertragung zuerst */
export function monatsstand({ buchungen, buchungenOffen, belege, belegeOffen, belegeFehler }: Monatszahlen, laeufe: readonly Letzte[]): Monatsstand {
  if (laeufe.some((l) => l.fertigAm === null)) return "laeuft";
  if (laeufe.some((l) => l.status === "ungewiss")) return "ungewiss";
  if (buchungen === 0 && belege === 0) return "leer";
  const offen = buchungenOffen > 0 || belegeOffen > 0;
  if (laeufe[0]?.status === "fehler" && offen) return "fehler";
  // Was die Kanzlei klären muss, verdeckt auch ein später einzeln gesendeter Beleg nicht
  if (laeufe.some((l) => l.status === "teilweise")) return "unvollstaendig";
  if (!offen) return "vollstaendig";
  const nochNichts = buchungenOffen === buchungen && belegeOffen === belege;
  if (nochNichts && belegeFehler === 0) return "offen";
  return buchungenOffen === 0 && belegeFehler === belegeOffen ? "unvollstaendig" : "neu";
}

const zahlen = (buchungen: readonly Monatsbuchung[], schon: ReadonlyMap<string, unknown>, dateien: readonly Monatsdatei[]): Monatszahlen => ({
  ...{ buchungen: buchungen.length, buchungenOffen: buchungen.filter((e) => !schon.has(e.id)).length, belege: dateien.length },
  belegeOffen: dateien.filter((d) => !d.fertig).length,
  belegeFehler: dateien.filter((d) => !d.fertig && (d.zeile?.status === "geht_nicht" || d.zeile?.status === "fehler")).length,
});

const diese = ({ umgebung, mandant }: Ziel) => and(eq(u.umgebung, umgebung), eq(u.mandant, mandant));

/** Alle Monate eines Wirtschaftsjahres in ihrer Reihenfolge */
export async function datevMonate(umgebung: DatevUmgebung, jahr: number) {
  const row = await verbindung(umgebung);
  if (!row?.mandant) return null;
  const ziel = { umgebung, mandant: row.mandant, dienst: row.dienst };
  const { from } = await ledgerRangeDerFirma(jahr);
  const [{ wirtschaftsjahrBeginn }, buchungen, schon, dateien, laeufe] = await Promise.all([
    loadCompany(),
    row.dienst === "buchungen" ? buchungenIm(jahr) : [],
    uebergebene(ziel),
    dateienMitStand(ziel, jahr),
    db
      .select({ id: u.id, monat: u.monat, status: u.status, fertigAm: u.fertigAm })
      .from(u)
      .where(and(diese(ziel), eq(u.jahr, jahr)))
      .orderBy(desc(u.erstelltAm)),
  ]);
  const offeneLaeufe = new Set<string | null>(laeufe.filter((l) => l.fertigAm === null || l.status === "ungewiss").map((l) => l.id));
  const monate = Array.from({ length: 12 }, (_, i) => {
    const nr = ((Number(from.slice(5, 7)) - 1 + i) % 12) + 1;
    const imJahr = kalenderjahr(from) + (nr < Number(from.slice(5, 7)) ? 1 : 0);
    const monat = `${imJahr}-${String(nr).padStart(2, "0")}`;
    const eigene = buchungen.filter((e) => e.date.startsWith(monat));
    // Mit Stapel gehört ein Beleg zu den Monaten seiner Buchungen, sonst zu seinem Datum
    const quellen = new Set(belegbildQuellen(eigene).map((q) => q.id));
    const ihre = dateien.filter((d) => (row.dienst === "buchungen" ? quellen.has(d.beleg.id) : d.beleg.datum.startsWith(monat)));
    const werte = zahlen(eigene, schon, ihre);
    const stand = monatsstand(
      werte,
      laeufe.filter((l) => l.monat === monat),
    );
    // Vergeben, aber von DATEV noch nicht bestätigt
    const unterwegs = eigene.filter((e) => offeneLaeufe.has(schon.get(e.id) ?? null)).length;
    return { monat, zeitraum: `m${nr}`, titel: `${MONTHS[nr - 1]} ${imJahr}`, ...werte, unterwegs, stand };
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

/** Protokoll eines Monats: jede Übertragung und jeder Beleg mit seinem Stand */
export async function datevMonat(wahl: Monatswahl) {
  const row = await verbindung(wahl.umgebung);
  if (!row?.mandant) return null;
  const ziel = { umgebung: wahl.umgebung, mandant: row.mandant, dienst: row.dienst };
  const monat = (await ledgerRangeDerFirma(wahl.jahr, wahl.zeitraum)).from.slice(0, 7);
  const [dateien, laeufe] = await Promise.all([
    dateienMitStand(ziel, wahl.jahr, wahl.zeitraum),
    db
      .select({
        ...{ id: u.id, art: u.art, status: u.status, buchungen: u.buchungen, saetze: u.saetze, belege: u.belege, belegeOffen: u.belegeOffen },
        ...{ code: u.code, meldung: u.meldung, hilfe: u.hilfe, erstelltAm: u.erstelltAm, fertigAm: u.fertigAm, naechsterLauf: u.naechsterLauf },
        ...{ dateiname: u.dateiname, person: zugangName(u.erstelltVon), auftrag: u.auftrag },
      })
      .from(u)
      .leftJoin(schema.user, eq(schema.user.id, u.erstelltVon))
      .where(and(diese(ziel), eq(u.monat, monat)))
      .orderBy(desc(u.erstelltAm)),
  ]);
  return {
    uebertragungen: laeufe.map(({ auftrag, ...l }) => ({ ...l, auftrag: auftrag?.split("/").at(-1) ?? null })),
    belege: dateien.map(({ beleg, datei, nr, zeile, fertig }) => ({
      ...{ id: `${beleg.id}-${nr}`, quelleId: beleg.id, art: beleg.art, name: belegname(beleg), datum: beleg.datum, endung: datei.endung, nr, fertig },
      status: zeile?.status ?? (fertig ? ("gesendet" as const) : null),
      ...{ fehler: zeile?.fehler ?? null, code: zeile?.code ?? null, hilfe: zeile?.hilfe ?? null, am: zeile?.gesendetAm ?? null },
    })),
  };
}
export type DatevMonat = NonNullable<Awaited<ReturnType<typeof datevMonat>>>;

/** Der Stapel, wie er an DATEV ging */
export async function gesendeterStapel(id: string): Promise<{ bytes: Uint8Array; filename: string }> {
  const [zeile] = await db.select({ sha256: u.sha256, dateiname: u.dateiname }).from(u).where(eq(u.id, id));
  if (!zeile?.sha256 || !zeile.dateiname) throw new DatevError("Zu dieser Übertragung gibt es keinen Stapel.");
  return { bytes: new Uint8Array(await loadFile(zeile.sha256)), filename: zeile.dateiname };
}

/** In welchen Umgebungen es einen Mandanten gibt; ohne einen erscheint der Bereich nur in den Einstellungen */
export async function datevUmgebungen(): Promise<DatevUmgebung[]> {
  const v = datevVerbindungen;
  const zeilen = await db.select({ id: v.id, mandant: v.mandant }).from(v);
  return (["produktion", "sandbox"] as const).filter((id) => zeilen.some((z) => z.id === id && z.mandant));
}

export interface DatevStoerung {
  id: string;
  titel: string;
  text: string;
}

const AUSGANG: Partial<Record<Uebertragungsstand, string>> = {
  fehler: "ging nicht an DATEV",
  teilweise: "ist nur zum Teil bei DATEV",
  ungewiss: "ist vielleicht nicht bei DATEV",
};

/** Für die Benachrichtigungen, nur aus der Produktion: Anmeldung abgelaufen, Monat abgelehnt oder ungeklärt */
export async function datevStoerungen(): Promise<DatevStoerung[]> {
  const row = await verbindung("produktion");
  if (!row?.mandant) return [];
  const laeufe = await db
    .select({ id: u.id, monat: u.monat, status: u.status, meldung: u.meldung })
    .from(u)
    .where(diese({ umgebung: "produktion", mandant: row.mandant }))
    .orderBy(u.monat, asc(u.erstelltAm));
  const juengste = new Map(laeufe.map((l) => [l.monat, l.id]));
  const titel = (monat: string) => `${MONTHS[Number(monat.slice(5)) - 1]} ${kalenderjahr(`${monat}-01`)}`;
  return [
    ...(row.entzogenAm
      ? [
          {
            id: `anmeldung:${row.entzogenAm.toISOString()}`,
            titel: "Anmeldung bei DATEV abgelaufen",
            text: "Verbinde OpenBuch neu, dann gehen wartende Monate von selbst weiter.",
          },
        ]
      : []),
    ...laeufe.flatMap(({ id, monat, status, meldung }) => {
      // Nach einer Ablehnung zählt der nächste Versuch
      const ausgang = status === "fehler" && juengste.get(monat) !== id ? undefined : AUSGANG[status];
      return ausgang ? [{ id, titel: `${titel(monat)} ${ausgang}`, text: meldung ?? "Sieh unter Exporte › DATEV nach." }] : [];
    }),
  ];
}
