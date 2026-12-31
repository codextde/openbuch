import {
  AKTE_ARTEN,
  type AkteArt,
  type AkteAngaben,
  akteDateiname,
  type Aufbewahrungsfrist,
  type Betriebspruefung,
  kalenderjahrZeitraum,
  laengsteAufbewahrung,
  monatsgrenzen,
} from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { personalakte } from "../../db/openbuch/personalakte.ts";
import { firmenPfad } from "../../firmen/kontext.ts";
import { type Lohnbetrieb, loadLohnbetrieb, meldebescheinigungen } from "../lohn/index.ts";

/*
 * Die Dokumente der Personalakte: hochgeladene aus `openbuch_personalakte` und die, die OpenBuch selbst erzeugt. Erzeugte
 * hängen an festgeschriebenen Daten und lassen sich nicht löschen.
 */

export interface AkteDokument {
  /** Eindeutig in der Liste; bei erzeugten Dokumenten Art und Schlüssel, etwa `lohnkonto:<Person>:2026` */
  schluessel: string;
  /** Id eines hochgeladenen Dokuments; null bei erzeugten */
  id: string | null;
  employeeId: string;
  name: string;
  art: AkteArt;
  bezeichnung: string;
  zeit: string;
  /** Name beim Herunterladen */
  dateiname: string;
  adresse: string;
  mimeType: string;
  size: number | null;
  /** Vermerk zum Stand, etwa „storniert“ */
  stand: string;
  frist: Aufbewahrungsfrist;
  papierkorbAt: Date | null;
  papierkorbGrund: string;
  /** Art und Zeit, unter denen es vorher lag */
  fruehereAngaben: AkteAngaben[];
  hochgeladenAt: Date | null;
  abwesenheitId: string | null;
}

export const ENDUNGEN: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};

type Person = Pick<typeof schema.employees.$inferSelect, "id" | "personalnummer" | "vorname" | "nachname" | "austritt">;
type Kopf = Pick<AkteDokument, "schluessel" | "art" | "zeit" | "adresse"> & Partial<AkteDokument>;

export const pruefungVon = (b: Pick<Lohnbetrieb, "pruefungAm" | "pruefungBis">): Betriebspruefung | null =>
  b.pruefungAm && b.pruefungBis ? { am: b.pruefungAm, geprueftBis: b.pruefungBis } : null;

function dokument(p: Person, d: Kopf, pruefung: Betriebspruefung | null): AkteDokument {
  const mimeType = d.mimeType ?? "application/pdf";
  return {
    id: null,
    employeeId: p.id,
    name: `${p.vorname} ${p.nachname}`,
    bezeichnung: "",
    dateiname: akteDateiname({ ...p, art: d.art, zeit: d.zeit, endung: ENDUNGEN[mimeType] ?? "bin" }),
    mimeType,
    size: null,
    stand: "",
    frist: laengsteAufbewahrung({ art: d.art, zeit: d.zeit, fruehere: d.fruehereAngaben ?? [], austritt: p.austritt }, pruefung),
    papierkorbAt: null,
    papierkorbGrund: "",
    fruehereAngaben: [],
    hochgeladenAt: null,
    abwesenheitId: null,
    ...d,
    adresse: firmenPfad() + d.adresse,
  };
}

const jahrMonat = (jahr: number, monat: number) => monatsgrenzen(jahr, monat).erster.slice(0, 7);

/** Was OpenBuch zu den Personen erzeugt hat */
async function erzeugte(q: Db | Tx, ids: readonly string[]): Promise<Map<string, Kopf[]>> {
  const p = schema.payslips;
  const abrechnungen = await q
    .select({ id: p.id, employeeId: p.employeeId, year: p.year, month: p.month, storno: schema.payslipCancellations.id })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(inArray(p.employeeId, [...ids]), isNotNull(p.lockedAt)))
    .orderBy(asc(p.year), asc(p.month), asc(p.createdAt));
  const l = schema.lstbSubmissions;
  const bescheinigungen = await q
    .selectDistinct({ employeeId: l.employeeId, year: l.year })
    .from(l)
    .where(and(inArray(l.employeeId, [...ids]), eq(l.ok, true), inArray(l.kind, ["send", "portal"])));
  const f = schema.svPortalFilings;
  const bescheinigteMeldungen = await meldebescheinigungen(ids, q);
  const protokolle = await q
    .select({ id: f.id, employeeId: f.employeeId, titel: f.titel, datum: f.datum, mimeType: f.protokollMimeType, size: f.protokollGroesse })
    .from(f)
    .where(and(inArray(f.employeeId, [...ids]), isNotNull(f.protokollSha256)));
  return new Map(
    ids.map((id) => {
      const eigene = abrechnungen.filter((a) => a.employeeId === id);
      const jahre = [...new Set(eigene.map((a) => a.year))];
      return [
        id,
        [
          ...eigene.map(
            (a): Kopf => ({
              schluessel: `entgeltabrechnung:${a.id}`,
              art: "entgeltabrechnung",
              zeit: jahrMonat(a.year, a.month),
              adresse: `/api/lohn/abrechnung/${a.id}`,
              stand: a.storno ? "storniert" : "",
            }),
          ),
          ...jahre.map(
            (jahr): Kopf => ({ schluessel: `lohnkonto:${id}:${jahr}`, art: "lohnkonto", zeit: String(jahr), adresse: `/api/lohn/lohnkonto/${id}/${jahr}/pdf` }),
          ),
          ...bescheinigungen
            .filter((b) => b.employeeId === id)
            .map((b): Kopf => ({ schluessel: `lstb:${id}:${b.year}`, art: "lstb", zeit: String(b.year), adresse: `/api/lohn/bescheinigung/${id}/${b.year}` })),
          ...bescheinigteMeldungen
            .filter((m) => m.employeeId === id)
            .map(
              (m): Kopf => ({
                schluessel: `meldebescheinigung:${m.id}`,
                art: "meldebescheinigung",
                bezeichnung: m.titel,
                zeit: m.datum,
                adresse: `/api/lohn/meldebescheinigung/${m.id}`,
                stand: m.ersetzt ? "ersetzt" : "",
              }),
            ),
          ...protokolle
            .filter((m) => m.employeeId === id)
            .map(
              (m): Kopf => ({
                schluessel: `svprotokoll:${m.id}`,
                art: "svprotokoll",
                bezeichnung: m.titel,
                zeit: m.datum,
                adresse: `/api/sv-protokoll/${m.id}`,
                mimeType: m.mimeType ?? "application/pdf",
                size: m.size,
              }),
            ),
        ],
      ];
    }),
  );
}

/** Alle Dokumente der Personen, das neueste zuerst; Dokumente im Papierkorb nur mit `papierkorb` */
export async function ladeDokumente(q: Db | Tx = db, employeeId?: string): Promise<AkteDokument[]> {
  const e = schema.employees;
  const personen = await q
    .select({ id: e.id, personalnummer: e.personalnummer, vorname: e.vorname, nachname: e.nachname, austritt: e.austritt })
    .from(e)
    .where(employeeId ? eq(e.id, employeeId) : undefined)
    .orderBy(asc(e.nachname), asc(e.vorname));
  if (personen.length === 0) return [];
  const ids = personen.map((p) => p.id);
  const pruefung = pruefungVon(await loadLohnbetrieb(q));
  const hochgeladen = await q.select().from(personalakte).where(inArray(personalakte.employeeId, ids));
  const eigene = await erzeugte(q, ids);
  return personen
    .flatMap((p) => [
      ...hochgeladen
        .filter((h) => h.employeeId === p.id)
        .map(({ sha256: _, filename: __, createdAt, ...h }) =>
          dokument(p, { ...h, schluessel: h.id, adresse: `/api/personalakte/${h.id}`, hochgeladenAt: createdAt }, pruefung),
        ),
      ...eigene.get(p.id)!.map((d) => dokument(p, d, pruefung)),
    ])
    .sort((a, b) => b.zeit.localeCompare(a.zeit) || a.name.localeCompare(b.name) || a.art.localeCompare(b.art));
}

/** Unterlagen zu einer Abwesenheit, etwa die Antwort der Krankenkasse */
export const dokumenteZurAbwesenheit = (abwesenheitId: string) =>
  db
    .select({ id: personalakte.id, art: personalakte.art, zeit: personalakte.zeit, filename: personalakte.filename })
    .from(personalakte)
    .where(and(eq(personalakte.abwesenheitId, abwesenheitId), isNull(personalakte.papierkorbAt)))
    .orderBy(asc(personalakte.createdAt));

export interface AkteFilter {
  person?: string | undefined;
  art?: string | undefined;
  /** JJJJ oder JJJJ-MM */
  zeit?: string | undefined;
  suche?: string | undefined;
  papierkorb?: boolean | undefined;
}

const klein = (text: string) => text.toLocaleLowerCase("de");

/** `art` ist eine Dokumentart oder eine Kategorie */
export function gefiltert(dokumente: readonly AkteDokument[], f: AkteFilter): AkteDokument[] {
  const woerter = klein(f.suche ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return dokumente
    .filter((d) => (d.papierkorbAt !== null) === (f.papierkorb ?? false))
    .filter((d) => !f.person || d.employeeId === f.person)
    .filter((d) => !f.art || d.art === f.art || AKTE_ARTEN[d.art].kategorie === f.art)
    .filter((d) => !f.zeit || d.zeit.startsWith(f.zeit))
    .filter((d) => {
      const text = klein([d.name, AKTE_ARTEN[d.art].label, d.bezeichnung, d.dateiname].join(" "));
      return woerter.every((w) => text.includes(w));
    });
}

/** Frist abgelaufen: Hochgeladenes, das sich jetzt löschen lässt */
export const abgelaufen = (d: Pick<AkteDokument, "id" | "frist">, heute: string): boolean => d.id !== null && d.frist.bis !== null && d.frist.bis < heute;

/** Erster Tag des Jahres, zu dem das Dokument gehört, für Prüfungen des Datums */
export const zeitAlsTag = (zeit: string): string => (zeit.length === 4 ? kalenderjahrZeitraum(Number(zeit)).von : zeit.length === 7 ? `${zeit}-01` : zeit);
