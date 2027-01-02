import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { PleoTestbuchung } from "@haben/import/pleo-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { attrappenEinhaengen, firmaAnlegen, GEHT_AUF, pleoWelt, vor } from "./test-karten.ts";

/*
 * Zufällige Verläufe bei Pleo gegen Postgres. Ein Mensch entscheidet richtig oder manchmal falsch und berichtigt sich später. Nach jedem
 * Abruf muss gelten: Was OpenBuch vom Guthaben trennt, steht als Differenz da oder wartet sichtbar. Am Ende stehen beide gleich.
 */

const VERLAEUFE = Number(process.env.KARTEN_VERLAEUFE ?? 28);
const AB = Number(process.env.KARTEN_AB ?? 0);

/** Was ein Anbieter und ein Mensch in einem Verlauf tun dürfen */
interface Spielart {
  arten?: true;
  fremd?: true;
  start?: true;
  spaet?: true;
  falsch?: true;
  /** Guthaben und Buchung kommen nicht mit demselben Abruf */
  versetzt?: true;
  /** Das Guthaben ändert sich ohne Buchung */
  verschwiegen?: true;
  /** Entscheidet nicht nach jedem Abruf */
  traege?: true;
}
const SPIELARTEN: readonly Spielart[] = [
  {},
  { arten: true },
  { arten: true, fremd: true, start: true },
  { arten: true, start: true, spaet: true },
  { arten: true, falsch: true, spaet: true },
  { arten: true, fremd: true, falsch: true, start: true, versetzt: true, verschwiegen: true },
  { arten: true, falsch: true, traege: true, versetzt: true },
];

const ARTEN: Record<string, [family: string, subFamily: string | null, richtung: 1 | -1]> = {
  ...{ kauf: ["CARD_PURCHASE", "ONLINE", -1], erstattung: ["CARD_PURCHASE", "ONLINE", 1] },
  ...{ load: ["WALLET", "LOAD", 1], unload: ["WALLET", "UNLOAD", -1] },
};
const SELTENE: typeof ARTEN = {
  ...{ ohneUnterart: ["CARD_PURCHASE", null, -1], rueckbelastung: ["CARD_PURCHASE", null, 1] },
  ...{ neues: ["NEUES", "ETWAS", -1], rechnung: ["BILL_INVOICE_PAYMENT", "BILL_INVOICE_PAYMENT_RECEIVED", -1] },
};

/** Immer dieselben Zahlen je Verlauf, damit sich ein Fehler nachstellen lässt */
function zufall(start: number) {
  // let: der lineare Kongruenzgenerator schreibt seinen Stand fort
  let stand = start * 7_919 + 17;
  const zahl = () => {
    stand = (stand * 1_103_515_245 + 12_345) & 0x7fffffff;
    return stand / 0x7fffffff;
  };
  for (const _ of [1, 2, 3]) zahl();
  return { zahl, wahl: <T>(liste: readonly T[]): T => liste[Math.floor(zahl() * liste.length)]! };
}

describe.skipIf(!testDatabaseUrl)("Zufällige Verläufe mit Firmenkarten (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;

  // let: Verläufe in dieser Datenbank
  let verlaeufe = 0;
  beforeEach(async () => {
    // Mehr als neun Konten bei Zahlungsdienstleistern nimmt OpenBuch je Firma nicht
    if (verlaeufe++ % 9 !== 0) return;
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    attrappenEinhaengen(psp);
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  async function verlauf(lauf: number): Promise<void> {
    const { zahl, wahl } = zufall(lauf);
    const darf = SPIELARTEN[lauf % SPIELARTEN.length]!;
    const protokoll: string[] = [`Verlauf ${lauf}: ${Object.keys(darf).join(", ")}`];
    // let: laufende Nummer der Buchungen
    let nummer = 0;
    const neu = (settledAt: string, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => {
      const arten = { ...ARTEN, ...(darf.arten ? SELTENE : {}) };
      const art = wahl([...Object.keys(arten), "kauf", "kauf", "kauf"]);
      const [family, subFamily, richtung] = arten[art]!;
      const wirkung = richtung * (wahl([100, 250, 250, 990, 1_500, 4_000]) + Math.floor(zahl() * 3));
      const id = `${art}${++nummer}`;
      return {
        ...{ id, family, subFamily, wirkung, settledAt, haendler: `Shop ${id}` },
        ...(darf.fremd && zahl() < 0.15 ? { waehrung: "SEK" } : {}),
        ...teile,
      };
    };
    const vorzeichen = wahl(["minus", "plus", "ohne"] as const);
    const w = pleoWelt(psp, sql, {
      ...{ vorzeichen, guthaben: 1_000_000 },
      buchungen: Array.from({ length: Math.floor(zahl() * 4) }, () => neu(vor(1 + Math.floor(zahl() * 25)))),
    });
    const beschreibe = (liste: readonly PleoTestbuchung[]) =>
      liste.map((b) => `${b.id} ${b.wirkung} ${b.settledAt!.slice(5, 10)}${b.waehrung ?? ""}`).join(", ");
    protokoll.push(`${vorzeichen}, da: ${beschreibe(w.a.buchungen)}`);
    const wahr = (id: string) => w.a.buchungen.find((b) => b.id === id)!.wirkung;
    const zustand = async () => {
      const [karte, umsaetze, anfang] = await Promise.all([w.karte(), w.umsaetze(), w.anfang()]);
      return JSON.stringify({ ...karte, wartend: await w.wartend(), entschieden: karte.entschieden.map((z) => [z.id, z.vorschlag]), umsaetze, anfang });
    };

    /** Nichts fehlt still: Die Differenz und das Wartende erklären den Abstand zum Guthaben */
    const abrufen = async () => {
      const ergebnis = await w.abrufen();
      protokoll.push(`Abruf: +${ergebnis.added} ${ergebnis.messages.join(" / ")}`);
      const { fehlt, differenz, wartend } = await w.vergleich();
      const { ohnePlatz } = await w.karte();
      const still = ergebnis.error !== null || (wartend === 0 && ohnePlatz.length === 0 && fehlt !== null && fehlt !== differenz);
      const genannt = !differenz || ergebnis.messages.some((m) => m.includes("Differenz erklärt keine Buchung"));
      expect([ergebnis.error, still, genannt], [...protokoll, await zustand()].join("\n")).toEqual([null, false, true]);
    };
    const entscheide = async (ehrlich: boolean) => {
      for (const _ of [1, 2, 3, 4, 5, 6]) {
        const zeilen = (await w.karte()).wartend.flatMap((g) => g.zeilen);
        if (zeilen.length === 0) return;
        const betraege = Object.fromEntries(
          zeilen.map((z) => {
            const falsch = !ehrlich && darf.falsch && zahl() < 0.35;
            return [z.id, z.freierBetrag && zahl() < 0.3 ? 0 : falsch ? 0 - wahr(z.id) : wahr(z.id)];
          }),
        );
        protokoll.push(`entscheide ${JSON.stringify(betraege)}`);
        await w.entscheide(betraege);
        await abrufen();
      }
    };
    const berichtige = async () => {
      const falsche = (await w.karte()).entschieden.filter((z) => z.vorschlag !== 0 && z.vorschlag !== wahr(z.id));
      if (falsche.length === 0) return;
      const betraege = Object.fromEntries(falsche.map((z) => [z.id, wahr(z.id)]));
      protokoll.push(`berichtige ${JSON.stringify(betraege)}`);
      await w.entscheide(betraege);
      await abrufen();
    };

    const TATEN: Record<string, () => Promise<void> | void> = {
      neu: () => {
        const liste = Array.from({ length: 1 + Math.floor(zahl() * 3) }, () => neu(w.eben().settledAt));
        w.dazu(...liste);
        protokoll.push(`neu: ${beschreibe(liste)}`);
      },
      start: async () => {
        const tage = wahl([3, 6, 12, 30]);
        await w.verbinden(tage);
        protokoll.push(`erster Tag jetzt vor ${tage} Tagen`);
      },
      spaet: () => {
        const offene = w.a.buchungen.filter((b) => b.status === "PENDING");
        const b = neu(vor(1 + Math.floor(zahl() * 20)), { status: "PENDING" });
        if (offene.length === 0) w.a.buchungen.push(b);
        for (const o of offene) {
          o.status = "COMPLETED";
          w.a.guthaben += o.wirkung;
        }
        protokoll.push(offene.length === 0 ? `offen: ${beschreibe([b])}` : `abgeschlossen: ${beschreibe(offene)}`);
      },
      falsch: berichtige,
      versetzt: async () => {
        const b = neu(w.eben().settledAt);
        const zuerst = zahl() < 0.5;
        protokoll.push(`versetzt, ${zuerst ? "Guthaben" : "Buchung"} zuerst: ${beschreibe([b])}`);
        if (zuerst) w.a.guthaben += b.wirkung;
        else w.a.buchungen.push(b);
        await abrufen();
        if (zuerst) w.a.buchungen.push(b);
        else w.a.guthaben += b.wirkung;
      },
      verschwiegen: () => {
        const betrag = wahl([-333, 777]);
        w.a.guthaben += betrag;
        protokoll.push(`ohne Buchung: ${betrag}`);
      },
    };

    await w.verbinden(wahl([3, 6, 12, 30]));
    await abrufen();
    await entscheide(false);
    for (const _ of [1, 2, 3, 4]) {
      const tat = wahl(["neu", "neu", ...Object.keys(TATEN).filter((t) => t === "neu" || darf[t as keyof typeof darf])]);
      await TATEN[tat]!();
      await abrufen();
      if (!darf.traege || zahl() < 0.4) await entscheide(false);
    }
    await berichtige();
    await entscheide(true);

    // Was jetzt noch fehlt, nennt kein Umsatz: Ein Eintrag von Hand schließt es, und jede Richtung stimmt
    await TATEN.start!();
    await w.verbinden(30);
    await abrufen();
    await entscheide(true);
    await berichtige();
    const { differenz } = await w.karte();
    if (differenz) {
      protokoll.push(`trage ein ${differenz}`);
      await w.trageEin(differenz);
    }
    w.dazu(neu(w.eben().settledAt, { id: "letzter", family: "CARD_PURCHASE", subFamily: "ONLINE", wirkung: -1_234, waehrung: "EUR" }));
    await abrufen();
    await entscheide(true);
    const umsaetze = await w.umsaetze();
    const verkehrt = Object.entries(umsaetze).filter(([id, betrag]) => !id.startsWith("hand-") && betrag !== wahr(id));
    expect([verkehrt, await w.vergleich()], [...protokoll, await zustand()].join("\n")).toEqual([[], GEHT_AUF]);
  }

  it.each(Array.from({ length: VERLAEUFE }, (_, i) => i + AB))("Verlauf %i", verlauf, 240_000);
});
