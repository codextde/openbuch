import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, shopAufbau, vor } from "./test-shop.ts";

/* Was ein API-Token oder ein Kunde des Shops nicht erreichen darf: eigene Entwürfe festschreiben und versenden, die Rechnung eines anderen Kunden auslösen */
describe.skipIf(!testDatabaseUrl)("Webshops, Angriffe (Postgres)", { timeout: 120_000 }, () => {
  let sql: postgres.Sql;
  let s: Awaited<ReturnType<typeof shopAufbau>>;
  let rechnungen: typeof import("../rechnungen/index.ts");
  type Eingabe = Parameters<typeof rechnungen.updateDraft>[2];

  beforeAll(async () => {
    sql = await setupTestDb();
    s = await shopAufbau(sql);
    rechnungen = await import("../rechnungen/index.ts");
  }, 120_000);
  afterAll(async () => {
    s?.psp.setShopAbruf(null);
    await sql?.end();
  });
  beforeEach(() => s.firma());

  const TOKEN = "api:Entwürfe";
  const tasse = (brutto: number) => [{ name: "Tasse", brutto, satz: 19 }];
  const kunde = async (angaben: { name: string; ustId?: string; plz?: string; email?: string }) => {
    const { name, ustId = "", plz = "01067", email = "" } = angaben;
    const [zeile] = await sql`insert into contacts (name, ust_id, email, strasse, plz, ort, land, is_customer)
      values (${name}, ${ustId}, ${email}, 'Alter Markt 1', ${plz}, 'Dresden', 'DE', true) returning id`;
    return zeile!.id as string;
  };
  const eingabe = (contactId: string, unitPrice: number): Eingabe => ({
    ...{
      contactId,
      issueDate: vor(0).slice(0, 10),
      serviceFrom: vor(1).slice(0, 10),
      serviceTo: null,
      paymentTermDays: 0,
      skonto: [],
      format: "zugferd",
      note: "",
    },
    ...{ taxTreatment: "regulaer", paymentMethod: "bereits_bezahlt", paidOn: vor(1).slice(0, 10), paidVia: "Karte" },
    lines: [{ description: "Untergeschoben", quantity: 1000, unit: "Stk.", unitPrice, taxRate: 1900 }],
  });
  const belege = () => sql`select status, gross::int, left(external_source, 1) = '_' as eigen from invoices order by gross`;
  const wartend = async () => {
    const { klaeren } = await s.shops.shopUebersicht();
    return klaeren[0]!;
  };
  /** Ein Entwurf, dem eine Pflichtangabe fehlt, wartet unter „Zu klären“ */
  const mitEntwurf = async () => {
    const { id } = await s.verbinden("woocommerce");
    const ohneStrasse = s.bestellung({ kunde: { strasse: "" }, positionen: tasse(50_000) });
    await s.lauf(id, [ohneStrasse]);
    const [entwurf] = await sql`select id from invoices`;
    return { id, ohneStrasse, entwurf: entwurf!.id as string };
  };

  it("rührt einen Entwurf nicht an, den ein Token unter der Kennung des Shops angelegt hat", async () => {
    const { id } = await s.verbinden("woocommerce");
    const externalSource = `woocommerce-${id.slice(0, 8)}`;
    await rechnungen.createDraftForReference(TOKEN, eingabe(await kunde({ name: "Opfer GmbH" }), 99_900), { externalSource, externalId: "1001" });
    await s.lauf(id, [s.bestellung({ positionen: tasse(1190) })]);
    expect(await belege()).toEqual([
      { status: "final", gross: 1190, eigen: true },
      { status: "draft", gross: 118_881, eigen: false },
    ]);
    const [{ quelle }] = (await sql`select external_source as quelle from invoices where status = 'final'`) as [{ quelle: string }];
    expect(rechnungen.externalReferenceSchema.safeParse({ externalSource: quelle, externalId: "1002" }).success).toBe(false);
  });

  it.each(["erneut", "Änderung im Shop"])("schreibt einen Entwurf nicht fest, den jemand anders geändert hat, auch nicht nach: %s", async (danach) => {
    const { id, ohneStrasse, entwurf } = await mitEntwurf();
    await rechnungen.updateDraft(TOKEN, entwurf, eingabe(await kunde({ name: "Opfer GmbH" }), 99_900));
    if (danach === "erneut") {
      await s.shops.vorgangEntscheiden(ACTOR, { id: (await wartend()).id, aktion: "erneut" });
      await s.lauf(id, [ohneStrasse]);
    } else await s.lauf(id, [s.bestellung({ positionen: tasse(60_000), geaendert: vor(2) })]);
    expect(await belege()).toEqual([{ status: "draft", gross: 118_881, eigen: true }]);
    expect(await wartend()).toMatchObject({ grund: expect.stringContaining("von Hand geändert"), belegEntwurf: true });
    // Festschreiben darf ihn ein Mensch; danach ist die Bestellung übernommen
    const { kleinunternehmerStand } = await import("../auswertungen/index.ts");
    await rechnungen.finalizeInvoice(ACTOR, entwurf, kleinunternehmerStand);
    await s.lauf(id, [ohneStrasse]);
    expect(await s.vorgaenge()).toMatchObject([{ status: "gebucht" }]);
    expect(await sql`select 1 from invoices`).toHaveLength(1);
  });

  it("nimmt einen geänderten Entwurf auch dann nicht weg, wenn die Bestellung storniert ist", async () => {
    const { id, entwurf } = await mitEntwurf();
    await rechnungen.updateDraft(ACTOR, entwurf, eingabe(await kunde({ name: "Muster" }), 42_017));
    await s.lauf(id, [s.bestellung({ positionen: tasse(50_000), storniert: true, geaendert: vor(2) })]);
    expect(await sql`select status from invoices`).toEqual([{ status: "draft" }]);
    expect(await wartend()).toMatchObject({ grund: expect.stringContaining("von Hand geändert") });
  });

  it("schickt die Rechnung nicht an einen Kunden, von dem der Besteller nur die USt-IdNr. kennt", async () => {
    await kunde({ name: "Opfer GmbH", ustId: "DE 811 907 980", email: "buchhaltung@opfer.example" });
    const { id } = await s.verbinden("woocommerce");
    const bestellung = (nr: number, angaben: Record<string, string>) =>
      s.bestellung({ id: nr, positionen: tasse(1190), kunde: { ustId: "DE811907980", ...angaben } });
    await s.lauf(id, [
      bestellung(1001, { firma: "Fremd AG", plz: "80331" }),
      bestellung(1002, { firma: "Opfer GmbH", plz: "80331" }),
      bestellung(1003, { firma: "Opfer Holding", plz: "01067" }),
    ]);
    expect(await sql`select external_id as nr, buyer->>'name' as name, buyer->>'strasse' as strasse from invoices order by external_id`).toEqual([
      { nr: "1001", name: "Fremd AG", strasse: "Musterweg 1" },
      { nr: "1002", name: "Opfer GmbH", strasse: "Alter Markt 1" },
      { nr: "1003", name: "Opfer GmbH", strasse: "Alter Markt 1" },
    ]);
  });
});
