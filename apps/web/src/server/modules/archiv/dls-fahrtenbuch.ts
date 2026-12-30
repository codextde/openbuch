import {
  DLS_ANSCHAFFUNG,
  DLS_FAHRTENBUCH_AB,
  DLS_FAHRTENBUCH_VERSION,
  type DlsDatei,
  dlsFahrtenbuch,
  type DlsFahrzeug,
  dlsFelder,
  kalenderjahrZeitraum,
  SteuernummerError,
  toElsterSteuernummer,
} from "@haben/core";
import { beschreibungXml, DTD_DATEI, type SpaltenTyp } from "@speicherstadt/gobd-kern/beschreibung";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { fahrzeugangaben } from "../../db/openbuch/fahrzeugangaben.ts";
import { lohnsteuerFirma } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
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
  fahrerId: z.uuid("Wähle, wer den Wagen fährt."),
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

/** Gespeicherte Angaben des Fahrzeugs, sonst was Anlage oder Leasingvertrag hergeben, und die Mitarbeiter zur Auswahl */
export async function dlsAngaben(vehicleId: string) {
  const [[angaben], mitarbeiter, neu] = await Promise.all([
    db.select().from(fahrzeugangaben).where(eq(fahrzeugangaben.id, vehicleId)),
    db
      .select({ id: employees.id, vorname: employees.vorname, nachname: employees.nachname, personalnummer: employees.personalnummer })
      .from(employees)
      .orderBy(asc(employees.nachname), asc(employees.vorname)),
    vorschlag(vehicleId),
  ]);
  return { angaben: angaben ?? null, vorschlag: neu, mitarbeiter };
}

export async function speichereDlsAngaben(actor: string, input: DlsAngaben): Promise<void> {
  const { vehicleId, ...werte } = dlsAngabenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [fahrzeug] = await tx.select({ assignment: vehicles.assignment }).from(vehicles).where(eq(vehicles.id, vehicleId));
    if (fahrzeug?.assignment !== "betrieblich") throw new ArchiveError("Die Angaben gibt es nur beim betrieblichen Fahrzeug.");
    await tx
      .insert(fahrzeugangaben)
      .values({ id: vehicleId, ...werte })
      .onConflictDoUpdate({ target: fahrzeugangaben.id, set: { ...werte, updatedAt: new Date() } });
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

/** Alle Zeilen, deren Fahrt im Jahr beginnt oder endet, auch stornierte (Fragen und Antworten, Nr. 9 und 11) */
async function fahrzeugeDesJahres(jahr: number): Promise<DlsFahrzeug[]> {
  const rows = await db
    .select({ vehicle: vehicles, angaben: fahrzeugangaben, fahrer: employees })
    .from(fahrzeugangaben)
    .innerJoin(vehicles, eq(vehicles.id, fahrzeugangaben.id))
    .innerJoin(employees, eq(employees.id, fahrzeugangaben.fahrerId))
    .orderBy(asc(vehicles.licensePlate), asc(vehicles.id));
  if (rows.length === 0) return [];
  const { von, bis } = kalenderjahrZeitraum(jahr);
  const fahrten = await db
    .select()
    .from(trips)
    .where(
      and(
        inArray(
          trips.vehicleId,
          rows.map((r) => r.vehicle.id),
        ),
        lte(trips.startDate, bis),
        gte(trips.endDate, von),
      ),
    )
    .orderBy(asc(trips.startKm), asc(trips.createdAt), asc(trips.id));
  return rows.flatMap(({ vehicle, angaben, fahrer }) => {
    const eigene = fahrten.filter((t) => t.vehicleId === vehicle.id);
    if (eigene.length === 0) return [];
    const { fin, fahrzeugart, kraftstoffcode, erstzulassung, besitzAb, anschaffung, listenpreis, akku, reichweite, co2 } = angaben;
    const { vorname, nachname, steuerId, geburtsdatum, strasse, plz, ort, eintritt } = fahrer;
    return {
      fahrer: { personalnummer: String(fahrer.personalnummer), vorname, nachname, steuerId, geburtsdatum, strasse, plz, ort, eintritt },
      kennzeichen: vehicle.licensePlate,
      modell: vehicle.name,
      ...{ fin, fahrzeugart, kraftstoffcode, erstzulassung, besitzAb, anschaffung, listenpreis, akku, reichweite, co2 },
      fahrten: eigene.map((t) => ({ ...t, erfasst: erfasst(t.createdAt), storniert: t.reversesId })),
    };
  });
}

const spaltenTyp = (datei: DlsDatei) =>
  dlsFelder(datei).map(({ name, typ }): { name: string; typ: SpaltenTyp } => ({
    name,
    typ: typ === "t" || typ === "z" ? { art: "text" } : typ === "d" ? { art: "datum" } : { art: "zahl", nachkommastellen: Number(typ) },
  }));

/** ZIP mit einem Unterverzeichnis je Jahr (Nr. 10): sieben Dateien, index.xml und die DTD des Beschreibungsstandards */
export async function dlsFahrtenbuchZip(jahr: number, now: Date): Promise<{ strom: AsyncGenerator<Uint8Array>; filename: string }> {
  if (jahr < DLS_FAHRTENBUCH_AB) throw new ArchiveError(`Die Schnittstelle gilt für Fahrten ab ${DLS_FAHRTENBUCH_AB}.`);
  const [firma, lohn, fahrzeuge] = await Promise.all([loadCompany(), lohnsteuerFirma(), fahrzeugeDesJahres(jahr)]);
  if (fahrzeuge.length === 0) throw new ArchiveError(`Für ${jahr} gibt es keine Fahrten mit einem Firmenwagen, bei dem ein Fahrer eingetragen ist.`);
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
  return { strom: zipArchive(eintraege(), now, { pruefsummen: false }), filename: `DLS-Fahrtenbuch-${jahr}.zip` };
}
