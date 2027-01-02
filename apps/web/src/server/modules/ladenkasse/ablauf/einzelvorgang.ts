import { formatEuro, type KassenVorgangArt, SCHON_ERFASST } from "@haben/core";
import { withActor } from "../../../db/actor.ts";
import type { Tx } from "../../../db/index.ts";
import type { GvTyp, KassenZahlung, ladenkasseVorgaenge } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { merkeZahlversuch, vollende } from "./beleg-schreiben.ts";
import { setzeFortInReihe } from "./fortsetzen.ts";
import { type Bediener, bargeldJetzt, geltendePositionen, ladeBon, ladeKasse, ladeVorgang, ladeZahlversuch, sperreKasse, type VorgangRow } from "./lesen.ts";
import { inReihe } from "./reihe.ts";
import { signiereStart } from "./signieren.ts";
import { beginneVorgang, type NeuePosition, schreibePositionen } from "./vorgang.ts";

/* Vorgänge, die in einem Schritt entstehen: Storno, Kassenbewegung, Rechnung bar bezahlt, Kassendifferenz */

export type Einzelposition = Pick<NeuePosition, "text" | "einzelpreis" | "menge"> & {
  betrag: number;
  steuer: string;
  gvTyp: GvTyp;
} & Partial<Pick<NeuePosition, "artikelId" | "artikelnummer" | "gtin" | "einheit" | "gvName">>;

export interface Einzelvorgang {
  /** Kennung vom Bildschirm; noch einmal geschickt entsteht kein zweiter Beleg */
  id: string;
  art: Exclude<KassenVorgangArt, "verkauf">;
  positionen: readonly Einzelposition[];
  zahlung: KassenZahlung;
  storniertId?: string;
  rechnungId?: string | null;
  notiz?: string;
}

/** Was eine Anfrage festhalten will, so wie es im Vorgang steht */
export type Inhalt = Pick<Einzelvorgang, "art" | "storniertId" | "rechnungId" | "notiz"> & { summe?: number; text?: string };

/**
 * Dieselbe Anfrage noch einmal geschickt ist still erledigt. Hat jemand sie inzwischen geändert, weil auf die erste keine Antwort
 * kam, steht das Geänderte nirgends: Dann erfährt er, was festgehalten ist
 */
async function pruefeWiederholung(vorgang: VorgangRow, kasseId: string, inhalt: Inhalt): Promise<void> {
  const [versuch, [erste]] = await Promise.all([ladeZahlversuch(vorgang.id), geltendePositionen(vorgang.id)]);
  const da = { ...vorgang, summe: versuch?.summe, text: erste?.text };
  if (vorgang.kasseId === kasseId && (Object.keys(inhalt) as (keyof Inhalt)[]).every((feld) => inhalt[feld] === da[feld])) return;
  const notiz = vorgang.art === "rechnung" ? "" : vorgang.notiz;
  const was = [vorgang.art === "storno" ? "Storno" : da.text, formatEuro(Math.abs(da.summe ?? 0)), notiz && `„${notiz}“`].filter(Boolean).join(", ");
  throw new LadenkasseError(`Beleg ${vorgang.nummer} steht schon fest: ${was}. Deine Änderung ist nicht erfasst.`, { felder: [SCHON_ERFASST] });
}

/** Aus der Kasse kann nicht mehr Bargeld heraus, als darin ist */
async function pruefeBargeld(tx: Tx, kasseId: string, heraus: number): Promise<void> {
  const stand = await bargeldJetzt(kasseId, tx);
  if (heraus > stand) throw new LadenkasseError(`In der Kasse sind nur ${formatEuro(stand)}. Leg erst Wechselgeld ein.`);
}

/** `vorbereite` prüft in derselben Transaktion, in der der Vorgang beginnt, und liefert ihn; `inhalt` nennt, was die Anfrage davon bestimmt */
export async function fuehreAus(
  bediener: Bediener,
  kasseId: string,
  id: string,
  inhalt: Inhalt,
  vorbereite: (tx: Tx) => Promise<Omit<Einzelvorgang, "id">>,
  jetzt: Date,
): Promise<{ vorgangId: string }> {
  return inReihe(kasseId, async () => {
    await setzeFortInReihe(bediener, kasseId, jetzt);
    return fuehreAusInReihe(bediener, kasseId, id, inhalt, vorbereite, jetzt);
  });
}

/** Wie fuehreAus, für Arbeiten, die schon in der Reihe der Kasse laufen */
export async function fuehreAusInReihe(
  bediener: Bediener,
  kasseId: string,
  id: string,
  inhalt: Inhalt,
  vorbereite: (tx: Tx) => Promise<Omit<Einzelvorgang, "id">>,
  jetzt: Date,
): Promise<{ vorgangId: string }> {
  const neu = await withActor(bediener.id, async (tx) => {
    await sperreKasse(tx, kasseId);
    if (await ladeVorgang(id, tx)) return false;
    const { art, positionen, zahlung, storniertId = null, rechnungId = null, notiz = "" } = await vorbereite(tx);
    if (zahlung.art === "Bar" && zahlung.betrag < 0) await pruefeBargeld(tx, kasseId, -zahlung.betrag);
    const werte: Pick<typeof ladenkasseVorgaenge.$inferInsert, "id" | "art" | "storniertId" | "rechnungId" | "notiz"> = {
      id,
      art,
      storniertId,
      rechnungId,
      notiz,
    };
    const { vorgang } = await beginneVorgang(tx, bediener, kasseId, werte, jetzt);
    const ohneArtikel = { artikelId: null, artikelnummer: "", gtin: "", einheit: "Stk.", gvName: "" };
    await schreibePositionen(
      tx,
      id,
      positionen.map((p) => ({ ...ohneArtikel, ...p, id: crypto.randomUUID() })),
      jetzt,
    );
    await merkeZahlversuch(tx, bediener.id, vorgang, { ergebnis: "beleg", zahlungen: [zahlung], gegeben: null }, jetzt);
    return true;
  });
  const vorgang = (await ladeVorgang(id))!;
  if (!neu) await pruefeWiederholung(vorgang, kasseId, inhalt);
  if (!neu && (await ladeBon(id))) return { vorgangId: id };
  const begonnen = await signiereStart({ actor: bediener.id, ...(await ladeKasse(kasseId)), vorgang, jetzt });
  await vollende(bediener.id, id, jetzt, { begonnen });
  return { vorgangId: id };
}
