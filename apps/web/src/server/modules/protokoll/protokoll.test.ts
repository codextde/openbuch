import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* Seite „Änderungsprotokoll“: Filter, Vergleich, CSV, Gründe der Stornos und das Gerät je Anmeldung */

const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0";
const heute = "2026-11-18";

describe.skipIf(!testDatabaseUrl)("Änderungsprotokoll (Postgres)", () => {
  let sql: postgres.Sql;
  let protokoll: typeof import("./index.ts");
  let buchhaltung: typeof import("../buchhaltung/index.ts");
  let bank: typeof import("../bank/index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let geraet: typeof import("../../anmeldung-geraet.ts");
  let anmeldung: typeof import("../../anmeldung.ts");
  let start = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    protokoll = await import("./index.ts");
    buchhaltung = await import("../buchhaltung/index.ts");
    bank = await import("../bank/index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    geraet = await import("../../anmeldung-geraet.ts");
    anmeldung = await import("../../anmeldung.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_stornogruende, openbuch_anmeldungen, openbuch_sicherheit, user_logins, cash_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, journal_lines, journal_entries, company, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max', 'max@example.de', 'inhaber'), ('buero', 'Büro', 'buero@example.de', 'mitarbeiter')`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Nordlicht GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.de', '60/145/12345', 'HB', 'DE89370400440532013000', 'soll', 'SKR04', 'gmbh')`;
    start = Number((await sql`select coalesce(max(seq), 0) as n from audit_log`)[0]!.n);
  });

  const seite = async (filter: Parameters<typeof protokoll.protokollSeite>[0] = {}) =>
    (await protokoll.protokollSeite(filter)).zeilen.filter(({ nr }) => nr > start);
  const kunde = (name = "Muster GmbH", actor = "max") =>
    contacts.createContact(actor, {
      kundennummer: "",
      name,
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });

  it("zeigt Person, Vorgang und geänderte Felder; filtert nach Bereich, Person, Zeitraum und Datensatz", async () => {
    const { id } = await kunde("Muster GmbH", "buero");
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'max', true)`;
      await tx`update contacts set ort = 'Bremen' where id = ${id}`;
    });
    await sql`update company set telefon = '0421 1' where id = 1`;

    const [aenderung] = await seite({ bereich: "kontakte" });
    expect(aenderung).toMatchObject({
      person: "Max",
      was: "Kontakt",
      aktion: "UPDATE",
      bezeichnung: "Muster GmbH",
      felder: [
        { feld: "Ort", alt: "Hamburg", neu: "Bremen" },
        { feld: "Fassung", alt: "1", neu: "2" },
      ],
      ziel: { to: "/kontakte/$id", params: { id } },
      datensatz: id,
    });
    expect((await seite({ person: "buero" })).map(({ was, aktion }) => `${was} ${aktion}`)).toContain("Kontakt INSERT");
    expect((await seite({ person: "buero" })).every(({ person }) => person === "Büro")).toBe(true);
    expect(await seite({ person: "system" })).toMatchObject([{ person: "OpenBuch", was: "Firma" }]);
    expect((await seite({ datensatz: id })).length).toBeGreaterThanOrEqual(2);
    expect(await seite({ datensatz: crypto.randomUUID() })).toEqual([]);
    expect(await seite({ bis: "2020-01-01" })).toEqual([]);
    expect((await seite({ von: "2020-01-01" })).length).toBeGreaterThan(2);
    expect((await protokoll.protokollPersonen()).map(({ name }) => name)).toEqual(expect.arrayContaining(["Büro", "Max"]));
  });

  it("blättert ohne Lücke und nennt entfernte Zugänge mit ihrem letzten Namen", async () => {
    for (let i = 0; i < 60; i++) await sql`update company set telefon = ${String(i)} where id = 1`;
    const erste = await protokoll.protokollSeite({ bereich: "einstellungen" });
    expect([erste.zeilen.length, erste.weiter]).toEqual([50, erste.zeilen[49]!.nr]);
    const zweite = await protokoll.protokollSeite({ bereich: "einstellungen", vor: erste.weiter! });
    expect(zweite.zeilen[0]!.felder[0]!.neu).toBe(erste.zeilen[49]!.felder[0]!.alt);

    await kunde("Alt GmbH", "buero");
    await sql`delete from "user" where id = 'buero'`;
    expect((await seite({ person: "buero" }))[0]!.person).toBe("Büro (entfernt)");
  });

  it("gibt nie ein Geheimnis aus, weder in der Ansicht noch in der CSV-Datei", async () => {
    await sql`insert into invitations (token_hash, role, label, expires_at, created_by) values ('streng-geheimer-hash', 'mitarbeiter', 'Neue', now() + interval '1 day', 'max')`;
    const zeilen = await seite({ bereich: "zugaenge" });
    expect(zeilen[0]).toMatchObject({ was: "Einladung", bezeichnung: "Neue" });
    expect(JSON.stringify(zeilen)).not.toContain("streng-geheimer-hash");
    const teile: Uint8Array[] = [];
    for await (const teil of protokoll.protokollCsv({ bereich: "zugaenge" })) teile.push(teil);
    const csv = Buffer.concat(teile).toString("utf8");
    expect(csv).toContain("Einladung");
    expect(csv).toContain("angelegt");
    expect(csv).not.toContain("streng-geheimer-hash");
  });

  it("hält den Grund eines Stornos fest: Rechnung, freie Buchung und Kasse; ohne Angabe nichts", async () => {
    const contactId = (await kunde()).id;
    const entwurf = await rechnungen.createDraft("max", {
      contactId,
      issueDate: "2026-10-01",
      serviceFrom: "2026-09-01",
      serviceTo: "2026-09-30",
      paymentTermDays: 14,
      format: "zugferd",
      intro: "",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 100_00, taxRate: 1900 }],
    });
    const rechnung = await rechnungen.finalizeInvoice("max", entwurf.id, kleinunternehmerStand);
    const storno = await rechnungen.cancelInvoice("max", rechnung.id, heute, "Falscher Kunde");

    const buchung = await buchhaltung.createManualEntry(
      "max",
      {
        date: "2026-10-01",
        description: "Umbuchung",
        lines: [
          { account: "3510", debit: 50_00, credit: 0 },
          { account: "2900", debit: 0, credit: 50_00 },
        ],
      },
      heute,
    );
    const gegen = await buchhaltung.reverseManualEntry("max", buchung, undefined, heute, "Falsches Konto");
    const ohne = await bank.createCashEntry("max", { kind: "einlage", date: "2026-10-01", amount: 50_00, text: "Wechselgeld" }, heute);
    const mit = await bank.createCashEntry("max", { kind: "einlage", date: "2026-10-01", amount: 20_00, text: "Wechselgeld" }, heute);
    const kasse = await bank.reverseCashEntry("max", mit.id, heute, "Doppelt erfasst");
    const still = await bank.reverseCashEntry("max", ohne.id, heute);

    expect(await buchhaltung.stornoGruende([storno.id, gegen, kasse.id, still.id])).toEqual({
      [storno.id]: "Falscher Kunde",
      [gegen]: "Falsches Konto",
      [kasse.id]: "Doppelt erfasst",
    });
    expect((await sql`select distinct von from openbuch_stornogruende`).map(({ von }) => von)).toEqual(["max"]);
    expect((await seite({ bereich: "buchhaltung" })).filter(({ was }) => was === "Grund eines Stornos")).toHaveLength(3);
  });

  it("merkt sich das Gerät je Anmeldung, die IP-Adresse nur auf Wunsch und höchstens 90 Tage", async () => {
    const herkunft = { userAgent: FIREFOX, ipAddress: "203.0.113.7" };
    await anmeldung.recordLogin("max", "inhaber", "passwort", undefined, herkunft);
    expect(await protokoll.anmeldungen({})).toMatchObject([{ person: "Max", art: "passwort", geraet: "Firefox auf macOS", ip: null }]);

    await geraet.setzeIpSpeichern("max", true);
    await anmeldung.recordLogin("buero", "mitarbeiter", "passkey", undefined, herkunft);
    await anmeldung.recordLogin("max", "inhaber", "passkey", undefined, { ipAddress: null });
    expect((await protokoll.anmeldungen({})).map(({ geraet: name, ip }) => [name, ip])).toEqual([
      ["", null],
      ["Firefox auf macOS", "203.0.113.7"],
      ["Firefox auf macOS", null],
    ]);
    expect(await protokoll.anmeldungen({ person: "buero" })).toHaveLength(1);
    expect(await protokoll.anmeldungen({ bis: "2020-01-01" })).toEqual([]);
    // Im unveränderlichen Protokoll steht die Adresse nie
    expect(await sql`select 1 from audit_log where new_value::text like '%203.0.113.7%'`).toEqual([]);

    expect(await geraet.alteAdressenLoeschen()).toBe(0);
    await sql`update openbuch_anmeldungen set erstellt_at = now() - interval '91 days' where ip is not null`;
    expect(await geraet.alteAdressenLoeschen()).toBe(1);

    await anmeldung.recordLogin("max", "inhaber", "passwort", undefined, herkunft);
    expect((await protokoll.anmeldungen({}, 1))[0]!.ip).toBe("203.0.113.7");
    await geraet.setzeIpSpeichern("max", false);
    expect((await protokoll.anmeldungen({})).every(({ ip }) => ip === null)).toBe(true);
    expect(await geraet.ipSpeichern()).toBe(false);
  });
});
