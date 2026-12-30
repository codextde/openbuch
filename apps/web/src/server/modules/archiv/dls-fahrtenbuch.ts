import {
  DLS_ANSCHAFFUNG,
  DLS_FAHRTENBUCH_AB,
  DLS_FAHRTENBUCH_VERSION,
  type DlsDatei,
  dlsFahrtenbuch,
  type DlsFahrzeug,
  dlsFelder,
  fahrerAm,
  fahrerzeitraumFehler,
  kalenderjahrZeitraum,
  SteuernummerError,
  toElsterSteuernummer,
} from "@haben/core";
import { beschreibungXml, DTD_DATEI, type SpaltenTyp } from "@speicherstadt/gobd-kern/beschreibung";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { fahrzeugangaben, fahrzeugfahrer } from "../../db/openbuch/fahrzeugangaben.ts";
import { lohnsteuerFirma } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { formatDate } from "../../../lib/format.ts";
import { ArchiveError } from "./archive-store.ts";
import { HABEN_VERSION } from "./export-readme.ts";
import { type ArchiveFile, zipArchive } from "./export-zip.ts";
import { GDPDU_DTD } from "./gdpdu-dtd.ts";

/*
 * Fahrtenbuch eines Firmenwagens für die Lohnsteuer-Außenprüfung nach der Digitalen LohnSchnittstelle (packages/core/src/openbuch/
 * dls-fahrtenbuch.ts): Angaben je Fahrzeug und je Jahr ein Datenbestand mit allen Firmenwagen, die ein Mitarbeiter fährt. Name, Anschrift,
 * Geburtstag und Steuer-ID des Fahrers sind Lohndaten; Funktionen und Route verlangen deshalb das Recht „Lohn“.
 */

const { assets, employees, leasedVehicles, trips, vehicles } = schema;

const tag = z.iso.date().nullable();
const zahl = z.number().int().min(0).max(100_000).nullable();
export const dlsAngabenSchema = z.object({
  vehicleId: z.uuid(),
  fahrer: z
    .array(z.object({ fahrerId: z.uuid("Wähl, wer den Wagen fährt."), von: z.iso.date("Trag ein, ab wann."), bis: tag }))
    .min(1, "Trag ein, wer den Wagen fährt.")
    .max(50),
  fin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{5,17}$/, "Trag die Fahrzeug-Identifizierungsnummer ein: bis zu 17 Buchstaben und Ziffern, Feld E im Fahrzeugschein."),
  fahrzeugart: z.string().trim().max(100),
  kraftstoffcode: z
    .string()
    .trim()
    .regex(/^\d{0,4}$/, "Der Kraftstoffcode hat bis zu vier Ziffern (Feld 10 im Fahrzeugschein)."),
  erstzulassung: tag,
  besitzAb: tag,
  anschaffung: z.enum(Object.keys(DLS_ANSCHAFFUNG) as [keyof typeof DLS_ANSCHAFFUNG]),
  listenpreis: z.number().int().positive().max(1_000_000_000).nullable(),
  akku: z.string().trim().max(30),
  reichweite: zahl,
  co2: zahl,
});
export type DlsAngaben = z.infer<typeof dlsAngabenSchema>;

/** Kauf oder Leasing mit Datum und Listenpreis, wenn das Fahrzeug mit einer Anlage oder einem Leasingfahrzeug verknüpft ist */
async function vorschlag(vehicleId: string): Promise<Pick<DlsAngaben, "anschaffung" | "besitzAb" | "listenpreis"> | null> {
  const [row] = await db
    .select({ gekauft: assets.acquisitionDate, geleast: leasedVehicles.leaseStart, listenpreis: leasedVehicles.listPrice })
    .from(vehicles)
    .leftJoin(assets, eq(assets.id, vehicles.assetId))
    .leftJoin(leasedVehicles, eq(leasedVehicles.id, vehicles.leasedVehicleId))
    .where(eq(vehicles.id, vehicleId));
  if (row?.gekauft) return { anschaffung: "kauf", besitzAb: row.gekauft, listenpreis: null };
  return row?.geleast ? { anschaffung: "leasing", besitzAb: row.geleast, listenpreis: row.listenpreis } : null;
}

const fahrerVon = (q: Db | Tx, vehicleId: string) =>
  q
    .select({ id: fahrzeugfahrer.id, fahrerId: fahrzeugfahrer.fahrerId, von: fahrzeugfahrer.von, bis: fahrzeugfahrer.bis })
    .from(fahrzeugfahrer)
    .where(eq(fahrzeugfahrer.vehicleId, vehicleId))
    .orderBy(asc(fahrzeugfahrer.von));

/** Gespeicherte Angaben des Fahrzeugs, sonst was Anlage oder Leasingvertrag hergeben, und die Mitarbeiter zur Auswahl */
export async function dlsAngaben(vehicleId: string) {
  const [[angaben], fahrer, mitarbeiter, neu] = await Promise.all([
    db.select().from(fahrzeugangaben).where(eq(fahrzeugangaben.id, vehicleId)),
    fahrerVon(db, vehicleId),
    db
      .select({ id: employees.id, vorname: employees.vorname, nachname: employees.nachname, personalnummer: employees.personalnummer })
      .from(employees)
      .orderBy(asc(employees.nachname), asc(employees.vorname)),
    vorschlag(vehicleId),
  ]);
  return { angaben: angaben ?? null, fahrer, vorschlag: neu, mitarbeiter };
}

export async function speichereDlsAngaben(actor: string, input: DlsAngaben): Promise<void> {
  const { vehicleId, fahrer, ...werte } = dlsAngabenSchema.parse(input);
  const fehler = Object.values(fahrerzeitraumFehler(fahrer)).find((text) => text !== null);
  if (fehler) throw new ArchiveError(fehler);
  await withActor(actor, async (tx) => {
    const [fahrzeug] = await tx.select({ assignment: vehicles.assignment }).from(vehicles).where(eq(vehicles.id, vehicleId)).for("update");
    if (fahrzeug?.assignment !== "betrieblich") throw new ArchiveError("Die Angaben gibt es nur beim betrieblichen Fahrzeug.");
    await tx
      .insert(fahrzeugangaben)
      .values({ id: vehicleId, ...werte })
      .onConflictDoUpdate({ target: fahrzeugangaben.id, set: { ...werte, updatedAt: new Date() } });
    // Nur was sich ändert, damit im Protokoll der Wechsel steht und nicht jede Zeile
    const alt = await fahrerVon(tx, vehicleId);
    const gleich = (a: (typeof fahrer)[number], b: (typeof fahrer)[number]) => a.fahrerId === b.fahrerId && a.von === b.von && a.bis === b.bis;
    const weg = alt.filter((a) => !fahrer.some((n) => gleich(a, n)));
    const dazu = fahrer.filter((n) => !alt.some((a) => gleich(a, n)));
    if (weg.length > 0)
      await tx.delete(fahrzeugfahrer).where(
        inArray(
          fahrzeugfahrer.id,
          weg.map((a) => a.id),
        ),
      );
    if (dazu.length > 0) await tx.insert(fahrzeugfahrer).values(dazu.map((n) => ({ vehicleId, ...n })));
  });
}

function elsterNummer(firma: Awaited<ReturnType<typeof loadCompany>>): string {
  try {
    return firma.bundesland ? toElsterSteuernummer(firma.steuernummer, firma.bundesland) : firma.steuernummer;
  } catch (error) {
    if (error instanceof SteuernummerError) return firma.steuernummer;
    throw error;
  }
}

const berlin = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" });
function erfasst(zeitpunkt: Date) {
  const [tag = "", zeit = ""] = berlin.format(zeitpunkt).split(" ");
  return { tag, zeit };
}

/**
 * Alle Zeilen, deren Fahrt im Jahr beginnt oder endet, auch stornierte (Fragen und Antworten, Nr. 9 und 11), je Wagen und Fahrer; der
 * Fahrer ist, wer am ersten Tag der Fahrt eingetragen ist. Fahrten ohne Fahrer an ihrem Tag nennt der Hinweis.
 */
async function fahrzeugeDesJahres(jahr: number): Promise<{ fahrzeuge: DlsFahrzeug[]; hinweise: string[] }> {
  const wagen = await db
    .select({ vehicle: vehicles, angaben: fahrzeugangaben })
    .from(fahrzeugangaben)
    .innerJoin(vehicles, eq(vehicles.id, fahrzeugangaben.id))
    .orderBy(asc(vehicles.licensePlate), asc(vehicles.id));
  const ids = wagen.map((r) => r.vehicle.id);
  const { von, bis } = kalenderjahrZeitraum(jahr);
  const [zeitraeume, fahrten] = await Promise.all([
    db
      .select({ vehicleId: fahrzeugfahrer.vehicleId, fahrerId: fahrzeugfahrer.fahrerId, von: fahrzeugfahrer.von, bis: fahrzeugfahrer.bis, person: employees })
      .from(fahrzeugfahrer)
      .innerJoin(employees, eq(employees.id, fahrzeugfahrer.fahrerId))
      .where(inArray(fahrzeugfahrer.vehicleId, ids))
      .orderBy(asc(fahrzeugfahrer.von)),
    db
      .select()
      .from(trips)
      .where(and(inArray(trips.vehicleId, ids), lte(trips.startDate, bis), gte(trips.endDate, von)))
      .orderBy(asc(trips.startKm), asc(trips.createdAt), asc(trips.id)),
  ]);
  const jeWagen = wagen.map(({ vehicle, angaben }) => {
    const fahrer = zeitraeume.filter((z) => z.vehicleId === vehicle.id);
    const eigene = fahrten.filter((t) => t.vehicleId === vehicle.id).map((t) => ({ fahrt: t, person: fahrerAm(fahrer, t.startDate)?.person ?? null }));
    const personen = [...new Map(eigene.flatMap(({ person }) => (person ? [[person.id, person] as const] : []))).values()];
    const { fin, fahrzeugart, kraftstoffcode, erstzulassung, besitzAb, anschaffung, listenpreis, akku, reichweite, co2 } = angaben;
    const fahrzeuge = personen.map(({ id, personalnummer, vorname, nachname, steuerId, geburtsdatum, strasse, plz, ort, eintritt }) => ({
      fahrer: { personalnummer: String(personalnummer), vorname, nachname, steuerId, geburtsdatum, strasse, plz, ort, eintritt },
      kennzeichen: vehicle.licensePlate,
      modell: vehicle.name,
      ...{ fin, fahrzeugart, kraftstoffcode, erstzulassung, besitzAb, anschaffung, listenpreis, akku, reichweite, co2 },
      fahrten: eigene.filter((e) => e.person?.id === id).map(({ fahrt }) => ({ ...fahrt, erfasst: erfasst(fahrt.createdAt), storniert: fahrt.reversesId })),
    }));
    const storniert = new Set(eigene.map((e) => e.fahrt.reversesId));
    const ohne = eigene.filter(({ fahrt, person }) => !person && fahrt.kind !== "stand" && !fahrt.reversesId && !storniert.has(fahrt.id)).map((e) => e.fahrt);
    const zahl = ohne.length === 1 ? "1 Fahrt steht" : `${ohne.length} Fahrten stehen`;
    const hinweis = `${vehicle.licensePlate}: ${zahl} nicht in der Datei, weil an dem Tag kein Fahrer eingetragen ist, zuerst am`;
    return { fahrzeuge, hinweise: ohne.slice(0, 1).map((t) => `${hinweis} ${formatDate(t.startDate)}.`) };
  });
  return { fahrzeuge: jeWagen.flatMap((w) => w.fahrzeuge), hinweise: jeWagen.flatMap((w) => w.hinweise) };
}

const spaltenTyp = (datei: DlsDatei) =>
  dlsFelder(datei).map(({ name, typ }): { name: string; typ: SpaltenTyp } => ({
    name,
    typ: typ === "t" || typ === "z" ? { art: "text" } : typ === "d" ? { art: "datum" } : { art: "zahl", nachkommastellen: Number(typ) },
  }));

/** ZIP mit einem Unterverzeichnis je Jahr (Nr. 10): sieben Dateien, index.xml und die DTD des Beschreibungsstandards */
export async function dlsFahrtenbuchZip(jahr: number, now: Date): Promise<{ strom: AsyncGenerator<Uint8Array>; filename: string; hinweise: string[] }> {
  if (jahr < DLS_FAHRTENBUCH_AB) throw new ArchiveError(`Die Schnittstelle gilt für Fahrten ab ${DLS_FAHRTENBUCH_AB}.`);
  const [firma, lohn, { fahrzeuge, hinweise }] = await Promise.all([loadCompany(), lohnsteuerFirma(), fahrzeugeDesJahres(jahr)]);
  if (fahrzeuge.length === 0)
    throw new ArchiveError([`Für ${jahr} gibt es keine Fahrten mit einem Firmenwagen, bei dem ein Fahrer eingetragen ist.`, ...hinweise].join(" "));
  const { name, strasse, plz, ort } = firma;
  const dateien = dlsFahrtenbuch({
    jahr,
    software: { hersteller: "Codext GmbH", name: "OpenBuch", version: HABEN_VERSION },
    firma: { name, strasse, plz, ort, steuernummer: elsterNummer(firma), lohnsteuernummer: elsterNummer(lohn) },
    fahrzeuge,
  });
  const index = beschreibungXml({
    lieferant: { name, ort, kommentar: `Digitale LohnSchnittstelle ${DLS_FAHRTENBUCH_VERSION}, Fahrtenbuch ${jahr}, aus OpenBuch ${HABEN_VERSION}` },
    medium: `Fahrtenbuch ${jahr}`,
    tabellen: dateien.map(({ datei }) => ({ path: `${datei}.csv`, name: datei, beschreibung: `${datei} ${jahr}`, spalten: spaltenTyp(datei) })),
    // Die DLS verlangt TT.MM.JJJJ, das Archiv schreibt JJJJ-MM-TT
  }).replaceAll("<Format>YYYY-MM-DD</Format>", "<Format>DD.MM.YYYY</Format>");
  const text = new TextEncoder();
  const inhalt = [...dateien.map(({ datei, csv }) => [`${datei}.csv`, csv] as const), [DTD_DATEI, GDPDU_DTD] as const, ["index.xml", index] as const];
  async function* eintraege(): AsyncGenerator<ArchiveFile> {
    for (const [datei, content] of inhalt) yield { path: `${jahr}/${datei}`, content: text.encode(content), compress: true };
  }
  return { strom: zipArchive(eintraege(), now, { pruefsummen: false }), filename: `DLS-Fahrtenbuch-${jahr}.zip`, hinweise };
}
