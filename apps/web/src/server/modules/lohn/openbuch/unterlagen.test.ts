import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rechte } from "../../../../openbuch/rechte/bereiche.ts";
import type { LeseAnfrage } from "../../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { pdfText } from "../../rechnungen/test-pdf-text.ts";
import type { EmployeeInput } from "../employees.ts";

/*
 * „Meine Unterlagen“: Ein Mitarbeiter legt über die Einladung seinen Zugang an und sieht nur die eigenen, festgeschriebenen
 * Abrechnungen und übermittelten Bescheinigungen. Alles andere bleibt zu, auch auf Umwegen über Zugänge und Links.
 */

const MAX: EmployeeInput = {
  ...{ vorname: "Max", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1980-04-12" },
  ...{ steuerId: "47291830467", steuerklasse: 1, konfession: null, art: "beschaeftigt", monatsgehalt: 4000_00, krankenversicherung: "gesetzlich" },
  ...{ zusatzbeitrag: 290, krankenkasse: "Techniker Krankenkasse", krankenkasseBetriebsnummer: "15027365", kinderlosenzuschlag: false, kinderUnter25: 1 },
  ...{ u1Satz: 160, u2Satz: 44, personengruppe: "101", beitragsgruppen: "1111", taetigkeitsschluessel: "431143111", svNummer: "12120480m123" },
  ...{ statusfeststellung: "", eintritt: "2024-01-01", austritt: "2026-03-31", iban: "DE89 3704 0044 0532 0130 00" },
};
const MIA: EmployeeInput = { ...MAX, vorname: "Mia", nachname: "Aushilfe", steuerId: "57549285017", monatsgehalt: 3000_00, svNummer: "12120480w123" };
const HEUTE = "2026-04-15";
const ZU_VIEL = "Du kannst nur Zugänge verwalten, die nicht mehr dürfen als du.";

describe.skipIf(!testDatabaseUrl)("Meine Unterlagen (Postgres)", { timeout: 60_000 }, () => {
  type Konto = { id: string; cookie: string };
  let sql: postgres.Sql;
  let auth: typeof import("../../../auth.ts").auth;
  let zugang: typeof import("../../zugang/index.ts");
  let lohn: typeof import("../index.ts");
  let setupCode: string;
  let erika: Konto;
  let max: string;
  let mia: string;

  async function signUp(name: string, headers: Record<string, string>): Promise<Konto> {
    const { headers: response, response: body } = await auth().api.signUpEmail({
      body: { name, email: `${name.toLowerCase()}@example.de`, password: "ein-sehr-langes-passwort" },
      headers: new Headers(headers),
      returnHeaders: true,
    });
    const cookie = response
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    return { id: body.user.id, cookie };
  }
  const nehmeAn = (name: string, { token }: { token: string }) => signUp(name, { "x-haben-einladung": token });
  const einladen = async (employeeId: string, bis: string | null = null, von = erika) =>
    zugang.createInvitation(von.id, { label: "Meine Unterlagen", role: "mitarbeiter" }, new Date(), await zugang.einladungErsetzt(employeeId), {
      employeeId,
      bis,
    });
  const kollege = async (name: string, rechte: Rechte, role: "mitarbeiter" | "vertrieb" | "steuerberatung" = "mitarbeiter") =>
    nehmeAn(name, await zugang.createInvitation(erika.id, { label: name, role, rechte }));

  const get = async (route: { Route: unknown }, { cookie }: Konto, params: Record<string, string>) => {
    const { handlers } = (route.Route as { options: { server: { handlers: { GET: (a: LeseAnfrage<string>) => Promise<Response> } } } }).options.server;
    return handlers.GET({ request: new Request(`http://localhost:3000${pfadVon(params)}`, { headers: { cookie } }), params });
  };
  const pfadVon = ({ id, jahr }: Record<string, string>) => (id ? `/api/meine-unterlagen/abrechnung/${id}` : `/api/meine-unterlagen/bescheinigung/${jahr}`);
  const pdf = async (konto: Konto, id: string) => get(await import("../../../../routes/api/meine-unterlagen/abrechnung.$id.ts"), konto, { id });
  const bescheinigung = async (konto: Konto) => get(await import("../../../../routes/api/meine-unterlagen/bescheinigung.$jahr.ts"), konto, { jahr: "2026" });
  const abrechnungen = (employeeId: string, fertig: boolean) =>
    sql<{ id: string }[]>`select id from payslips where employee_id = ${employeeId} and (locked_at is not null) = ${fertig} order by month`;

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ auth } = await import("../../../auth.ts"));
    zugang = await import("../../zugang/index.ts");
    lohn = await import("../index.ts");
    setupCode = (await import("../../../setup-code.ts")).setupCode();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate lstb_submissions, journal_lines, journal_entries, year_closings, payslip_cancellations, payslips, payroll_runs, sv_portal_filings, employees, "user", invitations,
      password_reset_links, company, openbuch_einstellungen cascade`;
    erika = await signUp("Erika", { "x-haben-setup-code": setupCode });
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, finanzamt, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'Finanzamt Bremen', 'SKR03', 'ist', 'gmbh')
      on conflict (id) do update set name = excluded.name, bundesland = excluded.bundesland, steuernummer = excluded.steuernummer, rechtsform = excluded.rechtsform`;
    max = await lohn.saveEmployee(erika.id, null, MAX);
    mia = await lohn.saveEmployee(erika.id, null, MIA);
    await lohn.abrechnen(erika.id, { year: 2026, month: 1, zahltag: "2026-01-28" });
    for (const { id } of await sql<{ id: string }[]>`select id from payslips`) await lohn.festschreiben(erika.id, { id, gegengeprueft: true }, "2026-01-28");
    await lohn.abrechnen(erika.id, { year: 2026, month: 2, zahltag: "2026-02-28" });
  }, 60_000);

  it("zeigt Meldungen zur Sozialversicherung nach dem Vermerk „abgegeben“, nur die eigenen und mit dem Inhalt von damals (§ 28a Abs. 5 SGB IV)", async () => {
    const sv = await import("../../sv-meldungen/index.ts");
    const { ladeDokumente } = await import("../../personalakte/dokumente.ts");
    const konto = await nehmeAn("Max", await einladen(max));
    const anmeldung = (employeeId: string) => ({ gegenstand: `anmeldung:${employeeId}:2024-01-01`, datum: "2026-02-02" });
    const id = await sv.vermerken(erika.id, anmeldung(max), HEUTE, {
      bytes: new TextEncoder().encode("%PDF-1.4\n% Protokoll\n%%EOF\n"),
      filename: "protokoll.pdf",
    });
    const fremde = await sv.vermerken(erika.id, anmeldung(mia), HEUTE);
    // Zur Unfallversicherung bekommt die Person nichts
    await sv.vermerken(erika.id, { gegenstand: `uv:${max}:2026`, datum: HEUTE }, HEUTE);
    // Eine spätere Änderung der Stammdaten ändert den Inhalt der Meldung nicht
    await lohn.saveEmployee(erika.id, max, { ...MAX, nachname: "Neuer-Name" });
    const meldungen = async () => (await lohn.meineUnterlagen(konto.id, HEUTE))!.meldungen;
    expect(await meldungen()).toEqual([{ id, titel: "Anmeldung Max Beispiel (Beginn 01.01.2024)", datum: "2026-02-02" }]);
    const text = pdfText((await lohn.meineMeldung(konto.id, id, HEUTE))!.pdf);
    for (const erwartet of ["10 Beginn der Beschäftigung", "12120480M123", "15027365", "Beispiel", "431143111", "02.02.2026"]) expect(text).toContain(erwartet);
    expect(text).not.toContain("Neuer-Name");
    expect(await lohn.meineMeldung(konto.id, fremde, HEUTE)).toBeNull();
    expect((await ladeDokumente(undefined, max)).filter((d) => d.schluessel.endsWith(id)).map((d) => [d.art, d.adresse])).toEqual([
      ["meldebescheinigung", `/api/lohn/meldebescheinigung/${id}`],
      ["svprotokoll", `/api/sv-protokoll/${id}`],
    ]);

    const neu = await sv.vermerken(erika.id, anmeldung(max), HEUTE);
    expect((await meldungen()).map((m) => m.id)).toEqual([neu]);
    expect(pdfText((await lohn.meldebescheinigungPdf(id, HEUTE))!.pdf)).toContain("Ersetzt");
    await sv.zuruecknehmen(erika.id, { id: neu, grund: "versehentlich" }, HEUTE);
    expect((await meldungen()).map((m) => m.id)).toEqual([id]);
    expect(await lohn.meldebescheinigungPdf(neu, HEUTE)).toBeNull();
  });

  it("die Einladung öffnet nur die eigenen fertigen Abrechnungen, sonst nichts", async () => {
    const konto = await nehmeAn("Max", await einladen(max));
    const [[eigene], [fremde], [entwurf]] = await Promise.all([abrechnungen(max, true), abrechnungen(mia, true), abrechnungen(max, false)]);
    const unterlagen = await lohn.meineUnterlagen(konto.id, HEUTE);
    expect(unterlagen).toMatchObject({ name: "Max Beispiel", bis: null, bescheinigungen: [] });
    expect(unterlagen!.abrechnungen.map(({ id, month, storniert }) => ({ id, month, storniert }))).toEqual([{ id: eigene!.id, month: 1, storniert: false }]);
    const antwort = await pdf(konto, eigene!.id);
    expect(antwort.status).toBe(200);
    expect(
      Buffer.from(await antwort.arrayBuffer())
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    expect((await pdf(konto, fremde!.id)).status).toBe(404);
    expect((await pdf(konto, entwurf!.id)).status).toBe(404);
    expect((await pdf({ id: "", cookie: "" }, eigene!.id)).status).toBe(401);
    // Die Wege der Lohnseiten bleiben zu, auch für die eigene Abrechnung
    const { requireUser } = await import("../../../rollen.ts");
    const status = async (pfad: string) => {
      const antwort = await requireUser(new Request(`http://localhost:3000/api/${pfad}`, { headers: { cookie: konto.cookie } }), "inhaber");
      return antwort instanceof Response ? antwort.status : "offen";
    };
    for (const pfad of [`lohn/abrechnung/${eigene!.id}`, `lohn/lohnkonto/${max}/2026/pdf`, "logo", "belege-zip"]) expect(await status(pfad), pfad).toBe(403);
    // Auch der Inhaber sieht hier nur eigene; er hat keine
    expect((await pdf(erika, eigene!.id)).status).toBe(404);
    expect(await lohn.meineUnterlagen(erika.id, HEUTE)).toBeNull();
  });

  it("nach dem letzten Tag und nach dem Trennen ist nichts mehr da", async () => {
    const konto = await nehmeAn("Max", await einladen(max, "2026-04-14"));
    const [eigene] = await abrechnungen(max, true);
    expect(await lohn.hatEigeneUnterlagen(konto.id, "2026-04-14")).toBe(true);
    expect(await lohn.meineUnterlagen(konto.id, HEUTE)).toBeNull();
    expect(await lohn.meineAbrechnung(konto.id, eigene!.id, HEUTE)).toBeNull();
    await zugang.setzeEnde(erika.id, { employeeId: max, bis: "2026-04-15" });
    expect(await lohn.meineAbrechnung(konto.id, eigene!.id, HEUTE)).not.toBeNull();
    await zugang.trenneMitarbeiter(erika.id, max);
    expect(await lohn.meineUnterlagen(konto.id, "2026-04-01")).toBeNull();
    await expect(zugang.trenneMitarbeiter(erika.id, max)).rejects.toThrow("Lade die Seite neu");
  });

  it("zeigt eine Bescheinigung erst, wenn sie beim Finanzamt ist, und nur dem Betroffenen", async () => {
    const konto = await nehmeAn("Max", await einladen(max));
    const andere = await nehmeAn("Mia", await einladen(mia));
    await lohn.abrechnen(erika.id, { year: 2026, month: 3, zahltag: "2026-03-28" });
    for (const { id } of await sql<{ id: string }[]>`select id from payslips where locked_at is null order by month`)
      await lohn.festschreiben(erika.id, { id, gegengeprueft: true }, HEUTE);
    expect((await bescheinigung(konto)).status).toBe(404);
    await lohn.vermerkeLstb(erika.id, { employeeId: max, year: 2026, art: "neu", datum: HEUTE, transferTicket: "et-1" }, HEUTE);
    expect((await lohn.meineUnterlagen(konto.id, HEUTE))!.bescheinigungen).toEqual([2026]);
    expect((await bescheinigung(konto)).headers.get("content-type")).toBe("application/pdf");
    expect((await bescheinigung(andere)).status).toBe(404);
    expect((await lohn.meineUnterlagen(andere.id, HEUTE))!.bescheinigungen).toEqual([]);
  });

  it("bremst, wer Bescheinigungen am laufenden Band abruft, und nur ihn", async () => {
    const konto = await nehmeAn("Max", await einladen(max));
    const andere = await nehmeAn("Mia", await einladen(mia));
    const status = await Promise.all(Array.from({ length: 30 }, async () => (await bescheinigung(konto)).status));
    expect(status.filter((s) => s === 404)).toHaveLength(20);
    expect(status.filter((s) => s === 429)).toHaveLength(10);
    expect((await bescheinigung(andere)).status).toBe(404);
  });

  it("wer Zugänge verwaltet, aber keinen Lohn sieht, kommt über keinen Umweg an die Abrechnungen", async () => {
    const petra = await kollege("Petra", { zugaenge: "bearbeiten", belege: "bearbeiten" });
    const offen = await einladen(mia);
    const konto = await nehmeAn("Max", await einladen(max));
    await expect(einladen(max, null, petra)).rejects.toThrow("hat schon einen Zugang");
    await expect(zugang.createInvitation(petra.id, { label: "X", role: "mitarbeiter" }, new Date(), undefined, { employeeId: mia, bis: null })).rejects.toThrow(
      ZU_VIEL,
    );
    await expect(zugang.verbindeMitarbeiter(petra.id, { employeeId: mia, userId: petra.id, bis: null })).rejects.toThrow(ZU_VIEL);
    await expect(zugang.createPasswordLink(petra.id, konto.id)).rejects.toThrow(ZU_VIEL);
    await expect(zugang.setzeEnde(petra.id, { employeeId: max, bis: null })).rejects.toThrow(ZU_VIEL);
    await expect(zugang.revokeInvitation(petra.id, offen.id)).rejects.toThrow(ZU_VIEL);
    const lena = await kollege("Lena", { zugaenge: "bearbeiten", lohn: "lesen" });
    expect((await zugang.createPasswordLink(lena.id, konto.id)).token).toBeTruthy();
  });

  it("je Mitarbeiter ein Zugang: Die neue Einladung ersetzt die alte, und wer zu spät kommt, sieht nichts", async () => {
    const alt = await einladen(max);
    const neu = await einladen(max);
    await expect(nehmeAn("Alt", alt)).rejects.toThrow();
    const tom = await kollege("Tom", { verkauf: "bearbeiten" }, "mitarbeiter");
    const link = await zugang.createPasswordLink(erika.id, tom.id);
    await zugang.verbindeMitarbeiter(erika.id, { employeeId: max, userId: tom.id, bis: null });
    expect(await (await import("../../../passwort-link.ts")).redeemPasswordLink(link.token, "winter-kiesel-boot-tasse")).toBe(false);
    const spaet = await nehmeAn("Max", neu);
    expect(await lohn.meineUnterlagen(spaet.id, HEUTE)).toBeNull();
    expect((await lohn.meineUnterlagen(tom.id, HEUTE))!.name).toBe("Max Beispiel");
    await expect(einladen(max)).rejects.toThrow("tom@example.de");
    // Mit den eigenen Unterlagen darf Tom ohne ein weiteres Recht bleiben, sonst nicht
    const ohneRechte = { userId: tom.id, role: "mitarbeiter" as const, rechte: {} };
    expect(await zugang.aendereRechte({ id: erika.id, signedInAt: new Date() }, ohneRechte)).toEqual({ geaendert: true });
    const uwe = await kollege("Uwe", { verkauf: "lesen" });
    await expect(zugang.aendereRechte({ id: erika.id, signedInAt: new Date() }, { ...ohneRechte, userId: uwe.id })).rejects.toThrow("mindestens ein Recht");
  });

  it("verbindet auch „vertrieb“ und Inhaber, aber keine Steuerberatung; entfernt endet beides", async () => {
    const kanzlei = await kollege("Kanzlei", {}, "steuerberatung");
    await expect(zugang.verbindeMitarbeiter(erika.id, { employeeId: max, userId: kanzlei.id, bis: null })).rejects.toThrow("Steuerberatung");
    const vera = await kollege("Vera", {}, "vertrieb");
    await zugang.verbindeMitarbeiter(erika.id, { employeeId: max, userId: vera.id, bis: null });
    await zugang.verbindeMitarbeiter(erika.id, { employeeId: mia, userId: erika.id, bis: null });
    expect((await pdf(vera, (await abrechnungen(max, true))[0]!.id)).status).toBe(200);
    expect((await zugang.mitarbeiterZugangStand(max)).konto).toMatchObject({ userId: vera.id, gesperrt: false });
    expect(await zugang.unterlagenJeZugang()).toEqual({ [vera.id]: "Max Beispiel", [erika.id]: "Mia Aushilfe" });
    await zugang.removeAccount(erika.id, vera.id);
    expect((await zugang.mitarbeiterZugangStand(max)).konto).toBeNull();
  });
});
