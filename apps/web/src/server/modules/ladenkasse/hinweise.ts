import { datumDeutsch } from "@haben/core";
import { and, count, eq } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { ladenkasseBons, ladenkassen, ladenkasseTse, ladenkasseVorgaenge } from "../../db/openbuch/ladenkasse.ts";
import { today } from "../../today.ts";
import { offeneBuchungen } from "./ablauf/buchen.ts";
import { offenerAusfall } from "./ablauf/lesen.ts";
import { meldepflichten } from "./mitteilung.ts";
import { ungesichert } from "./pruefung/sichern.ts";

/* Worum sich der Inhaber kümmern muss. Ohne eingerichtete Kasse gibt es nichts davon */

export interface Kassenhinweis {
  art: "ausfall" | "zertifikat" | "sicherung" | "signatur" | "buchung" | "mitteilung";
  text: string;
  /** Tag, bis zu dem es erledigt sein soll */
  frist: string | null;
  dringend: boolean;
}

const TAG = 24 * 60 * 60_000;
/** So lange vor dem Ablauf des Zertifikats meldet sich die Kasse: Eine neue TSE braucht Zeit */
const VORLAUF_ZERTIFIKAT = 90 * TAG;
/** Eine TSE im Drucker sichert der Inhaber selbst; fiskaly hebt die Aufzeichnungen nur drei Monate auf und ist sonst jede Nacht dran */
const SICHERUNG_ALT = { fiskaly: 7 * TAG, epson: 90 * TAG } as const;

const plusTage = (jetzt: Date, ms: number) => today(new Date(jetzt.getTime() + ms));
const uhrzeit = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
const ANLASS = { inbetriebnahme: "Melde die Kasse", aenderung: "Melde die neue TSE der Kasse", ausserbetriebnahme: "Melde das Ende der Kasse" } as const;

export async function kassenHinweise(jetzt = new Date()): Promise<Kassenhinweis[]> {
  const tsen = await db
    .selectDistinct({ id: ladenkasseTse.id, name: ladenkasseTse.name, bis: ladenkasseTse.zertifikatBis, umgebung: ladenkasseTse.umgebung })
    .from(ladenkasseTse)
    .innerJoin(ladenkassen, eq(ladenkassen.tseId, ladenkasseTse.id));
  if (tsen.length === 0) return [];
  const [ungueltig, offen, pflichten, alt] = await Promise.all([
    db
      .select({ anzahl: count() })
      .from(ladenkasseBons)
      .innerJoin(ladenkasseVorgaenge, eq(ladenkasseVorgaenge.id, ladenkasseBons.vorgangId))
      .where(and(eq(ladenkasseBons.pruefung, "ungueltig"))),
    offeneBuchungen(),
    meldepflichten(today(jetzt)),
    ungesichert(),
  ]);
  const ausfaelle = await Promise.all(tsen.map(async (tse) => ({ tse, ausfall: await offenerAusfall(tse.id) })));
  const hinweis = (art: Kassenhinweis["art"], text: string, dringend = true, frist: string | null = null): Kassenhinweis => ({ art, text, frist, dringend });
  return [
    ...ausfaelle.flatMap(({ tse, ausfall }) =>
      ausfall
        ? [
            hinweis(
              "ausfall",
              `Die TSE „${tse.name}“ ist seit ${uhrzeit.format(ausfall.beginn)} ausgefallen: ${ausfall.grund} Behebe das sofort, so lange darfst du weiterverkaufen.`,
            ),
          ]
        : [],
    ),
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
    ...(ungueltig[0]!.anzahl > 0
      ? [hinweis("signatur", `${ungueltig[0]!.anzahl} Belege haben eine Signatur, die sich nicht nachrechnen lässt. Frag den Hersteller der TSE.`)]
      : []),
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
    ...alt
      .filter(({ art, seit }) => jetzt.getTime() - seit.getTime() > SICHERUNG_ALT[art])
      .map(({ name, seit }) => hinweis("sicherung", `Aufzeichnungen der TSE „${name}“ seit ${uhrzeit.format(seit)} liegen noch nicht in deinem Archiv.`)),
  ];
}
