import { beforeAll, beforeEach } from "vitest";
import { leeren } from "../../test-db.ts";
import { actor, type Umgebung, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import type { DocumentInput } from "../belege/beleg-schema.ts";
import type { ReiseEingabe } from "./index.ts";

/* Umgebung der Tests zu Reisekosten: Firma, eine beschäftigte Person, Reisen und Belege. Alle Daten sind erfunden */

export const HEUTE = "2026-12-01";

export type Reiseumgebung = Umgebung & { r: typeof import("./index.ts"); employeeId: string };

export function reiseumgebung(): Reiseumgebung {
  const u = umgebung() as Reiseumgebung;
  beforeAll(async () => {
    u.r = await import("./index.ts");
  });
  beforeEach(async () => {
    await leeren(u.sql)`truncate openbuch_reise_auslagen, openbuch_reise_ueberweisungen, openbuch_posten_bewegungen, openbuch_posten, openbuch_reise_stornos,
      openbuch_reise_belege, openbuch_reisen, openbuch_ueberweisungen, pauschalen, trips, vehicles, documents, gbr_partners, employees cascade`;
    const [person] = await u.sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, iban)
      values (1, 'Alex', 'Beispiel', '1990-01-01', 'beschaeftigt', 300000, '2026-01-01', 'DE02120300000000202051') returning id`;
    u.employeeId = (person as { id: string }).id;
  });
  return u;
}

/** Zwei Nächte in Berlin: An- und Abreise je 14 €, dazwischen 28 € */
export const berlin = (angaben: Partial<ReiseEingabe> = {}): ReiseEingabe => ({
  id: crypto.randomUUID(),
  reisender: "inhaber",
  name: "Robin Muster",
  ziel: "Berlin",
  anlass: "Messe",
  beginn: "2026-10-05",
  beginnZeit: "08:00",
  ende: "2026-10-07",
  endeZeit: "19:00",
  uebernachtung: true,
  tage: ["2026-10-05", "2026-10-06", "2026-10-07"].map((datum, i) => ({ datum, nacht: i < 2 ? "beleg" : null })),
  fahrten: [{ datum: "2026-10-05", strecke: "Regensburg – Berlin", km: 500_000, fahrzeug: "pkw" }],
  ausgaben: [{ datum: "2026-10-06", art: "nebenkosten", text: "Parkhaus", betrag: 24_00 }],
  ...angaben,
});

/** Hotelrechnung über 214,00 €, gebucht auf Rechnung */
export async function hotelbeleg(u: Reiseumgebung, angaben: Partial<DocumentInput> = {}): Promise<string> {
  const documents = await import("../belege/index.ts");
  u.zaehler += 1;
  const { id } = await documents.uploadDocument(actor, {
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 91, u.zaehler % 256, Math.floor(u.zaehler / 256)]),
    filename: `hotel-${u.zaehler}.jpg`,
  });
  await documents.updateDocument(actor, id, {
    ...{ supplierName: "Hotel Beispiel GmbH", supplierUstId: "", invoiceNumber: `H-${u.zaehler}`, documentDate: "2026-10-07", dueDate: null },
    ...{ payment: "bank", note: "", amounts: [{ taxRate: 700, net: 200_00, tax: 14_00 }] },
    positions: [{ category: "uebernachtung", taxRate: 700, net: 200_00 }],
    ...angaben,
  } as DocumentInput);
  await documents.bookDocument(actor, id);
  return id;
}

/** Salden aller Konten, Soll positiv, ohne ausgeglichene */
export async function salden(u: Umgebung): Promise<Record<string, number>> {
  const rows = await u.sql<{ account: string; saldo: number }[]>`
    select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by account`;
  return Object.fromEntries(rows.map((r) => [r.account, r.saldo]));
}

/** Zeilen der EÜR; die Gegenprobe nach der DATEV-Formel muss dabei aufgehen */
export async function euer(u: Umgebung, jahr = 2026): Promise<Record<string, number>> {
  const { abweichungen, euerAbgleich } = await import("../auswertungen/abgleich.ts");
  const offen = abweichungen((await euerAbgleich(jahr)).zeilen);
  if (offen.length > 0) throw new Error(`Abgleich: ${JSON.stringify(offen)}`);
  return Object.fromEntries((await u.reports.euerForYear(jahr)).ausgaben.filter((z) => z.amount !== 0).map((z) => [z.key, z.amount]));
}
