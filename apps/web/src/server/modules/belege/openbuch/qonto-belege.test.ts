import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PspApiError, type QontoClient, type QontoUmsatz } from "@haben/import";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { today } from "../../../today.ts";

/* Qonto gegen Postgres mit nachgebautem Client: verbinden, Umsätze und Belege holen, trennen. Die Schnittstelle prüft packages/import/src/openbuch/qonto.test.ts */

const IBAN = "DE02120300000000202051";
const HEUTE = today();
const jpeg = (nummer: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nummer]);

describe.skipIf(!testDatabaseUrl)("Qonto (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../../bank/index.ts");
  let belege: typeof import("../index.ts");
  const actor = "test-user";
  const dateien = new Map<string, Uint8Array>([
    ["https://d/1", jpeg(1)],
    ["https://d/2", new TextEncoder().encode("kein Beleg")],
    ["https://d/3", jpeg(3)],
  ]);
  // let: was Qonto beim nächsten Abruf liefert
  let umsaetze: QontoUmsatz[] = [];

  const umsatz = (id: string, amount: number, datei?: number, mehr: Partial<QontoUmsatz> = {}): QontoUmsatz => ({
    id,
    amount,
    side: "debit",
    operation_type: "card",
    currency: "EUR",
    label: "Papier Schmitt",
    settled_at: `${HEUTE}T10:00:00.000Z`,
    status: "completed",
    attachments: datei ? [{ id: `datei-${datei}`, file_name: `beleg-${datei}.${datei === 2 ? "txt" : "jpg"}`, url: `https://d/${datei}` }] : [],
    transfer: null,
    income: null,
    direct_debit: null,
    ...mehr,
  });
  const eingabe = {
    login: "firma-1",
    schluessel: "geheim-geheim",
    ab: `${HEUTE.slice(0, 7)}-01`,
    belege: true,
    umsaetze: true,
    rhythmus: "stuendlich" as const,
  };
  const zahlen = async () =>
    (await sql`select (select count(*)::int from bank_transactions) as umsaetze, (select count(*)::int from documents) as belege`)[0] as {
      umsaetze: number;
      belege: number;
    };

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../../bank/index.ts");
    belege = await import("../index.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
    bank.qontoClients.neu = (_login, zugang) =>
      ({
        organisation: async () => {
          if (zugang === "falsch") throw new PspApiError("Zugriff abgelehnt", 401);
          return { slug: "firma", bank_accounts: [{ id: "k1", iban: IBAN, name: "Geschäft", currency: "EUR", status: "active" }] };
        },
        umsaetze: async () => umsaetze,
        geaenderteMitDatei: async () => umsaetze.filter((u) => u.attachments?.length),
        datei: async (adresse) => {
          const bytes = dateien.get(adresse);
          if (!bytes) throw new PspApiError("Qonto nicht erreichbar", 0);
          return bytes;
        },
      }) satisfies QontoClient;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt einen abgelehnten Schlüssel an seinem Feld und speichert den richtigen verschlüsselt", async () => {
    await expect(bank.speichereQonto(actor, { ...eingabe, schluessel: "falsch" }, HEUTE)).rejects.toMatchObject({ felder: ["schluessel"] });
    await expect(bank.speichereQonto(actor, { ...eingabe, login: "" }, HEUTE)).rejects.toMatchObject({ felder: ["login"] });
    await bank.speichereQonto(actor, eingabe, HEUTE);
    const [row] = await sql`select ciphertext, konten from openbuch_qonto`;
    expect(Buffer.from(row!.ciphertext as Uint8Array).toString("utf8")).not.toContain("geheim");
    expect(JSON.stringify(await belege.qontoAnsicht())).not.toContain("ciphertext");
    expect(await sql`select 1 from audit_log where table_name = 'openbuch_qonto' and new_value::text like '%geheim-geheim%'`).toHaveLength(0);
  });

  it("holt Umsätze und Belege einmal, verbindet sie und merkt sich, was kein Beleg ist", async () => {
    umsaetze = [umsatz("u1", 42.5, 1), umsatz("u2", 10, 2), umsatz("u3", 119, 3, { side: "credit" })];
    const erster = await belege.qontoAbrufen(actor);
    expect(erster).toMatchObject({ ok: true, neu: 3, belege: 1 });
    expect(await zahlen()).toEqual({ umsaetze: 3, belege: 1 });
    const [verbunden] = await sql`select t.amount::int as amount from openbuch_beleg_umsatz bu join bank_transactions t on t.id = bu.transaction_id`;
    expect(verbunden).toEqual({ amount: -4250 });
    expect(await sql`select datei_id, document_id is null as ohne from openbuch_qonto_belege order by datei_id`).toEqual([
      { datei_id: "datei-1", ohne: false },
      { datei_id: "datei-2", ohne: true },
    ]);
    expect(await belege.qontoAbrufen(actor)).toMatchObject({ ok: true, neu: 0, belege: 0 });
    expect(await zahlen()).toEqual({ umsaetze: 3, belege: 1 });
  }, 30_000);

  it("versucht eine nicht erreichbare Datei beim nächsten Abruf wieder; der Zeitplan wartet nach einem Fehler", async () => {
    umsaetze = [umsatz("u4", 7, 4)];
    const fehlt = await belege.qontoAbrufen(actor);
    expect(fehlt.ok).toBe(false);
    expect(fehlt.meldung).toContain("beleg-4.jpg");
    expect(await belege.runDueQonto(new Date(Date.now() + 2 * 3_600_000))).toBeNull();
    dateien.set("https://d/4", jpeg(4));
    expect(await belege.qontoAbrufen(actor)).toMatchObject({ ok: true, belege: 1 });
    expect(await belege.runDueQonto(new Date(Date.now() + 2 * 3_600_000))).toMatchObject({ ok: true });
  }, 30_000);

  it("erkennt ein Konto nach dem Bankwechsel wieder und lässt der neuen Bank ihren Abruf", async () => {
    const { kontenUebernehmen } = await import("../../bank/konto-uebernahme.ts");
    const { withActor } = await import("../../../db/actor.ts");
    const [konto] = await sql<{ id: string }[]>`select id from bank_accounts where iban = ${IBAN}`;
    await bank.bankWechseln(actor, { id: konto!.id, iban: "DE75512108001245126199", ab: HEUTE, rechnungen: false }, HEUTE);
    // Solange noch keine andere Verbindung das Konto abruft, holt Qonto die letzten Umsätze
    expect(await bank.speichereQonto(actor, eingabe, HEUTE)).toEqual({ hinweis: null });
    expect((await belege.qontoAnsicht())!.konten).toMatchObject([{ umsaetze: true, bankAccountId: konto!.id }]);
    await withActor(actor, (tx) => kontenUebernehmen(tx, new Set([konto!.id])));
    const { hinweis } = await bank.speichereQonto(actor, eingabe, HEUTE);
    expect(hinweis).toContain("Inzwischen bei einer anderen Bank");
    expect(hinweis).not.toContain("Neu angelegt");
    expect((await belege.qontoAnsicht())!.konten).toMatchObject([{ umsaetze: false, bankAccountId: konto!.id }]);
    expect(await sql`select 1 from bank_accounts`).toHaveLength(1);
    await bank.bankwechselZuruecknehmen(actor, konto!.id);
    await bank.speichereQonto(actor, eingabe, HEUTE);
  }, 30_000);

  it("gibt die Umsätze ab, wenn eine andere Verbindung das Konto übernimmt, und behält beim Trennen alles Geholte", async () => {
    const { kontenUebernehmen } = await import("../../bank/konto-uebernahme.ts");
    const { withActor } = await import("../../../db/actor.ts");
    const [konto] = await sql<{ id: string }[]>`select id from bank_accounts where iban = ${IBAN}`;
    await withActor(actor, (tx) => kontenUebernehmen(tx, new Set([konto!.id])));
    expect((await belege.qontoAnsicht())!.konten[0]).toMatchObject({ umsaetze: false, bankAccountId: konto!.id });
    umsaetze = [umsatz("u5", 3)];
    expect(await belege.qontoAbrufen(actor)).toMatchObject({ ok: true, neu: 0 });
    const vorher = await zahlen();
    await bank.trenneQonto(actor);
    expect(await belege.qontoAnsicht()).toBeNull();
    expect(await zahlen()).toEqual(vorher);
  }, 30_000);
});
