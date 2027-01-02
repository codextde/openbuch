import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { withDedupHashes } from "../dedup.ts";
import { StatementParseError } from "../errors.ts";
import { detectStatementFormat, parseStatement } from "../parse.ts";

/* Berichte nach ISO 20022 camt.052 und DFÜ-Abkommen, Anlage 3; ein Beispiel von Holvi lag nicht vor. Namen und Beträge sind erfunden */

const lies = (xml: string) => parseStatement(new TextEncoder().encode(xml), "bericht.xml");

interface Umsatz {
  betrag: string;
  zweck: string;
  ref?: string;
  tag?: string;
  status?: string;
}
const ntry = ({ betrag, zweck, ref, tag = "2026-07-03", status = "BOOK" }: Umsatz) => `<Ntry>
  <Amt Ccy="EUR">${betrag.replace("-", "")}</Amt><CdtDbtInd>${betrag.startsWith("-") ? "DBIT" : "CRDT"}</CdtDbtInd><Sts>${status}</Sts>
  <BookgDt><Dt>${tag}</Dt></BookgDt>${ref ? `<AcctSvcrRef>${ref}</AcctSvcrRef>` : ""}
  <NtryDtls><TxDtls><RmtInf><Ustrd>${zweck}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
const saldo = (code: string, betrag: string) =>
  `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${betrag.replace("-", "")}</Amt><CdtDbtInd>${betrag.startsWith("-") ? "DBIT" : "CRDT"}</CdtDbtInd><Dt><Dt>2026-07-03</Dt></Dt></Bal>`;
const bericht = (salden: string[], umsaetze: Umsatz[], zeitraum = "") =>
  `<Rpt><Acct><Id><IBAN>DE12120300001234567890</IBAN></Id><Ccy>EUR</Ccy></Acct>${zeitraum}${salden.join("")}${umsaetze.map(ntry).join("")}</Rpt>`;
const datei = (...berichte: string[]) =>
  `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08"><BkToCstmrAcctRpt>${berichte.join("")}</BkToCstmrAcctRpt></Document>`;
const alsAuszug = (xml: string) => xml.replaceAll("camt.052", "camt.053").replaceAll("BkToCstmrAcctRpt", "BkToCstmrStmt").replaceAll("Rpt>", "Stmt>");

const MIETE = { betrag: "-800.00", zweck: "Miete Juli", ref: "R1" };
const EINGANG = { betrag: "119.00", zweck: "RE-1001", ref: "R2" };

describe("CAMT.052 als Datei", () => {
  it("nennt den gebuchten Zwischenstand in einer Meldung, macht ihn aber nicht zum Kontostand", () => {
    const xml = datei(bericht([saldo("OPBD", "1000.00"), saldo("ITAV", "5319.00"), saldo("ITBD", "319.00")], [MIETE, EINGANG, { ...EINGANG, status: "PDNG" }]));
    const s = lies(xml);
    expect(detectStatementFormat(new TextEncoder().encode(xml))).toBe("camt052");
    expect(s).toMatchObject({
      format: "camt052",
      accountIban: "DE12120300001234567890",
      openingBalance: 100_000,
      periodTo: "2026-07-03",
    });
    expect(s).not.toHaveProperty("closingBalance");
    expect(s.transactions.map((t) => [t.amount, t.purpose])).toEqual([
      [-80_000, "Miete Juli"],
      [11_900, "RE-1001"],
    ]);
    expect(s.warnings).toEqual([expect.stringContaining("319,00"), "1 vorgemerkter Umsatz wurde übersprungen."]);
  });

  it("nennt ohne gebuchten Saldo keinen Kontostand", () => {
    const s = lies(datei(bericht([saldo("OPBD", "1000.00"), saldo("CLAV", "700.00"), saldo("ITAV", "700.00"), saldo("FWAV", "700.00")], [MIETE])));
    expect(s.closingBalance).toBeUndefined();
    expect(s.openingBalance).toBe(100_000);
    expect(s.warnings).toEqual([expect.stringContaining("keinen gebuchten Saldo")]);
    expect(lies(datei(bericht([], [MIETE])))).toMatchObject({ transactions: [{ amount: -80_000 }] });
    // Der frühere Stand derselben Datei ist nach weiteren Umsätzen keiner mehr
    expect(lies(datei(bericht([saldo("ITBD", "200.00")], [MIETE]), bericht([], [MIETE, EINGANG]))).closingBalance).toBeUndefined();
  });

  it("nimmt keinen Anfangssaldo, zu dem Umsätze fehlen, und warnt", () => {
    const s = lies(datei(bericht([saldo("OPBD", "1000.00"), saldo("CLBD", "319.00")], [EINGANG])));
    expect(s.openingBalance).toBeUndefined();
    expect(s.closingBalance).toBe(31_900);
    expect(s.warnings).toEqual([expect.stringContaining("319,00")]);
  });

  it("zählt einen Umsatz einmal, den mehrere Stände desselben Tages wiederholen", () => {
    const ohneRef = { betrag: "-2.50", zweck: "Parken" };
    const s = lies(
      datei(
        bericht([saldo("OPBD", "1000.00"), saldo("ITBD", "197.50")], [MIETE, ohneRef]),
        bericht([saldo("OPBD", "1000.00"), saldo("CLBD", "314.00")], [MIETE, ohneRef, ohneRef, EINGANG]),
      ),
    );
    expect(s.transactions.map((t) => t.amount)).toEqual([-80_000, -250, -250, 11_900]);
    expect(s).toMatchObject({ openingBalance: 100_000, closingBalance: 31_400, warnings: [] });
    // Zwei Stände, die nur das Neue nennen
    expect(lies(datei(bericht([], [MIETE]), bericht([saldo("CLBD", "319.00")], [EINGANG]))).transactions).toHaveLength(2);
  });

  const PARKEN = { betrag: "-2.50", zweck: "Parken" };
  const KAFFEE = { betrag: "-3.00", zweck: "Kaffee" };
  const betraege = (xml: string) => lies(xml).transactions.map((t) => t.amount);

  it("zählt gleiche Zahlungen ohne Referenz so oft, wie die Salden es belegen", () => {
    const mit = (ende: string) =>
      datei(bericht([saldo("OPBD", "100.00")], [PARKEN]), bericht([saldo("OPBD", "100.00"), saldo("CLBD", ende)], [PARKEN, KAFFEE]));
    expect(betraege(mit("94.50"))).toEqual([-250, -300]);
    expect(betraege(mit("92.00"))).toEqual([-250, -250, -300]);
    expect(lies(mit("92.00"))).toMatchObject({ openingBalance: 10_000, closingBalance: 9_200, warnings: [] });
  });

  it("sagt es, wenn nichts belegt, ob zwei Berichte dieselbe Zahlung meinen", () => {
    const s = lies(datei(bericht([], [PARKEN]), bericht([], [PARKEN, KAFFEE])));
    expect(s.transactions.map((t) => t.amount)).toEqual([-250, -300]);
    expect(s.warnings).toContainEqual(expect.stringMatching(/ohne Referenz \(-2,50.€, Parken\).*einmal.*CAMT\.053/));
  });

  it("sagt es auch, wenn Salden nur zufällig aufgehen, weil ohne Zeitangabe offen ist, welcher Bericht der jüngste war", () => {
    const stand = (betrag: string, ...umsaetze: Umsatz[]) => bericht([saldo("OPBD", "100.00"), saldo("ITBD", betrag)], umsaetze);
    // Der jüngste nennt die zweite gleiche Zahlung und steht zuerst; der letzte wiederholt den Stand davor
    const s = lies(datei(stand("92.00", PARKEN), stand("94.50", PARKEN, KAFFEE)));
    expect(s.transactions.map((t) => t.amount)).toEqual([-250, -300]);
    expect(s.warnings).toContainEqual(expect.stringMatching(/ohne Referenz \(-2,50.€, Parken\).*einmal/));
    // Führt jeder Bericht für sich vom Anfang auf seinen Stand, wiederholen sie sich
    expect(lies(datei(stand("97.50", PARKEN), stand("94.50", PARKEN, KAFFEE))).warnings).toEqual([expect.stringContaining("Zwischenstand")]);
  });

  it("nimmt alles, wenn ein Bericht nicht wiederholt, was im früheren stand", () => {
    expect(betraege(datei(bericht([], [PARKEN, KAFFEE]), bericht([], [PARKEN])))).toEqual([-250, -300]);
    expect(betraege(datei(bericht([], [PARKEN, KAFFEE]), bericht([], [PARKEN, MIETE]), bericht([], [EINGANG])))).toEqual([-250, -300, -250, -80_000, 11_900]);
    // Eine Referenz gibt es nur einmal: Der letzte Bericht nennt den ganzen Tag
    expect(betraege(datei(bericht([], [MIETE]), bericht([], [EINGANG]), bericht([], [MIETE, EINGANG])))).toEqual([-80_000, 11_900]);
  });

  it("nimmt Salden vom jüngsten Bericht, auch wenn er zuerst in der Datei steht", () => {
    const [abend, mittag] = [
      [
        [saldo("OPBD", "1000.00"), saldo("CLBD", "319.00")],
        [MIETE, EINGANG],
      ],
      [[saldo("OPBD", "1000.00"), saldo("ITBD", "200.00")], [MIETE]],
    ] as const;
    const um = (zeit: string) => `<CreDtTm>2026-07-03T${zeit}+02:00</CreDtTm>`;
    const am = (zeit: string) => `<FrToDt><FrDtTm>2026-07-03T00:00:00</FrDtTm><ToDtTm>2026-07-03T${zeit}</ToDtTm></FrToDt>`;
    for (const [a, m] of [
      ["", ""],
      [um("20:00:00"), um("12:00:00")],
      [am("20:00:00"), am("12:00:00")],
      ["<ElctrncSeqNb>10</ElctrncSeqNb>", "<ElctrncSeqNb>9</ElctrncSeqNb>"],
    ] as const) {
      const teile = [bericht([...abend[0]], [...abend[1]], a), bericht([...mittag[0]], [...mittag[1]], m)];
      for (const reihenfolge of [teile, teile.toReversed()])
        expect(lies(datei(...reihenfolge)), a).toMatchObject({ openingBalance: 100_000, closingBalance: 31_900, transactions: [{}, {}], warnings: [] });
    }
  });

  it("ergibt dieselben Prüfwerte wie der Auszug CAMT.053 vom Abend, auch bei gleichen Umsätzen", () => {
    const tag = datei(bericht([saldo("OPBD", "1000.00"), saldo("CLBD", "438.00")], [MIETE, EINGANG, { ...EINGANG, ref: "R3" }]));
    const hashes = (xml: string) => withDedupHashes(lies(xml).transactions).map((t) => t.dedupHash);
    expect(lies(alsAuszug(tag)).format).toBe("camt053");
    expect(new Set(hashes(tag)).size).toBe(3);
    expect(hashes(tag)).toEqual(hashes(alsAuszug(tag)));
    expect(hashes(alsAuszug(tag))).toEqual(expect.arrayContaining(hashes(datei(bericht([], [MIETE, EINGANG])))));
  });

  it("liest dieselben Felder wie aus CAMT.053 der Version .001.08", () => {
    const auszug = readFileSync(new URL("../../test-fixtures/camt053-001-08.xml", import.meta.url), "utf8");
    const alsBericht = auszug.replaceAll("BkToCstmrStmt", "BkToCstmrAcctRpt").replaceAll(":Stmt>", ":Rpt>").replaceAll("camt.053", "camt.052");
    const [a, b] = [lies(auszug), lies(alsBericht)];
    expect(b).toMatchObject({ format: "camt052", transactions: a.transactions, closingBalance: a.closingBalance, openingBalance: a.openingBalance });
  });

  it("lehnt CAMT.054 und mehrere Konten ab", () => {
    expect(() => lies("<Document><BkToCstmrDbtCdtNtfctn><Ntfctn/></BkToCstmrDbtCdtNtfctn></Document>")).toThrow("CAMT.054");
    const anderes = bericht([], [EINGANG]).replace("DE12120300001234567890", "DE68210501700012345678");
    expect(() => lies(datei(bericht([], [MIETE]), anderes))).toThrow(StatementParseError);
  });
});
