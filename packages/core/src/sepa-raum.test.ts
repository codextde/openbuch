import { beforeAll, describe, expect, it } from "vitest";
import { validateXML } from "xmllint-wasm";
import { isSepaIban, sepaZielProblem } from "./sepa-raum.ts";
import { loadDkSchemas } from "./sepa-test-schema.ts";
import { pain001, type SepaTransferOrder } from "./sepa.ts";

let dkXsd: string | null = null;
beforeAll(async () => {
  dkXsd = (await loadDkSchemas())?.ueberweisung ?? null;
}, 30_000);

const CH = "CH9300762011623852957";
const ANSCHRIFT = { strasse: "Musterstraße 12", plz: "10115", ort: "Berlin", land: "DE" };

const auftrag = (overrides: Partial<SepaTransferOrder> = {}): SepaTransferOrder => ({
  messageId: "HABEN-0123456789ABCDEF",
  paymentInfoId: "HABEN-0123456789ABCDEF-1",
  createdAt: "2026-12-29T10:15:00",
  executionDate: "2026-12-30",
  debtor: { name: "Muster GmbH", iban: "DE89370400440532013000", address: ANSCHRIFT },
  transactions: [
    { endToEndId: "HABEN-A", amount: 1_000, creditor: { name: "Eins", iban: "DE02120300000000202051" }, remittance: "RE 1", executionDate: "2027-01-15" },
    { endToEndId: "HABEN-B", amount: 2_050, creditor: { name: "Zwei", iban: "DE02120300000000202051" }, remittance: "RE 2" },
    { endToEndId: "HABEN-C", amount: 3_000, creditor: { name: "Drei", iban: "DE02120300000000202051" }, remittance: "RE 3", executionDate: "2027-01-15" },
  ],
  ...overrides,
});

async function xmlFor(order: SepaTransferOrder): Promise<string> {
  const result = pain001(order);
  if (!result.ok) throw new Error(result.problems.join("; "));
  if (dkXsd) {
    const { errors } = await validateXML({ xml: { fileName: "p.xml", contents: result.xml }, schema: { fileName: "p.xsd", contents: dkXsd } });
    expect(errors.map((e) => e.message)).toEqual([]);
  }
  return result.xml;
}

describe("SEPA-Raum", () => {
  it("nimmt EWR und die weiteren SEPA-Länder, sonst keine", () => {
    expect(isSepaIban("DE89370400440532013000")).toBe(true);
    expect(isSepaIban(CH)).toBe(true);
    expect(isSepaIban("GB29NWBK60161331926819")).toBe(true);
    expect(isSepaIban("RS35260005601001611379")).toBe(true);
    expect(isSepaIban("TR330006100519786457841326")).toBe(false);
  });

  it("verlangt außerhalb des EWR die BIC und die eigene Anschrift", () => {
    expect(sepaZielProblem({ iban: "DE89370400440532013000" }, undefined)).toBeNull();
    expect(sepaZielProblem({ iban: CH }, ANSCHRIFT)).toContain("die BIC des Empfängers");
    expect(sepaZielProblem({ iban: CH, bic: "POFICHBEXXX" }, undefined)).toContain("deine Anschrift");
    expect(sepaZielProblem({ iban: CH, bic: "POFICHBEXXX" }, ANSCHRIFT)).toBeNull();
    expect(sepaZielProblem({ iban: "TR330006100519786457841326" }, ANSCHRIFT)).toContain("außerhalb des SEPA-Raums");
  });
});

describe("pain.001 mit mehreren Terminen", () => {
  it("bildet je Ausführungsdatum einen Zahlungsauftrag, das früheste zuerst", async () => {
    const xml = await xmlFor(auftrag());
    expect(xml.match(/<PmtInfId>[^<]+/g)).toEqual(["<PmtInfId>HABEN-0123456789ABCDEF-1", "<PmtInfId>HABEN-0123456789ABCDEF-1.2"]);
    expect(xml.match(/<Dt>[^<]+/g)).toEqual(["<Dt>2026-12-30", "<Dt>2027-01-15"]);
    expect(xml.match(/<NbOfTxs>\d+/g)).toEqual(["<NbOfTxs>3", "<NbOfTxs>1", "<NbOfTxs>2"]);
    expect(xml.match(/<CtrlSum>[\d.]+/g)).toEqual(["<CtrlSum>60.50", "<CtrlSum>20.50", "<CtrlSum>40.00"]);
    // Innerhalb des EWR bleibt die Anschrift weg
    expect(xml).not.toContain("PstlAdr");
  });

  it("nennt für die Schweiz BIC und Anschrift in hybrider Form", async () => {
    const xml = await xmlFor(
      auftrag({ transactions: [{ endToEndId: "A", amount: 100, creditor: { name: "Muster AG", iban: CH, bic: "POFICHBEXXX" }, remittance: "" }] }),
    );
    expect(xml).toContain("<PstlAdr><PstCd>10115</PstCd><TwnNm>Berlin</TwnNm><Ctry>DE</Ctry><AdrLine>Musterstrasse 12</AdrLine></PstlAdr>");
    expect(xml).toContain("<BICFI>POFICHBEXXX</BICFI>");
  });

  it("schreibt Sammelbuchung, Echtzeit und den Einzelauftrag ohne BtchBookg", async () => {
    expect(await xmlFor(auftrag({ batchBooking: true }))).toContain("<BtchBookg>true</BtchBookg>");
    expect(await xmlFor(auftrag({ batchBooking: null }))).not.toContain("BtchBookg");
    expect(await xmlFor(auftrag({ instant: true }))).toContain("<LclInstrm><Cd>INST</Cd></LclInstrm>");
  });
});
