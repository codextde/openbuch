import { wirtschaftsjahrNummer } from "@haben/core";
import { and, count, desc, eq, gt, inArray, isNotNull, lt, max, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { kanzleisendungen } from "../../db/openbuch/kanzleiversand.ts";
import { UserError } from "../../errors.ts";
import { seitenSchlange } from "../../seiten-schlange.ts";
import { today } from "../../today.ts";
import { belegquellen, type PaketBeleg, paketBelege, safeName } from "../archiv/index.ts";
import { gestoertSeit, merkeAbruf } from "../belege/index.ts";
import { escapeHtml, graphSizeProblem, loadMailSettings, MailError, MailUnresolvedError, send } from "../mail/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { adressSchluessel, type Kanzleiversand, ladeKanzleiversand } from "./einstellungen.ts";
import { schonUebergeben } from "./schon-uebergeben.ts";

/*
 * Jeder Beleg geht einmal an die eingestellte Adresse, in einer eigenen E-Mail: Die Upload-Adressen der Kanzleiprogramme machen
 * aus jedem Anhang einen Beleg. Was ansteht, ergibt sich aus den Daten. Vor dem Senden steht der Beleg als „laeuft“ in der
 * Tabelle; so sendet kein zweiter Lauf ihn mit, und nach einem Absturz fragt OpenBuch nach, statt ihn doppelt zu schicken.
 */

const ACTOR = "system:kanzleiversand";
const MAX_VERSUCHE = 3;
const MAX_JE_LAUF = 50;
/** Nach so vielen Fehlschlägen nacheinander wartet der Rest auf den nächsten Lauf */
const ABBRUCH_NACH = 3;
/** Ab so vielen Läufen nacheinander gilt das Postfach als gestört */
const GESTOERT_AB = 2;
/** Grenzen der Upload-Adresse von DATEV, die engsten der bekannten Programme */
const MAX_ANHAENGE = 10;
const MAX_BYTES = 20 * 1024 * 1024;

const ART: Record<PaketBeleg["art"], string> = {
  rechnung: "Ausgangsrechnung",
  beleg: "Eingangsbeleg",
  direktbuchung: "Beleg zur Bankbuchung",
  kasse: "Kassenbeleg",
};

/** Ein Beleg, der so nicht als E-Mail geht; ein zweiter Versuch hilft nicht */
class GehtNichtError extends Error {}

const umwandeln = seitenSchlange(Number.POSITIVE_INFINITY, 60_000, (meldung, voruebergehend) =>
  voruebergehend ? new Error(meldung) : new GehtNichtError(meldung),
);

const adresseFuer = (e: Kanzleiversand, art: PaketBeleg["art"]) => (art === "rechnung" ? e.adresseAusgang : e.adresseEingang);
const schluessel = (id: string, adresse: string) => `${id} ${adressSchluessel(adresse)}`;
const titel = (b: PaketBeleg) => [ART[b.art], b.nummer, b.name].filter(Boolean).join(" ").slice(0, 160);

async function ungebucht(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { documents } = schema;
  const zeilen = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(inArray(documents.id, ids), ne(documents.status, "gebucht")));
  return new Set(zeilen.map((z) => z.id));
}

interface Ausstehend {
  belege: PaketBeleg[];
  /** Seit dem Starttag erfasst, aber mit älterem Datum: gehen nicht von selbst hinaus */
  zuAlt: number;
}

/** Belege ab dem Starttag, die noch nicht an ihre Adresse gingen; `alle` nimmt auch die nach zu vielen Fehlversuchen */
async function ausstehende(e: Kanzleiversand, alle: boolean): Promise<Ausstehend> {
  const k = kanzleisendungen;
  const sendungen = await db.select({ quelleId: k.quelleId, adresse: k.adresse, status: k.status, versuche: k.versuche, am: k.updatedAt }).from(k);
  const wieder = sendungen.filter((z) => z.status === "fehler" && (alle || z.versuche < MAX_VERSUCHE));
  const versucht = new Map(wieder.map((z) => [schluessel(z.quelleId, z.adresse), z.am.getTime()]));
  const schon = new Set(sendungen.map((z) => schluessel(z.quelleId, z.adresse)).filter((s) => !versucht.has(s)));
  const { wirtschaftsjahrBeginn } = await loadCompany();
  const [von, bis] = [e.ab, today()].map((tag) => wirtschaftsjahrNummer(tag, wirtschaftsjahrBeginn)) as [number, number];
  const gehtHinaus = ({ id, art }: Pick<PaketBeleg, "id" | "art">) => adresseFuer(e, art) !== "" && !schon.has(schluessel(id, adresseFuer(e, art)));
  const jahre = Array.from({ length: Math.max(bis - von + 1, 0) }, (_, i) => von + i);
  const belege = await Promise.all(jahre.map((year) => paketBelege({ year, modus: "vorschlag", nur: gehtHinaus })));
  const offen = belege.flat().filter((b) => b.datum >= e.ab);
  const warten = e.nurGebucht ? await ungebucht(offen.filter((b) => b.art === "beleg").map((b) => b.id)) : new Set<string>();
  const gleich = await schonUebergeben(offen.map((b) => b.id));
  const zuletzt = (b: PaketBeleg) => versucht.get(schluessel(b.id, adresseFuer(e, b.art))) ?? 0;
  return {
    // Was noch nie an der Reihe war, geht vor: Ein Beleg, der immer scheitert, hält die übrigen nicht auf
    belege: offen.filter((b) => !warten.has(b.id) && !gleich.has(schluessel(b.id, adresseFuer(e, b.art)))).sort((a, b) => zuletzt(a) - zuletzt(b)),
    zuAlt: (await belegquellen({ from: "1900-01-01", to: e.ab, erfasstAb: e.ab })).filter(gehtHinaus).length,
  };
}

/** `graph`: Versand über Microsoft 365, mit seiner engeren Grenze für Anhänge */
interface Weg {
  mitXml: boolean;
  graph: boolean;
}

const BILDER = ["jpg", "png", "webp", "heic"];

async function anhaenge(beleg: PaketBeleg, { mitXml, graph }: Weg) {
  const stamm = `${beleg.datum}_${safeName(beleg.nummer || beleg.name, 40, "Beleg")}_${beleg.id.slice(0, 8)}`;
  const dateien = beleg.dateien.filter((d) => d.endung !== "xml" || mitXml);
  if (beleg.dateien.length === 0) throw new GehtNichtError("Am Beleg hängt keine Datei.");
  if (dateien.length === 0)
    throw new GehtNichtError("Die E-Rechnung ist eine reine XML-Datei; die Upload-Adressen brauchen ein PDF. Gib sie mit dem DATEV-Belegpaket weiter.");
  if (dateien.length > MAX_ANHAENGE) throw new GehtNichtError(`Der Beleg hat mehr als ${MAX_ANHAENGE} Dateien.`);
  const fertig: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const [i, { endung, laden }] of dateien.entries()) {
    const roh = await laden();
    const bild = BILDER.includes(endung);
    if (!bild && endung !== "pdf" && endung !== "xml")
      throw new GehtNichtError(`Eine Datei im Format ${endung.toUpperCase()} nehmen die Upload-Adressen nicht an.`);
    const content = bild
      ? await umwandeln({
          aktion: "zusammenstellen",
          quellen: [{ art: "bild", bytes: Buffer.from(roh).toString("base64") }],
          seiten: [{ quelle: 0, seite: 1, drehung: 0 }],
        })
      : roh;
    const xml = endung === "xml";
    fertig.push({
      filename: `${stamm}${i === 0 ? "" : `_${i + 1}`}.${xml ? "xml" : "pdf"}`,
      content: Buffer.from(content),
      contentType: xml ? "application/xml" : "application/pdf",
    });
  }
  const bytes = fertig.reduce((summe, d) => summe + d.content.byteLength, 0);
  if (bytes > MAX_BYTES) throw new GehtNichtError("Die Dateien sind zusammen größer als 20 MB.");
  const zuGross = graph ? graphSizeProblem(bytes) : null;
  if (zuGross) throw new GehtNichtError(zuGross);
  return fertig;
}

/** Reserviert den Beleg für diesen Lauf; false, wenn ein anderer schneller war */
async function reserviere(actor: string, beleg: PaketBeleg, adresse: string): Promise<boolean> {
  const zeilen = await withActor(actor, (tx) =>
    tx
      .insert(kanzleisendungen)
      .values({ art: beleg.art, quelleId: beleg.id, adresse: adressSchluessel(adresse), status: "laeuft" })
      .onConflictDoUpdate({
        target: [kanzleisendungen.quelleId, kanzleisendungen.adresse],
        set: { status: "laeuft", fehler: null, versuche: sql`${kanzleisendungen.versuche} + 1`, updatedAt: sql`now()` },
        setWhere: eq(kanzleisendungen.status, "fehler"),
      })
      .returning({ id: kanzleisendungen.id }),
  );
  return zeilen.length > 0;
}

type Ausgang =
  | { status: "gesendet" }
  | { status: "postfach"; fehler: string }
  | { status: "fehler"; fehler: string; endgueltig?: boolean }
  | { status: "ungewiss" | "geht_nicht"; fehler: string };

async function sende(actor: string, beleg: PaketBeleg, to: string, weg: Weg): Promise<Ausgang> {
  try {
    const text = `${titel(beleg)}\nBelegdatum ${beleg.datum.split("-").reverse().join(".")}\n\nGesendet aus OpenBuch.`;
    const { ok, error, unresolved, abgelehnt, zugang } = await send(actor, {
      kind: "austausch",
      to,
      subject: titel(beleg),
      text,
      html: `<p>${escapeHtml(text).replaceAll("\n", "<br>")}</p>`,
      attachments: await anhaenge(beleg, weg),
    });
    if (ok) return { status: "gesendet" };
    if (unresolved) return { status: "ungewiss", fehler: "Der Mailserver hat den Empfang nicht bestätigt." };
    if (zugang) return { status: "postfach", fehler: error ?? "Unbekannter Fehler" };
    return { status: "fehler", fehler: error ?? "Unbekannter Fehler", endgueltig: abgelehnt === true };
  } catch (error) {
    if (error instanceof GehtNichtError) return { status: "geht_nicht", fehler: error.message };
    if (error instanceof MailUnresolvedError) return { status: "ungewiss", fehler: error.message };
    if (error instanceof MailError) return { status: "postfach", fehler: error.message };
    console.error("Kanzleiversand", error);
    return {
      status: "fehler",
      fehler: error instanceof UserError ? error.message : "Die Datei ließ sich nicht lesen oder senden. Die Ursache steht im Server-Log.",
    };
  }
}

async function halteFest(actor: string, beleg: PaketBeleg, adresse: string, ausgang: Ausgang): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .update(kanzleisendungen)
      .set({
        status: ausgang.status === "postfach" ? "fehler" : ausgang.status,
        fehler: ausgang.status === "gesendet" ? null : ausgang.fehler.slice(0, 500),
        ...(ausgang.status === "gesendet" ? { gesendetAm: sql`now()` } : {}),
        ...(ausgang.status === "postfach" ? { versuche: sql`greatest(${kanzleisendungen.versuche} - 1, 0)` } : {}),
        ...(ausgang.status === "fehler" && ausgang.endgueltig ? { versuche: MAX_VERSUCHE } : {}),
        updatedAt: sql`now()`,
      })
      .where(and(eq(kanzleisendungen.quelleId, beleg.id), eq(kanzleisendungen.adresse, adressSchluessel(adresse)), eq(kanzleisendungen.status, "laeuft"))),
  );
}

export interface KanzleiversandLauf {
  gesendet: number;
  fehler: number;
  /** Was nach diesem Lauf noch wartet */
  rest: number;
  /** Warum das Postfach nicht sendet; dann wartet alles, ohne dass ein Versuch zählt */
  postfach: string | null;
}

/** Sendet, was ansteht. `alle` wiederholt auch Belege nach zu vielen Fehlversuchen (Knopf „Jetzt senden“) */
export async function sendeAnKanzlei(actor: string, alle = false): Promise<KanzleiversandLauf> {
  const e = await ladeKanzleiversand();
  if (!e.aktiv) throw new UserError("Der Versand an die Kanzlei ist aus.");
  const zugang = await loadMailSettings();
  if (!zugang) throw new UserError("Es ist kein E-Mail-Zugang eingerichtet.");
  // Ein Lauf, der so lange nichts mehr gemeldet hat, ist abgebrochen
  await withActor(actor, (tx) =>
    tx
      .update(kanzleisendungen)
      .set({ status: "ungewiss", fehler: "Der Versand ist mittendrin abgebrochen.", updatedAt: sql`now()` })
      .where(and(eq(kanzleisendungen.status, "laeuft"), lt(kanzleisendungen.updatedAt, sql`now() - interval '15 minutes'`))),
  );
  const { belege: offen } = await ausstehende(e, alle);
  const ausgaenge: (Exclude<Ausgang["status"], "postfach"> | "vergeben")[] = [];
  const stoerung: string[] = [];
  for (const beleg of offen.slice(0, MAX_JE_LAUF)) {
    const adresse = adresseFuer(e, beleg.art);
    // Dieselbe Datei kann im selben Lauf schon an einem anderen Beleg hinausgegangen sein
    if ((await schonUebergeben([beleg.id])).has(schluessel(beleg.id, adresse)) || !(await reserviere(actor, beleg, adresse))) {
      ausgaenge.push("vergeben");
      continue;
    }
    const ausgang = await sende(actor, beleg, adresse, { mitXml: e.mitXml, graph: zugang.transport === "graph" });
    await halteFest(actor, beleg, adresse, ausgang);
    if (ausgang.status === "postfach") {
      stoerung.push(ausgang.fehler);
      break;
    }
    ausgaenge.push(ausgang.status);
    const letzte = ausgaenge.slice(-ABBRUCH_NACH);
    // Ohne Bestätigung bleibt jeder Beleg offen, bis jemand nachfragt: Einer genügt, um zu sehen, dass die Verbindung abreißt
    if (ausgang.status === "ungewiss" || (letzte.length === ABBRUCH_NACH && letzte.every((status) => status === "fehler"))) break;
  }
  await merkeAbruf(stoerung.length > 0, new Date(), "kanzleiversand");
  const gesendet = ausgaenge.filter((status) => status === "gesendet").length;
  const vergeben = ausgaenge.filter((status) => status === "vergeben").length;
  return { gesendet, fehler: ausgaenge.length - gesendet - vergeben, rest: offen.length - ausgaenge.length, postfach: stoerung[0] ?? null };
}

/** Für den stündlichen Lauf; null, wenn der Versand aus ist oder kein Postfach eingerichtet ist */
export async function runDueKanzleiversand(): Promise<KanzleiversandLauf | null> {
  if (!(await ladeKanzleiversand()).aktiv || !(await loadMailSettings())) return null;
  return sendeAnKanzlei(ACTOR);
}

/** Seit wann das Postfach nichts an die Kanzlei sendet; null, solange es geht oder der Versand aus ist */
export async function kanzleiversandGestoertSeit(): Promise<Date | null> {
  return (await ladeKanzleiversand()).aktiv ? gestoertSeit("kanzleiversand", GESTOERT_AB) : null;
}

const ZEIGE = 50;

export async function kanzleiversandStand() {
  const einstellung = await ladeKanzleiversand();
  const s = kanzleisendungen;
  // „fehler“ ohne Versuch wartet nur: Das Postfach war gestört, oder jemand hat den Beleg wieder angestellt
  const amPostfach = and(eq(s.status, "fehler"), eq(s.versuche, 0), isNotNull(s.fehler));
  const [[gesendet], probleme, mail, [gestoert]] = await Promise.all([
    db
      .select({ anzahl: count(), zuletzt: max(s.gesendetAm) })
      .from(s)
      .where(eq(s.status, "gesendet")),
    db
      .select({ id: s.id, art: s.art, quelleId: s.quelleId, adresse: s.adresse, status: s.status, fehler: s.fehler, versuche: s.versuche })
      .from(s)
      .where(or(inArray(s.status, ["ungewiss", "geht_nicht"]), and(eq(s.status, "fehler"), gt(s.versuche, 0))))
      .orderBy(desc(s.updatedAt))
      .limit(ZEIGE),
    loadMailSettings(),
    db.select({ fehler: s.fehler }).from(s).where(amPostfach).orderBy(desc(s.updatedAt)).limit(1),
  ]);
  const stand = einstellung.aktiv ? await ausstehende(einstellung, true) : { belege: [], zuAlt: 0 };
  const namen = await quellenNamen(probleme);
  return {
    einstellung,
    absender: mail?.fromAddress ?? null,
    gesendet: gesendet!.anzahl,
    zuletzt: gesendet!.zuletzt,
    wartet: stand.belege.length,
    zuAlt: stand.zuAlt,
    postfachFehler: gestoert && (await gestoertSeit("kanzleiversand", 1)) ? gestoert.fehler : null,
    probleme: probleme.map((p) => ({ ...p, name: namen.get(p.quelleId) ?? ART[p.art] })),
  };
}

async function quellenNamen(probleme: readonly { art: PaketBeleg["art"]; quelleId: string }[]): Promise<Map<string, string>> {
  const { documents, invoices } = schema;
  const ids = (art: PaketBeleg["art"]) => probleme.filter((p) => p.art === art).map((p) => p.quelleId);
  const [belege, rechnungen] = await Promise.all([
    db
      .select({
        id: documents.id,
        name: sql<string>`coalesce(nullif(concat_ws(' ', nullif(${documents.supplierName}, ''), nullif(${documents.invoiceNumber}, '')), ''), ${documents.filename})`,
      })
      .from(documents)
      .where(inArray(documents.id, ids("beleg"))),
    db
      .select({ id: invoices.id, name: sql<string>`concat('Rechnung ', ${invoices.number})` })
      .from(invoices)
      .where(inArray(invoices.id, ids("rechnung"))),
  ]);
  return new Map([...belege, ...rechnungen].map((z) => [z.id, z.name]));
}

export const sendungEntscheidungSchema = z.object({ id: z.uuid(), was: z.enum(["erneut", "erledigt"]) });

/** `erneut` stellt den Beleg wieder an, `erledigt` hakt ihn ab: angekommen oder auf anderem Weg übergeben */
export async function entscheideSendung(actor: string, { id, was }: z.output<typeof sendungEntscheidungSchema>): Promise<void> {
  const zeilen = await withActor(actor, (tx) =>
    tx
      .update(kanzleisendungen)
      .set({
        ...(was === "erneut"
          ? { status: "fehler" as const, versuche: 0, fehler: null }
          : { status: "gesendet" as const, fehler: null, gesendetAm: sql`now()` }),
        updatedAt: sql`now()`,
      })
      .where(and(eq(kanzleisendungen.id, id), inArray(kanzleisendungen.status, ["fehler", "ungewiss", "geht_nicht"])))
      .returning({ id: kanzleisendungen.id }),
  );
  if (zeilen.length === 0) throw new UserError("Der Stand hat sich geändert. Lade die Seite neu.");
}
