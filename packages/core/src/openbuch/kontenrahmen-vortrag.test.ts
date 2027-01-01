import { describe, expect, it } from "vitest";
import { ASSET_ACCOUNTS } from "../afa.ts";
import { DARLEHEN_KONTEN } from "../darlehen.ts";
import { KAPITAL_KONTEN } from "../gruendung.ts";
import { postenForSaldo, postenOf } from "../hgb.ts";
import { kontoImKontenrahmen } from "../kontenrahmen-wechsel.ts";
import { ACCOUNTS, type Kontenrahmen } from "../posting.ts";
import { carriesForward, VORTRAG_ACCOUNTS } from "../vortrag.ts";
import { GENOSSENSCHAFT_KONTO_NAMEN } from "./genossenschaft.ts";
import { bilanzVortrag, kapitalZuordnung } from "./gesellschafterkapital.ts";
import { GESELLSCHAFTER_KONTO_NAMEN } from "./gesellschafterkonten-namen.ts";
import { vorjahreImNeuenRahmen, vortraegeUebertragen, vortragszielProblem } from "./kontenrahmen-vortrag.ts";

/* Vortrag einer Bilanz in den anderen Kontenrahmen: jede Rolle hat ein neues Konto im selben Posten, und die Summe bleibt null */

const RICHTUNGEN: [Kontenrahmen, Kontenrahmen][] = [
  ["SKR03", "SKR04"],
  ["SKR04", "SKR03"],
];

const nummern = (konten: unknown): string[] =>
  typeof konten === "string" ? [konten] : konten && typeof konten === "object" ? Object.values(konten).flatMap(nummern) : [];

describe.each(RICHTUNGEN)("Vorträge von %s nach %s", (von, nach) => {
  const uebersetze = (konto: string) => kontoImKontenrahmen(von, nach, konto);

  it("jedes Bestandskonto, das OpenBuch bebucht, hat ein neues Konto im selben Posten der Bilanz", () => {
    const konten = [
      ...nummern([ACCOUNTS[von], ASSET_ACCOUNTS[von], DARLEHEN_KONTEN[von], KAPITAL_KONTEN[von], VORTRAG_ACCOUNTS[von]]),
      ...Object.keys(GENOSSENSCHAFT_KONTO_NAMEN[von]),
      ...Object.keys(GESELLSCHAFTER_KONTO_NAMEN[von]),
    ].filter((konto) => /^\d{4}$/.test(konto) && carriesForward(von, konto));
    expect(konten.length).toBeGreaterThan(80);
    for (const konto of new Set(konten)) {
      const ziel = uebersetze(konto);
      expect(ziel, konto).not.toBeNull();
      expect(carriesForward(nach, ziel!), `${konto} → ${ziel}`).toBe(true);
      expect(postenOf(nach, ziel!), `${konto} → ${ziel}`).toBe(postenOf(von, konto));
      expect(vortragszielProblem(von, konto, nach, ziel!), konto).toBeNull();
    }
  });

  it("Kapitalkonten der Gesellschafter bleiben an derselben Stelle", () => {
    for (const konto of Object.keys(GESELLSCHAFTER_KONTO_NAMEN[von]))
      expect(kapitalZuordnung(nach, uebersetze(konto)!), konto).toEqual(kapitalZuordnung(von, konto));
  });

  it("die Bilanz einer GmbH geht mit denselben Posten auf und das Ergebnis steht im Ergebnisvortrag", () => {
    const k = ACCOUNTS[von];
    const kapital = KAPITAL_KONTEN[von];
    const vortraege = [
      ...bilanzVortrag("gmbh", von, [
        { account: k.bank, saldo: 3_000_000 },
        { account: k.forderungen, saldo: 1_190_000 },
        { account: ASSET_ACCOUNTS[von].anlage.edv, saldo: 250_000 },
        { account: k.ust[1900], saldo: -190_000 },
        { account: von === "SKR03" ? "0955" : "3020", saldo: -300_000 },
        { account: kapital.gezeichnet, saldo: -2_500_000 },
        { account: k.erloese[1900], saldo: -1_450_000 },
      ]),
    ].map(([account, saldo]) => ({ account, saldo }));
    const { salden, ohne } = vortraegeUebertragen(vortraege, uebersetze);
    expect(ohne).toEqual([]);
    expect(salden.reduce((summe, s) => summe + s.saldo, 0)).toBe(0);
    expect(salden.find((s) => s.account === VORTRAG_ACCOUNTS[nach].gewinn)?.saldo).toBe(-1_450_000);
    const jePosten = (kr: Kontenrahmen, liste: { account: string; saldo: number }[]) => {
      const summen: Record<string, number> = {};
      for (const { account, saldo } of liste)
        summen[String(postenForSaldo(kr, account, saldo))] = (summen[String(postenForSaldo(kr, account, saldo))] ?? 0) + saldo;
      return summen;
    };
    expect(jePosten(nach, salden)).toEqual(jePosten(von, vortraege));
  });

  it.each(["gmbh", "ohg", "kg", "einzelunternehmen"] as const)(
    "%s: der Vortrag nach dem Wechsel ist der alte mit neuen Nummern, auch über Folgejahre",
    (rechtsform) => {
      const [a, n] = [ACCOUNTS[von], ACCOUNTS[nach]];
      const jahr = (k: typeof a, faktor: number) => [
        { account: k.bank, saldo: 900 * faktor },
        { account: k.forderungen, saldo: 100 * faktor },
        { account: k.privatentnahmen, saldo: 50 * faktor },
        { account: k.erloese[1900], saldo: -1_050 * faktor },
      ];
      // Vor dem Wechsel Gewinn, danach Verlust: Beides steht zusammen im Ergebnis, nicht getrennt auf zwei Konten
      const vorher = vorjahreImNeuenRahmen(rechtsform, von, nach, jahr(a, 3), uebersetze);
      expect(vorher.ohne).toEqual([]);
      const mitWechsel = bilanzVortrag(rechtsform, nach, [...vorher.salden, ...jahr(n, -1)]);
      expect(Object.fromEntries(mitWechsel)).toEqual(Object.fromEntries(bilanzVortrag(rechtsform, nach, [...jahr(n, 3), ...jahr(n, -1)])));
      expect([...mitWechsel.values()].reduce((summe, saldo) => summe + saldo, 0)).toBe(0);
    },
  );

  it("ein Konto ohne Gegenstück wird genannt; zwei Konten dürfen auf demselben landen", () => {
    const { salden, ohne } = vortraegeUebertragen(
      [
        { account: "0001", saldo: 100 },
        { account: "0002", saldo: 50 },
        { account: "0003", saldo: -150 },
      ],
      (konto) => (konto === "0003" ? null : "0700"),
    );
    expect(ohne).toEqual(["0003"]);
    expect(salden).toEqual([{ account: "0700", saldo: 150 }]);
  });

  it("ein selbst gewähltes Konto muss ein Bestandskonto im selben Posten sein", () => {
    const bank = ACCOUNTS[von].bank;
    expect(vortragszielProblem(von, bank, nach, "12")).toMatch(/vierstellige Nummer/);
    expect(vortragszielProblem(von, bank, nach, ACCOUNTS[nach].erloese[1900])).toMatch(/kein Bestandskonto/);
    expect(vortragszielProblem(von, bank, nach, ACCOUNTS[nach].verbindlichkeiten)).toMatch(/anderen Posten/);
    expect(vortragszielProblem(von, bank, nach, ACCOUNTS[nach].kasse)).toBeNull();
  });
});
