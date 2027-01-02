import type postgres from "postgres";

/* Für die Tests von Pleo und Pliant: feste Tage, eine Firma und die Verbindung mit ihren Abrufen */

/** Mittags: Dann ist der Tag in UTC und nach deutscher Zeit derselbe */
export const HEUTE = new Date(new Date().setUTCHours(12, 0, 0, 0));
export const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString();
export const tagVor = (tage: number) => vor(tage).slice(0, 10);

export const firmaAnlegen = (sql: postgres.Sql) =>
  sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
            'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;

export const ACTOR = "test-user";

/** Abrufe einer Verbindung, jeder eine Minute nach dem vorigen wie im Betrieb */
export function kartenVerbindung(psp: typeof import("./index.ts"), provider: "pleo" | "pliant") {
  // let: Zeit des nächsten Abrufs
  let jetzt = HEUTE.getTime();
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.provider === provider)!;
  return {
    verbindung,
    karte: async () => (await verbindung()).karte!,
    /** Abgeschlossen nach dem letzten Abruf */
    eben: () => new Date(jetzt + 1_000).toISOString(),
    async abrufen(tage = 0) {
      jetzt += 60_000 + tage * 86_400_000;
      return psp.abrufen(ACTOR, (await verbindung()).id, new Date(jetzt));
    },
  };
}
