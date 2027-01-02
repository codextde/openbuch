import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

const gelesen = vi.hoisted(() => ({ ids: [] as number[] }));
vi.mock(import("../../rechnungen/index.ts"), async (importOriginal) => {
  const echt = await importOriginal();
  return {
    ...echt,
    invoicesByIds: (today: string, ids: readonly string[]) => {
      gelesen.ids.push(ids.length);
      return echt.invoicesByIds(today, ids);
    },
  };
});

/** Listen der REST-API: gefiltert, sortiert und geblättert in der Datenbank, abgeglichen mit updatedSince und cursor */
describe.skipIf(!testDatabaseUrl)("REST-API: Listen und Abgleich (Postgres)", () => {
  let t: TestApi;
  let rechnungen: typeof import("../../rechnungen/index.ts");
  let kunde: string;

  beforeAll(async () => {
    t = await testApi();
    rechnungen = await import("../../rechnungen/index.ts");
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
    gelesen.ids = [];
    kunde = (await t.sql`insert into contacts (name, strasse, plz, ort) values ('Lena Muster', 'Weg 1', '10115', 'Berlin') returning id`)[0]!.id;
  }, 120_000);

  const VOR = "2020-01-01T00:00:00Z";
  const zeile = { description: "Becher", quantity: 2_000, unit: "Stk.", unitPrice: 1_000, taxRate: 1900 };
  type Seite = { data: { id: string; name: string }[]; total: number; nextCursor: string | null };
  const ruf = async (token: string, method: string, path: string, body?: unknown) => {
    const antwort = await t.call(token, method, path, body);
    expect(antwort.status, `${method} ${path} ${JSON.stringify(antwort.json)}`).toBeLessThan(300);
    return antwort.json;
  };

  it("verliert beim Abgleich nichts, wenn sich zwischen zwei Seiten etwas ändert, und liefert Geändertes am Ende noch einmal", async () => {
    const token = await t.token(["kontakte:lesen"]);
    await t.sql`insert into contacts (name, updated_at) select 'Kontakt ' || i, '2026-05-01T00:00:00Z'::timestamptz + make_interval(secs => (i / 3)) from generate_series(1, 11) i`;
    const pfad = `/kontakte?updatedSince=${VOR}&limit=4`;
    const erste: Seite = await ruf(token, "GET", pfad);
    expect([erste.data.length, erste.total, typeof erste.nextCursor]).toEqual([4, 12, "string"]);
    // Jemand ändert einen schon gelesenen Kontakt: Mit offset rutschte jetzt alles eine Zeile vor, und eine fehlte
    await t.sql`update contacts set updated_at = now() + interval '1 minute' where id = ${erste.data[1]!.id}`;
    const alle = [...erste.data];
    for (const seite of await rest(token, pfad, erste.nextCursor)) alle.push(...seite.data);
    const anzahl = await t.sql`select id from contacts`;
    expect(new Set(alle.map(({ id }) => id)).size).toBe(anzahl.length);
    expect(alle).toHaveLength(anzahl.length + 1);
    expect(alle.at(-1)!.id).toBe(erste.data[1]!.id);
  }, 60_000);

  async function rest(token: string, pfad: string, cursor: string | null): Promise<Seite[]> {
    if (!cursor) return [];
    const seite: Seite = await ruf(token, "GET", `${pfad}&cursor=${cursor}`);
    return [seite, ...(await rest(token, pfad, seite.nextCursor))];
  }

  it("blättert jede Liste mit updatedSince über cursor und lehnt offset, sort und einen losen cursor ab", async () => {
    const token = await t.token([
      "kontakte:lesen",
      "artikel:lesen",
      "rechnungen:lesen",
      "angebote:lesen",
      "auftragsbestaetigungen:lesen",
      "lieferscheine:lesen",
      "belege:lesen",
    ]);
    const cursor = `2026-05-01T00:00:00.000000Z_${crypto.randomUUID()}`;
    for (const liste of ["kontakte", "artikel", "rechnungen", "angebote", "auftragsbestaetigungen", "lieferscheine", "belege", "dokumente"]) {
      const status = async (query: string) => (await t.call(token, "GET", `/${liste}?${query}`)).status;
      expect(await ruf(token, "GET", `/${liste}?updatedSince=${VOR}`), liste).toMatchObject({ nextCursor: null });
      expect(await ruf(token, "GET", `/${liste}`), liste).not.toHaveProperty("nextCursor");
      expect(
        [
          await status(`updatedSince=${VOR}&cursor=${cursor}`),
          await status(`updatedSince=${VOR}&offset=1`),
          await status(`updatedSince=${VOR}&sort=number`),
          await status(`cursor=${cursor}`),
          await status(`updatedSince=${VOR}&cursor=2026-13-01T00:00:00.000000Z_${crypto.randomUUID()}`),
          await status("sort=-updatedAt&offset=1"),
        ],
        liste,
      ).toEqual([200, 400, 400, 400, 400, 200]);
    }
  }, 60_000);

  it("kennt „als versendet markiert“, Ratenzahlung, stornierte Lieferscheine und Rechnungen zur Bestätigung als Änderung", async () => {
    const token = await t.token(
      ["rechnungen:entwuerfe", "rechnungen:festschreiben", "auftragsbestaetigungen:anlegen", "lieferscheine:entwuerfe", "lieferscheine:festschreiben"],
      "*",
      { finalizeUnpaid: true },
    );
    const rechnung = (await ruf(token, "POST", "/rechnungen", { contactId: kunde, issueDate: "2026-01-05", serviceFrom: "2026-01-05", lines: [zeile] })).id;
    await ruf(token, "POST", `/rechnungen/${rechnung}/festschreiben`, {});
    const ab = (await ruf(token, "POST", "/auftragsbestaetigungen", { contactId: kunde, lines: [zeile], externalSource: "shop", externalId: "1" })).id;
    const note = (await ruf(token, "POST", "/lieferscheine", { orderConfirmationId: ab })).id;
    await ruf(token, "POST", `/lieferscheine/${note}/festschreiben`, {});
    /** Was sich in dieser Liste durch die Aktion ändert */
    const durch = async (liste: string, aktion: () => Promise<unknown>) => {
      const [{ jetzt }] = (await t.sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as jetzt`) as unknown as [
        { jetzt: string },
      ];
      expect((await ruf(token, "GET", `/${liste}?updatedSince=${jetzt}`)).total, liste).toBe(0);
      await aktion();
      return ((await ruf(token, "GET", `/${liste}?updatedSince=${jetzt}`)) as Seite).data.map(({ id }) => id);
    };
    const vereinbaren = () =>
      t.sql`insert into installment_plans (invoice_id, agreed_on, installments, pdf_sha256)
        values (${rechnung}, '2026-02-01', '[{"dueDate":"2026-03-01","amount":1190},{"dueDate":"2026-04-01","amount":1190}]', 'x')`;
    const markieren = () => rechnungen.markDispatched(AKTEUR, { invoiceId: rechnung, sentOn: "2026-01-06", channel: "post" }, "2026-02-01");
    expect(await durch("rechnungen", markieren)).toEqual([rechnung]);
    expect(await durch("rechnungen", () => rechnungen.unmarkDispatched(AKTEUR, rechnung))).toEqual([rechnung]);
    expect(await durch("rechnungen", vereinbaren)).toEqual([rechnung]);
    expect(await durch("rechnungen", () => t.sql`update installment_plans set lifted_on = '2026-02-10'`)).toEqual([rechnung]);
    expect(await durch("lieferscheine", () => rechnungen.cancelDeliveryNote(AKTEUR, note, "2026-12-01"))).toEqual([note]);
    const neu = (await ruf(token, "POST", "/lieferscheine", { orderConfirmationId: ab })).id;
    await ruf(token, "POST", `/lieferscheine/${neu}/festschreiben`, {});
    expect(await durch("auftragsbestaetigungen", () => rechnungen.cancelDeliveryNote(AKTEUR, neu, "2026-12-01"))).toEqual([ab]);
    expect(await durch("auftragsbestaetigungen", () => ruf(token, "POST", `/auftragsbestaetigungen/${ab}/rechnung`, {}))).toEqual([ab]);
  }, 60_000);

  it("liest für eine Seite nur ihre Belege, sortiert Nummern nach ihrem Wert und zählt alle", async () => {
    const token = await t.token(["rechnungen:entwuerfe"]);
    await t.sql`insert into invoices (status, kind, contact_id, issue_date, due_date, number, net, tax, gross)
      select 'draft', 'rechnung', ${kunde}, '2026-01-01'::date + i, '2026-02-01'::date + i, null, 100, 19, i * 119 from generate_series(1, 30) i`;
    const brutto = async (query: string) => {
      const { data, total } = await ruf(token, "GET", `/rechnungen?${query}`);
      return { total, gross: (data as { gross: number }[]).map(({ gross }) => gross / 119) };
    };
    expect(await brutto("sort=-gross&limit=2&offset=1")).toEqual({ total: 30, gross: [29, 28] });
    expect(await brutto("limit=3")).toEqual({ total: 30, gross: [30, 29, 28] });
    expect(await brutto("dateTo=2026-01-05&sort=dueDate&limit=2")).toEqual({ total: 4, gross: [1, 2] });
    expect((await ruf(token, "GET", "/dokumente?limit=1")).total).toBe(30);
    // Mit sort=dueDate prüft die Datenbank vorab, was überfällig ist: hier nichts, denn es sind Entwürfe
    expect(gelesen.ids.filter((n) => n > 0)).toEqual([2, 3, 2, 1]);

    const nummern = await t.token(["kontakte:lesen"]);
    await t.sql`insert into contacts (name, kundennummer) values ('A', 'K-10'), ('B', 'K-9'), ('C', 'k-100')`;
    const kontakte: Seite = await ruf(nummern, "GET", "/kontakte?sort=number&limit=3");
    expect([kontakte.data.map(({ name }) => name), kontakte.total]).toEqual([["B", "A", "C"], 4]);
  }, 60_000);

  it("führt eine Rechnung mit Ratenzahlung nach ihrer nächsten Rate, auch beim Filtern nach überfällig", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben"], "*", { finalizeUnpaid: true });
    const ids: string[] = [];
    for (const issueDate of ["2026-01-05", "2026-01-06"]) {
      const { id } = await ruf(token, "POST", "/rechnungen", { contactId: kunde, issueDate, serviceFrom: issueDate, lines: [zeile] });
      ids.push((await ruf(token, "POST", `/rechnungen/${id}/festschreiben`, {})).id);
    }
    await t.sql`insert into installment_plans (invoice_id, agreed_on, installments, pdf_sha256)
      values (${ids[0]!}, '2026-02-01', '[{"dueDate":"2098-03-01","amount":1190},{"dueDate":"2098-04-01","amount":1190}]', 'x')`;
    const auswahl = async (query: string) => ((await ruf(token, "GET", `/rechnungen?${query}`)) as Seite).data.map(({ id }) => ids.indexOf(id));
    expect(await auswahl("overdue=true")).toEqual([1]);
    expect(await auswahl("overdue=false")).toEqual([0]);
    expect(await auswahl("sort=-dueDate")).toEqual([0, 1]);
  }, 60_000);
});
