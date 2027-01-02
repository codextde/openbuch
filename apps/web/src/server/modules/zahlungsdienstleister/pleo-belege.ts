import { germanDay } from "@haben/core";
import { BelegdateiFehler, type PleoBeleg, type PleoBuchung, type PleoClient, pleoImGuthaben, pleoTag, PspApiError } from "@haben/import";
import { and, eq, inArray } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { inBloecken } from "../../db/in-bloecken.ts";
import { db } from "../../db/index.ts";
import { kartenBuchungen } from "../../db/openbuch/karten.ts";
import { fehlertext } from "../../fehlertext.ts";
import {
  bekannteDateien,
  belegeNachNeuemLesen,
  type BuchungsUmsatz,
  holeAnbieterBeleg,
  merkeOhneBeleg,
  umsatzZurBuchung,
  vergissAusgelassene,
} from "../belege/index.ts";
import { dieBuchungen, merkeKonto } from "./karten-stand.ts";

/*
 * Belege aus Pleo nach den Umsätzen: jede Datei einmal, am Umsatz ihrer Buchung. Auslagen ohne Umsatz im Guthaben kommen ohne
 * Verbindung. Eine Datei, die sich nicht laden lässt, hält die übrigen nicht auf; der nächste Abruf versucht sie wieder.
 */

const TAG_MS = 86_400_000;
/** Mehr Dateien holt ein Abruf nicht, den Rest der nächste */
const JE_ABRUF = 100;
/** So lange wartet OpenBuch auf die Buchung zu einem Beleg, etwa bis die Zahlung abgeschlossen ist */
const WARTEN_TAGE = 90;
/** Eine eben abgeschlossene Buchung kann im Abruf davor noch gefehlt haben */
const NACHLAUF_TAGE = 2;
/** Ein Beleg liegt oft Wochen vor dem Tag, an dem Pleo die Zahlung abschließt. So weit vor dem ersten Tag beginnt die Suche */
const VORLAUF_TAGE = 90;
/** Zugang abgelehnt oder zu viele Anfragen: Dann scheitert auch jede weitere Datei dieses Abrufs */
const ALLE_BETROFFEN = [401, 429];
/** So oft darf die Schnittstelle bei einer Datei gar nicht antworten, bis der Abruf die übrigen dem nächsten lässt */
const OHNE_ANTWORT = 3;
/** So viele gescheiterte Dateien nennt der Abruf einzeln */
const EINZELN = 3;

const vorTagen = (now: Date, tage: number) => new Date(now.getTime() - tage * TAG_MS);

type Ergebnis = "neu" | "vorhanden" | "warten" | "davor" | { hinweis: string };

const DAVOR = "Die Buchung liegt vor dem Beginn des Abrufs.";

/** „warten“, „davor“ für die Zeit vor dem ersten Tag, der Grund gegen den Beleg oder null, wenn er ohne Umsatz abgelegt wird */
function ohneUmsatz(buchung: PleoBuchung, ab: string, now: Date): "warten" | "davor" | { hinweis: string } | null {
  const storniert = ["CANCELLED", "REJECTED", "ERROR"].includes(buchung.status);
  // Eine Zahlung zählt erst, wenn sie abgeschlossen ist, und das kann nach dem ersten Tag geschehen
  const offen = pleoImGuthaben(buchung) && !buchung.settledAt && !storniert;
  const tag = pleoTag(buchung) ?? (buchung.performedAt ? germanDay(new Date(buchung.performedAt)) : null);
  if (!offen && tag && tag < ab) return "davor";
  if (storniert) return { hinweis: "Die Buchung ist bei Pleo storniert oder abgelehnt." };
  if (buchung.status === "DRAFT") return "warten";
  if (!pleoImGuthaben(buchung)) return null;
  const abgeschlossen = buchung.status === "COMPLETED" && buchung.settledAt ? Date.parse(buchung.settledAt) : null;
  return abgeschlossen !== null && abgeschlossen < vorTagen(now, NACHLAUF_TAGE).getTime() ? null : "warten";
}

/** Pleo nennt keinen Dateinamen: Tag und Händler sagen mehr als die Kennung. Die Endung setzt OpenBuch nach dem Inhalt */
function dateiname(beleg: PleoBeleg, umsatz: BuchungsUmsatz | null, buchung: PleoBuchung | null): string {
  const tag = umsatz?.tag ?? (buchung && pleoTag(buchung)) ?? beleg.createdAt.slice(0, 10);
  const haendler = (umsatz?.name ?? buchung?.merchant?.name ?? "")
    .replace(/[^\p{L}\p{N} .&+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const art = beleg.source === "LOST_RECEIPT" ? "Ersatzbeleg" : "Pleo";
  const endung = (beleg.mimeType.split("/").at(-1) ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 10) || "datei";
  return `${[tag, haendler, art].filter(Boolean).join(" ")}.${endung}`;
}

/** Was es bei Pleo nicht mehr gibt, sucht der nächste Abruf nicht noch einmal */
const gibtEsNichtMehr = (error: unknown): { hinweis: string } => {
  if (error instanceof PspApiError && error.status === 404) return { hinweis: "Pleo hat die Buchung oder die Datei nicht mehr." };
  throw error;
};

/** Ein Beleg zu einer Buchung, die noch wartet, wartet mit ihr */
async function einBeleg(
  actor: string,
  client: PleoClient,
  beleg: PleoBeleg,
  { ab, now, wartende }: { ab: string; now: Date; wartende: ReadonlySet<string> },
): Promise<Ergebnis> {
  const umsatz = await umsatzZurBuchung("pleo", beleg.accountingEntryId);
  if (!umsatz && wartende.has(beleg.accountingEntryId)) return "warten";
  const gefunden = umsatz ? null : await client.buchung(beleg.accountingEntryId).catch(gibtEsNichtMehr);
  const buchung = gefunden && "id" in gefunden ? gefunden : null;
  const datei = { dateiId: beleg.id, buchungId: beleg.accountingEntryId, name: dateiname(beleg, umsatz, buchung) };
  const auslassen = async (grund: { hinweis: string }) => {
    await merkeOhneBeleg(actor, "pleo", datei, grund.hinweis);
    return grund;
  };
  const grund = buchung ? ohneUmsatz(buchung, ab, now) : (gefunden as { hinweis: string } | null);
  if (grund === "davor") {
    await auslassen({ hinweis: DAVOR });
    return grund;
  }
  const zuAlt = Date.parse(beleg.createdAt) < vorTagen(now, WARTEN_TAGE).getTime();
  if (grund === "warten") return zuAlt ? auslassen({ hinweis: `Die Buchung dazu ist bei Pleo seit über ${WARTEN_TAGE} Tagen nicht abgeschlossen.` }) : grund;
  if (grund) return auslassen(grund);
  const frisch = await client.beleg(beleg).catch(gibtEsNichtMehr);
  if ("hinweis" in frisch) return auslassen(frisch);
  return holeAnbieterBeleg(actor, "pleo", {
    ...datei,
    name: dateiname({ ...beleg, mimeType: frisch.mimeType }, umsatz, buchung),
    umsatzId: umsatz && umsatz.amount < 0 ? umsatz.id : null,
    ersatzbeleg: beleg.source === "LOST_RECEIPT",
    laden: (maxBytes) => client.datei(frisch.url, maxBytes),
  });
}

/** Ohne Anfrage zuerst, was zu einem Umsatz gehört: Vor dem ersten Tag liegen oft viele Belege, nach deren Buchung OpenBuch fragen muss */
async function sortiert(neue: readonly PleoBeleg[], wartende: ReadonlySet<string>): Promise<PleoBeleg[]> {
  const k = kartenBuchungen;
  const bekannt = new Set([
    ...wartende,
    ...(
      await inBloecken(
        neue.map((b) => b.accountingEntryId),
        (block) =>
          db
            .select({ id: k.buchungId })
            .from(k)
            .where(and(eq(k.anbieter, "pleo"), eq(k.stand, "gebucht"), inArray(k.buchungId, block))),
      )
    ).map((z) => z.id),
  ]);
  return [...neue.filter((b) => bekannt.has(b.accountingEntryId)), ...neue.filter((b) => !bekannt.has(b.accountingEntryId))];
}

const vom = (beleg: PleoBeleg) => `Beleg vom ${formatDate(germanDay(new Date(beleg.createdAt)))}`;

/**
 * Holt neue Belege, die ältesten zuerst, und gibt Meldungen zurück; ein Fehler hält die Umsätze nicht auf. Danach steht am Konto, bis
 * wann alles geklärt ist (`belege_bis`). `start` ist der erste Tag des Abrufs.
 */
export async function holePleoBelege(
  actor: string,
  client: PleoClient,
  { firma, start, belegeBis: bisher, now }: { firma: string; start: string; belegeBis: Date | null; now: Date },
): Promise<string[]> {
  const quelle = { anbieter: "pleo", konto: firma };
  const meldungen: string[] = [];
  const gescheitert: string[] = [];
  const gezaehlt = { neu: 0, ohneAntwort: 0 };
  /** Was wartet oder scheiterte: Dort fragt der nächste Abruf wieder nach */
  const offenAb: string[] = [];
  try {
    await belegeNachNeuemLesen(actor, "pleo");
    // Am Anfang und wenn der erste Tag zurückging, zählt auch, was bisher davor lag
    if (!bisher) await vergissAusgelassene(actor, "pleo", DAVOR);
    const seit = (bisher ? vorTagen(bisher, 1) : new Date(Date.parse(start) - VORLAUF_TAGE * TAG_MS)).toISOString();
    const liste = (await client.belege(firma, seit)).toReversed();
    const ids = liste.map((b) => b.id);
    const bekannt = await bekannteDateien("pleo", ids);
    const k = kartenBuchungen;
    const wartende = new Set(
      (
        await db
          .select({ id: k.buchungId })
          .from(k)
          .where(and(dieBuchungen(quelle), eq(k.stand, "wartet")))
      ).map((z) => z.id),
    );
    const neue = await sortiert(
      liste.filter((b) => !bekannt.has(b.id)),
      wartende,
    );
    const rest = neue.slice(JE_ABRUF);
    offenAb.push(...rest.map((b) => b.createdAt));
    for (const beleg of neue.slice(0, JE_ABRUF)) {
      try {
        const ergebnis = await einBeleg(actor, client, beleg, { ab: start, now, wartende });
        if (ergebnis === "warten") offenAb.push(beleg.createdAt);
        else if (ergebnis === "neu") gezaehlt.neu++;
        else if (typeof ergebnis === "object") meldungen.push(`${vom(beleg)} nicht übernommen: ${ergebnis.hinweis}`);
      } catch (error) {
        const status = error instanceof PspApiError && !(error instanceof BelegdateiFehler) ? error.status : null;
        if (status === 0) gezaehlt.ohneAntwort++;
        if (ALLE_BETROFFEN.includes(status ?? 0) || gezaehlt.ohneAntwort === OHNE_ANTWORT) throw error;
        offenAb.push(beleg.createdAt);
        gescheitert.push(`${vom(beleg)} noch nicht geholt, der nächste Abruf versucht es wieder: ${fehlertext(error)}`);
      }
    }
    if (rest.length > 0) meldungen.push(`${rest.length} weitere Belege holt der nächste Abruf.`);
  } catch (error) {
    return [...zaehltext(gezaehlt.neu), ...meldungen, ...einzeln(gescheitert), `Belege noch nicht geholt: ${fehlertext(error)}`];
  }
  const belegeBis = new Date(Math.min(now.getTime(), ...offenAb.map((t) => Date.parse(t))));
  await withActor(actor, (tx) => merkeKonto(tx, quelle, { belegeBis }));
  return [...zaehltext(gezaehlt.neu), ...meldungen, ...einzeln(gescheitert)];
}

const einzeln = (gescheitert: readonly string[]) => [
  ...gescheitert.slice(0, EINZELN),
  ...(gescheitert.length > EINZELN ? [`${gescheitert.length - EINZELN} weitere Belege versucht der nächste Abruf ebenfalls wieder.`] : []),
];

const zaehltext = (neu: number) => (neu === 0 ? [] : [`${neu} ${neu === 1 ? "neuer Beleg" : "neue Belege"} unter „Zu prüfen“.`]);
