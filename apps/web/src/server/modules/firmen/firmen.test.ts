import type postgres from "postgres";
import { eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Zwei Firmen, ein Zugang: getrennte Bücher, getrennte Rechte, eine Anmeldung */

describe.skipIf(!testDatabaseUrl)("Mehrere Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("../../firmen/kontext.ts");
  let zugang: typeof import("../../firmen/zugang.ts");
  let module: typeof import("./index.ts");
  let datenbank: typeof import("../../db/index.ts");

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.com', 'inhaber')`;
    await haupt`insert into account (id, account_id, provider_id, user_id, password) values ('k1', 'ina', 'credential', 'ina', 'geheim')`;
    test = await zweiteFirma(haupt);
    await test.zweite`insert into company (id, name) values (1, 'Zweite UG') on conflict (id) do update set name = excluded.name`;
    kontext = await import("../../firmen/kontext.ts");
    zugang = await import("../../firmen/zugang.ts");
    module = await import("./index.ts");
    datenbank = await import("../../db/index.ts");
    await in2(() => zugang.personEintragen("ina", { id: "ina", name: "Ina", email: "ina@example.com" }, "inhaber"));
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);
  const sitzung = (id: string, name = id, email = `${id}@example.com`) => ({ user: { id, name, email }, session: { id: `s-${id}` } });

  it("trennt Datenbank, Dateien, Adressen und Merker der Firmen, auch bei gleichzeitigen Läufen", async () => {
    const { db, schema } = datenbank;
    const { withActor } = await import("../../db/actor.ts");
    const { storeFile, loadFile } = await import("../../storage.ts");
    const { env } = await import("../../env.ts");
    const anlegen = (name: string) => withActor("ina", (tx) => tx.insert(schema.contacts).values({ name }));
    await Promise.all([in1(() => anlegen("Kunde der Ersten")), in2(() => anlegen("Kunde der Zweiten")), in1(() => anlegen("Noch einer"))]);
    const namen = async () => (await db.select({ name: schema.contacts.name }).from(schema.contacts)).map(({ name }) => name).sort();
    expect(await Promise.all([in1(namen), in2(namen)])).toEqual([["Kunde der Ersten", "Noch einer"], ["Kunde der Zweiten"]]);

    const sha = await in2(() => storeFile(Buffer.from("nur in der Zweiten")));
    expect(existsSync(join(in1(env).DOCUMENTS_DIR, "firmen/2", sha.slice(0, 2), sha))).toBe(true);
    await expect(in1(() => loadFile(sha))).rejects.toThrow();
    expect((await in2(() => loadFile(sha))).toString()).toBe("nur in der Zweiten");
    expect([in1(env).BETTER_AUTH_URL, in2(env).BETTER_AUTH_URL].map((adresse) => new URL(adresse).pathname)).toEqual(["/", "/f/zweite"]);
    // Ein Protokoll je Firma, keines weiß von der anderen
    expect(await haupt`select 1 from audit_log where new_value::text like '%der Zweiten%'`).toHaveLength(0);
    // Ohne Firma gibt es keine Daten, statt still die der ersten
    expect(() => db.select()).toThrow("Zugriff ohne gewählte Firma");
  });

  it("jede Firma hat ihre eigene Rolle; sperren wirkt nur dort", async () => {
    await test.zentrale`insert into "user" (id, name, email, role) values ('tom', 'Tom', 'tom@example.com', 'mitarbeiter')`;
    await in2(() => zugang.personEintragen("ina", { id: "tom", name: "Tom", email: "tom@example.com" }, "mitarbeiter"));
    expect(await in1(() => zugang.kontoInFirma(sitzung("tom")))).toBeNull();
    expect(await in2(() => zugang.kontoInFirma(sitzung("tom")))).toMatchObject({ role: "mitarbeiter", lockedAt: null });
    expect((await zugang.offeneFirmen("tom")).map(({ nr, role }) => [nr, role])).toEqual([[2, "mitarbeiter"]]);
    expect((await zugang.offeneFirmen("ina")).map(({ nr }) => nr)).toEqual([1, 2]);
    expect([await zugang.darfFirmenVerwalten("ina"), await zugang.darfFirmenVerwalten("tom")]).toEqual([true, false]);

    const { lockAccount, unlockAccount } = await import("../zugang/index.ts");
    await test.zentrale`insert into session (id, token, user_id, expires_at) values ('s-tom', 't', 'tom', now() + interval '1 day')`;
    await in2(() => lockAccount("ina", "tom"));
    await in2(() => zugang.zugangAbgleichen("ina", "tom"));
    expect(await zugang.offeneFirmen("tom")).toEqual([]);
    // Nirgends mehr offen: Die Sitzung endet
    expect(await test.zentrale`select 1 from session where user_id = 'tom'`).toHaveLength(0);
    await in2(() => unlockAccount("ina", "tom"));
  });

  it("nimmt eine Einladung mit dem bestehenden Zugang an, aber nur einmal", async () => {
    const { ladeEin } = await import("../konto/index.ts");
    const einladung = () =>
      in1(() => ladeEin("ina", { role: "mitarbeiter", label: "Tom", rechte: { belege: "lesen" }, email: undefined, nachricht: "" } as never));
    const token = async () => (await einladung()).url.split("/").at(-1)!;
    const erstes = await token();
    const tom = { id: "tom", name: "Tom", email: "tom@example.com" };
    expect(await zugang.einladungEinloesen(erstes, tom)).toMatchObject({ nr: 1 });
    expect(await zugang.einladungEinloesen(erstes, tom)).toBeNull();
    await expect(zugang.einladungEinloesen(await token(), tom)).rejects.toThrow("schon einen Zugang");
    expect((await zugang.offeneFirmen("tom")).map(({ nr }) => nr)).toEqual([1, 2]);
    // Rechte aus der Einladung gelten in dieser Firma, in der anderen nicht
    expect(await haupt`select bereich, stufe from openbuch_rechte where user_id = 'tom'`).toEqual([{ bereich: "belege", stufe: "lesen" }]);
    expect(await test.zweite`select 1 from openbuch_rechte where user_id = 'tom'`).toHaveLength(0);
  });

  it("zeigt auf „Alle Firmen“ je Firma nur, was die Person dort darf", async () => {
    const vonIna = await module.firmenUeberblick("ina");
    expect(vonIna.map(({ name, url, rolle }) => [name, url, rolle])).toEqual([
      ["Erste GmbH", "/f/erste", "inhaber"],
      ["Zweite UG", "/f/zweite", "inhaber"],
    ]);
    expect(vonIna.every(({ zahlen }) => zahlen !== null && Object.values(zahlen).every((wert) => wert !== null))).toBe(true);
    const vonTom = await module.firmenUeberblick("tom");
    expect(vonTom[0]!.zahlen).toMatchObject({ belegeNeu: 0, konten: null, fristen: null, forderungenUeberfaellig: null });
    expect(Object.values(vonTom[1]!.zahlen!).every((wert) => wert === null)).toBe(true);
  });

  it("zieht Name und E-Mail aus der Zentrale nach und räumt auf, wenn jemand die letzte Firma verlässt", async () => {
    await test.zentrale`update "user" set name = 'Thomas', email = 'thomas@example.com' where id = 'tom'`;
    await in2(() => zugang.kontoInFirma(sitzung("tom", "Thomas", "thomas@example.com")));
    expect(await test.zweite`select name, email from "user" where id = 'tom'`).toEqual([{ name: "Thomas", email: "thomas@example.com" }]);
    const { removeAccount } = await import("../zugang/index.ts");
    for (const [firma, uebrig] of [
      [in1, 1],
      [in2, 0],
    ] as const) {
      await firma(() => removeAccount("ina", "tom"));
      await firma(() => zugang.zugangAbgleichen("ina", "tom"));
      expect(await test.zentrale`select 1 from "user" where id = 'tom'`).toHaveLength(uebrig);
    }
  });

  it("übernimmt aus der Vorlage Gestaltung, Texte und Artikel, aber keine Kontakte, Konten und Angaben der anderen Firma", async () => {
    const { db, schema } = datenbank;
    const { withActor } = await import("../../db/actor.ts");
    await haupt`update company set steuernummer = '198/113/10010', iban = 'DE89370400440532013000', belegtexte = '{"angebot.schlusssatz":{"de":"Bis {gueltig_bis} gültig."}}' where id = 1`;
    await haupt`insert into text_blocks (name, kind, text) values ('Gruß', 'fuss', 'Danke!'), ('Alt', 'fuss', 'weg')`;
    await haupt`update text_blocks set archived_at = now() where name = 'Alt'`;
    await in1(() =>
      withActor("ina", async (tx) => {
        const { insertArticle } = await import("../stammdaten/index.ts");
        await insertArticle(tx, { description: "Beratung", detail: "", unit: "Std.", unitPrice: 12000, taxRate: 1900 } as never);
      }),
    );
    const { vorlageLesen, vorlageUebernehmen } = await import("../instanzwechsel/index.ts");
    const vorlage = await in1(vorlageLesen);
    await in2(async () => {
      await withActor("ina", (tx) => vorlageUebernehmen(tx, vorlage));
      expect((await db.select({ name: schema.textBlocks.name }).from(schema.textBlocks)).map(({ name }) => name)).toEqual(["Gruß"]);
      expect((await db.select({ d: schema.articles.description }).from(schema.articles)).map(({ d }) => d)).toEqual(["Beratung"]);
      const [firma] = await db.select().from(schema.company).where(eq(schema.company.id, 1));
      expect(firma).toMatchObject({ steuernummer: "", iban: "", belegtexte: { "angebot.schlusssatz": { de: "Bis {gueltig_bis} gültig." } } });
      expect((await db.select({ name: schema.contacts.name }).from(schema.contacts)).map(({ name }) => name)).toEqual(["Kunde der Zweiten"]);
    });
  });

  it("archiviert und holt zurück; die erste Firma und vergebene Kürzel bleiben gesperrt", async () => {
    await module.firmaArchivieren("ina", 2, true);
    expect(kontext.alleFirmen().map(({ nr }) => nr)).toEqual([1]);
    expect((await module.firmenVerwaltung()).archiviert).toEqual([{ nr: 2, name: "Zweite UG" }]);
    await module.firmaArchivieren("ina", 2, false);
    expect(kontext.alleFirmen().map(({ nr }) => nr)).toEqual([1, 2]);
    await expect(module.firmaArchivieren("ina", 1, true)).rejects.toThrow("trägt die Installation");
    const angaben = { name: "Dritte", kennung: "zweite", farbe: "#0F766E", rechtsform: "gbr", kontenrahmen: "SKR03", vorlage: null } as const;
    await expect(module.firmaBestellen("ina", angaben)).rejects.toThrow("Kürzel");
    await expect(module.firmaBestellen("fremd", { ...angaben, kennung: "dritte", vorlage: 2 })).rejects.toThrow("als ihr Inhaber");
  });
});
