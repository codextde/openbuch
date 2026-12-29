import { DUNNING_LEVELS, formatEuro, MAHNUNGEN_JE_MAIL } from "@haben/core";
import type { getErinnerungen, getErinnerungenAnzahl, runErinnerungen } from "../server/functions/zahlungserinnerung.ts";
import { abschlussText, FREIGEBEN_JE_AUFRUF } from "./freigabe.ts";
import { arbeiteInPaketen, type Steuerung } from "./freigabe-ablauf.ts";

/* Vorbereitete Mahnungen freigeben (#4064), ohne React */

export type ErinnerungsDaten = Awaited<ReturnType<typeof getErinnerungen>>;
export type Erinnerung = ErinnerungsDaten["bereit"][number];
type Ergebnis = Awaited<ReturnType<typeof runErinnerungen>>[number];
export type FreigabeAufruf = (auswahl: Pick<Erinnerung, "id" | "open" | "empfaenger" | "level" | "total">[]) => Promise<Ergebnis[]>;

/** Ob mehr als Zahlungserinnerungen dabei ist; dann heißt alles zusammen „Mahnungen“ */
export const mitMahnung = (liste: readonly Pick<Erinnerung, "level">[]) => liste.some((e) => e.level > 1);

/** „Eine Zahlungserinnerung“, „3 Zahlungserinnerungen“, mit höheren Stufen „3 Mahnungen“ */
export function erinnerungenText(n: number, mahnung = false): string {
  const wort = mahnung ? "Mahnung" : "Zahlungserinnerung";
  return n === 1 ? `Eine ${wort}` : `${n} ${wort}en`;
}

/** Die gemeinsame Zahlungsfrist; null, wenn sie sich je Stufe oder Kunde unterscheidet */
export const gemeinsameFrist = (auswahl: readonly Pick<Erinnerung, "frist">[]) => (new Set(auswahl.map((e) => e.frist)).size === 1 ? auswahl[0]!.frist : null);

/** Was je E-Mail zusammen hinausgeht: alles an denselben Kunden, höchstens so viel, wie in eine E-Mail passt */
export function jeEmail<T extends Pick<Erinnerung, "gruppe">>(auswahl: readonly T[]): T[][] {
  return [...new Set(auswahl.map((e) => e.gruppe))].flatMap((gruppe) => {
    const g = auswahl.filter((e) => e.gruppe === gruppe);
    return Array.from({ length: Math.ceil(g.length / MAHNUNGEN_JE_MAIL) }, (_, i) => g.slice(i * MAHNUNGEN_JE_MAIL, (i + 1) * MAHNUNGEN_JE_MAIL));
  });
}

/** Pakete für den Server: Was in eine E-Mail gehört, bleibt zusammen, sonst bekäme der Kunde mehrere */
function pakete(auswahl: readonly Erinnerung[]): Erinnerung[][] {
  const fertig: Erinnerung[][] = [];
  for (const mail of jeEmail(auswahl)) {
    const letztes = fertig.at(-1);
    if (letztes && letztes.length + mail.length <= FREIGEBEN_JE_AUFRUF) letztes.push(...mail);
    else fertig.push([...mail]);
  }
  return fertig;
}

const kosten = ({ fee, flatFee, interest }: Erinnerung) =>
  [
    { wort: "Gebühr", betrag: fee },
    { wort: "Pauschale", betrag: flatFee },
    { wort: "Zinsen", betrag: interest },
  ].filter(({ betrag }) => betrag > 0);

/** Was unter einer Zeile steht: die Stufe mit ihren Kosten, die gemeinsame E-Mail und ob sie von selbst hinausgeht */
export function zeilenHinweise(e: Erinnerung, liste: readonly Erinnerung[]): string[] {
  const mit = liste.filter((andere) => andere.id !== e.id && andere.gruppe === e.gruppe).map((andere) => andere.number);
  const summe = [`offen ${formatEuro(e.open)}`, ...kosten(e).map(({ wort, betrag }) => `${wort} ${formatEuro(betrag)}`)];
  return [
    e.level > 1 && `${DUNNING_LEVELS[e.level].label}: ${summe.join(", ")}`,
    mit.length > 0 && `In einer E-Mail mit ${mit.slice(0, 3).join(", ")}${mit.length > 3 ? ` und ${mit.length - 3} weiteren` : ""}`,
    e.automatisch && "Geht beim nächsten Lauf von selbst hinaus",
  ].filter((t) => t !== false);
}

/** Was die Rückfrage vor dem Senden nennt (DESIGN.md › Folgenreiche Aktionen); ohne `frist` geht dieselbe Erinnerung noch einmal hinaus */
export function bestaetigung(auswahl: readonly Erinnerung[], frist?: number | null): { label: string; value: string; strong?: boolean }[] {
  const [eine] = auswahl;
  const offen = auswahl.reduce((n, e) => n + e.open, 0);
  const summe = auswahl.reduce((n, e) => n + e.total, 0);
  const einzeln =
    auswahl.length === 1 && eine
      ? [
          { label: "Rechnung", value: eine.number },
          { label: "Kunde", value: eine.customer },
          { label: "Empfänger", value: eine.empfaenger },
        ]
      : [];
  return [
    ...einzeln,
    ...(frist === undefined ? [] : [{ label: "Zahlungsfrist", value: frist === null ? "je Stufe" : `${frist} ${frist === 1 ? "Tag" : "Tage"}` }]),
    ...(summe > offen ? [{ label: "Kosten und Zinsen", value: formatEuro(summe - offen) }] : []),
    { label: summe > offen ? "Verlangter Betrag" : "Offener Betrag", value: formatEuro(summe), strong: true },
  ];
}

type Anzahl = Awaited<ReturnType<typeof getErinnerungenAnzahl>>;

/** Hinweis im Mahnwesen; null, wenn nichts ansteht. Angehaltene gehören dazu: Sonst merkt niemand, dass etwas fehlt */
export function wartendText({
  bereit,
  nichtGesendet,
  angehalten,
  mahnungen = false,
}: Omit<Anzahl, "mahnungen"> & Partial<Pick<Anzahl, "mahnungen">>): string | null {
  const teile = [
    bereit > 0 && `${bereit} ${bereit === 1 ? "wartet" : "warten"} auf deine Freigabe`,
    nichtGesendet > 0 && `${nichtGesendet} nicht gesendet`,
    angehalten > 0 && `${angehalten} angehalten`,
  ].filter(Boolean);
  return teile.length > 0 ? `${mahnungen ? "Mahnungen" : "Zahlungserinnerungen"}: ${teile.join(", ")}.` : null;
}

/** Warum die Erinnerung nicht hinausging; null, wenn sie gesendet ist */
const grund = (e: Ergebnis) => e.fehler ?? (e.versand?.status === "fehlgeschlagen" ? e.versand.fehler : null);

/** Gibt die Auswahl in Paketen frei; `nichtFreigegeben` nennt zu allem, was nicht hinausging, den Grund */
export async function erinnerungenFreigeben(auswahl: readonly Erinnerung[], aufruf: FreigabeAufruf, steuerung: Steuerung) {
  const namen = new Map(auswahl.map((e) => [e.id, e]));
  const mahnung = mitMahnung(auswahl);
  const { fertig, fehler } = await arbeiteInPaketen(
    pakete(auswahl),
    ([paket]) => aufruf(paket!.map(({ id, open, empfaenger, level, total }) => ({ id, open, empfaenger, level, total }))),
    1,
    steuerung,
  );
  const ende = { fehler, vollstaendig: fertig.length === auswahl.length };
  const gesendet = fertig.filter((e) => grund(e) === null).length;
  const offen = fertig.length - gesendet;
  const text = [
    `${gesendet === 0 ? `Keine ${mahnung ? "Mahnung" : "Zahlungserinnerung"}` : erinnerungenText(gesendet, mahnung)} gesendet.`,
    offen > 0 && `${offen} nicht gesendet.`,
  ];
  return {
    nichtFreigegeben: fertig.flatMap((e) => {
      const erinnerung = namen.get(e.id);
      const warum = grund(e);
      return warum && erinnerung ? [{ id: e.id, kunde: erinnerung.customer, zeile: erinnerung.number, grund: warum }] : [];
    }),
    meldung: abschlussText(text.filter(Boolean).join(" "), ende),
    gelungen: !ende.fehler && offen === 0,
  };
}
