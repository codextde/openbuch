import { createServer } from "node:http";
import { pain001, type SepaTransaction } from "@haben/core";
import { afterEach, describe, expect, it } from "vitest";
import { GRENZEN } from "../austausch.ts";
import { fintsClient, fintsSynchronisieren } from "../sitzung.ts";
import type { FintsTestbankZahlungen } from "../testbank-zahlungen.ts";
import { type FintsTestbank, startFintsTestbank } from "../testbank.ts";
import { fintsAuftragsarten, type FintsZahlungsart } from "./arten.ts";
import type { FintsZahlung } from "./auftrag.ts";
import { fintsDauerauftraege } from "./dauerauftrag.ts";
import { abgleichLesen, abgleichZeile } from "./namensabgleich.ts";
import { binaer, feldwert, maskieren, zerlegen } from "./rohsegment.ts";
import {
  type FintsZahlungsschritt,
  type FintsZahlungssitzung,
  zahlungAnmelden,
  zahlungAnmeldenWeiter,
  zahlungBeenden,
  zahlungBestaetigen,
  zahlungEinreichen,
  zahlungFreigeben,
} from "./sitzung.ts";

const PRODUKT = { id: "TESTPRODUKT0123456789ABCD", version: "0.9" };
const IBAN = "DE02120300000000202051";
const ANNA = "DE23750500000000123456";
const BERTA = "DE34200505501234567890";
const ALLE = ["HKCCS", "HKCSE", "HKIPZ", "HKCCM", "HKCME", "HKCDE", "HKCDL", "HKCDB"];
const PUSH = 921;
const CHIPTAN = 912;

const zahlung = (iban: string, amount = 119_00, endToEndId = "E2E1"): SepaTransaction => ({
  endToEndId,
  amount,
  creditor: { name: iban === ANNA ? "Anna Müller" : "Berta GmbH", iban },
  remittance: "Rechnung 17",
});

function auftrag(art: FintsZahlungsart, transactions: SepaTransaction[], teil: Partial<FintsZahlung> = {}, datum = "1999-01-01"): FintsZahlung {
  const datei = pain001({
    messageId: "MSG1",
    paymentInfoId: "MSG1",
    createdAt: "2026-11-02T10:00:00",
    executionDate: datum,
    debtor: { name: "Müller & Söhne", iban: IBAN },
    transactions,
    batchBooking: null,
    instant: art === "echtzeit",
  });
  if (!datei.ok) throw new Error(datei.problems.join(" "));
  return {
    art,
    konto: { iban: IBAN, bic: null },
    pain: datei.xml,
    summe: datei.controlSum,
    anzahl: transactions.length,
    einzelbuchung: true,
    ohneAbgleich: false,
    ...teil,
  };
}

describe("FinTS: Zahlungsaufträge", () => {
  // let: je Test eine eigene Bank
  let bank: FintsTestbank | undefined;

  afterEach(async () => {
    await bank?.schliessen();
    bank = undefined;
  });

  async function angemeldet(zahlungen: Partial<FintsTestbankZahlungen> = {}, verfahren = PUSH): Promise<FintsZahlungssitzung> {
    bank = await startFintsTestbank({
      produktId: PRODUKT.id,
      konten: [{ iban: IBAN, nummer: "0000202051", name: "Girokonto" }],
      zahlungen: { auftraege: ALLE, ...zahlungen },
    });
    const zugang = { url: bank.url, blz: "12030000", benutzer: "max", pin: "12345" };
    const erster = fintsClient(PRODUKT, zugang);
    await fintsSynchronisieren(erster);
    erster.selectTanMethod(verfahren);
    await fintsSynchronisieren(erster);
    const client = fintsClient(PRODUKT, zugang, { bankingInformation: erster.config.bankingInformation, tanVerfahren: verfahren });
    const anmeldung = await zahlungAnmelden(client);
    if (anmeldung.art !== "bereit") throw new Error(anmeldung.art);
    return anmeldung.sitzung;
  }

  const ausgefuehrt = () => bank!.zustand.zahlungen.ausgefuehrt;
  const tan = (schritt: FintsZahlungsschritt) => {
    if (schritt.art !== "tan") throw new Error(JSON.stringify(schritt));
    return schritt;
  };

  it("zeigt je Konto nur, was die Bank dafür annimmt", async () => {
    const { dialog } = await angemeldet({ auftraege: ["HKCCS", "HKCCM", "HKCDB"] });
    const info = dialog.client.config.bankingInformation;
    expect(fintsAuftragsarten(info, IBAN)).toEqual(["ueberweisung", "sammler", "dauerauftraege"]);
    expect(fintsAuftragsarten(info, ANNA)).toEqual([]);
  });

  it("überweist mit passendem Namen nach der Freigabe in der App genau einmal", async () => {
    const s = await angemeldet();
    const erster = tan(await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)])));
    expect(erster.anfrage.entkoppelt).toBe(true);
    expect(erster.abgleich?.zeilen).toEqual({ "": { ergebnis: "gleich", nameLautBank: null, grund: null } });
    // Noch nicht freigegeben: dieselbe Anfrage kommt zurück, ausgeführt ist nichts
    expect((await zahlungFreigeben(s)).art).toBe("tan");
    expect(ausgefuehrt()).toEqual([]);
    bank!.zustand.freigegeben = true;
    expect(await zahlungFreigeben(s)).toMatchObject({ art: "angenommen", meldung: "" });
    await zahlungBeenden(s);
    expect(ausgefuehrt()).toMatchObject([
      { segment: "HKCCS", iban: IBAN, datum: "1999-01-01", zahlungen: [{ iban: ANNA, name: "Anna Mueller", betrag: "119.00" }] },
    ]);
    expect(bank!.zustand.anfragen.at(-1)?.segmente).toContain("HKEND");
  });

  it("nimmt eine TAN und lehnt mit einer falschen ab", async () => {
    const s = await angemeldet({}, CHIPTAN);
    expect(tan(await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]))).anfrage).toMatchObject({
      entkoppelt: false,
      text: "Bitte geben Sie die TAN ein.",
    });
    expect(await zahlungFreigeben(s, "000000")).toMatchObject({ art: "abgelehnt", meldung: "TAN ungültig. (9941)" });
    expect(ausgefuehrt()).toEqual([]);
  });

  it("reicht am Auftrag die Flickergrafik für chipTAN optisch weiter", async () => {
    const s = await angemeldet({}, CHIPTAN);
    bank!.zustand.flickercode = "0248A0120452019980812345678";
    const { anfrage } = tan(await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)])));
    expect(anfrage).toMatchObject({ text: "Bitte geben Sie die TAN ein.", flicker: "0D85012045201998041234567855" });
    expect(anfrage.bild).toBe(undefined);
  });

  it("nimmt die PIN aus dem Text der Bank, auch aus den Rückmeldungen am Auftrag", async () => {
    const s = await angemeldet({}, CHIPTAN);
    bank!.zustand.pinImText = true;
    s.dialog.client.config.pin = "99999";
    const schritt = await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]));
    expect(JSON.stringify(schritt)).not.toContain("99999");
    expect(schritt).toMatchObject({ meldung: "PIN [entfernt] ungültig. (9942)", antworten: expect.arrayContaining([expect.objectContaining({ code: 9942 })]) });
  });

  it("fragt nach, wenn der Name nur ähnlich ist, und reicht erst nach dem Ja ein", async () => {
    const s = await angemeldet({ abgleich: { [ANNA]: { code: "RVMC", name: "Anna Mueller-Schmidt" } } }, CHIPTAN);
    const schritt = await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]));
    expect(schritt).toMatchObject({
      art: "abgleich",
      abgleich: {
        zeilen: { "": { ergebnis: "aehnlich", nameLautBank: "Anna Mueller-Schmidt" } },
        hinweis: expect.stringContaining("Ihre Bank haftet dann nicht."),
      },
    });
    expect(ausgefuehrt()).toEqual([]);
    tan(await zahlungBestaetigen(s));
    expect((await zahlungFreigeben(s, "123456")).art).toBe("angenommen");
    expect(ausgefuehrt()).toHaveLength(1);
  });

  it("bestätigt einen passenden Namen selbst, wenn die Bank das verlangt", async () => {
    const s = await angemeldet({ immerBestaetigen: true }, CHIPTAN);
    expect(tan(await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]))).abgleich?.zeilen[""]?.ergebnis).toBe("gleich");
    expect((await zahlungFreigeben(s, "123456")).art).toBe("angenommen");
    expect(ausgefuehrt()).toHaveLength(1);
  });

  it("holt den Abgleich eines Sammlers in Teilen und nennt jede Abweichung", async () => {
    const s = await angemeldet({ abgleichInTeilen: true, abgleich: { [BERTA]: { code: "RVNA", grund: "Konto ist kein Zahlungskonto" } } }, CHIPTAN);
    const schritt = await zahlungEinreichen(s, auftrag("sammler", [zahlung(ANNA), zahlung(BERTA, 1_50, "E2E2")]));
    expect(schritt).toMatchObject({
      art: "abgleich",
      abgleich: { zeilen: { E2E1: { ergebnis: "gleich" }, E2E2: { ergebnis: "nicht_moeglich", grund: "Konto ist kein Zahlungskonto" } } },
    });
    tan(await zahlungBestaetigen(s));
    expect((await zahlungFreigeben(s, "123456")).art).toBe("angenommen");
    expect(ausgefuehrt()).toMatchObject([{ segment: "HKCCM", zahlungen: [{ betrag: "119.00" }, { betrag: "1.50" }] }]);
  });

  it("verzichtet bei Sammlern auf Wunsch auf den Abgleich, bei einer einzelnen Überweisung nie", async () => {
    const s = await angemeldet({ abgleich: { [ANNA]: { code: "RVNM" } } }, CHIPTAN);
    expect(
      tan(await zahlungEinreichen(s, auftrag("sammler", [zahlung(ANNA), zahlung(BERTA, 100, "E2E2")], { ohneAbgleich: true }))).abgleich?.hinweis,
    ).toContain("Ohne Abgleich");
    expect(bank!.zustand.anfragen.at(-1)?.segmente).toContain("HKVOO");
    await bank!.schliessen();
    const einzeln = await angemeldet({ abgleich: { [ANNA]: { code: "RVNM" } } }, CHIPTAN);
    expect(await zahlungEinreichen(einzeln, auftrag("ueberweisung", [zahlung(ANNA)], { ohneAbgleich: true }))).toMatchObject({ art: "abgleich" });
  });

  /** pain.002 mit Status zum ganzen Auftrag und den genannten Überweisungen */
  const bericht = (zeilen: [id: string, status: string][], gruppe = "", ende = "</CstmrPmtStsRpt></Document>") =>
    `<Document><CstmrPmtStsRpt><OrgnlGrpInfAndSts>${gruppe}</OrgnlGrpInfAndSts><OrgnlPmtInfAndSts>${zeilen
      .map(([id, status]) => `<TxInfAndSts><OrgnlEndToEndId>${id}</OrgnlEndToEndId><TxSts>${status}</TxSts></TxInfAndSts>`)
      .join("")}</OrgnlPmtInfAndSts>${ende}`;

  it.each([
    ["eine Überweisung fehlt im Bericht", () => bericht([["E2E1", "RCVC"]]), { E2E1: "gleich", E2E2: "nicht_moeglich" }],
    [
      "ein Status ist unbekannt",
      () =>
        bericht([
          ["E2E1", "RCVC"],
          ["E2E2", "XXXX"],
        ]),
      { E2E1: "gleich", E2E2: "nicht_moeglich" },
    ],
    [
      "der Bericht ist abgeschnitten",
      () =>
        bericht(
          [
            ["E2E1", "RCVC"],
            ["E2E2", "RCVC"],
          ],
          "<GrpSts>RCVC</GrpSts>",
          "",
        ),
      { E2E1: "nicht_moeglich" },
    ],
    [
      "der ganze Auftrag passt nicht",
      () =>
        bericht(
          [
            ["E2E1", "RCVC"],
            ["E2E2", "RCVC"],
          ],
          "<GrpSts>RVCM</GrpSts>",
        ),
      { E2E1: "gleich", E2E2: "gleich" },
    ],
    ["„passt“ steht ohne Kennung da", () => bericht([["NOTPROVIDED", "RCVC"]]), { E2E1: "nicht_moeglich", E2E2: "nicht_moeglich" }],
  ] as const)("fragt nach, statt selbst zu bestätigen: %s", async (_, erzeugen, erwartet) => {
    const s = await angemeldet({ bericht: erzeugen }, CHIPTAN);
    const schritt = await zahlungEinreichen(s, auftrag("sammler", [zahlung(ANNA), zahlung(BERTA, 1_50, "E2E2")]));
    if (schritt.art !== "abgleich") throw new Error(JSON.stringify(schritt));
    for (const [id, ergebnis] of Object.entries(erwartet)) expect(abgleichZeile(schritt.abgleich, id).ergebnis).toBe(ergebnis);
    expect(ausgefuehrt()).toEqual([]);
  });

  it.each([
    ["RCVC zum ganzen Auftrag", bericht([], "<GrpSts>RCVC</GrpSts>")],
    [
      "RCVC je Überweisung",
      bericht([
        ["E2E1", "RCVC"],
        ["E2E2", "RCVC"],
      ]),
    ],
    ["Anzahl der passenden", bericht([], "<NbOfTxsPerSts><DtldNbOfTxs>2</DtldNbOfTxs><DtldSts>RCVC</DtldSts></NbOfTxsPerSts>")],
  ])("bestätigt selbst, wenn die Bank ausdrücklich sagt, dass alles passt: %s", async (_, xml) => {
    const s = await angemeldet({ bericht: () => xml }, CHIPTAN);
    const { abgleich } = tan(await zahlungEinreichen(s, auftrag("sammler", [zahlung(ANNA), zahlung(BERTA, 1_50, "E2E2")])));
    expect(["E2E1", "E2E2"].map((id) => abgleichZeile(abgleich!, id).ergebnis)).toEqual(["gleich", "gleich"]);
  });

  it("legt das Ergebnis eines Dauerauftrags ohne Kennung (NOTPROVIDED) unter „“ ab", async () => {
    const s = await angemeldet({ bericht: () => bericht([["NOTPROVIDED", "RVNM"]]), dauerauftraege: { [IBAN]: [] } }, CHIPTAN);
    const plan = { ab: "2027-01-15", einheit: "M" as const, turnus: 1, tag: 15, bis: null };
    expect(await zahlungEinreichen(s, auftrag("dauerauftrag", [zahlung(ANNA, 100, "NOTPROVIDED")], { plan }))).toMatchObject({
      art: "abgleich",
      abgleich: { zeilen: { "": { ergebnis: "anders" } } },
    });
  });

  it("wertet eine verlangte Freigabe ohne HITAN als unklar, nicht als angenommen", async () => {
    for (const code of [30, 3955, 3956, 3957]) {
      const s = await angemeldet({}, CHIPTAN);
      bank!.zustand.zahlungen.naechsterAuftrag = { code, text: "Freigabe erforderlich" };
      expect((await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]))).art).toBe("unklar");
      await bank!.schliessen();
    }
  });

  it("lässt kein Zeichen in eine Nachricht, aus dem ein Trennzeichen würde", () => {
    // U+0127: das untere Byte ist 0x27, also '
    expect(() => maskieren("A1\u0127HKCDL")).toThrow("nicht darstellen");
    expect(() => binaer("\u0127")).toThrow("nicht darstellen");
    expect(maskieren("Müller's")).toBe("Müller?'s");
  });

  it("bricht ab, wenn der Server der Bank nicht antwortet oder nicht aufhört zu senden", async () => {
    const vorher = { ...GRENZEN };
    const { dialog } = await angemeldet({}, CHIPTAN);
    // let: was der Server gerade tut
    let endlos = false;
    const server = createServer((_, antwort) => {
      if (!endlos) return;
      antwort.writeHead(200);
      const senden = () => {
        while (antwort.write("QUJD".repeat(4096)));
      };
      antwort.on("drain", senden);
      senden();
    });
    await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
    try {
      const { port } = server.address() as { port: number };
      const client = fintsClient(PRODUKT, { url: `http://127.0.0.1:${port}/`, blz: "12030000", benutzer: "max", pin: "12345" });
      client.config.bankingInformation = dialog.client.config.bankingInformation;
      client.config.bankingInformation.bpd!.url = `http://127.0.0.1:${port}/`;
      client.selectTanMethod(CHIPTAN);
      GRENZEN.fristMs = 200;
      await expect(zahlungAnmelden(client)).rejects.toThrow(/timed out|timeout/i);
      endlos = true;
      GRENZEN.fristMs = 20_000;
      GRENZEN.antwortBytes = 1_000_000;
      await expect(zahlungAnmelden(client)).rejects.toThrow("zu groß");
      // Auch der Abruf von lib-fints selbst liest nicht endlos
      await expect(fintsSynchronisieren(client)).rejects.toThrow("zu groß");
    } finally {
      Object.assign(GRENZEN, vorher);
      server.closeAllConnections();
      server.close();
    }
  });

  it("kürzt einen überlangen Hinweis der Bank, bevor Ausdrücke darüber laufen", () => {
    const rawData = `@3@ABC+++++IBAN::::RCVC:+${"\r".repeat(100_000)}`;
    const antwort = { findAllUnknownSegments: (id: string) => (id === "HIVPP" ? [{ rawData }] : []), hasReturnCode: () => false };
    const beginn = performance.now();
    expect(abgleichLesen(antwort as never, 1)?.hinweis).toBe("");
    expect(performance.now() - beginn).toBeLessThan(500);
  });

  it.each(["auftrag", "freigabe"] as const)("meldet „unklar“, wenn die Bank ausführt und nicht antwortet (%s)", async (stelle) => {
    const s = await angemeldet({}, CHIPTAN);
    bank!.zustand.zahlungen.naechsteAntwortVerlieren = stelle;
    const erster = await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]));
    const ergebnis = stelle === "auftrag" ? erster : await zahlungFreigeben(s, "123456");
    expect(ergebnis).toMatchObject({ art: "unklar", meldung: expect.stringContaining("Die Bank hat nicht geantwortet") });
    // Der Dialog ist zu Ende: ein zweiter Versuch schickt nichts mehr
    const nachrichten = bank!.zustand.anfragen.length;
    expect((await zahlungFreigeben(s, "123456").catch(() => ({ art: "unklar" }))).art).toBe("unklar");
    await expect(zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]))).rejects.toThrow("schon ein Auftrag");
    expect(bank!.zustand.anfragen).toHaveLength(nachrichten);
    expect(ausgefuehrt()).toHaveLength(1);
  });

  it("wertet 9000 „Status indifferent“ als unklar und eine Ablehnung mit dem Text der Bank", async () => {
    const s = await angemeldet({}, CHIPTAN);
    bank!.zustand.zahlungen.naechsterAuftrag = { code: 9000, text: "Status indifferent" };
    expect((await zahlungEinreichen(s, auftrag("ueberweisung", [zahlung(ANNA)]))).art).toBe("unklar");
    await bank!.schliessen();
    const zweite = await angemeldet({}, CHIPTAN);
    bank!.zustand.zahlungen.naechsterAuftrag = { code: 9230, text: "Unzureichendes Guthaben des Kontos." };
    expect(await zahlungEinreichen(zweite, auftrag("ueberweisung", [zahlung(ANNA)]))).toMatchObject({
      art: "abgelehnt",
      meldung: "Unzureichendes Guthaben des Kontos. (9230)",
      codes: expect.arrayContaining([9230]),
    });
  });

  it("schickt einen Termin, eine Echtzeitüberweisung und einen Sammler mit Termin", async () => {
    const morgen = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    for (const [art, segment, datum] of [
      ["termin", "HKCSE", morgen],
      ["echtzeit", "HKIPZ", "1999-01-01"],
      ["sammler_termin", "HKCME", morgen],
    ] as const) {
      const s = await angemeldet({}, CHIPTAN);
      const transactions = art === "sammler_termin" ? [zahlung(ANNA), zahlung(BERTA, 200, "E2E2")] : [zahlung(ANNA)];
      tan(await zahlungEinreichen(s, auftrag(art, transactions, {}, datum)));
      expect(await zahlungFreigeben(s, "123456")).toMatchObject({ art: "angenommen", auftragsnummer: "A1" });
      expect(ausgefuehrt()).toMatchObject([{ segment, datum }]);
      await bank!.schliessen();
    }
  });

  it("richtet einen Dauerauftrag ein, listet und löscht ihn", async () => {
    const bestand: NonNullable<FintsTestbankZahlungen["dauerauftraege"]> = { [IBAN]: [] };
    const s = await angemeldet({ dauerauftraege: bestand }, CHIPTAN);
    const plan = { ab: "2027-01-15", einheit: "M" as const, turnus: 1, tag: 15, bis: null };
    tan(await zahlungEinreichen(s, auftrag("dauerauftrag", [zahlung(ANNA, 950_00)], { plan })));
    expect(await zahlungFreigeben(s, "123456")).toMatchObject({ art: "angenommen", auftragsnummer: "A1" });
    const liste = await fintsDauerauftraege(s, { iban: IBAN, bic: null });
    expect(liste).toMatchObject({ art: "ok", wert: [{ empfaenger: "Anna Mueller", iban: ANNA, betrag: 950_00, plan, auftragsnummer: "A1", loeschbar: true }] });
    if (liste.art !== "ok") throw new Error(liste.art);
    const { pain, descriptor, auftragsnummer } = liste.wert[0]!;
    const zweite = await zahlungAnmelden(s.dialog.client);
    if (zweite.art !== "bereit") throw new Error(zweite.art);
    const loeschen = { ...auftrag("dauerauftrag_loeschen", [zahlung(ANNA, 950_00)]), pain, descriptor, plan, auftragsnummer: auftragsnummer! };
    tan(await zahlungEinreichen(zweite.sitzung, loeschen));
    expect((await zahlungFreigeben(zweite.sitzung, "123456")).art).toBe("angenommen");
    expect(bestand[IBAN]).toEqual([]);
  });

  it("gibt die Anmeldung mit TAN frei, bevor ein Auftrag hinausgeht", async () => {
    const { dialog } = await angemeldet({}, CHIPTAN);
    bank!.zustand.scaBeiAnmeldung = true;
    const anmeldung = await zahlungAnmelden(dialog.client);
    if (anmeldung.art !== "tan") throw new Error(anmeldung.art);
    const weiter = await zahlungAnmeldenWeiter(anmeldung.sitzung, "123456");
    if (weiter.art !== "bereit") throw new Error(weiter.art);
    tan(await zahlungEinreichen(weiter.sitzung, auftrag("ueberweisung", [zahlung(ANNA)])));
    expect((await zahlungFreigeben(weiter.sitzung, "123456")).art).toBe("angenommen");
  });

  it("zerlegt Felder mit maskierten Trennzeichen und Binärdaten", () => {
    expect(zerlegen("a?+b+@5@x+y':+c", "+")).toEqual(["a?+b", "@5@x+y':", "c"]);
    expect(["a?+b", "@5@x+y':", "", undefined].map(feldwert)).toEqual(["a+b", "x+y':", undefined, undefined]);
  });
});
