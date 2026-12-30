import { once } from "node:events";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { zentraleName } from "./ablage.ts";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "./test-firmen.ts";

/*
 * Was der Inhaber einer Firma mit dem Zugang einer Person tun kann, endet vor deren zweiter Firma. „bert“ ist Inhaber der Zweiten,
 * „ina“ Inhaberin der Ersten, „eve“ zuerst nur in der Zweiten.
 */

describe.skipIf(!testDatabaseUrl)("Zugang einer Person in mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("./kontext.ts");
  let zugang: typeof import("./zugang.ts");
  let eigener: typeof import("./eigener-zugang.ts");
  let verwaltung: typeof import("../modules/zugang/index.ts");
  let links: typeof import("../passwort-link.ts");

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.com', 'inhaber')`;
    test = await zweiteFirma(haupt);
    kontext = await import("./kontext.ts");
    zugang = await import("./zugang.ts");
    eigener = await import("./eigener-zugang.ts");
    verwaltung = await import("../modules/zugang/index.ts");
    links = await import("../passwort-link.ts");
    await test.zentrale`insert into "user" (id, name, email, role) values ('bert', 'Bert', 'bert@example.com', 'mitarbeiter')`;
    await in2(() => zugang.personEintragen("bert", { id: "bert", name: "Bert", email: "bert@example.com" }, "inhaber"));
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);
  const eve = { id: "eve", name: "Eve", email: "eve@example.com" };
  const PASSWORT = "ein-neues-langes-passwort-4711";
  const einloesen = (token: string) => kontext.inZentrale(() => links.redeemPasswordLink(token, PASSWORT));
  const vonBert = async () => (await in2(() => verwaltung.passwortLinkErzeugen("bert", "eve"))).token;
  const einladung = async () => {
    const { token } = await in1(() => verwaltung.createInvitation("ina", { role: "mitarbeiter", label: "Eve", rechte: { belege: "lesen" } } as never));
    return token;
  };
  const passwort = async () => (await test.zentrale<{ password: string }[]>`select password from account where user_id = 'eve'`)[0]!.password;
  const offene = async () => (await test.zentrale`select id from password_reset_links where redeemed_at is null and revoked_at is null`).length;

  /** Eingelöste Einladungen hält sonst ein Trigger fest */
  async function einladungen(sql: postgres.Sql, work: (sql: postgres.Sql) => Promise<unknown>): Promise<void> {
    await sql`alter table invitations disable trigger user`;
    await work(sql);
    await sql`alter table invitations enable trigger user`;
  }

  beforeEach(async () => {
    // Die Links bleiben als Protokoll, deshalb bekommt jeder Test eine eigene Vorgeschichte über eine neue Person
    for (const sql of [haupt, test.zweite, test.zentrale]) await sql`delete from "user" where id = 'eve'`;
    await test.zentrale`alter table password_reset_links disable trigger user`;
    await test.zentrale`delete from password_reset_links`;
    await test.zentrale`alter table password_reset_links enable trigger user`;
    await test.zentrale`delete from openbuch_konto_links`;
    await einladungen(test.zweite, (sql) => sql`delete from invitations`);
    await test.zentrale`insert into "user" (id, name, email, role) values ('eve', 'Eve', 'eve@example.com', 'mitarbeiter')`;
    await test.zentrale`insert into account (id, account_id, provider_id, user_id, password) values ('k-eve', 'eve', 'credential', 'eve', 'alt')`;
    await in2(() => zugang.personEintragen("bert", eve, "mitarbeiter"));
  });

  it("ein alter Link für das Passwort gilt nicht mehr, sobald die Person eine weitere Firma hat", async () => {
    const alt = await vonBert();
    await test.zentrale`insert into openbuch_konto_links (token_hash, user_id, art, email, ablauf_at)
      values ('a', 'eve', 'email', 'x@example.com', now() + interval '1 hour'), ('b', 'eve', 'email-zurueck', 'y@example.com', now() + interval '1 day')`;
    expect(await zugang.einladungEinloesen(await einladung(), eve)).toMatchObject({ nr: 1 });
    expect(await einloesen(alt)).toBe(false);
    expect(await passwort()).toBe("alt");
    expect(await offene()).toBe(0);
    expect(await test.zentrale`select 1 from openbuch_konto_links where ablauf_at > now()`).toHaveLength(0);
    await expect(vonBert()).rejects.toThrow("Passwort vergessen");
    await expect(in2(() => verwaltung.passwortAnmeldungErlauben("bert", "eve"))).rejects.toThrow("Passwort vergessen");
  });

  it("prüft beim Einlösen noch einmal, ob es bei einer Firma geblieben ist", async () => {
    const alt = await vonBert();
    await test.zentrale`insert into openbuch_firmen_zugaenge (user_id, firma) values ('eve', 1)`;
    expect(await einloesen(alt)).toBe(false);
    await test.zentrale`delete from openbuch_firmen_zugaenge where user_id = 'eve' and firma = 1`;
    expect(await einloesen(alt)).toBe(true);
  });

  it("ein Link, der gleichzeitig mit der zweiten Firma entsteht, bleibt nicht offen", async () => {
    // Der Beitritt hat die Zeile der Person schon gesperrt, ist aber noch nicht fertig: Der Inhaber der anderen Firma muss warten
    const [gesperrt, fertig] = [new AbortController(), new AbortController()];
    const warten = [once(gesperrt.signal, "abort"), once(fertig.signal, "abort")];
    const beitritt = test.zentrale.begin(async (tx) => {
      await tx`select 1 from "user" where id = 'eve' for update`;
      await tx`insert into openbuch_firmen_zugaenge (user_id, firma) values ('eve', 1)`;
      gesperrt.abort();
      await warten[1];
    });
    await warten[0];
    const link = vonBert().then(
      () => "erzeugt",
      (error: Error) => error.message,
    );
    await vi.waitFor(async () =>
      expect(await haupt`select 1 from pg_stat_activity where datname = ${zentraleName(testDatabaseUrl!)!} and wait_event_type = 'Lock'`).toHaveLength(1),
    );
    fertig.abort();
    await beitritt;
    expect(await link).toContain("Passwort vergessen");
    expect(await offene()).toBe(0);
  });

  it("Sperren und Entfernen in der Firma beenden auch die Links in der Zentrale, die für die Person und die von ihr", async () => {
    for (const aktion of ["lockAccount", "removeAccount"] as const) {
      const token = await vonBert();
      await in2(() => verwaltung[aktion]("bert", "eve"));
      expect(await einloesen(token)).toBe(false);
      expect(await offene()).toBe(0);
      if (aktion === "lockAccount") await in2(() => verwaltung.unlockAccount("bert", "eve"));
    }
  });

  it("hatte ein Inhaber den Zugang in der Hand, kommt vor der zweiten Firma ein neues, eigenes Passwort", async () => {
    // Bert löst seinen Link selbst ein, legt als Eve einen Passkey und eine zweite Adresse an und gibt ihr das Passwort weiter
    expect(await einloesen(await vonBert())).toBe(true);
    await test.zentrale`insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up, created_at)
      values ('p1', 'x', 'eve', 'c1', 0, 'multiDevice', true, now())`;
    await test.zentrale`insert into openbuch_zweitadressen (id, email) values ('eve', 'bert+eve@example.com')`;
    await test.zentrale`insert into session (id, token, user_id, expires_at) values ('s-eve', 't-eve', 'eve', now() + interval '1 day')`;
    const token = await einladung();
    await expect(zugang.einladungEinloesen(token, eve)).rejects.toThrow("neues Passwort");
    expect(await zugang.firmenVon("eve")).toMatchObject([{ nr: 2 }]);

    const eigen = await eigener.neuesPasswortVorher("eve");
    expect(await kontext.inZentrale(() => links.openPasswordLink(eigen!))).toMatchObject({ eigener: true });
    expect(await einloesen(eigen!)).toBe(true);
    for (const tabelle of ["passkey", "session"]) expect(await test.zentrale`select 1 from ${test.zentrale(tabelle)} where user_id = 'eve'`).toHaveLength(0);
    expect(await test.zentrale`select 1 from openbuch_zweitadressen`).toHaveLength(0);
    // Danach steht der Einladung nichts mehr im Weg
    expect(await eigener.neuesPasswortVorher("eve")).toBeNull();
    expect(await zugang.einladungEinloesen(token, eve)).toMatchObject({ nr: 1 });
  });

  it("wer mit „Passwort vergessen?“ zurückkam, bringt keine älteren Passkeys in die zweite Firma mit", async () => {
    const passkey = (
      id: string,
      alter: string,
    ) => test.zentrale`insert into passkey (id, public_key, user_id, credential_id, counter, device_type, backed_up, created_at)
      values (${id}, 'x', 'eve', ${id}, 0, 'multiDevice', true, now() - ${alter}::interval)`;
    await test.zentrale`insert into openbuch_konto_links (token_hash, user_id, art, email, ablauf_at, eingeloest_at)
      values ('v', 'eve', 'passwort', 'eve@example.com', now(), now() - interval '1 day')`;
    await passkey("neu", "1 hour");
    expect(await eigener.neuesPasswortVorher("eve")).toBeNull();
    await passkey("alt", "2 days");
    expect(await eigener.neuesPasswortVorher("eve")).toEqual(expect.any(String));
  });

  it("einen Link, den ein anderer Inhaber im Postausgang lesen konnte, hat vielleicht er eingelöst", async () => {
    const eingeloest = (art: string, mitlesbar: boolean) => test.zentrale`insert into openbuch_konto_links
      (token_hash, user_id, art, email, ablauf_at, eingeloest_at, mitlesbar) values (${art + mitlesbar}, 'eve', ${art}, 'eve@example.com', now(), now(), ${mitlesbar})`;
    await eingeloest("passwort", false);
    await eingeloest("email", true);
    expect(await eigener.passwortVorherNoetig("eve")).toBe(false);
    for (const art of ["passwort", "email-zurueck"]) {
      await eingeloest(art, true);
      expect(await eigener.passwortVorherNoetig("eve"), art).toBe(true);
      await test.zentrale`delete from openbuch_konto_links where mitlesbar and art = ${art}`;
    }
  });

  it("ein Zugang aus einer Einladung kann der sein, den Bert für Eve angelegt hat: Vor der zweiten Firma kommt ein eigenes Passwort", async () => {
    await test.zweite`insert into invitations (token_hash, role, label, created_by, created_at, expires_at, accepted_at, user_id)
      values (gen_random_uuid()::text, 'mitarbeiter', 'Eve', 'bert', now() - interval '1 hour', now(), now(), 'eve')`;
    const token = await einladung();
    await expect(zugang.einladungEinloesen(token, eve)).rejects.toThrow("neues Passwort");
    const { firmaBestellen } = await import("../modules/firmen/index.ts");
    const angaben = { name: "Dritte", kennung: "dritte", farbe: "#0F766E", rechtsform: "gbr", kontenrahmen: "SKR03", vorlage: null } as const;
    await expect(firmaBestellen("eve", angaben)).rejects.toThrow("neues Passwort");
    expect(await einloesen((await eigener.neuesPasswortVorher("eve"))!)).toBe(true);
    expect(await eigener.passwortVorherNoetig("eve")).toBe(false);
    expect(await zugang.einladungEinloesen(token, eve)).toMatchObject({ nr: 1 });
    // Wer mit einer Einladung nur beigetreten ist, hatte seinen Zugang schon vorher
    await einladungen(test.zweite, (sql) => sql`update invitations set user_id = 'bert', created_at = now() + interval '1 hour'`);
    expect(await eigener.passwortVorherNoetig("bert")).toBe(false);
  });

  it("wer sich selbst einen Link für ein neues Passwort erzeugt, setzt damit nichts zurück", async () => {
    await expect(in2(() => verwaltung.passwortLinkErzeugen("bert", "bert"))).rejects.toThrow("Mein Zugang");
  });
});
