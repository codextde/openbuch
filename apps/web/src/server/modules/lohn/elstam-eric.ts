import { kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import {
  buildElstamAnfrageXml,
  buildElstamXml,
  buildPostfachBestaetigungXml,
  elstamListeLesen,
  elstamListeText,
  type ElsterClient,
  type ElsterResult,
} from "@haben/elster";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { type ElstamAngaben, elstamListen, elstamSendungen } from "../../db/openbuch/lohn-steuer.ts";
import { type Abgabeart, ABRUF, ericKennt, PRODUKT_VERSION, protokollSpalten, SPERRE, signatur, uebermitteln, zugang } from "../elster/index.ts";
import { elstamKopf, meldungAngaben, pruefeMeldung, vorgaengeVon } from "./elstam.ts";
import { speichereListe, ueberfaellig, wartende } from "./elstam-listen.ts";
import { getEmployee, LohnError } from "./employees.ts";

/*
 * ELStAM über ERiC (Schnittstellenbeschreibung LAVENDEL 2.0.1, docs/lohn-elstam.md), nur mit eigenem Zertifikat und eigener
 * Hersteller-ID; ohne sie bleibt der Weg über Mein ELSTER (elstam.ts).
 *
 * 1. elstamSenden schickt eine An- oder Abmeldung. Angemeldet ist die Person damit noch nicht: Die Antwort kommt als Liste.
 * 2. elstamAbholen holt Bestätigungen und Monatslisten, speichert sie (elstam-listen.ts) und bestätigt danach die Abholung.
 */

const tag = z.iso.date("Wähle den Tag");
const senden = { employeeId: z.uuid(), kind: z.enum(["validate", "test", "send"]), pin: z.string().max(64).optional(), gueltigAb: tag };
export const elstamSendenSchema = z.discriminatedUnion("art", [
  z.object({ ...senden, art: z.literal("anmeldung"), hauptarbeitgeber: z.boolean(), freibetrag: z.number().int().min(0).max(10_000_000_00).default(0) }),
  z.object({ ...senden, art: z.literal("abmeldung") }),
]);
export const elstamAbholenSchema = z.object({ kind: z.enum(["test", "send"]), pin: z.string().min(1).max(64) });

interface GesendeteMeldung {
  employeeId: string;
  art: "anmeldung" | "abmeldung";
  datum: string;
  gueltigAb: string;
  angaben: ElstamAngaben;
}

const ART = { anmeldung: "Anmeldung", abmeldung: "Abmeldung" } as const;

export const elstamAbgabe: Abgabeart<GesendeteMeldung, "elstam"> = {
  art: "elstam",
  titel: ({ art, gueltigAb }) => `${ART[art]} bei den ELStAM ${art === "anmeldung" ? "ab" : "zum"} ${gueltigAb.split("-").reverse().join(".")}`,
  protokollieren: async (tx, versuch) => {
    await tx.insert(elstamSendungen).values({ ...versuch.daten, ...protokollSpalten(versuch) });
  },
};

/** Was die ELStAM sonst nach Tagen ablehnen (Verfahrenshinweise 552020201, 552020206, 552020207, 552020209 und 552020305) */
function pruefeTage(e: { eintritt: string }, v: { art: "anmeldung" | "abmeldung"; gueltigAb: string }, heute: string): void {
  if (v.gueltigAb > heute)
    throw new LohnError(v.art === "anmeldung" ? "Das Referenzdatum liegt in der Zukunft." : "Abmelden geht erst ab dem letzten Tag der Beschäftigung.");
  if (v.art === "abmeldung") return;
  if (e.eintritt > heute) throw new LohnError("Vor dem ersten Arbeitstag nehmen die ELStAM keine Anmeldung an.");
  const jahr = kalenderjahr(heute);
  const frueheste = kalenderjahrZeitraum(heute >= `${jahr}-03-01` ? jahr : jahr - 1).von;
  if (v.gueltigAb < frueheste) throw new LohnError(`Das Referenzdatum darf nicht vor dem ${frueheste.split("-").reverse().join(".")} liegen.`);
}

export function elstamSenden(
  actor: string,
  client: ElsterClient,
  v: z.output<typeof elstamSendenSchema> & { herstellerId?: string | undefined; heute: string },
): Promise<ElsterResult> {
  return uebermitteln(client, {
    actor,
    sperre: SPERRE.elstam(v.employeeId),
    vorgang: v.kind,
    herstellerId: v.herstellerId,
    ...(v.pin ? { pin: v.pin } : {}),
    // Für ElsterLohn2 druckt ERiC kein Protokoll (Entwicklerhandbuch, Tabelle 9-15)
    print: false,
    vorbereiten: async ({ test, herstellerId }) => {
      if (!ericKennt("DUeAnmelden_3")) throw new LohnError("Das geladene ERiC kennt die ELStAM nicht; lade unter Einstellungen › ELSTER eine andere Version.");
      const [e, vorgaenge, offen] = await Promise.all([getEmployee(v.employeeId), vorgaengeVon(db), wartende(db)]);
      if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
      const eigene = vorgaenge.filter((x) => x.employeeId === e.id);
      pruefeMeldung(e, eigene, v);
      pruefeTage(e, v, v.heute);
      const unbeantwortet = offen.find((s) => s.employeeId === e.id && !ueberfaellig(s.datum, v.heute));
      if (!test && unbeantwortet) throw new LohnError(`Die ${ART[unbeantwortet.art]} ist schon übermittelt, die Antwort steht noch aus. Hol sie zuerst ab.`);
      const person = { idnr: e.steuerId, geburtsdatum: e.geburtsdatum };
      const kopf = { ...(await elstamKopf()), herstellerId, echt: !test };
      const xml = buildElstamXml(
        kopf,
        v.art === "anmeldung"
          ? {
              ...person,
              art: v.art,
              refDatum: v.gueltigAb,
              beschaeftigungsbeginn: e.eintritt,
              hauptarbeitgeber: v.hauptarbeitgeber,
              ...(v.freibetrag > 0 ? { gewuenschterFreibetrag: v.freibetrag } : {}),
            }
          : { ...person, art: v.art, refDatum: eigene.findLast((x) => x.art === "anmeldung")!.gueltigAb, ende: v.gueltigAb },
      );
      return { xml, daten: { employeeId: e.id, art: v.art, datum: v.heute, gueltigAb: v.gueltigAb, angaben: meldungAngaben(v) } };
    },
    abgabe: elstamAbgabe,
  });
}

// ------------------------------------------------------------------ Abholen

export interface ElstamAbholung {
  ok: boolean;
  message: string;
}

/**
 * Holt die Listen, speichert sie und bestätigt danach die Abholung: ohne Bestätigung binnen 24 Stunden droht die Sperre der
 * Hersteller-ID (ERiC-Entwicklerhandbuch 45.2.6.0, Kap. 9.2). Bestätigt wird auch, was eine frühere Abholung nur gespeichert hat.
 */
export async function elstamAbholen(
  actor: string,
  client: ElsterClient,
  v: z.output<typeof elstamAbholenSchema> & { herstellerId?: string | undefined; heute: string },
): Promise<ElstamAbholung> {
  const { test, herstellerId } = zugang(client, v.kind, v.herstellerId, ABRUF);
  const { pfx, pin } = await signatur({ pin: v.pin });
  const kopf = { datenlieferant: (await elstamKopf()).datenlieferant, herstellerId, produktVersion: PRODUKT_VERSION, test };
  const antwort = await client.fetchPostfach(buildElstamAnfrageXml(kopf), pfx, pin, { test, herstellerId });
  if (!antwort.ok) return { ok: false, message: `Abruf fehlgeschlagen (${antwort.code}): ${antwort.message}` };

  const dateien = new Map(antwort.dateien.map((d) => [d.referenzId, d]));
  const fehler: string[] = [];
  const texte = antwort.bereitstellungen.flatMap((b) =>
    b.anhaenge.flatMap((a) => {
      const datei = dateien.get(a.referenzId);
      if (datei?.inhalt) return [{ id: b.id, xml: elstamListeText(datei.inhalt) }];
      fehler.push(datei?.fehler ?? "Datei nicht geliefert");
      return [];
    }),
  );
  const neu = await withActor(actor, async (tx) => {
    const gespeichert: boolean[] = [];
    // Älteste zuerst: Eine Bestätigung vermerkt die Anmeldung, auf die eine Monatsliste danach aufbaut
    for (const t of texte.toSorted((a, b) => listennummer(a.xml).localeCompare(listennummer(b.xml))))
      gespeichert.push(await speichereListe(tx, t.id, t.xml, test, v.heute));
    return gespeichert.filter(Boolean).length;
  });

  const offen = await db
    .select({ id: elstamListen.id, bereitstellungId: elstamListen.bereitstellungId })
    .from(elstamListen)
    .where(and(eq(elstamListen.test, test), isNull(elstamListen.bestaetigtAm)));
  const teile = [neu === 0 ? "Keine neuen Listen." : `${neu} neue ${neu === 1 ? "Liste" : "Listen"} abgeholt.`];
  if (fehler.length > 0) teile.push(`${fehler.length} nicht abgeholt: ${fehler.join("; ")}.`);
  if (offen.length > 0) {
    const xml = buildPostfachBestaetigungXml(
      offen.map((l) => l.bereitstellungId),
      kopf,
    );
    const bestaetigung = await client.send(xml, pfx, pin, { test, print: false });
    if (!bestaetigung.ok) {
      teile.push(`Die Bestätigung schlug fehl: ${bestaetigung.message} Hol die Listen innerhalb von 24 Stunden noch einmal ab.`);
      return { ok: false, message: teile.join(" ") };
    }
    await withActor(actor, (tx) =>
      tx
        .update(elstamListen)
        .set({ bestaetigtAm: new Date() })
        .where(
          inArray(
            elstamListen.id,
            offen.map((l) => l.id),
          ),
        ),
    );
  }
  return { ok: fehler.length === 0, message: teile.join(" ") };
}

const listennummer = (xml: string) => elstamListeLesen(xml).liste?.laufendeNummer ?? "";
