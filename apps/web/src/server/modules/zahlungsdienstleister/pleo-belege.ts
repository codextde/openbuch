import { germanDay } from "@haben/core";
import { type PleoBeleg, type PleoBuchung, type PleoClient, pleoImGuthaben, pleoTag, PspApiError } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import { fehlertext } from "../../fehlertext.ts";
import { type BuchungsUmsatz, bekannteDateien, holeAnbieterBeleg, merkeOhneBeleg, umsatzZurBuchung } from "../belege/index.ts";

/* Belege aus Pleo nach den Umsätzen: jede Datei einmal, am Umsatz ihrer Buchung. Auslagen ohne Umsatz im Guthaben kommen ohne Verbindung */

const TAG_MS = 86_400_000;
/** Mehr Dateien holt ein Abruf nicht, den Rest der nächste */
const JE_ABRUF = 100;
/** So lange wartet OpenBuch auf die Buchung zu einem Beleg, etwa bis die Zahlung abgeschlossen ist */
const WARTEN_TAGE = 90;
/** Eine eben abgeschlossene Buchung kann im Abruf davor noch gefehlt haben */
const NACHLAUF_TAGE = 2;
/** Dann scheitert auch jede weitere Datei dieses Abrufs */
const ALLE_BETROFFEN = [0, 401, 403, 429];

const vorTagen = (now: Date, tage: number) => new Date(now.getTime() - tage * TAG_MS);

/** „warten“, der Grund gegen den Beleg oder null, wenn er ohne Umsatz abgelegt wird */
function ohneUmsatz(buchung: PleoBuchung, ab: string, now: Date): "warten" | { hinweis: string } | null {
  if (["CANCELLED", "REJECTED", "ERROR"].includes(buchung.status)) return { hinweis: "Die Buchung ist bei Pleo storniert oder abgelehnt." };
  const tag = pleoTag(buchung) ?? (buchung.performedAt ? germanDay(new Date(buchung.performedAt)) : null);
  if (tag && tag < ab) return { hinweis: `Die Buchung vom ${formatDate(tag)} liegt vor dem Beginn des Abrufs.` };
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

async function einBeleg(
  actor: string,
  client: PleoClient,
  beleg: PleoBeleg,
  ab: string,
  now: Date,
): Promise<"neu" | "vorhanden" | "warten" | { hinweis: string }> {
  const umsatz = await umsatzZurBuchung("pleo", beleg.accountingEntryId);
  const gefunden = umsatz ? null : await client.buchung(beleg.accountingEntryId).catch(gibtEsNichtMehr);
  const buchung = gefunden && "id" in gefunden ? gefunden : null;
  const datei = { dateiId: beleg.id, buchungId: beleg.accountingEntryId, name: dateiname(beleg, umsatz, buchung) };
  const auslassen = async (grund: { hinweis: string }) => {
    await merkeOhneBeleg(actor, "pleo", datei, grund.hinweis);
    return grund;
  };
  const grund = buchung ? ohneUmsatz(buchung, ab, now) : (gefunden as { hinweis: string } | null);
  if (grund === "warten")
    return Date.parse(beleg.createdAt) < vorTagen(now, WARTEN_TAGE).getTime()
      ? auslassen({ hinweis: `Die Buchung dazu ist bei Pleo seit über ${WARTEN_TAGE} Tagen nicht abgeschlossen.` })
      : grund;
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

async function abrufStart(firma: string): Promise<string | null> {
  const c = schema.pspConnections;
  const [row] = await db
    .select({ ab: c.abrufStart })
    .from(c)
    .where(and(eq(c.provider, "pleo"), eq(c.accountId, firma)));
  return row?.ab ?? null;
}

const vom = (beleg: PleoBeleg) => `Beleg vom ${formatDate(germanDay(new Date(beleg.createdAt)))}`;

/** Holt neue Belege, die ältesten zuerst; ein Fehler steht in den Meldungen und hält die Umsätze nicht auf. `belegeBis`: So weit ist alles geklärt */
export async function holePleoBelege(
  actor: string,
  client: PleoClient,
  { firma, belegeBis: bisher, now }: { firma: string; belegeBis: Date | null; now: Date },
): Promise<{ meldungen: string[]; belegeBis: Date | null }> {
  const ab = await abrufStart(firma);
  if (!ab) return { meldungen: [], belegeBis: bisher };
  const meldungen: string[] = [];
  const gezaehlt = { neu: 0 };
  /** Was wartet oder scheiterte: Dort fragt der nächste Abruf wieder nach */
  const offenAb: string[] = [];
  try {
    // Mitternacht nach deutscher Zeit liegt bis zu zwei Stunden vor der in UTC
    const seit = new Date(bisher ? vorTagen(bisher, 1) : Date.parse(ab) - 7_200_000).toISOString();
    const liste = (await client.belege(firma, seit)).toReversed();
    const ids = liste.map((b) => b.id);
    const bekannt = await bekannteDateien("pleo", ids);
    const neue = liste.filter((b) => !bekannt.has(b.id));
    offenAb.push(...neue.slice(JE_ABRUF, JE_ABRUF + 1).map((b) => b.createdAt));
    for (const beleg of neue.slice(0, JE_ABRUF)) {
      try {
        const ergebnis = await einBeleg(actor, client, beleg, ab, now);
        if (ergebnis === "warten") offenAb.push(beleg.createdAt);
        else if (ergebnis === "neu") gezaehlt.neu++;
        else if (ergebnis !== "vorhanden") meldungen.push(`${vom(beleg)} nicht übernommen: ${ergebnis.hinweis}`);
      } catch (error) {
        if (error instanceof PspApiError && ALLE_BETROFFEN.includes(error.status)) throw error;
        offenAb.push(beleg.createdAt);
        meldungen.push(`${vom(beleg)} noch nicht geholt: ${fehlertext(error)}`);
      }
    }
    if (neue.length > JE_ABRUF) meldungen.push(`${neue.length - JE_ABRUF} weitere Belege holt der nächste Abruf.`);
  } catch (error) {
    return { meldungen: [...zaehltext(gezaehlt.neu), ...meldungen, `Belege noch nicht geholt: ${fehlertext(error)}`], belegeBis: bisher };
  }
  const bis = Math.min(now.getTime(), ...offenAb.map((t) => Date.parse(t)));
  return { meldungen: [...zaehltext(gezaehlt.neu), ...meldungen], belegeBis: new Date(bis) };
}

const zaehltext = (neu: number) => (neu === 0 ? [] : [`${neu} ${neu === 1 ? "neuer Beleg" : "neue Belege"} unter „Zu prüfen“.`]);
