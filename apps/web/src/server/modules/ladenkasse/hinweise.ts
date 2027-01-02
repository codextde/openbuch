import { datumDeutsch, formatEuro } from "@haben/core";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkasseAbschluesse, ladenkassen, ladenkasseTage, ladenkasseTse } from "../../db/openbuch/ladenkasse.ts";
import { today } from "../../today.ts";
import { offeneBuchungen } from "./ablauf/buchen.ts";
import { offeneDifferenzen } from "./ablauf/differenz.ts";
import { offenerAusfall } from "./ablauf/lesen.ts";
import { satz, uhrzeit, vergangeneAusfaelle } from "./ausfall-hinweise.ts";
import { meldepflichten } from "./mitteilung.ts";
import { ohneBeleg, ohneBelegText } from "./pruefung/ohne-beleg.ts";
import { ungesichert } from "./pruefung/sichern.ts";
import { uhrenabweichung, unbekannteVorgaenge } from "./pruefung/tse-abgleich.ts";

/* Worum sich der Inhaber kümmern muss. Ohne eingerichtete Kasse gibt es nichts davon */

export interface Kassenhinweis {
  art: "ausfall" | "ausfall_vorbei" | "unsigniert" | "zertifikat" | "offen" | "luecke" | "uhr" | "sicherung" | "buchung" | "differenz" | "mitteilung";
  text: string;
  /** Tag, bis zu dem es erledigt sein soll */
  frist: string | null;
  dringend: boolean;
  /** Ausfälle der TSE, die vorbei sind: Der Hinweis bleibt, bis der Inhaber sie als gesehen merkt */
  ausfaelle?: string[];
}

const TAG = 24 * 60 * 60_000;
/** So lange vor dem Ablauf des Zertifikats meldet sich die Kasse: Eine neue TSE braucht Zeit */
const VORLAUF_ZERTIFIKAT = 90 * TAG;
/** Eine TSE im Drucker sichert der Inhaber selbst; fiskaly hebt die Aufzeichnungen nur drei Monate auf und ist sonst jede Nacht dran */
const SICHERUNG_ALT = { fiskaly: 7 * TAG, epson: 90 * TAG } as const;

const plusTage = (jetzt: Date, ms: number) => today(new Date(jetzt.getTime() + ms));
const ANLASS = { inbetriebnahme: "Melde die Kasse", aenderung: "Melde die neue TSE der Kasse", ausserbetriebnahme: "Melde das Ende der Kasse" } as const;

/** Kassentage, die seit über 24 Stunden offen sind: Ihre Belege fehlen in jedem Export, bis sie abgeschlossen sind */
const langeOffen = (jetzt: Date) =>
  db
    .select({ kasse: ladenkassen.name, tag: ladenkasseTage.tag })
    .from(ladenkasseTage)
    .innerJoin(ladenkassen, eq(ladenkassen.id, ladenkasseTage.kasseId))
    .leftJoin(ladenkasseAbschluesse, eq(ladenkasseAbschluesse.tagId, ladenkasseTage.id))
    .where(and(isNull(ladenkasseAbschluesse.tagId), lt(ladenkasseTage.begonnenAm, new Date(jetzt.getTime() - TAG))));

export async function kassenHinweise(jetzt = new Date()): Promise<Kassenhinweis[]> {
  const tsen = await db
    .selectDistinct({ id: ladenkasseTse.id, name: ladenkasseTse.name, bis: ladenkasseTse.zertifikatBis, umgebung: ladenkasseTse.umgebung })
    .from(ladenkasseTse)
    .innerJoin(ladenkassen, eq(ladenkassen.tseId, ladenkasseTse.id));
  if (tsen.length === 0) return [];
  const [tage, unsigniert, offen, differenzen, pflichten, alt, vergangen] = await Promise.all([
    langeOffen(jetzt),
    ohneBeleg(jetzt),
    offeneBuchungen(),
    offeneDifferenzen(),
    meldepflichten(today(jetzt)),
    ungesichert(),
    vergangeneAusfaelle(),
  ]);
  const staende = await Promise.all(
    tsen.map(async (tse) => {
      const [ausfall, luecken, uhr] = await Promise.all([offenerAusfall(tse.id), unbekannteVorgaenge(tse.id), uhrenabweichung(tse.id)]);
      return { tse, ausfall, fremd: luecken.reduce((summe, l) => summe + l.anzahl, 0), uhr };
    }),
  );
  const hinweis = (art: Kassenhinweis["art"], text: string, dringend = true, frist: string | null = null): Kassenhinweis => ({ art, text, frist, dringend });
  return [
    ...staende.flatMap(({ tse, ausfall }) =>
      ausfall
        ? [
            hinweis(
              "ausfall",
              `Die TSE „${tse.name}“ ist seit ${uhrzeit.format(ausfall.beginn)} ausgefallen: ${satz(ausfall.grund)} Behebe das sofort, so lange darfst du weiterverkaufen.`,
            ),
          ]
        : [],
    ),
    ...vergangen.map(({ text, ausfaelle }) => ({ ...hinweis("ausfall_vorbei", text, false), ausfaelle })),
    ...unsigniert.map((v) => hinweis("unsigniert", `Kasse „${v.kasse}“, ${ohneBelegText(v)} Bis das gelingt, verkauft sie nichts.`)),
    ...tsen.flatMap(({ name, bis, umgebung }) =>
      umgebung === "echt" && bis && bis <= plusTage(jetzt, VORLAUF_ZERTIFIKAT)
        ? [
            hinweis(
              "zertifikat",
              `Das Zertifikat der TSE „${name}“ ${bis < today(jetzt) ? "ist abgelaufen" : "läuft ab"}. Richte eine neue TSE ein und wechsle die Kasse dorthin.`,
              bis <= plusTage(jetzt, 30 * TAG),
              bis,
            ),
          ]
        : [],
    ),
    ...tage.map(({ kasse, tag }) =>
      hinweis(
        "offen",
        `Der Kassentag vom ${datumDeutsch(tag)} an der Kasse „${kasse}“ ist noch offen. Öffne die Kasse, beende den Verkauf und schließe ihn ab.`,
      ),
    ),
    ...staende.flatMap(({ tse, fremd, uhr }) => [
      ...(fremd > 0
        ? [
            hinweis(
              "luecke",
              `Die TSE „${tse.name}“ hat ${fremd} ${fremd === 1 ? "Vorgang" : "Vorgänge"} aufgezeichnet, die OpenBuch nicht kennt. Nutzt noch eine andere Kasse diese TSE, oder hast du eine ältere Sicherung eingespielt? Es steht auch unter „Für das Finanzamt“.`,
              false,
            ),
          ]
        : []),
      ...(uhr
        ? [
            hinweis(
              "uhr",
              `Bei ${uhr.belege} ${uhr.belege === 1 ? "Beleg" : "Belegen"} lagen die Uhren von Kasse und TSE „${tse.name}“ bis zu ${uhr.minuten} Minuten auseinander, zuletzt am ${uhrzeit.format(uhr.letzter)}. Prüfe die Uhr deines Servers.`,
              jetzt.getTime() - uhr.letzter.getTime() < TAG,
            ),
          ]
        : []),
    ]),
    ...pflichten.map((p) =>
      hinweis("mitteilung", `${ANLASS[p.anlass]} „${p.kasse}“ bis ${datumDeutsch(p.frist)} beim Finanzamt.`, p.frist <= plusTage(jetzt, 7 * TAG), p.frist),
    ),
    ...(offen.length > 0
      ? [
          hinweis(
            "buchung",
            `${offen.length === 1 ? `${offen[0]!.text} steht` : `${offen.length} Abschlüsse und Rechnungen stehen`} noch nicht im Kassenbuch.`,
            false,
          ),
        ]
      : []),
    ...differenzen.map(({ kasse, datum, differenz }) =>
      hinweis(
        "differenz",
        `Beim Zählen der Kasse „${kasse}“ am ${datumDeutsch(datum)} ${differenz < 0 ? "fehlten" : "waren"} ${formatEuro(Math.abs(differenz))}${differenz < 0 ? "" : " zu viel da"}. Buche die Differenz im Kassenbuch.`,
        false,
      ),
    ),
    ...alt
      .filter(({ art, seit }) => jetzt.getTime() - seit.getTime() > SICHERUNG_ALT[art])
      .map(({ name, seit }) => hinweis("sicherung", `Aufzeichnungen der TSE „${name}“ seit ${uhrzeit.format(seit)} liegen noch nicht in deinem Archiv.`)),
  ];
}
