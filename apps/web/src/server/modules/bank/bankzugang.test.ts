import { type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const KOLLEGIN = "kollegin";
const GIRO = "DE02120300000000202051";
const BLZ = "12030000";
const PDF = "%PDF-1.4\n% Kontoauszug September\n%%EOF\n";

/** Karte, PIN nur beim Abruf, eigener Zugang, Stand und Kontoauszüge; die Fälle bauen aufeinander auf */
describe.skipIf(!testDatabaseUrl)("Zugang zur Bank über FinTS (Postgres)", () => {
  let fints: typeof import("./fints.ts");
  let abruf: typeof import("./fints-abruf.ts");
  let vorgang: typeof import("./fints-vorgang.ts");
  let zugang: typeof import("./bankzugang.ts");
  let eigener: typeof import("./fints-eigener.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    const inhaber = (id: string) => sql`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.de`}, 'inhaber')`;
    await inhaber(ACTOR);
    // Einen weiteren Inhaber lässt die Datenbank nur über eine angenommene Einladung zu
    await sql`insert into invitations (token_hash, role, label, created_by, expires_at, accepted_at, accepted_email)
      values ('kollegin', 'inhaber', 'Einladung', ${ACTOR}, now() + interval '1 day', now(), ${`${KOLLEGIN}@example.de`})`;
    await inhaber(KOLLEGIN);
    await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    bank = await startFintsTestbank({
      produktId: PRODUKT,
      bankname: "Testbank",
      konten: [{ iban: GIRO, nummer: "0000202051", name: "Girokonto" }],
      umsaetze: { [GIRO]: [{ tag: "2026-10-05", betrag: "100,00", name: "Muster GmbH", zweck: "Rechnung RE-2026-0042", ref: "G1" }] },
      weitereBenutzer: ["erika"],
      salden: { [GIRO]: { gebucht: "100,00", vorgemerkt: "-20,00", kreditlinie: "5000,00", verfuegbar: "5080,00" } },
      karten: [
        {
          nummer: "4998123456781234",
          name: "Visa Business",
          saldo: "-92,40",
          umsaetze: [
            {
              kauf: "2026-10-03",
              gebucht: "2026-10-06",
              betrag: "-92,40",
              name: "GitHub Inc",
              zweck: "Abo Oktober",
              ref: "K1",
              fremd: { betrag: "100,00", waehrung: "USD", kurs: "1,0823" },
            },
            // Kauf vor dem ersten Tag des Kontos, erst danach gebucht (#4626)
            { kauf: "2025-12-30", gebucht: "2026-01-02", betrag: "-10,00", name: "Hafenshop", zweck: "Silvester", ref: "K0" },
          ],
        },
      ],
      auszuege: { [GIRO]: [{ von: "2026-09-01", bis: "2026-09-30", nummer: 9, pdf: PDF }] },
    });
    fints = await import("./fints.ts");
    abruf = await import("./fints-abruf.ts");
    vorgang = await import("./fints-vorgang.ts");
    zugang = await import("./bankzugang.ts");
    eigener = await import("./fints-eigener.ts");
  });

  afterAll(async () => {
    await bank?.schliessen();
    await sql?.end();
  });

  const verbindung = async () => (await sql`select * from fints_connections`)[0]!;
  const konto = async (wo: "geschaeft" | "kreditkarte") => (await sql`select * from bank_accounts where purpose = ${wo}`)[0]!;

  it("legt eine Kreditkarte über ihre letzten vier Ziffern an und bucht am Tag des Kaufs", async () => {
    const wahl = await fints.fintsVerbinden(ACTOR, { blz: BLZ, url: bank.url, benutzer: "max", pin: "12345", pinSpeichern: false }, "2026-10-21");
    if (wahl.art !== "verfahren") throw new Error(wahl.art);
    const konten = await vorgang.vorgangFortsetzen(ACTOR, wahl.vorgang, { verfahren: 921 });
    if (konten.art !== "konten") throw new Error(konten.art);
    expect(konten.konten.map((k) => [k.iban, k.name])).toEqual([
      [GIRO, "Girokonto"],
      ["KARTE1234", "Visa Business"],
    ]);
    const fertig = await vorgang.vorgangFortsetzen(ACTOR, konten.vorgang, { konten: [GIRO, "KARTE1234"] });
    expect(fertig).toMatchObject({ art: "fertig", ok: true, neu: 2 });
    expect(fertig).toHaveProperty("hinweise", expect.arrayContaining(["Testbank Visa Business …1234: 1 Umsatz vor dem 01.01.2026 nicht übernommen."]));

    expect(await konto("kreditkarte")).toMatchObject({ card_last4: "1234", iban: null, name: "Testbank Visa Business …1234" });
    const [umsatz] =
      await sql`select booking_date, amount, counterparty_name, purpose from bank_transactions where bank_account_id = ${(await konto("kreditkarte")).id}`;
    expect(umsatz).toMatchObject({ booking_date: "2026-10-03", counterparty_name: "GitHub Inc", purpose: "Abo Oktober · USD 100,00 zum Kurs 1,0823" });
    expect(Number(umsatz!.amount)).toBe(-9_240);
    // Die ganze Kartennummer steht nur verschlüsselt in den Bankdaten
    expect(JSON.stringify((await verbindung()).accounts)).not.toContain("4998123456781234");
    expect(JSON.stringify(await sql`select new_value from audit_log`)).not.toContain("4998123456781234");
  }, 60_000);

  it("speichert die PIN nicht, ruft im Hintergrund nicht ab und fragt sie beim Abruf von Hand", async () => {
    const geheim = await import("./fints-geheim.ts");
    const { id, openbuch_pin_stored, ciphertext } = await verbindung();
    expect(openbuch_pin_stored).toBe(false);
    expect(geheim.fintsGeheimnisLesen(ciphertext).pin).toBe("");
    const vorher = bank.zustand.anfragen.length;
    expect(await abruf.runDueFintsSyncs(new Date("2026-10-24T08:00:00Z"))).toMatchObject({ synced: 0 });
    await expect(abruf.fintsAbrufenOhneTan(ACTOR, id, "2026-10-24")).rejects.toThrow("nicht gespeichert");
    expect(bank.zustand.anfragen).toHaveLength(vorher);

    const schritt = await abruf.fintsAbrufen(ACTOR, id, "2026-10-24");
    if (schritt.art !== "pin") throw new Error(schritt.art);
    expect(schritt.login).toBe("max");
    await expect(vorgang.vorgangFortsetzen(ACTOR, schritt.vorgang, {})).rejects.toThrow("Gib die PIN ein.");
    // Überlappende Tage kommen nicht doppelt
    expect(await vorgang.vorgangFortsetzen(ACTOR, schritt.vorgang, { pin: "12345" })).toMatchObject({ art: "fertig", ok: true, neu: 0 });
    expect(geheim.fintsGeheimnisLesen((await verbindung()).ciphertext).pin).toBe("");
  }, 60_000);

  it("merkt sich gebucht, vorgemerkt, Kreditlinie und verfügbar", async () => {
    const { konten } = await zugang.bankzugangLaden(ACTOR);
    const giro = konten.find((k) => k.name.includes("Girokonto"))!;
    expect(giro.stand).toMatchObject({ gebucht: 10_000, vorgemerkt: -2_000, kreditlinie: 500_000, verfuegbar: 508_000 });
    expect(konten.find((k) => k.name.includes("Visa"))!.stand).toMatchObject({ gebucht: -9_240, verfuegbar: null });
  });

  it("holt den Kontoauszug des Vormonats einmal als Entwurf und nennt danach fehlende Monate", async () => {
    const giro = await konto("geschaeft");
    const abrufen = async (tag: string) => {
      const schritt = await abruf.fintsAbrufen(ACTOR, (await verbindung()).id, tag);
      if (schritt.art !== "pin") throw new Error(schritt.art);
      return vorgang.vorgangFortsetzen(ACTOR, schritt.vorgang, { pin: "12345" });
    };
    expect(await sql`select 1 from bank_statements`).toHaveLength(0);
    await zugang.auszugabrufSetzen(ACTOR, { bankAccountId: giro.id, aktiv: true });
    const fertig = await abrufen("2026-10-25");
    expect(fertig).toMatchObject({ ok: true, hinweise: expect.arrayContaining([expect.stringContaining("ein neuer Kontoauszug als Entwurf abgelegt")]) });
    expect(await sql`select period_from, period_to, number, locked_at from bank_statements`).toEqual([
      { period_from: "2026-09-01", period_to: "2026-09-30", number: "9/2026", locked_at: null },
    ]);
    const vorher = bank.zustand.anfragen.length;
    await abrufen("2026-10-26");
    expect(bank.zustand.anfragen.slice(vorher).some((a) => a.segmente.includes("HKEKA"))).toBe(false);
    expect(await zugang.auszugsmonateOhne([giro.id], "2026-12-05")).toEqual(new Map([[giro.id, ["2026-10", "2026-11"]]]));
    await expect(zugang.auszugabrufSetzen(ACTOR, { bankAccountId: (await konto("kreditkarte")).id, aktiv: true })).rejects.toThrow("bietet für dieses Konto");
  }, 60_000);

  it("lässt eine zweite Person mit eigenem Zugang abrufen, ohne den der Verbindung zu ändern", async () => {
    const { id, ciphertext, login } = await verbindung();
    const wahl = await eigener.eigenenZugangAnlegen(KOLLEGIN, { verbindungId: id, benutzer: "erika", pin: "12345" });
    if (wahl.art !== "verfahren") throw new Error(wahl.art);
    expect(await vorgang.vorgangFortsetzen(KOLLEGIN, wahl.vorgang, { verfahren: 912 })).toMatchObject({ art: "fertig", ok: true });
    const [eigene] = await sql`select login, tan_method from openbuch_fints_zugaenge`;
    expect(eigene).toEqual({ login: "erika", tan_method: 912 });

    const schritt = await abruf.fintsAbrufen(KOLLEGIN, id, "2026-10-27");
    if (schritt.art !== "pin") throw new Error(schritt.art);
    expect(schritt.login).toBe("erika");
    expect(await vorgang.vorgangFortsetzen(KOLLEGIN, schritt.vorgang, { pin: "12345" })).toMatchObject({ art: "fertig", ok: true });
    expect(await verbindung()).toMatchObject({ ciphertext, login, status: "aktiv" });
    expect((await zugang.bankzugangLaden(KOLLEGIN)).fints).toEqual([{ id, name: "Testbank", pinGespeichert: false, eigenerLogin: "erika" }]);
    expect((await zugang.bankzugangLaden(ACTOR)).fints[0]!.eigenerLogin).toBeNull();

    await eigener.eigenenZugangLoeschen(KOLLEGIN, id);
    expect(await sql`select 1 from openbuch_fints_zugaenge`).toHaveLength(0);
  }, 60_000);

  it("erklärt eine falsche PIN und nennt, wann es bei der Bank zuletzt so war", async () => {
    const { id } = await verbindung();
    const versuch = async (tag: string, pin: string) => {
      const schritt = await abruf.fintsAbrufen(ACTOR, id, tag);
      if (schritt.art !== "pin") throw new Error(schritt.art);
      return vorgang.vorgangFortsetzen(ACTOR, schritt.vorgang, { pin });
    };
    expect(await versuch("2026-10-28", "falsch")).toMatchObject({ ok: false });
    const [erster] = (await zugang.bankzugangLaden(ACTOR)).fehler;
    expect(erster).toMatchObject({ verbindung: "Testbank", schonGesehen: null });
    expect(erster!.hilfe.ursache).toContain("PIN stimmt nicht");
    expect(await versuch("2026-10-29", "12345")).toMatchObject({ ok: true });
    expect((await zugang.bankzugangLaden(ACTOR)).fehler).toEqual([]);
    await versuch("2026-10-30", "falsch");
    expect((await zugang.bankzugangLaden(ACTOR)).fehler[0]!.schonGesehen).toEqual({ fehlerAm: expect.any(Date), wiederAm: expect.any(Date) });
  }, 60_000);
});
