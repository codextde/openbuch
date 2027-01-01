import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pliantClient } from "@haben/import";
import { PLIANT_KONTO, type PliantAttrappe, pliantAttrappe, pliantFetch, type PliantTestbuchung } from "@haben/import/pliant-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Pliant gegen Postgres: Zugang, Umsätze mit Guthaben, Rückfrage und Kontowechsel. Die Probe je Buchung prüft packages/import/src/openbuch/pliant.test.ts */

const HEUTE = new Date();
const vor = (tage: number) => new Date(HEUTE.getTime() - tage * 86_400_000).toISOString().slice(0, 10);
const START = vor(20);
const buchung = (nummer: number, art: string, wirkung: number, tage: number, teile: Partial<PliantTestbuchung> = {}): PliantTestbuchung => ({
  ...{ nummer, art, wirkung, tag: vor(tage) },
  ...teile,
});

describe.skipIf(!testDatabaseUrl)("Pliant (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  const pliant: PliantAttrappe = pliantAttrappe({ konten: [{ id: PLIANT_KONTO, name: "Hauptkonto" }] });
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    psp = await import("./index.ts");
    psp.pliantZugriff.client = ({ clientId, clientSecret }) =>
      pliantClient({ zugang: { clientId, clientSecret }, fetch: pliantFetch(pliant), sleep: async () => {} });
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  const zugang = () => ({ clientId: pliant.clientId, clientSecret: pliant.clientSecret });
  const verbinden = (eingabe: Record<string, string> = zugang(), kartenkonto = "") =>
    psp.speichereVerbindung(actor, { provider: "pliant", name: "Pliant", eingabe, config: { kartenkonto }, fetchFrom: START, rhythmus: "taeglich" });
  const verbindung = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.provider === "pliant")!;
  // let: Jeder Abruf hat seine eigene Zeit, wie im Betrieb
  let jetzt = HEUTE.getTime();
  const abrufen = async () => {
    jetzt += 60_000;
    return psp.abrufen(actor, (await verbindung()).id, new Date(jetzt));
  };
  const umsaetze = async () =>
    (await sql`select amount::int as amount, counterparty_name as name, purpose from bank_transactions order by booking_date, amount desc`).map((u) => [
      u.amount,
      u.name,
      u.purpose,
    ]);

  it("nennt am Feld, was dem Zugang fehlt, und legt ihn verschlüsselt ab", async () => {
    await expect(verbinden({ clientId: pliant.clientId, clientSecret: "" })).rejects.toMatchObject({ felder: ["clientSecret"] });
    await expect(verbinden({ clientId: pliant.clientId, clientSecret: "falsch" })).rejects.toMatchObject({
      felder: ["clientId", "clientSecret"],
      message: "Pliant nimmt den Zugang nicht an: Anmeldung abgelehnt: Unauthorized",
    });
    await expect(verbinden(zugang(), "Reisen")).rejects.toMatchObject({ felder: ["kartenkonto"], message: expect.stringContaining("„Hauptkonto“") });
    await verbinden(zugang(), "hauptkonto");
    expect(await verbindung()).toMatchObject({ accountId: PLIANT_KONTO, keyHint: pliant.clientId.slice(-4), karte: null });
    const [{ ciphertext }] = (await sql`select ciphertext from psp_connections`) as unknown as [{ ciphertext: Uint8Array }];
    expect(Buffer.from(ciphertext).toString("utf8")).not.toContain(pliant.clientSecret);
    expect(await sql`select 1 from audit_log where new_value::text like ${`%${pliant.clientSecret}%`}`).toHaveLength(0);
  });

  it("übernimmt Umsätze ohne Rückfrage, wenn das Guthaben jeden belegt, mit dem Stand vor dem ersten Tag als Anfangsbestand", async () => {
    pliant.buchungen = [
      buchung(1, "BILL_PAYMENT/TOPUP", 50_000, 40),
      buchung(2, "TRANSACTION/PURCHASE", -1_190, 10, { haendler: "Büro Lindner", kommentar: "Papier" }),
      buchung(3, "TRANSACTION/PURCHASE", -1_021, 9, {
        haendler: "Hosting Nord",
        gebuehr: { wert: 21, extra: true },
        original: { value: -1_090, currency: "USD" },
      }),
      buchung(4, "TRANSACTION/REFUND", 190, 8, { haendler: "Büro Lindner" }),
    ];
    const ergebnis = await abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 4, complete: true });
    expect(ergebnis.messages.join(" ")).toMatch(/Anfangsbestand.*500,00/);
    expect((await umsaetze()).map(([betrag, name, text]) => [betrag, name, String(text).replaceAll("\u00a0", " ")])).toEqual([
      [-1_190, "Büro Lindner", "Kartenzahlung · Papier"],
      [-21, "Pliant", "Gebühr · Kartenzahlung · 10,90 USD"],
      [-1_000, "Hosting Nord", "Kartenzahlung · 10,90 USD"],
      [190, "Büro Lindner", "Kartenzahlung, erstattet"],
    ]);
    expect((await verbindung()).karte).toMatchObject({ frage: null, guthaben: { betrag: 47_979 }, inOpenBuch: 47_979 });
  });

  it("holt nichts zweimal, auch nicht nach dem Wechsel auf ein Nachfolgekonto und neuem Verbinden", async () => {
    expect(await abrufen()).toMatchObject({ error: null, added: 0 });
    const neu = "3fa85f64-5717-4562-b3fc-0000000000bb";
    pliant.konten = [
      { id: neu, name: "Hauptkonto", supersedes: PLIANT_KONTO },
      { id: PLIANT_KONTO, name: "Hauptkonto", status: "SUPERSEDED", supersededBy: neu },
    ];
    pliant.buchungen = pliant.buchungen.map((b) => ({ ...b, konto: PLIANT_KONTO }));
    pliant.buchungen.push(
      buchung(5, "OTHER", -47_979, 2, { konto: PLIANT_KONTO }),
      buchung(6, "OTHER", 47_979, 2, { konto: neu }),
      buchung(7, "TRANSACTION/PURCHASE", -79, 1, { konto: neu, haendler: "Bahnhof" }),
    );
    expect(await abrufen()).toMatchObject({ error: null, added: 3 });
    expect((await verbindung()).karte).toMatchObject({ guthaben: { betrag: 47_900 }, inOpenBuch: 47_900 });
    await psp.entferneVerbindung(actor, (await verbindung()).id);
    await verbinden();
    expect((await verbindung()).accountId).toBe(PLIANT_KONTO);
    expect(await abrufen()).toMatchObject({ error: null, added: 0 });
    expect(await umsaetze()).toHaveLength(7);
  });

  it("fragt erst, wenn das Guthaben eine Buchung nicht belegt, und übernimmt bis zur Antwort nichts", async () => {
    pliant.buchungen.push(
      buchung(8, "TRANSACTION/PURCHASE", -1_000, 0, { konto: pliant.konten[0]!.id, haendler: "Kiosk" }),
      buchung(9, "TRANSACTION/PURCHASE", -500, 0, { konto: pliant.konten[0]!.id, genannt: -700, haendler: "Tankstelle" }),
    );
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: false });
    const { frage } = (await verbindung()).karte!;
    expect(frage).toMatchObject({ vorschlag: "minus", gegenteil: null, ohneRichtung: 0, anlass: expect.stringMatching(/offen: 1 von \d+/) });
    expect(frage!.zeilen).toContainEqual({ tag: vor(0), name: "Tankstelle", text: "Kartenzahlung", betrag: -700 });
    await psp.bestaetigeRichtung(actor, "pliant", PLIANT_KONTO, "minus");
    expect(await abrufen()).toMatchObject({ error: null, added: 2, complete: true });
    // Einmal beantwortet, fragt OpenBuch danach nicht wieder, und der Unterschied bleibt an der Verbindung sichtbar
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
    expect((await verbindung()).karte).toMatchObject({ frage: null, guthaben: { betrag: 46_400 }, inOpenBuch: 46_200 });
  });

  it("errechnet den Anfangsbestand auch, wenn das Guthaben schon eine Buchung von morgen enthält", async () => {
    const konto = "3fa85f64-5717-4562-b3fc-0000000000cc";
    pliant.konten.push({ id: konto, name: "Reisen" });
    pliant.buchungen.push(
      buchung(20, "BILL_PAYMENT/TOPUP", 1_000, 40, { konto }),
      buchung(21, "TRANSACTION/PURCHASE", -50, 2, { konto }),
      buchung(22, "TRANSACTION/PURCHASE", -100, -1, { konto }),
    );
    await verbinden(zugang(), "Reisen");
    const reisen = async () => (await psp.verbindungenUebersicht()).verbindungen.find((v) => v.accountId === konto)!;
    const ergebnis = await psp.abrufen(actor, (await reisen()).id, new Date(jetzt + 60_000));
    expect(ergebnis).toMatchObject({ error: null, added: 1 });
    expect(ergebnis.messages.join(" ")).toMatch(/Anfangsbestand.*10,00/);
    expect((await reisen()).karte).toMatchObject({ guthaben: { betrag: 850 }, inOpenBuch: 950 });
  });
});
