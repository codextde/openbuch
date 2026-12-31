import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { abweichungen, euerAbgleich, euerForYear } from "../auswertungen/index.ts";
import { firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { postenBarBuchen } from "../reisen/index.ts";
import { hotelbeleg, salden } from "../reisen/test-reise.ts";
import { actor, bestand, HEUTE, neuerPosten, postenumgebung } from "./test-posten.ts";

const konten = {
  SKR03: {
    bank: "1200",
    kaution: "1732",
    gezahlt: "1525",
    schaden: "2742",
    miete: "4210",
    geliehen: "1550",
    zinsertrag: "2650",
    ges: "0740",
    zinsen: "2114",
    still: "0760",
    anteil: "2493",
  },
  SKR04: {
    bank: "1800",
    kaution: "3550",
    gezahlt: "1350",
    schaden: "4970",
    miete: "6310",
    geliehen: "1360",
    zinsertrag: "7100",
    ges: "3514",
    zinsen: "7316",
    still: "3520",
    anteil: "7399",
  },
} as const;

describe.skipIf(!testDatabaseUrl)("Sonstige Posten (Postgres)", { timeout: 180_000 }, () => {
  const u = postenumgebung(umgebung());

  /** Ordnet einen Bankumsatz dem Posten zu und liefert die Zuordnung */
  async function bank(postenId: string, betrag: number, datum: string, teil: "kapital" | "zins" = "kapital"): Promise<string> {
    const transactionId = await umsatz(u, betrag, datum, "Beispiel GmbH");
    await u.bank.allocate(actor, { transactionId, amount: betrag, kind: "posten", posten: { postenId, teil } });
    const [zeile] = await u.sql`select id from allocations where transaction_id = ${transactionId}`;
    return zeile!.id;
  }

  /** Alle Zeilen der EÜR; die Gegenprobe nach der DATEV-Formel muss dabei aufgehen */
  async function euer(): Promise<Record<string, number>> {
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
    const { einnahmen, ausgaben } = await euerForYear(2026);
    return Object.fromEntries([...einnahmen, ...ausgaben].filter((z) => z.amount !== 0).map((z) => [z.key, z.amount]));
  }

  describe.each(["SKR03", "SKR04"] as const)("%s", (kontenrahmen) => {
    const k = konten[kontenrahmen];

    it("Kaution vom Mieter: Eingang, Schaden einbehalten, Rest zurück; Gewinn ist nur der Schaden", async () => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await neuerPosten(u, { art: "kautionErhalten", bezeichnung: "Kaution Lager", betrag: 1500_00 });
      await expect(bank(id, -100_00, "2026-02-01")).rejects.toThrow("Kaution Lager: Es ist nichts mehr offen.");
      await bank(id, 1500_00, "2026-02-01");
      expect(await salden(u)).toEqual({ [k.bank]: 1500_00, [k.kaution]: -1500_00 });
      expect(await euer()).toEqual({});
      const vorgang = { postenId: id, vorgang: "einbehalt", datum: "2026-06-30" } as const;
      await expect(u.p.vorgangBuchen(actor, { ...vorgang, betrag: 200_00 }, HEUTE)).rejects.toThrow("wofür");
      await expect(u.p.vorgangBuchen(actor, { ...vorgang, betrag: 1600_00, text: "Tor beschädigt" }, HEUTE)).rejects.toThrow(/Offen sind 1\.500,00/);
      await u.p.vorgangBuchen(actor, { ...vorgang, betrag: 200_00, text: "Tor beschädigt" }, HEUTE);
      expect(await salden(u)).toMatchObject({ [k.kaution]: -1300_00, [k.schaden]: -200_00 });
      await expect(bank(id, -1300_01, "2026-07-05")).rejects.toThrow(/Offen sind 1\.300,00/);
      await bank(id, -1300_00, "2026-07-05");
      expect(await bestand(u, id)).toBe(0);
      expect(Object.values(await euer())).toEqual([200_00]);
      expect((await euerForYear(2026)).gewinn).toBe(200_00);
      const detail = (await u.p.postenDetail(id, HEUTE))!;
      expect(detail.bewegungen.map((b) => [b.quelle, b.betrag, b.stornierbar])).toEqual([
        ["bank", -1300_00, false],
        ["buchung", -200_00, true],
        ["bank", 1500_00, false],
      ]);
      // Storno am selben Tag, der Betrag ist wieder offen
      await u.p.vorgangStornieren(actor, detail.bewegungen[1]!.id);
      expect(await bestand(u, id)).toBe(200_00);
      expect(await euer()).toEqual({});
      await expect(u.p.vorgangStornieren(actor, detail.bewegungen[1]!.id)).rejects.toThrow("schon storniert");
    });

    it("eigene Mietkaution: erst was der Vermieter einbehält, ist Ausgabe", async () => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await neuerPosten(u, { art: "kautionGezahlt", bezeichnung: "Mietkaution Büro" });
      const zahlung = await bank(id, -900_00, "2026-01-10");
      await u.p.vorgangBuchen(
        actor,
        { postenId: id, vorgang: "einbehalt", datum: "2026-11-30", betrag: 90_00, kategorie: "miete", text: "Schönheitsreparatur" },
        HEUTE,
      );
      expect(await salden(u)).toEqual({ [k.bank]: -900_00, [k.gezahlt]: 810_00, [k.miete]: 90_00 });
      expect(await euer()).toEqual({ "ausgabe:miete": 90_00 });
      // Aufgehobene Zuordnung: Der Posten steht im Plus und fällt auf
      await u.bank.reverseAllocation(actor, zahlung, HEUTE);
      const [zeile] = await u.p.postenListe(HEUTE);
      expect([zeile!.bestand, zeile!.auffaellig]).toEqual([90_00, "90,00\u00a0€ mehr zurückgezahlt als offen war"]);
    });

    it("durchlaufende Posten berühren den Gewinn nie, in Bank und Kasse", async () => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await neuerPosten(u, { art: "durchlaufend", bezeichnung: "Gerichtskosten Muster" });
      await bank(id, -363_00, "2026-03-01");
      expect((await u.p.postenListe("2026-06-02"))[0]!.auffaellig).toMatch(/^Läuft seit dem 01\.01\.2026/);
      await postenBarBuchen(actor, { postenId: id, date: "2026-03-20", amount: 363_00 }, HEUTE);
      expect(await bestand(u, id)).toBe(0);
      expect(await euer()).toEqual({});
      expect((await u.p.postenListe(HEUTE))[0]!.auffaellig).toBeNull();
    });

    it("Darlehen gegeben: Tilgung und Zinsen in einer Zahlung, nur die Zinsen sind Einnahme", async () => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await neuerPosten(u, { art: "darlehenGegeben", bezeichnung: "Darlehen Beispiel", zinssatz: 365 });
      await bank(id, -10_000_00, "2026-01-01");
      expect(await u.p.zinsvorschlag(id, "2026-01-01", "2026-01-31")).toEqual({ zinsen: 30_00, gebucht: 0 });
      await expect(u.p.vorgangBuchen(actor, { postenId: id, vorgang: "zinsen", datum: "2026-02-01", betrag: 1 }, HEUTE)).rejects.toThrow(
        "gibt es bei dieser Art",
      );
      const transactionId = await umsatz(u, 1030_00, "2026-02-01", "Beispiel GmbH");
      const rest = { transactionId, kind: "posten" as const };
      await u.bank.allocate(actor, { ...rest, amount: 1000_00, posten: { postenId: id, teil: "kapital" } });
      await u.bank.allocate(actor, { ...rest, amount: 30_00, posten: { postenId: id, teil: "zins" } });
      expect(await salden(u)).toEqual({ [k.bank]: -8970_00, [k.geliehen]: 9000_00, [k.zinsertrag]: -30_00 });
      const { bestand: offen, zinsen } = (await u.p.postenDetail(id, HEUTE))!;
      expect([offen, zinsen]).toEqual([-9000_00, 30_00]);
      expect(await u.p.zinsvorschlag(id, "2026-02-01", "2026-02-01")).toEqual({ zinsen: 1_00, gebucht: 30_00 });
      expect(Object.values(await euer())).toEqual([30_00]);
    });

    it("Gesellschafterdarlehen: gleich an den Lieferanten ausgezahlt, Zinsen zugeschrieben, zum Jahresende mit der Bilanz abgeglichen", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "gmbh" });
      const documentId = await hotelbeleg(u);
      const id = await neuerPosten(u, { art: "gesellschafterdarlehen", bezeichnung: "Darlehen Muster", laufzeit: "bis5", zinssatz: 500, ende: "2026-10-31" });
      const zahlung = await u.bank.belegUeber(actor, { postenId: id, documentId, date: "2026-10-10", amount: 214_00 }, HEUTE);
      expect(await bestand(u, id)).toBe(214_00);
      expect(await salden(u)).toMatchObject({ [k.ges]: -214_00 });
      await expect(u.bank.belegUeber(actor, { postenId: id, documentId, date: "2026-10-10", amount: 1_00 }, HEUTE)).rejects.toThrow("nicht mehr offen");
      await u.p.vorgangBuchen(actor, { postenId: id, vorgang: "zinsen", datum: "2026-12-10", betrag: 1_79 }, HEUTE);
      expect(await salden(u)).toMatchObject({ [k.ges]: -215_79, [k.zinsen]: 1_79 });
      // 5 % auf 214,00 € vom 11.10. bis 10.12., dann auf 215,79 € bis 31.12.
      expect(await u.p.zinsvorschlag(id, "2026-10-10", "2026-12-31")).toEqual({ zinsen: 2_41, gebucht: 1_79 });
      const abschluss = await u.p.postenZumAbschluss("2026-12-31", kontenrahmen);
      expect(abschluss.gesellschafterdarlehen).toEqual([{ account: k.ges, name: "Darlehen Muster", bestand: 215_79 }]);
      expect(abschluss.hinweise(new Map([[k.ges, -215_79]]))).toEqual(["Darlehen Muster: Sollte seit dem 31.10.2026 ausgeglichen sein."]);
      expect(abschluss.hinweise(new Map([[k.ges, -200_00]]))).toHaveLength(2);
      await u.bank.storniereBelegzahlung(actor, zahlung.id, HEUTE);
      expect(await bestand(u, id)).toBe(1_79);
    });

    it("stiller Gesellschafter: Einlage, Gewinnanteil als Aufwand, Auszahlung an ihn und Kapitalertragsteuer ans Finanzamt", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "ug" });
      const id = await neuerPosten(u, { art: "stilleBeteiligung", bezeichnung: "Stille Beteiligung Beispiel", zinssatz: 500 });
      await bank(id, 20_000_00, "2026-02-01");
      await u.p.vorgangBuchen(actor, { postenId: id, vorgang: "zinsen", datum: "2026-12-01", betrag: 1000_00 }, HEUTE);
      expect(await salden(u)).toEqual({ [k.bank]: 20_000_00, [k.still]: -21_000_00, [k.anteil]: 1000_00 });
      // 25 % Kapitalertragsteuer und 5,5 % Solidaritätszuschlag darauf
      await bank(id, -(1000_00 - 263_75), "2026-12-10");
      await bank(id, -263_75, "2026-12-10");
      expect(await bestand(u, id)).toBe(20_000_00);
      const detail = (await u.p.postenDetail(id, HEUTE))!;
      expect(detail.posten.zinssatz).toBeNull();
      expect(detail.bewegungen.map((b) => b.text)).toContain("Gewinnanteil gutgeschrieben");
      const { hinweise } = await u.p.postenZumAbschluss("2026-12-31", kontenrahmen);
      expect(hinweise(new Map([[k.still, -20_000_00]]))).toEqual([]);
      expect(hinweise(new Map([[k.still, -21_000_00]]))).toHaveLength(1);
    });

    it("Anzahlung ohne Rechnung: bezahlt, später mit dem Beleg verrechnet", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "gmbh" });
      const id = await neuerPosten(u, { art: "anzahlung", bezeichnung: "Anzahlung Messehotel" });
      await bank(id, -100_00, "2026-09-01");
      const documentId = await hotelbeleg(u);
      await expect(u.bank.belegUeber(actor, { postenId: id, documentId, date: "2026-10-10", amount: 214_00 }, HEUTE)).rejects.toThrow(/Offen sind 100,00/);
      await u.bank.belegUeber(actor, { postenId: id, documentId, date: "2026-10-10", amount: 100_00 }, HEUTE);
      expect(await bestand(u, id)).toBe(0);
      const verbindlichkeiten = kontenrahmen === "SKR03" ? "1600" : "3300";
      expect(await salden(u)).toMatchObject({ [k.bank]: -100_00, [verbindlichkeiten]: -114_00 });
    });

    it("Anzahlung ohne Rechnung: die Anzahlungsrechnung kommt nach, noch vor der Leistung", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "gmbh" });
      const id = await neuerPosten(u, { art: "anzahlung", bezeichnung: "Anzahlung Messestand" });
      await bank(id, -1190_00, "2026-09-01");
      const documentId = await hotelbeleg(u, {
        ...{ documentDate: "2026-09-10", serviceFrom: "2026-11-20", serviceTo: null, amounts: [{ taxRate: 1900, net: 1000_00, tax: 190_00 }] },
        positions: [{ category: "geleisteteAnzahlung", taxRate: 1900, net: 1000_00 }],
      } as Parameters<typeof hotelbeleg>[1]);
      const verrechnung = { postenId: id, documentId, date: "2026-09-10", amount: 1190_00 };
      const { id: zahlung } = await u.bank.belegUeber(actor, verrechnung, HEUTE);
      const [angezahlt, vorsteuer] = kontenrahmen === "SKR03" ? (["1510", "1576"] as const) : (["1180", "1406"] as const);
      const stand = { [k.bank]: -1190_00, [angezahlt]: 1000_00, [vorsteuer]: 190_00 };
      expect(await salden(u)).toEqual(stand);
      // Bezahlt und berechnet, also ab jetzt abziehbar (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG)
      const am = await u.sql`select e.date::text as tag from journal_lines l join journal_entries e on e.id = l.entry_id
        where l.account = ${vorsteuer} group by e.date having sum(l.debit - l.credit) <> 0`;
      expect(am.map((x) => x.tag)).toEqual(["2026-09-10"]);
      await u.bank.storniereBelegzahlung(actor, zahlung, HEUTE);
      expect([await bestand(u, id), await u.bank.openAmount(documentId)]).toEqual([-1190_00, 1190_00]);
    });
  });

  it("Bankdarlehen: gleich an den Lieferanten ausgezahlt, in der EÜR ist der Beleg an dem Tag bezahlt", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const documentId = await hotelbeleg(u);
    const loanId = await u.bank.createLoan(actor, {
      ...{ name: "KfW-Kredit", lender: "bank", term: "ohne", purpose: "betrieb", openingBalance: 0, openingDate: null },
    } as Parameters<typeof u.bank.createLoan>[1]);
    const zahlung = await u.bank.belegUeber(actor, { loanId, documentId, date: "2026-10-12", amount: 214_00 }, HEUTE);
    expect((await u.bank.loansAt(HEUTE))[0]!.balance).toBe(214_00);
    expect(await u.bank.direktauszahlungen(loanId)).toMatchObject([{ betrag: 214_00, documentId, datum: "2026-10-12" }]);
    expect(await euer()).toMatchObject({ "ausgabe:uebernachtung": 200_00 });
    const tilgung = await umsatz(u, -50_00, "2026-11-01", "Bank");
    await u.bank.allocate(actor, { transactionId: tilgung, amount: -50_00, kind: "darlehen", darlehen: { loanId, part: "tilgung" } });
    await expect(u.bank.storniereBelegzahlung(actor, zahlung.id, HEUTE)).rejects.toThrow(/schon 50,00.*getilgt/);
  });

  it("behält nichts ein, was schon zu viel zurückgezahlt ist", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const id = await neuerPosten(u, { art: "kautionErhalten" }, { datum: "2026-01-01", betrag: 500_00 });
    const einbehalt = (betrag: number) => u.p.vorgangBuchen(actor, { postenId: id, vorgang: "einbehalt", datum: "2026-10-01", betrag, text: "Boden" }, HEUTE);
    await expect(einbehalt(500_01)).rejects.toThrow(/Offen sind 500,00/);
    await bank(id, -500_00, "2026-09-01");
    await expect(einbehalt(1)).rejects.toThrow(/Offen sind 0,00/);
  });

  it("legt nur an, was zur Rechtsform passt, und hält Art und Konto fest, sobald gebucht ist", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    await expect(neuerPosten(u, { art: "gesellschafterdarlehen" })).rejects.toThrow("gibt es nur bei GmbH und UG");
    for (const art of ["anzahlung", "stilleBeteiligung"] as const) await expect(neuerPosten(u, { art })).rejects.toThrow("gibt es nur mit Bilanz");
    const id = await neuerPosten(u, { art: "kautionGezahlt" }, { datum: "2025-12-31", betrag: 400_00 });
    expect(await bestand(u, id)).toBe(-400_00);
    const angaben = { id, bezeichnung: "Kaution Halle", beginn: "2025-01-01" };
    await expect(u.p.postenAendern(actor, { ...angaben, art: "darlehenGegeben" })).rejects.toThrow("schon gebucht");
    await u.p.postenAendern(actor, { ...angaben, art: "kautionGezahlt", ende: "2026-12-31" });
    expect((await u.p.postenDetail(id, HEUTE))!.posten).toMatchObject({ bezeichnung: "Kaution Halle", ende: "2026-12-31" });
    await expect(u.p.postenLoeschen(actor, id)).rejects.toThrow("bleibt stehen");
    const leer = await neuerPosten(u, { art: "durchlaufend" });
    await u.p.postenLoeschen(actor, leer);
    expect(await u.p.postenDetail(leer, HEUTE)).toBeNull();
  });

  it("Unterlagen: ablegen, umbenennen, und der Posten bleibt, solange sie da sind", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const id = await neuerPosten(u, { art: "kautionGezahlt" });
    const pdf = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    await u.p.postenDateiAblegen(actor, id, { label: "Mietvertrag", date: "2026-01-01" }, { bytes: pdf, filename: "vertrag.pdf" });
    const [datei] = (await u.p.postenDetail(id, HEUTE))!.dateien;
    expect(datei).toMatchObject({ label: "Mietvertrag", filename: "vertrag.pdf" });
    expect((await u.p.postenDateiLaden(datei!.id))!.filename).toBe("vertrag.pdf");
    await expect(u.p.postenLoeschen(actor, id)).rejects.toThrow("Unterlagen");
    expect(await u.p.postenDateiLoeschen(actor, datei!.id)).toBe(true);
    await u.p.postenLoeschen(actor, id);
  });
});
