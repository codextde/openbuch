import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, HEUTE, LENA, type Lohnumgebung, lohnumgebung } from "./test-lohn.ts";

/*
 * Beliebige Folgen aus Abrechnen, Zahlen, Zurückkommen und Korrigieren mit Postgres. Der Test führt selbst Buch, was abfloss und
 * was davon verbucht ist, und vergleicht nach jedem Schritt:
 *   gezahlt + offen = was die gültigen Abrechnungen schulden, ohne was erst der nächste Lohn verrechnet
 *   Verbindlichkeiten aus Lohn = was sie schulden, ohne die verbuchten Zahlungen
 * Am Ende ist kein Vorschuss zu viel abgezogen, alles Offene geht hinaus, und danach nichts mehr. Die Folgen sind fest: Schlägt eine fehl, schlägt sie wieder fehl.
 */

const FOLGEN = Array.from({ length: Number(process.env.FOLGEN ?? 6) }, (_, i) => i + 1);
const SCHRITTE = Number(process.env.SCHRITTE ?? 14);
const MONATE = [3, 4, 5, 6];

/** Zufall mit festem Anfang (mulberry32) */
function zufall(anfang: number) {
  let a = anfang; // let: der Zustand des Generators
  const naechste = () => {
    a = (a + 0x6d2b79f5) | 0;
    const t = Math.imul(a ^ (a >>> 15), 1 | a);
    return (((t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    wahl: <T>(liste: readonly T[]): T => liste[Math.floor(naechste() * liste.length)]!,
    betrag: (bis: number) => 1 + Math.floor(naechste() * bis),
  };
}

interface Ueberweisung {
  ref: string;
  betrag: number;
  monat: number;
  stand: "erzeugt" | "abgebucht" | "zurueck";
}

describe.skipIf(!testDatabaseUrl)("Lohn zahlen und korrigieren in beliebiger Folge (Postgres)", () => {
  let u: Lohnumgebung;
  beforeAll(async () => {
    u = await lohnumgebung();
  }, 120_000);
  afterAll(() => u?.sql.end());
  beforeEach(() => u.zuruecksetzen());

  /** Was die gültigen Abrechnungen auszahlen, ohne die Zeilen „Korrektur aus …“, die schon im korrigierten Monat stehen, und was davon ein nächster Lohn erst verrechnet */
  async function geschuldet() {
    const [a] = await u.sql`select coalesce(sum(p.auszahlung), 0)::int as auszahlung,
        coalesce(sum((select sum((b ->> 'betrag')::int) from jsonb_array_elements(p.bestandteile) b where b ->> 'lohnart' = 'korrektur')), 0)::int as verrechnet
      from payslips p where p.locked_at is not null and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`;
    const nochZuVerrechnen = (await u.lohn.korrekturen()).reduce((s, k) => s + k.offen, 0);
    return { schuld: (a!.auszahlung - a!.verrechnet) as number, nochZuVerrechnen };
  }

  it.each(FOLGEN)("Folge %i", async (anfang) => {
    const { wahl, betrag } = zufall(anfang);
    const id = await u.lohn.saveEmployee(ACTOR, null, LENA);
    // Pfändung in jedem Monat und ein Vorschuss, den mehrere Löhne zurückzahlen
    await u.lohn.saveLohnangabe(ACTOR, { employeeId: id, lohnart: "nettoabzug", betrag: 1400_00, von: "2026-03", intervall: "monatlich" });
    await u.lohn.saveLohnangabe(ACTOR, { employeeId: id, lohnart: "vorschuss", betrag: 1800_00, von: "2026-03", intervall: "einmal" });

    const buch = { gezahlt: 0, verbucht: 0 };
    const ueberweisungen: Ueberweisung[] = [];
    let fest = 0; // let: so viele Monate sind festgeschrieben
    const monat = () => wahl(MONATE.slice(0, fest));
    const staende = async () => {
      const { staende: je } = await u.lohn.ladeLohnZahlstaende();
      const monate = await Promise.all(MONATE.slice(0, fest).map(async (m) => ({ m, stand: je.get((await u.abrechnung(m)).id)! })));
      return monate;
    };
    const mitOffenem = async () => (await staende()).filter(({ stand }) => stand.offen > 0);
    const abgeflossen = (cent: number, verbucht = cent) => {
      buch.gezahlt += cent;
      buch.verbucht += verbucht;
    };

    const schritte: Record<string, () => Promise<unknown>> = {
      festschreiben: async () => {
        if (fest === MONATE.length) return;
        await u.festerMonat(MONATE[fest]!);
        fest += 1;
      },
      ueberweisen: async () => {
        const [ziel] = await mitOffenem();
        if (!ziel) return;
        ueberweisungen.push({ ...(await u.lohndatei(ziel.m)), monat: ziel.m, stand: "erzeugt" });
        abgeflossen(ueberweisungen.at(-1)!.betrag, 0);
      },
      abbuchen: async () => {
        const offene = ueberweisungen.filter((x) => x.stand === "erzeugt");
        if (offene.length === 0) return;
        const x = wahl(offene);
        await u.zuordnen(await u.umsatz(x.betrag, { zweck: `Lohn ${x.ref}`, iban: null }));
        x.stand = "abgebucht";
        abgeflossen(0, x.betrag);
      },
      zurueckkommen: async () => {
        const da = ueberweisungen.filter((x) => x.stand !== "zurueck");
        if (da.length === 0) return;
        const x = wahl(da);
        if (x.stand === "abgebucht") {
          await u.zuordnen(await u.umsatz(-x.betrag, { zweck: `Rückgabe ${x.ref}`, iban: null }));
          abgeflossen(-x.betrag);
        } else {
          await u.verrechnen(await u.umsatz(x.betrag, { zweck: x.ref }), await u.umsatz(-x.betrag, { zweck: "Rückgabe" }));
          abgeflossen(-x.betrag, 0);
        }
        x.stand = "zurueck";
      },
      bar: async () => {
        const [ziel] = await mitOffenem();
        if (ziel) abgeflossen(await u.bar(ziel.m));
      },
      vermerken: async () => {
        const [ziel] = (await mitOffenem()).filter(({ m }) => m >= 5);
        if (ziel) abgeflossen(await u.vermerken(ziel.m, betrag(ziel.stand.offen)), 0);
      },
      vonHand: async () => {
        const ziel = (await mitOffenem()).at(-1);
        if (!ziel) return;
        const cent = betrag(ziel.stand.offen);
        await u.abgebucht(cent, `2026-${String(ziel.m).padStart(2, "0")}-28`);
        abgeflossen(cent);
      },
      zurueckzahlen: async () => {
        const [ziel] = (await staende()).filter(({ stand }) => stand.verbucht > stand.soll && stand.ueberzahlt > 0);
        if (!ziel) return;
        const cent = Math.min(ziel.stand.verbucht - ziel.stand.soll, ziel.stand.ueberzahlt);
        await u.abgebucht(-cent, HEUTE);
        abgeflossen(-cent);
      },
      korrigieren: async () => {
        if (fest === 0) return;
        const mehr = wahl([1, -1]) * betrag(150_00);
        const [m, weg] = [monat(), wahl(["naechster_lohn", "getrennt"] as const)];
        await u.korrigieren(m, mehr, weg, false);
        verlauf.push(`${m}: ${mehr} ${weg}`);
      },
      nachziehen: async () => {
        // Ändert eine Korrektur, wie viel Vorschuss offen ist, stimmen die Monate danach nicht mehr
        const [n] = await u.lohn.neuZuRechnen(HEUTE);
        if (n)
          await u.lohn.korrigieren(ACTOR, { id: n.payslipId, grund: "Folge", verrechnung: "naechster_lohn", gegengeprueft: true, altBezahlt: false }, HEUTE);
      },
      umstellen: async () => {
        const [k] = (await u.lohn.korrekturen()).filter((x) => x.umstellbarAuf !== null);
        if (k) await u.lohn.wegAendern(ACTOR, { id: k.id, verrechnung: k.umstellbarAuf! });
      },
    };

    const verlauf: string[] = [];
    const pruefen = async () => {
      const { schuld, nochZuVerrechnen } = await geschuldet();
      const saldo = (await staende()).reduce((s, { stand }) => s + stand.offen - stand.ueberzahlt, 0);
      expect({ verlauf, summe: buch.gezahlt + saldo }).toEqual({ verlauf, summe: schuld - nochZuVerrechnen });
      expect({ verlauf, verbindlichkeit: await u.saldo() }).toEqual({ verlauf, verbindlichkeit: schuld - buch.verbucht });
    };
    await schritte.festschreiben!();
    for (let i = 0; i < SCHRITTE; i++) {
      const name = wahl(Object.keys(schritte));
      verlauf.push(name);
      await schritte[name]!();
      await pruefen();
    }

    for (const _ of MONATE) await schritte.nachziehen!();
    expect(await u.lohn.neuZuRechnen(HEUTE)).toEqual([]);
    const [vorschuss] = await u.sql`select sum((b ->> 'betrag')::int)::int as offen from payslips p cross join jsonb_array_elements(p.bestandteile) b
      where b ->> 'lohnart' in ('vorschuss', 'verrechnung', 'ueberzahlung') and not exists (select 1 from payslip_cancellations c where c.payslip_id = p.id)`;
    expect(vorschuss!.offen).toBeGreaterThanOrEqual(0);

    for (const { m } of await mitOffenem()) abgeflossen((await u.lohndatei(m)).betrag, 0);
    verlauf.push("alles zahlen");
    await pruefen();
    expect(await mitOffenem()).toEqual([]);
    expect((await u.liste()).filter((z) => z.art === "lohn")).toEqual([]);
    for (const m of MONATE.slice(0, fest)) await expect(u.lohndatei(m)).rejects.toThrow();
  });
});
