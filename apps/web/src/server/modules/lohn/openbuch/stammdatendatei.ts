import { germanDay, kalenderjahr, kalenderjahrZeitraum, type Kassensatz, MINIJOB_ZENTRALE, u1Satz } from "@haben/core";
import { ladeBegrenzt } from "@haben/import/begrenzt-laden";
import { leseStammdatendatei, type StammSatz, StammdatendateiError } from "@haben/import/stammdatendatei";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { UserError } from "../../../errors.ts";
import { ersteSaetzeSchema, kassenSeite, kasseSchema, ladeKassen, listKassen, saveKasse, speichereSaetze } from "../krankenkassen.ts";

/*
 * Sätze der Krankenkassen aus der amtlichen Stammdatendatei (docs/lohn-krankenkassen.md#sätze-aus-der-stammdatendatei): OpenBuch
 * vergleicht sie mit den eigenen Kassen und schlägt vor, was fehlt oder abweicht; gespeichert wird erst nach der Bestätigung.
 */

/** Fester Ort der aktuellen Datei, Version 3.0.0 (Spezifikation der ITSG vom 22.12.2026, Abschnitt 3.2) */
export const STAMMDATENDATEI = "https://stammdatendatei.gkv-ag.de/V300/Stammdatendatei300.zip";
/** Gepackt hat sie 0,2 MB */
export const STAMMDATENDATEI_MAX = 20 * 1024 * 1024;

export async function holeStammdatendatei(): Promise<Uint8Array> {
  const nichtErreichbar = new UserError(
    "Die Stammdatendatei war nicht erreichbar. Versuch es später noch einmal, oder lade sie unter download.gkv-ag.de herunter und wähl sie hier aus.",
  );
  const antwort = await fetch(STAMMDATENDATEI, { signal: AbortSignal.timeout(30_000), redirect: "error" }).catch(() => null);
  const bytes = antwort?.ok ? await ladeBegrenzt(antwort, STAMMDATENDATEI_MAX).catch(() => null) : null;
  if (!bytes) throw nichtErreichbar;
  return bytes;
}

export interface KassenVorschlag {
  /** null, wenn die Kasse bisher nur in den Lohndaten einer Person steht */
  kasseId: string | null;
  name: string;
  betriebsnummer: string;
  saetze: { neu: Kassensatz; bisher: Kassensatz }[];
  /** Jahre, in denen es den gewählten U1-Tarif nicht mehr gibt; vorgeschlagen ist der allgemeine */
  tarifEntfallen: number[];
}

export interface Kassenabgleich {
  stand: string;
  vorschlaege: KassenVorschlag[];
  /** Kassen, die in einer anderen aufgegangen sind */
  fusionen: { name: string; bis: string; nachfolger: { name: string; betriebsnummer: string } | null }[];
  /** Kassen, deren Betriebsnummer die Datei nicht kennt */
  unbekannt: { name: string; betriebsnummer: string }[];
}

interface EigeneKasse {
  id: string | null;
  name: string;
  betriebsnummer: string;
  /** Mindestens einer */
  saetze: Kassensatz[];
}

const gleich = (a: Kassensatz, b: Kassensatz) =>
  a.zusatzbeitrag === b.zusatzbeitrag &&
  a.u2 === b.u2 &&
  a.u1Erstattung === b.u1Erstattung &&
  a.u1Tarife.length === b.u1Tarife.length &&
  a.u1Tarife.every((t) => b.u1Tarife.some((x) => x.erstattung === t.erstattung && x.satz === t.satz));

const am = <T extends { gueltigAb: string }>(saetze: readonly T[], tag: string): T => saetze.findLast((s) => s.gueltigAb <= tag) ?? saetze[0]!;

/**
 * Vergleicht das laufende Jahr und alles, was für später schon feststeht; frühere Jahre bleiben. Im neuen Jahr schlägt es auch
 * unveränderte Sätze vor, damit feststeht, dass sie weiter gelten.
 */
function vorschlagFuer(kasse: EigeneKasse, datei: readonly StammSatz[], heute: string, u1Teilnahme: boolean | null): KassenVorschlag {
  const eigene = [...kasse.saetze].sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  const jahresanfang = kalenderjahrZeitraum(kalenderjahr(heute)).von;
  // Vor ihrem ersten Satz sagt die Datei nichts: Ein Satz ab Januar gilt nicht schon im Herbst davor
  const start = [eigene[0]!.gueltigAb, jahresanfang, datei[0]!.gueltigAb].sort().at(-1)!;
  const tage = [...new Set([start, ...[...datei, ...eigene].map((s) => s.gueltigAb).filter((ab) => ab > start)])].sort();
  const tarifEntfallen: number[] = [];
  // Der Tarif gilt ein ganzes Kalenderjahr
  const wahl = new Map(
    [...new Set(tage.map(kalenderjahr))].map((jahr) => {
      const imJahr = tage.filter((t) => kalenderjahr(t) === jahr).map((t) => am(datei, t));
      const bisher = am(eigene, tage.find((t) => kalenderjahr(t) === jahr)!);
      const allgemein = imJahr[0]!.u1Allgemein;
      if (bisher.u1Erstattung === null) return [jahr, u1Teilnahme === true ? allgemein : null] as const;
      // Aus den Lohndaten ist nur der Satz bekannt, nicht seine Erstattung; der Satz der Datei nennt sie
      const gewaehlt = am(datei, bisher.gueltigAb).u1Tarife.find((t) => t.satz === u1Satz(bisher))?.erstattung ?? bisher.u1Erstattung;
      if (imJahr.every((s) => s.u1Tarife.some((t) => t.erstattung === gewaehlt))) return [jahr, gewaehlt] as const;
      tarifEntfallen.push(jahr);
      return [jahr, allgemein] as const;
    }),
  );
  const saetze = tage.flatMap((gueltigAb) => {
    const { zusatzbeitrag, u1Tarife, u2 } = am(datei, gueltigAb);
    const neu = { gueltigAb, zusatzbeitrag, u1Tarife, u1Erstattung: wahl.get(kalenderjahr(gueltigAb)) ?? null, u2 };
    const bisher = am(eigene, gueltigAb);
    return gleich(bisher, neu) && kalenderjahr(bisher.gueltigAb) === kalenderjahr(gueltigAb) ? [] : [{ neu, bisher }];
  });
  return { kasseId: kasse.id, name: kasse.name, betriebsnummer: kasse.betriebsnummer, saetze, tarifEntfallen };
}

function gelesen(bytes: Uint8Array) {
  try {
    return leseStammdatendatei(bytes);
  } catch (error) {
    throw new UserError(error instanceof StammdatendateiError ? error.message : "Die Datei lässt sich nicht lesen.");
  }
}

export async function stammdatenAbgleich(bytes: Uint8Array, heute = germanDay(new Date())): Promise<Kassenabgleich> {
  const datei = gelesen(bytes);
  const jeNummer = new Map(datei.kassen.map((k) => [k.betriebsnummer, k]));
  const jahr = kalenderjahr(heute);
  const [kassen, seite, daten] = await Promise.all([listKassen(), kassenSeite(jahr), ladeKassen()]);
  // Unter derselben Nummer führt die Knappschaft die Minijobs; deren Umlagen stehen in den Jahreswerten
  const versichert = new Set(seite.kassen.filter((k) => k.personen > 0).map((k) => k.betriebsnummer));
  const eigene: EigeneKasse[] = [
    ...kassen
      .filter((k) => k.saetze.length > 0 && (k.betriebsnummer !== MINIJOB_ZENTRALE.betriebsnummer || versichert.has(k.betriebsnummer)))
      .map((k) => ({
        id: k.id,
        name: k.name,
        betriebsnummer: k.betriebsnummer,
        saetze: k.saetze.map(({ gueltigAb, zusatzbeitrag, u1Tarife, u1Erstattung, u2 }) => ({ gueltigAb, zusatzbeitrag, u1Tarife, u1Erstattung, u2 })),
      })),
    ...seite.ohneEintrag.map((k) => ({
      id: null,
      name: k.name || k.betriebsnummer,
      betriebsnummer: k.betriebsnummer,
      saetze: [lohndatenSatz(k, `${heute.slice(0, 7)}-01`)],
    })),
  ];
  return {
    stand: datei.stand,
    vorschlaege: eigene
      .flatMap((k) => {
        const treffer = jeNummer.get(k.betriebsnummer);
        return treffer && !treffer.ende && treffer.saetze.length > 0 ? [vorschlagFuer(k, treffer.saetze, heute, daten.u1Teilnahme(jahr))] : [];
      })
      .filter((v) => v.saetze.length > 0),
    fusionen: eigene.flatMap(({ name, betriebsnummer }) => {
      const ende = jeNummer.get(betriebsnummer)?.ende;
      if (!ende) return [];
      const nachfolger = ende.nachfolger ? jeNummer.get(ende.nachfolger) : undefined;
      return [{ name, bis: ende.bis, nachfolger: nachfolger ? { name: nachfolger.name, betriebsnummer: nachfolger.betriebsnummer } : null }];
    }),
    unbekannt: eigene.filter((k) => !jeNummer.has(k.betriebsnummer)).map(({ name, betriebsnummer }) => ({ name, betriebsnummer })),
  };
}

/** Sätze einer Person, deren Kasse nicht hinterlegt ist; die Erstattung ihres U1-Tarifs steht nicht dabei */
const lohndatenSatz = (k: { zusatzbeitrag: number; u1: number | null; u2: number }, gueltigAb: string): Kassensatz => ({
  gueltigAb,
  zusatzbeitrag: k.zusatzbeitrag,
  u1Tarife: k.u1 === null ? [] : [{ erstattung: 8000, satz: k.u1 }],
  u1Erstattung: k.u1 === null ? null : 8000,
  u2: k.u2,
});

export const kassenUebernahmeSchema = z
  .array(
    z.object({
      kasseId: z.uuid().nullable(),
      name: kasseSchema.shape.name,
      betriebsnummer: kasseSchema.shape.betriebsnummer,
      saetze: z.array(ersteSaetzeSchema).min(1).max(50),
    }),
  )
  .min(1, "Wähl mindestens eine Kasse aus")
  .max(200);

/** Speichert die bestätigten Sätze wie von Hand eingetragen; ein zweites Mal ändert nichts */
export async function uebernehmeStammdaten(actor: string, input: z.input<typeof kassenUebernahmeSchema>): Promise<void> {
  for (const { kasseId, name, betriebsnummer, saetze } of kassenUebernahmeSchema.parse(input)) {
    const id =
      kasseId ?? (await listKassen()).find((k) => k.betriebsnummer === betriebsnummer)?.id ?? (await saveKasse(actor, { id: null, name, betriebsnummer }));
    await withActor(actor, (tx) => speichereSaetze(tx, id, saetze));
  }
}
