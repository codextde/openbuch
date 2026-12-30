import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { abweichungen, euerAbgleich, euerForYear } from "../../auswertungen/index.ts";
import { actor, firma, umgebung, umsatz } from "../../auswertungen/test-korrektur-ausbuchung.ts";
import { hotelbeleg, salden } from "../../reisen/test-reise.ts";
import { postenumgebung } from "../../posten/test-posten.ts";
import { belegkategorien } from "./anzahlung.ts";

const konten = {
  SKR03: { bank: "1200", hotel: "4676", neben: "4670", essen: "4672", vst7: "1571", vst19: "1576", verb: "1600" },
  SKR04: { bank: "1800", hotel: "6680", neben: "6670", essen: "6672", vst7: "1401", vst19: "1406", verb: "3300" },
} as const;

describe.skipIf(!testDatabaseUrl)("Frühstück auf der Hotelrechnung (Postgres)", { timeout: 180_000 }, () => {
  const u = postenumgebung(umgebung());

  const euer = async () => {
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
    const { ausgaben, gewinn } = await euerForYear(2026);
    return { gewinn, ...Object.fromEntries(ausgaben.filter((z) => z.amount !== 0).map((z) => [z.key, z.amount])) };
  };

  it.each(["SKR03", "SKR04"] as const)("%s: bucht das Frühstück netto auf sein Konto; in der EÜR zählt davon nur die Vorsteuer", async (kontenrahmen) => {
    const k = konten[kontenrahmen];
    await firma(u, { kontenrahmen, versteuerung: "ist" });
    // 200 € Zimmer und 14 € Speisen zu 7 %, 6 € Getränke und 10 € Parkplatz zu 19 %, alles brutto
    const id = await hotelbeleg(u, {
      supplierName: "Hotel am Hafen GmbH",
      amounts: [
        { taxRate: 700, net: 200_00, tax: 14_00 },
        { taxRate: 1900, net: 13_44, tax: 2_56 },
      ],
      positions: [
        { category: "uebernachtung", taxRate: 700, net: 186_92 },
        { category: "eigeneVerpflegung", taxRate: 700, net: 13_08 },
        { category: "reisenebenkosten", taxRate: 1900, net: 8_40 },
        { category: "eigeneVerpflegung", taxRate: 1900, net: 5_04 },
      ],
    } as Parameters<typeof hotelbeleg>[1]);
    const aufwand = { [k.hotel]: 186_92, [k.essen]: 18_12, [k.neben]: 8_40, [k.vst7]: 14_00, [k.vst19]: 2_56 };
    expect(await salden(u)).toEqual({ ...aufwand, [k.verb]: -230_00 });
    // Offen: Die Gegenprobe nach der DATEV-Formel geht auch vor der Zahlung auf
    expect(await euer()).toEqual({ gewinn: 0 });

    const transactionId = await umsatz(u, -230_00, "2026-12-14", "Hotel am Hafen GmbH");
    await u.bank.allocate(actor, { transactionId, amount: -100_00, kind: "document", documentId: id });
    await euer();
    await u.bank.allocate(actor, { transactionId, amount: -130_00, kind: "document", documentId: id });
    expect(await salden(u)).toEqual({ ...aufwand, [k.bank]: -230_00 });
    expect(await euer()).toEqual({ gewinn: -211_88, "ausgabe:uebernachtung": 186_92, "ausgabe:reisenebenkosten": 8_40, vorsteuer: 16_56 });
  });

  it("bietet die Kategorie nur an, wo der Inhaber selbst reist", async () => {
    const angebot = async (rechtsform: "einzelunternehmen" | "gmbh") => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist", rechtsform });
      const { loadCompany } = await import("../../stammdaten/index.ts");
      return belegkategorien({ documentDate: "2026-12-10" }, await loadCompany());
    };
    expect(await angebot("einzelunternehmen")).toContain("eigeneVerpflegung");
    expect(await angebot("gmbh")).not.toContain("eigeneVerpflegung");
  });
});
