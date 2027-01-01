import type postgres from "postgres";

/* Firma und Dateien für die Tests der Übertragung an DATEV */

export const ACTOR = "inhaber";
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 0xff, 0xd9];
/** Kein lesbares Bild: lässt sich nicht in ein PDF umwandeln */
export const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0, 0, 0, 0]);
export const jpeg = (nr: number) => new Uint8Array([...JPEG, nr]);

export async function legeFirmaAn(sql: postgres.Sql): Promise<void> {
  await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, datev_berater_nr, datev_mandant_nr)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03', '29098', '55003')`;
  await sql`insert into "user" (id, name, email, role) values (${ACTOR}, 'Max Mustermann', 'max@example.com', 'inhaber') on conflict do nothing`;
}
