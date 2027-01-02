import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Rechte } from "../../openbuch/rechte/bereiche.ts";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import protokoll from "./protokoll.json";
import { buchungstext, mitSicht, type Sicht, sichtVon } from "./sicht.ts";

/* Journal, Suche und Exporte ohne das Recht „Lohn“ nennen niemanden; das Änderungsprotokoll im Export zeigt nur, was die Person auch in der App sieht */

const pruefeZugriff = vi.hoisted(() => vi.fn());
vi.mock("../rollen.ts", () => ({ pruefeZugriff }));

const konto = (rolle: "inhaber" | "mitarbeiter" | "steuerberatung", rechte: Rechte = {}) => ({
  id: "u",
  role: rolle === "mitarbeiter" ? ("steuerberatung" as const) : rolle,
  konto: rolle,
  rechte,
  nurLesen: rolle === "mitarbeiter",
});
const OHNE: Sicht = sichtVon(konto("mitarbeiter", { buchhaltung: "bearbeiten", exporte: "lesen" }));

const TEXTE = [
  ["Lohn Mai 2026 · Jan Muster", "Lohn Mai 2026"],
  ["Storno vom 03.06.2026: Lohn März 2026 · Jan · Muster", "Storno vom 03.06.2026: Lohn März 2026"],
  ["Umlage Sammelposten · Lohn Mai 2026 · Jan Muster", "Umlage Sammelposten · Lohn Mai 2026"],
  ["Lohn Mai 2026 · Lohnbüro · Nachzahlung Muster", "Lohn Mai 2026"],
  ["Jan Muster · Lohn/Gehalt", "Lohn/Gehalt"],
  ["Storno: Storno: Jan · Muster · Lohnvorschuss", "Storno: Storno: Lohnvorschuss"],
  ["Jan Muster · Löhne und Abgaben vom Lohnbüro (ohne Lohnbuchung)", "Löhne und Abgaben vom Lohnbüro (ohne Lohnbuchung)"],
  ["Zahlung 2026-004 · Lohn und Brot GmbH", "Zahlung 2026-004 · Lohn und Brot GmbH"],
  ["Finanzamt · Lohnsteuer", "Finanzamt · Lohnsteuer"],
] as const;

describe("Buchungstexte zum Lohn", () => {
  it("nennen die Person nur mit dem Recht „Lohn“", () => {
    for (const [text, ohne] of TEXTE) {
      expect(buchungstext(text, OHNE)).toBe(ohne);
      expect(buchungstext(text, sichtVon(konto("mitarbeiter", { lohn: "lesen" })))).toBe(text);
      expect(buchungstext(text, sichtVon(konto("inhaber")))).toBe(text);
      expect(buchungstext(text, sichtVon(konto("steuerberatung")))).toBe(ohne);
      expect(mitSicht(OHNE, () => buchungstext(text))).toBe(ohne);
      expect(buchungstext(text), "ohne Anfrage, etwa beim Backup").toBe(text);
    }
  });

  it("gehen überall durch buchungstext(), wo ein Modul sie aus dem Journal liest", () => {
    const modules = fileURLToPath(new URL("../modules", import.meta.url));
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    const liest = walk(modules)
      .filter((pfad) => pfad.endsWith(".ts") && !/\.test\.ts$|\/test-/.test(pfad))
      .filter((pfad) => {
        const code = readFileSync(pfad, "utf8");
        return (
          /journalEntries|journal_entries/.test(code) &&
          /\b(e|j|je|b|entry|original|journalEntries)\.description\b/.test(code) &&
          !code.includes("buchungstext(")
        );
      })
      .map((pfad) => relative(modules, pfad));
    // Sie schreiben eine Gegenbuchung, vergleichen den Text oder lesen nur Buchungen zu Rechnungen, Belegen, Anlagen und Privatkonten
    const ohneLohn = [
      "archiv/openbuch/weitere-dateien.ts",
      "auswertungen/kostenstellen-datum.ts",
      "bank/allocation-reversal.ts",
      "bank/barzahlung.ts",
      "bank/document-allocations.ts",
      "bank/verrechnung.ts",
      "bank/write-offs.ts",
      "belege/cancellation.ts",
      "buchhaltung/gegenbuchung.ts",
      "buchhaltung/manual.ts",
      "buchhaltung/openbuch/afa-doppelt.ts",
      "jahreserklaerung/gbr-zuordnung.ts",
      "jahreserklaerung/openbuch/gewinnverteilung.ts",
      "jahreserklaerung/openbuch/kommanditist-umbuchen.ts",
      "kanzleiversand/datev/monate.ts",
      "lohn/buchung.ts",
      "lohn/erstattung-antrag.ts",
      "lohnbuero/buchen.ts",
      "rechnungen/abgrenzung-ruecknahme.ts",
      "rechnungen/advance-vat-gebucht.ts",
      "rechnungen/kost1-gebucht.ts",
      "rechnungen/verrechnung.ts",
      "umsatzsteuer/freigabe-journal.ts",
      "umsatzsteuer/steuer13b-freigabe.ts",
      "umsatzsteuer/vorsteuer-anteile.ts",
    ];
    expect(liest.sort()).toEqual(ohneLohn);
  });
});

describe.skipIf(!testDatabaseUrl)("Sicht in Journal, Suche und Exporten (Postgres)", () => {
  let sql: postgres.Sql;
  // Das Jahresarchiv nimmt nur Protokolleinträge seines Jahres, und die Testdaten entstehen heute
  const jahr = new Date().getFullYear();

  async function buchung(datum: string, text: string, quelle = "manuell") {
    await sql.begin(async (t) => {
      const [e] = await t`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${datum}, ${text}, ${quelle}, gen_random_uuid(), 'SKR03') returning id`;
      await t`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '4120', 300000, 0), (${e!.id}, '1740', 0, 300000)`;
      await t`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into company (id, name, kontenrahmen, taxpayer) values (1, 'Testfirma', 'SKR03', ${JSON.stringify({ a: { idnr: "86095742719", vorname: "Erika", name: "Muster" } })}::jsonb)`;
    await buchung(`${jahr}-01-01`, "Lohn Mai 2026 · Jan Geheim", "lohn");
    await buchung(`${jahr}-01-01`, "Jan Geheim · Lohn/Gehalt");
    await buchung(`${jahr}-01-01`, "Geheimtipp Werbung");
    await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, steuer_id, iban)
      values (900, 'Jan', 'Geheim', '1980-01-01', 'minijob', 50000, '2025-01-01', '57549285017', 'DE89370400440532013000')`;
    await sql`insert into "user" (id, name, email, email_verified, role) values ('i', 'Erika', 'erika@example.de', true, 'inhaber')`;
    await sql`insert into invitations (token_hash, role, label, created_by, expires_at) values ('x', 'inhaber', 'Zweiter Inhaber', 'i', now())`;
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("protokoll.json nennt jede Tabelle im Änderungsprotokoll", async () => {
    const tabellen = await sql<{ name: string }[]>`select distinct c.relname as name from pg_trigger t join pg_class c on c.oid = t.tgrelid
      join pg_proc p on p.oid = t.tgfoid where p.proname = 'haben_audit' and not t.tgisinternal`;
    expect(
      tabellen.map(({ name }) => name).filter((name) => !Object.hasOwn(protokoll, name)),
      "Trag sie in server/rechte/protokoll.json ein: „exporte“, einen Bereich oder „inhaber“",
    ).toEqual([]);
    const bekannt = new Set(tabellen.map(({ name }) => name));
    expect(Object.keys(protokoll).filter((name) => !bekannt.has(name))).toEqual([]);
  });

  it("was auf Mitarbeiter oder Abrechnungen verweist, gehört zum Lohn, was zu einem Zugang gehört, dem Inhaber", async () => {
    const verweise = await sql<{ von: string; auf: string }[]>`select distinct a.relname as von, b.relname as auf from pg_constraint k
      join pg_class a on a.oid = k.conrelid join pg_class b on b.oid = k.confrelid
      where k.contype = 'f' and b.relname in ('employees', 'payslips', 'payroll_runs', 'openbuch_lohnbuchungen', 'user', 'invitations')`;
    const austausch = ["openbuch_austausch_dateien", "openbuch_rueckfragen", "openbuch_rueckfrage_nachrichten"];
    // „Meine Unterlagen“ verbindet beides; dann gilt der strengere Kreis, also nur der Inhaber
    const beides = ["openbuch_mitarbeiter_zugang", "openbuch_mitarbeiter_einladungen"];
    for (const name of beides) expect((protokoll as Record<string, string>)[name]).toBe("inhaber");
    for (const { von, auf } of verweise.filter((verweis) => !beides.includes(verweis.von))) {
      const wer = (protokoll as Record<string, string>)[von];
      if (wer)
        expect(wer, `${von} verweist auf ${auf}`).toBe(["user", "invitations"].includes(auf) ? (austausch.includes(von) ? "austausch" : "inhaber") : "lohn");
    }
  });

  it("Journal, Kontenblatt, DATEV und Suche nennen ohne das Recht niemanden", async () => {
    const { loadJournal } = await import("../modules/buchhaltung/index.ts");
    const { kontenblatt } = await import("../modules/buchhaltung/ledger.ts");
    const { datevJournal } = await import("../modules/auswertungen/datev-journal.ts");
    const { zeitraumExport } = await import("../modules/archiv/index.ts");
    const { searchBuchhaltung } = await import("../modules/buchhaltung/search.ts");
    const alles = async () => {
      const blaetter = await zeitraumExport("kontenblaetter", { von: `${jahr}-01-01`, bis: `${jahr}-12-31` });
      return JSON.stringify([
        await loadJournal(jahr, 1),
        await kontenblatt("4120", { from: `${jahr}-01-01`, to: `${jahr + 1}-01-01` }),
        await datevJournal(jahr, `${jahr}-01-01`, `${jahr + 1}-01-01`, "SKR03"),
        blaetter,
      ]);
    };
    expect((await alles()).match(/Jan Geheim/g)).toHaveLength(10);
    const ohne = await mitSicht(OHNE, alles);
    expect(ohne).not.toContain("Jan Geheim");
    expect(ohne).toContain("Lohn Mai 2026");

    const suche = async (text: string) => (await searchBuchhaltung(text, ["bookings"])).bookings!.hits.map(({ description }) => description).sort();
    expect(await suche("geheim")).toEqual(["Geheimtipp Werbung", "Jan Geheim · Lohn/Gehalt", "Lohn Mai 2026 · Jan Geheim"]);
    expect(await mitSicht(OHNE, () => suche("geheim"))).toEqual(["Geheimtipp Werbung"]);
    expect(await mitSicht(OHNE, () => suche("lohn mai"))).toEqual(["Lohn Mai 2026"]);
  });

  /** Lädt das Archiv über die Route wie der Browser und liest den Body außerhalb der Anfrage */
  async function archiv(user: ReturnType<typeof konto>) {
    pruefeZugriff.mockResolvedValue(user);
    const { Route } = await import("../../routes/api/export/$jahr.ts");
    const handlers = (Route.options as unknown as { server: { handlers: { GET: (a: unknown) => Promise<Response> } } }).server.handlers;
    const antwort = await handlers.GET({ request: new Request(`http://localhost:3000/api/export/${jahr}`), params: { jahr: String(jahr) } });
    const dateien = unzipSync(new Uint8Array(await antwort.arrayBuffer()));
    const text = (pfad: string) => new TextDecoder().decode(dateien[pfad]);
    /** Zeilen aller Dateien, in denen ein Text steht */
    const zeilen = (gesucht: string) =>
      Object.keys(dateien).flatMap((pfad) =>
        text(pfad)
          .split("\n")
          .filter((zeile) => zeile.includes(gesucht))
          .map((zeile) => `${pfad}: ${zeile.slice(0, 200)}`),
      );
    const audit = text("protokoll/audit.csv");
    const tabellen = new Set(audit.split("\r\n").map((zeile) => zeile.split(";")[2]));
    return { zeilen, audit, tabellen, text };
  }

  it("Jahresarchiv: Lohn nur mit dem Recht, Zugänge und Steuer-ID nur für Inhaber, auch nicht für die Steuerberatung", async () => {
    const inhaber = await archiv(konto("inhaber"));
    for (const tabelle of ["employees", "user", "invitations", "company", "journal_entries"]) expect(inhaber.tabellen, tabelle).toContain(tabelle);
    expect(inhaber.audit).toContain("57549285017");
    expect(inhaber.text("stammdaten/firma.json")).toContain("86095742719");
    expect(inhaber.text("LIESMICH.txt")).not.toContain("ohne alle Rechte");

    for (const user of [konto("mitarbeiter", { exporte: "lesen" }), konto("steuerberatung")]) {
      const ohne = await archiv(user);
      for (const tabelle of ["employees", "user", "invitations"]) expect(ohne.tabellen, tabelle).not.toContain(tabelle);
      const spalte = (csv: string, nr: number) =>
        new Set(
          csv
            .split("\r\n")
            .slice(1)
            .flatMap((zeile) => zeile.split(";")[nr] || []),
        );
      expect(spalte(ohne.text("protokoll/benutzer.csv"), 0), "nur wer in einer sichtbaren Zeile steht").toEqual(spalte(ohne.audit, 1));
      expect(ohne.tabellen).toContain("journal_entries");
      for (const geheim of ["Jan Geheim", "57549285017", "DE89370400440532013000", "86095742719", "erika@example.de", "Zweiter Inhaber"])
        expect(ohne.zeilen(geheim), `${user.konto}: ${geheim}`).toEqual([]);
      expect(ohne.text("LIESMICH.txt")).toContain("ohne alle Rechte");
    }

    const lohn = await archiv(konto("mitarbeiter", { exporte: "lesen", lohn: "lesen" }));
    expect(lohn.tabellen).toContain("employees");
    expect(lohn.text("buchungen/journal.csv")).toContain("Jan Geheim");
    expect(lohn.tabellen).not.toContain("user");
    expect(lohn.zeilen("86095742719")).toEqual([]);
  });

  it("Export für die Betriebsprüfung: dieselben Grenzen", async () => {
    const { zeitraumExport } = await import("../modules/archiv/index.ts");
    const laden = async (sicht: Sicht) => {
      const datei = await mitSicht(sicht, () => zeitraumExport("pruefung", { von: `${jahr}-01-01`, bis: `${jahr}-12-31`, protokoll: "1" }));
      if (!("strom" in datei)) throw new Error("kein ZIP");
      const dateien = unzipSync(new Uint8Array(await new Response(datei.strom).arrayBuffer()));
      return Object.values(dateien)
        .map((bytes) => new TextDecoder().decode(bytes))
        .join("\n");
    };
    expect(await laden(sichtVon(konto("inhaber")))).toContain("Jan Geheim");
    const ohne = await laden(OHNE);
    for (const geheim of ["Jan Geheim", "57549285017", "erika@example.de"]) expect(ohne.includes(geheim), geheim).toBe(false);
    expect(ohne).toContain("ohne alle Rechte");
  });
});
