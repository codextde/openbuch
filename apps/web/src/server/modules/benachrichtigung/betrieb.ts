import { addDays, aufnahmeWoche, berlinDateHour, datumDeutsch, formatEuro, wochentag } from "@haben/core";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { type BenachrichtigungArt, wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, type Tx } from "../../db/index.ts";
import { benachrichtigungen as b } from "../../db/openbuch/benachrichtigung.ts";
import { geseheneBelege } from "../../db/openbuch/handy.ts";
import { listAccounts } from "../bank/index.ts";
import { countDocuments } from "../belege/index.ts";
import { listInvoices } from "../rechnungen/index.ts";
import { datevMeldungen, gescheiterteAbrufe, neueBelege, steuertermine, type Termin } from "./betrieb-quellen.ts";
import { benachrichtige, type Meldung } from "./melden.ts";
import { empfaenger, type Person, personen } from "./personen.ts";
import { meldeUnterlagen } from "./unterlagen.ts";
import { ladeWahl } from "./wahl.ts";

/*
 * Was im Betrieb ansteht, stündlich nach den Abrufen: neue Belege, überfällige Rechnungen, Steuertermine, ein gestörtes
 * Postfach, neue eigene Unterlagen und auf Wunsch morgens oder montags ein Überblick. Was nach Tagen geht, kommt nicht mitten in der Nacht.
 */

const MORGENS = 7;
/** Montag; war der Server da aus, geht es noch bis Mittwoch */
const MONTAGS_BIS = [1, 2, 3];
/** Über so vielen Belegen kommt eine Meldung für alle */
const EINZELN_BIS = 3;
/** So viele Tage holt ein Lauf überfällige Rechnungen nach, etwa weil der Server aus war */
const NACHHOLEN_TAGE = 3;

type Rechnungen = Awaited<ReturnType<typeof listInvoices>>;

async function meldeBelege(tx: Tx, alle: readonly Person[]): Promise<void> {
  const neue = await neueBelege(tx);
  for (const { id } of alle) {
    // Was jemand selbst hochgeladen hat, weiß er schon
    const fremde = neue.filter(({ von }) => von !== id);
    const meldungen: Meldung[] =
      fremde.length > EINZELN_BIS
        ? [
            {
              art: "beleg",
              schluessel: `belege:${fremde[0]!.id}`,
              titel: `${fremde.length} neue Belege zu prüfen`,
              text: [...new Set(fremde.map(({ name }) => name))].slice(0, EINZELN_BIS).join(", "),
              pfad: "/belege",
            },
          ]
        : fremde.map((beleg) => ({
            art: "beleg",
            schluessel: `beleg:${beleg.id}`,
            titel: "Neuer Beleg zu prüfen",
            text: beleg.name,
            pfad: `/belege/${beleg.id}`,
          }));
    for (const meldung of meldungen) await benachrichtige(tx, [id], meldung);
  }
  // Auch ohne Empfänger vermerkt: Wer die Meldung später einschaltet, bekommt nicht alles Frühere auf einmal
  if (neue.length > 0)
    await tx
      .insert(geseheneBelege)
      .values(neue.map(({ id }) => ({ id })))
      .onConflictDoNothing();
  await tx.delete(geseheneBelege).where(lt(geseheneBelege.gesehenAt, sql`now() - interval '30 days'`));
}

/** Je Tag der Fälligkeit eine Meldung, am Tag danach */
function ueberfaellige(rechnungen: Rechnungen, heute: string): Meldung[] {
  const tage = Array.from({ length: NACHHOLEN_TAGE }, (_, i) => addDays(heute, -1 - i));
  return tage.flatMap((tag): Meldung[] => {
    const faellig = rechnungen.filter(({ listStatus, dueDate }) => listStatus === "ueberfaellig" && dueDate === tag);
    const [eine] = faellig;
    if (!eine) return [];
    const [art, schluessel] = ["ueberfaellig", `ueberfaellig:${tag}`] as const;
    if (faellig.length > 1) {
      const offen = formatEuro(faellig.reduce((summe, { open }) => summe + open, 0));
      return [
        { art, schluessel, titel: `${faellig.length} Rechnungen überfällig`, text: `Zusammen ${offen}, fällig am ${datumDeutsch(tag)}`, pfad: "/rechnungen" },
      ];
    }
    const text = `${eine.contactName ?? eine.buyerName ?? "Ohne Kunden"}: ${formatEuro(eine.open)}, fällig am ${datumDeutsch(tag)}`;
    return [{ art, schluessel, titel: `Rechnung ${eine.number ?? ""} überfällig`, text, pfad: `/rechnungen/${eine.id}` }];
  });
}

interface Punkt {
  text: string;
  pfad: string;
}

const anzahl = (n: number, eins: string, mehrere: string) => `${n} ${n === 1 ? eins : mehrere}`;

/** Was gerade auf jemanden wartet; wer es sehen darf, entscheidet die Seite dahinter */
async function wartendes(rechnungen: Rechnungen, termine: readonly Termin[], stoerungen: readonly Meldung[]): Promise<Punkt[]> {
  const [belege, konten] = await Promise.all([countDocuments({ status: "neu" }), listAccounts()]);
  const faellig = rechnungen.filter(({ listStatus }) => listStatus === "ueberfaellig");
  const umsaetze = konten.reduce((summe, { openCount }) => summe + openCount, 0);
  const offen = formatEuro(faellig.reduce((summe, { open }) => summe + open, 0));
  return [
    ...stoerungen.map(({ titel, pfad }) => ({ text: titel, pfad })),
    ...(belege > 0 ? [{ text: `${anzahl(belege, "Beleg", "Belege")} zu prüfen`, pfad: "/belege" }] : []),
    ...(faellig.length > 0 ? [{ text: `${anzahl(faellig.length, "Rechnung", "Rechnungen")} überfällig, zusammen ${offen}`, pfad: "/rechnungen" }] : []),
    ...(umsaetze > 0 ? [{ text: `${anzahl(umsaetze, "Bankumsatz", "Bankumsätze")} ohne Zuordnung`, pfad: "/bank" }] : []),
    ...termine.map(({ titel, text, pfad }) => ({ text: `${titel} (${text})`, pfad })),
  ];
}

/** Täglich nur, wenn sich seit dem letzten Mal etwas geändert hat; montags auch unverändert, als Erinnerung */
async function meldeUeberblick(tx: Tx, art: "morgens" | "montags", heute: string, alle: readonly Person[], punkte: readonly Punkt[]): Promise<void> {
  for (const { id, oeffnet } of alle) {
    const seine = punkte.filter(({ pfad }) => oeffnet(pfad));
    if (seine.length === 0) continue;
    const text = seine.map((punkt) => punkt.text).join("\n");
    const [letzter] = await tx
      .select({ text: b.text })
      .from(b)
      .where(and(eq(b.userId, id), eq(b.art, art)))
      .orderBy(desc(b.erstelltAt))
      .limit(1);
    if (art === "morgens" && letzter?.text === text) continue;
    await benachrichtige(tx, [id], {
      art,
      schluessel: `${art}:${art === "montags" ? aufnahmeWoche(heute) : heute}`,
      titel: "Was auf dich wartet",
      text,
      pfad: seine.length === 1 ? seine[0]!.pfad : "/benachrichtigungen",
    });
  }
}

/** Wer sich eine Art auf irgendeinem Weg wünscht */
async function mitWunsch(alle: readonly Person[], art: BenachrichtigungArt): Promise<Person[]> {
  const gewuenscht = await Promise.all(alle.map(async ({ id }) => Object.values(wegeVon((await ladeWahl(id)).wege, art)).some(Boolean)));
  return alle.filter((_, i) => gewuenscht[i]);
}

/** Gleich nach jedem Lauf der Übertragungen statt erst zur vollen Stunde: Einen doppelten Stapel soll die Kanzlei löschen, bevor sie bucht */
export async function meldeDatev(): Promise<void> {
  const meldungen = await datevMeldungen();
  if (meldungen.length === 0) return;
  const ids = (await personen()).map(({ id }) => id);
  await db.transaction(async (tx) => {
    for (const meldung of meldungen) await benachrichtige(tx, ids, meldung);
  });
}

export async function meldeBetrieb(jetzt = new Date()): Promise<void> {
  const { date: heute, hour } = berlinDateHour(jetzt);
  const stoerungen = await gescheiterteAbrufe();
  const amTag = hour >= MORGENS;
  const rechnungen = amTag ? await listInvoices(heute) : [];
  const termine = amTag ? await steuertermine(heute) : [];
  const alle = await personen();
  const ueberblick = amTag
    ? { morgens: await mitWunsch(alle, "morgens"), montags: MONTAGS_BIS.includes(wochentag(heute)) ? await mitWunsch(alle, "montags") : [] }
    : { morgens: [], montags: [] };
  const punkte = ueberblick.morgens.length + ueberblick.montags.length > 0 ? await wartendes(rechnungen, termine, stoerungen) : [];
  await db.transaction(async (tx) => {
    // Zwei Läufe zugleich sähen dieselben Belege als neu
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('openbuch:benachrichtigung-betrieb', 0))`);
    await meldeBelege(tx, alle);
    await meldeUnterlagen(tx, await empfaenger(tx), jetzt);
    const ids = alle.map(({ id }) => id);
    for (const meldung of [...stoerungen, ...ueberfaellige(rechnungen, heute), ...termine]) await benachrichtige(tx, ids, meldung);
    for (const art of ["morgens", "montags"] as const) await meldeUeberblick(tx, art, heute, ueberblick[art], punkte);
  });
}
