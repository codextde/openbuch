import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rechte } from "../../../openbuch/rechte/bereiche.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Rechte je Person: Einladung mit Rechten, Prüfung in der echten Middleware und an Routen, Ändern beendet Sitzungen und
 * steht im Änderungsprotokoll, Verwalten ohne Inhaber zu sein geht nicht über die eigenen Rechte hinaus.
 */

const request = vi.hoisted(() => ({ headers: new Headers(), status: 200 }));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => request.headers,
  setResponseStatus: (status: number) => {
    request.status = status;
  },
  setResponseHeader: () => {},
}));

describe.skipIf(!testDatabaseUrl)("Rechte je Person (Postgres)", () => {
  let sql: postgres.Sql;
  let auth: typeof import("../../auth.ts").auth;
  let zugang: typeof import("./index.ts");
  let middleware: typeof import("../../middleware.ts");
  let rollen: typeof import("../../rollen.ts");
  let withActor: typeof import("../../db/actor.ts").withActor;
  let setupCode: string;
  type Konto = { id: string; cookie: string; signedInAt: Date };
  let erika: Konto;
  /** Ob der Handler der letzten Function das Recht „Lohn“ in seiner Sicht hatte */
  let siehtLohn: boolean | undefined;

  const password = "ein-sehr-langes-passwort";
  const mail = (name: string) => `${name.toLowerCase()}@example.de`;
  const cookieOf = (headers: Headers) =>
    headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

  async function signUp(name: string, headers: Record<string, string>): Promise<Konto> {
    const { headers: response, response: body } = await auth().api.signUpEmail({
      body: { name, email: mail(name), password },
      headers: new Headers(headers),
      returnHeaders: true,
    });
    return { id: body.user.id, cookie: cookieOf(response), signedInAt: new Date() };
  }
  const anmelden = async (name: string) =>
    cookieOf((await auth().api.signInEmail({ body: { email: mail(name), password }, headers: new Headers(), returnHeaders: true })).headers);
  async function einladen(name: string, rechte: Rechte, role: "mitarbeiter" | "steuerberatung" | "vertrieb" = "mitarbeiter", von = erika) {
    const { token } = await zugang.createInvitation(von.id, { label: name, role, rechte });
    return signUp(name, { "x-haben-einladung": token });
  }

  /** Ruft die echte Middleware auf wie der Build, mit den Angaben der Funktion; die Ansicht des Handlers oder der Status */
  async function ruft(
    { cookie }: Konto,
    id: string,
    method: "GET" | "POST" = "GET",
    art: "authMiddleware" | "readMiddleware" | "verkaufMiddleware" = "authMiddleware",
  ) {
    request.headers = new Headers({ cookie });
    request.status = 200;
    const [datei, name] = id.split(":");
    const server = (middleware[art] as unknown as { options: { server: (opts: unknown) => Promise<unknown> } }).options.server;
    const next = async ({ context }: { context: { user: import("../../rollen.ts").SessionUser } }) => {
      siehtLohn = sichtDerAnfrage()("lohn");
      return {
        ansicht: context.user.role,
        schreibt: await withActor(context.user.id, (tx) => tx.execute("select 1")).then(
          () => true,
          () => false,
        ),
      };
    };
    return server({ next, method, serverFnMeta: { id: "x", name, filename: `src/server/functions/${datei}.ts` } }).catch(() => request.status);
  }
  const route = async ({ cookie }: Konto, pfad: string, method = "GET") => {
    const antwort = await rollen.requireUser(new Request(`http://localhost:3000/api/${pfad}`, { method, headers: { cookie } }), "inhaber");
    return antwort instanceof Response ? antwort.status : antwort.role;
  };
  const protokoll = () =>
    sql`select actor, action, new_value->>'bereich' as neu, new_value->>'stufe' as stufe, old_value->>'bereich' as alt from audit_log where table_name = 'openbuch_rechte' order by seq`;

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ auth } = await import("../../auth.ts"));
    zugang = await import("./index.ts");
    middleware = await import("../../middleware.ts");
    rollen = await import("../../rollen.ts");
    ({ withActor } = await import("../../db/actor.ts"));
    setupCode = (await import("../../setup-code.ts")).setupCode();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate "user", invitations, password_reset_links, company, employees cascade`;
    erika = await signUp("Erika", { "x-haben-setup-code": setupCode });
  });

  it("eine Einladung gibt genau ihre Rechte; der Server prüft jede Funktion danach", async () => {
    const tom = await einladen("Tom", { belege: "bearbeiten", bank: "lesen" });
    expect(await ruft(tom, "documents:saveDocument", "POST")).toEqual({ ansicht: "inhaber", schreibt: true });
    expect(await ruft(tom, "documents:bookDocumentFn", "POST")).toBe(403);
    expect(await ruft(tom, "bank:getBankOverview")).toEqual({ ansicht: "inhaber", schreibt: false });
    expect(await ruft(tom, "bank-zuordnen:allocateTransaction", "POST")).toBe(403);
    expect(await ruft(tom, "lohn:getLohn")).toBe(403);
    expect(await ruft(tom, "journal:getJournal", "GET", "readMiddleware")).toBe(403);
    // Nicht eingetragen oder nur für Inhaber: gesperrt, auch mit allen Rechten
    expect(await ruft(tom, "documents:gibtEsNicht")).toBe(403);
    expect(await ruft(tom, "mcp:getMcpSettings")).toBe(403);
    expect([await route(tom, "bankbeleg/x"), await route(tom, "lohn/abrechnung/x"), await route(tom, "hochladen", "POST")]).toEqual([
      "inhaber",
      403,
      "inhaber",
    ]);
  });

  it("jede Function läuft mit der Sicht der Person: Lohn nur mit dem Recht", async () => {
    const buch = await einladen("Tom", { buchhaltung: "bearbeiten" });
    const lohn = await einladen("Lena", { buchhaltung: "lesen", lohn: "lesen" });
    const kanzlei = await einladen("Kanzlei", {}, "steuerberatung");
    const gesehen = [];
    for (const konto of [buch, lohn, kanzlei, erika]) {
      await ruft(konto, "journal:getJournal", "GET", "readMiddleware");
      gesehen.push(siehtLohn);
    }
    expect(gesehen).toEqual([false, true, false, true]);
  });

  it("Steuerberatung und „vertrieb“ ohne einzelne Rechte behalten ihren bisherigen Zugriff", async () => {
    const kanzlei = await einladen("Kanzlei", {}, "steuerberatung");
    expect(await ruft(kanzlei, "journal:getJournal", "GET", "readMiddleware")).toEqual({ ansicht: "steuerberatung", schreibt: false });
    expect(await ruft(kanzlei, "bank:getBankOverview")).toBe(403);
    expect(await ruft(kanzlei, "journal:createManualEntryFn", "POST")).toBe(403);
    const vera = await einladen("Vera", {}, "vertrieb");
    expect(await ruft(vera, "quotes:saveQuoteDraft", "POST", "verkaufMiddleware")).toEqual({ ansicht: "vertrieb", schreibt: true });
    expect(await ruft(vera, "journal:getJournal", "GET", "readMiddleware")).toBe(403);
    expect(await ruft(vera, "contacts:getContacts")).toBe(403);
  });

  it("die Steuerberatung arbeitet nur mit zweitem Faktor oder Passkey, sonst liest sie", async () => {
    const kanzlei = await einladen("Kanzlei", { buchhaltung: "bearbeiten", bank: "bearbeiten", buchen: "bearbeiten" }, "steuerberatung");
    expect(await ruft(kanzlei, "journal:createManualEntryFn", "POST")).toBe(403);
    expect(await ruft(kanzlei, "bank:getBankOverview")).toEqual({ ansicht: "inhaber", schreibt: false });
    expect(await ruft(kanzlei, "documents:bookDocumentFn", "POST")).toBe(403);
    await sql`update session set login_method = 'passkey' where user_id = ${kanzlei.id}`;
    expect(await ruft(kanzlei, "journal:createManualEntryFn", "POST")).toEqual({ ansicht: "inhaber", schreibt: true });
    expect(await ruft(kanzlei, "documents:bookDocumentFn", "POST")).toEqual({ ansicht: "inhaber", schreibt: true });
    // Ihr Lesezugang bleibt daneben, auch wo sie kein Recht hat
    expect(await ruft(kanzlei, "documents:getDocuments", "GET", "readMiddleware")).toEqual({ ansicht: "steuerberatung", schreibt: false });
  });

  it("Ändern gilt sofort, beendet die Sitzungen und steht mit dem Handelnden im Protokoll", async () => {
    const tom = await einladen("Tom", { belege: "bearbeiten", bank: "bearbeiten" });
    expect(await zugang.aendereRechte(erika, { userId: tom.id, role: "mitarbeiter", rechte: { belege: "lesen", kasse: "bearbeiten" } })).toEqual({
      geaendert: true,
    });
    expect(await sql`select 1 from session where user_id = ${tom.id}`).toHaveLength(0);
    expect(await ruft(tom, "bank:getBankOverview")).toBe(401);
    tom.cookie = await anmelden("Tom");
    expect(await ruft(tom, "bank:getBankOverview")).toBe(403);
    expect(await ruft(tom, "cash:getCashBook")).toEqual({ ansicht: "inhaber", schreibt: true });
    const eintraege = await protokoll();
    expect(eintraege.filter((e) => e.actor === erika.id)).toMatchObject([
      { action: "DELETE", alt: "bank" },
      { action: "UPDATE", neu: "belege", stufe: "lesen" },
      { action: "INSERT", neu: "kasse", stufe: "bearbeiten" },
    ]);
    // Dasselbe noch einmal ändert nichts und meldet niemanden ab
    expect(await zugang.aendereRechte(erika, { userId: tom.id, role: "mitarbeiter", rechte: { kasse: "bearbeiten", belege: "lesen" } })).toEqual({
      geaendert: false,
    });
    expect(await sql`select 1 from session where user_id = ${tom.id}`).toHaveLength(1);
  });

  it("die Rolle wechselt zwischen den Zugängen ohne Inhaberrechte, nie zum Inhaber oder weg davon", async () => {
    const vera = await einladen("Vera", {}, "vertrieb");
    await zugang.aendereRechte(erika, { userId: vera.id, role: "mitarbeiter", rechte: { verkauf: "bearbeiten", lohn: "lesen" } });
    expect(await sql`select role from "user" where id = ${vera.id}`).toEqual([{ role: "mitarbeiter" }]);
    expect(await sql`select 1 from session where user_id = ${vera.id}`).toHaveLength(0);
    // Zurück: Rechte, die es für die Rolle nicht gibt, verschwinden
    await zugang.aendereRechte(erika, { userId: vera.id, role: "vertrieb", rechte: { lohn: "bearbeiten" } });
    expect(await sql`select 1 from openbuch_rechte where user_id = ${vera.id}`).toHaveLength(0);
    await expect(sql`update "user" set role = 'inhaber' where id = ${vera.id}`).rejects.toThrow(/lässt sich nicht ändern/);
    await expect(sql`update "user" set role = 'mitarbeiter' where id = ${erika.id}`).rejects.toThrow(/lässt sich nicht ändern/);
    await expect(sql`insert into openbuch_rechte (user_id, bereich, stufe) values (${erika.id}, 'bank', 'lesen')`).rejects.toThrow(/nur für Mitarbeiter/);
    await expect(sql`truncate openbuch_rechte`).rejects.toThrow();
  });

  it("neue Rechte brauchen eine frische Anmeldung, Wegnehmen geht immer; die eigenen und die eines Inhabers nie", async () => {
    const tom = await einladen("Tom", { belege: "bearbeiten" });
    const alt = { id: erika.id, signedInAt: new Date(Date.now() - 10 * 60_000) };
    await expect(zugang.aendereRechte(alt, { userId: tom.id, role: "mitarbeiter", rechte: { belege: "bearbeiten", lohn: "lesen" } })).rejects.toThrow(
      /fünf Minuten/,
    );
    await zugang.aendereRechte(alt, { userId: tom.id, role: "mitarbeiter", rechte: { belege: "lesen" } });
    await expect(zugang.aendereRechte(erika, { userId: erika.id, role: "mitarbeiter", rechte: { belege: "lesen" } })).rejects.toThrow(/eigenen Rechte/);
    await expect(zugang.aendereRechte(erika, { userId: tom.id, role: "mitarbeiter", rechte: {} })).rejects.toThrow(/mindestens ein Recht/);
    const max = await signUp("Max", { "x-haben-einladung": (await zugang.createInvitation(erika.id, { label: "Max", role: "inhaber" })).token });
    await expect(zugang.aendereRechte(erika, { userId: max.id, role: "mitarbeiter", rechte: { belege: "lesen" } })).rejects.toThrow(/immer alle Rechte/);
  });

  it("wer Zugänge verwaltet, gibt nicht mehr, als er selbst darf, und kommt an keinen stärkeren Zugang heran", async () => {
    const petra = await einladen("Petra", { zugaenge: "bearbeiten", belege: "bearbeiten", bank: "lesen" });
    const lola = await einladen("Lola", { lohn: "bearbeiten" });
    expect(await ruft(petra, "zugang:getZugaenge")).toMatchObject({ ansicht: "inhaber" });
    const tom = await einladen("Tom", { belege: "lesen", bank: "lesen" }, "mitarbeiter", petra);
    await zugang.aendereRechte(petra, { userId: tom.id, role: "mitarbeiter", rechte: { belege: "bearbeiten" } });
    const zuViel = /nicht mehr dürfen als du/;
    await expect(zugang.aendereRechte(petra, { userId: tom.id, role: "mitarbeiter", rechte: { bank: "bearbeiten" } })).rejects.toThrow(zuViel);
    await expect(zugang.createInvitation(petra.id, { label: "X", role: "inhaber" })).rejects.toThrow(zuViel);
    await expect(zugang.createInvitation(petra.id, { label: "X", role: "steuerberatung" })).rejects.toThrow(zuViel);
    await expect(zugang.createPasswordLink(petra.id, lola.id)).rejects.toThrow(zuViel);
    await expect(zugang.lockAccount(petra.id, erika.id)).rejects.toThrow(zuViel);
    await expect(zugang.removeAccount(petra.id, lola.id)).rejects.toThrow(zuViel);
    await zugang.lockAccount(petra.id, tom.id);
    // Ohne das Recht geht nichts davon, und die offenen Einladungen der Person gelten nicht mehr
    const { token } = await zugang.createInvitation(petra.id, { label: "Offen", role: "mitarbeiter", rechte: { belege: "lesen" } });
    await zugang.aendereRechte(erika, { userId: petra.id, role: "mitarbeiter", rechte: { belege: "bearbeiten" } });
    await expect(zugang.unlockAccount(petra.id, tom.id)).rejects.toThrow(/nur ein aktiver Inhaber/);
    await expect(signUp("Offen", { "x-haben-einladung": token })).rejects.toThrow(/Einladung ist ungültig/);
  });

  it("wer den Lohn nicht sieht, erfährt nicht, an wen die Einladung eines Mitarbeiters ging", async () => {
    const [mitarbeiter] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (1, 'Max', 'Beispiel', '1980-04-12', 'beschaeftigt', 400000, '2024-01-01') returning id`;
    const eigene = await zugang.createInvitation(erika.id, { label: "Büro", role: "mitarbeiter", rechte: { belege: "lesen" } });
    const unterlagen = { employeeId: mitarbeiter!.id as string, bis: null };
    const max = await zugang.createInvitation(erika.id, { label: "Meine Unterlagen", role: "mitarbeiter" }, new Date(), undefined, unterlagen);
    for (const { id } of [eigene, max])
      await sql`insert into openbuch_einladungen (id, email, versandt_at) values (${id}, 'max@example.de', now()) on conflict (id) do update set email = excluded.email, versandt_at = excluded.versandt_at`;
    const versand = { email: "max@example.de", versandtAt: expect.any(Date) };
    expect((await zugang.rechteUebersicht(true)).einladungen).toMatchObject({ [eigene.id]: versand, [max.id]: versand });
    expect((await zugang.rechteUebersicht(false)).einladungen).toMatchObject({ [eigene.id]: versand, [max.id]: { email: null, versandtAt: null } });
  });

  it("ein alter Link für das Passwort gilt nach jeder Änderung der Rechte nicht mehr", async () => {
    const { redeemPasswordLink } = await import("../../passwort-link.ts");
    const petra = await einladen("Petra", { zugaenge: "bearbeiten", belege: "bearbeiten" });
    const tom = await einladen("Tom", { belege: "lesen" }, "mitarbeiter", petra);
    const link = await zugang.createPasswordLink(petra.id, tom.id);
    await zugang.aendereRechte(erika, { userId: tom.id, role: "mitarbeiter", rechte: { belege: "lesen", lohn: "bearbeiten" } });
    expect(await redeemPasswordLink(link.token, "winter-kiesel-boot-tasse")).toBe(false);
    expect(await zugang.openPasswordLinks()).toEqual([]);
  });

  it("wer Zugänge verwaltet und irgendein Recht verliert, lässt mit alten Einladungen und Links niemanden mehr herein", async () => {
    const { redeemPasswordLink } = await import("../../passwort-link.ts");
    const petra = await einladen("Petra", { zugaenge: "bearbeiten", belege: "bearbeiten", lohn: "bearbeiten" });
    const lena = await einladen("Lena", { lohn: "lesen" });
    const einladung = await zugang.createInvitation(petra.id, { label: "Offen", role: "mitarbeiter", rechte: { lohn: "bearbeiten" } });
    const link = await zugang.createPasswordLink(petra.id, lena.id);
    // Ein Recht dazu lässt beides gelten
    await zugang.aendereRechte(erika, {
      userId: petra.id,
      role: "mitarbeiter",
      rechte: { zugaenge: "bearbeiten", belege: "bearbeiten", lohn: "bearbeiten", bank: "lesen" },
    });
    expect(await zugang.openPasswordLinks()).toHaveLength(1);
    await zugang.aendereRechte(erika, { userId: petra.id, role: "mitarbeiter", rechte: { zugaenge: "bearbeiten", belege: "bearbeiten", bank: "lesen" } });
    await expect(signUp("Offen", { "x-haben-einladung": einladung.token })).rejects.toThrow(/Einladung ist ungültig/);
    expect(await redeemPasswordLink(link.token, "winter-kiesel-boot-tasse")).toBe(false);
  });

  it("ein entfernter Zugang nimmt seine Rechte mit, im Protokoll bleiben sie", async () => {
    const tom = await einladen("Tom", { belege: "bearbeiten" });
    await zugang.removeAccount(erika.id, tom.id);
    expect(await sql`select 1 from openbuch_rechte`).toHaveLength(0);
    expect((await protokoll()).at(-1)).toMatchObject({ actor: erika.id, action: "DELETE", alt: "belege" });
  });
});
