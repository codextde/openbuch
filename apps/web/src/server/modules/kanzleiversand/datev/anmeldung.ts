import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { adressProblem, anmeldeadresse, anmeldefehler, gehoertZu, neueAnmeldung, type Rueckleitung, tauscheCode } from "../../../anbieter-anmeldung.ts";
import { withActor } from "../../../db/actor.ts";
import {
  DATEV_DIENSTE,
  DATEV_STEUER,
  DATEV_UMGEBUNGEN,
  type DatevUmgebung,
  datevUebertragungen,
  datevVerbindungen,
} from "../../../db/openbuch/datev-verbindung.ts";
import { env } from "../../../env.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { liesMandant, liesPerson, widerrufe, type Zugang } from "./api.ts";
import {
  ABGELAUFEN,
  alsTokens,
  anmeldedienst,
  DatevError,
  geheimnisVon,
  gueltigBis,
  NichtVerbunden,
  type OffeneAnmeldung,
  type Tokens,
  verbindung,
  verbindungGesperrt,
  versiegeln,
  type Zugangsgeheimnis,
} from "./konto.ts";
import { beendeOffene, erkenneWiederherstellung, nurNachsehen } from "./offene.ts";
import { verbindungssperren } from "./pruefung.ts";

/* „Mit DATEV verbinden“: Client eintragen, bei DATEV anmelden, Rückleitung, trennen */

export const datevRueckadresse = () => `${env().BETTER_AUTH_URL.replace(/\/$/, "")}/api/kanzlei/datev/callback`;

/** In der Produktion verlangt DATEV eine öffentliche Domain mit https, in der Testumgebung geht auch http://localhost */
export const datevAdressProblem = (umgebung: DatevUmgebung) =>
  adressProblem("DATEV", datevRueckadresse(), umgebung === "produktion" ? { lokal: false, nurOeffentlich: true } : { nurOeffentlich: true });

export const umgebungSchema = z.enum(DATEV_UMGEBUNGEN);
const nummer = (hoechstens: number, text: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^(\\d{1,${hoechstens}})?$`), text)
    .default("");
export const datevClientSchema = z.object({
  umgebung: umgebungSchema,
  clientId: z.string().trim().min(1, "Client-ID fehlt").max(200),
  /** leer: den gespeicherten behalten */
  clientSecret: z.string().trim().max(500).default(""),
  dienst: z.enum(DATEV_DIENSTE),
  steuer: z.enum(DATEV_STEUER),
  /** Nur in der Testumgebung; in der Produktion gelten die Nummern aus den Firmendaten */
  beraterNr: nummer(7, "Die Beraternummer hat 4 bis 7 Ziffern."),
  mandantNr: nummer(5, "Die Mandantennummer hat 1 bis 5 Ziffern."),
});

async function mandantAus({ umgebung, beraterNr, mandantNr }: z.output<typeof datevClientSchema>): Promise<string> {
  const firma = await loadCompany();
  const [berater, mandant] = umgebung === "sandbox" ? [beraterNr, mandantNr] : [firma.datevBeraterNr, firma.datevMandantNr];
  if (berater && berater.length >= 4 && mandant) return `${berater}-${mandant}`;
  if (umgebung === "sandbox") throw new DatevError("Trag die Nummern eines Testmandanten von DATEV ein.", { felder: ["beraterNr", "mandantNr"] });
  throw new DatevError("Trag zuerst unter Einstellungen › Export die Berater- und die Mandantennummer ein. Beide nennt dir die Kanzlei.");
}

/** Client merken und die Adresse der Anmeldung liefern; eine bestehende Verbindung bleibt, bis die neue steht */
export async function starteDatev(actor: string, input: z.input<typeof datevClientSchema>, now = new Date()): Promise<{ url: string }> {
  const eingabe = datevClientSchema.parse(input);
  const { umgebung, clientId, clientSecret, dienst, steuer } = eingabe;
  const problem = datevAdressProblem(umgebung);
  if (problem) throw new DatevError(problem);
  const mandant = await mandantAus(eingabe);
  const anmeldung = { ...neueAnmeldung(actor, now), nonce: randomBytes(32).toString("hex") };
  const client = await withActor(actor, async (tx) => {
    const row = await verbindungGesperrt(umgebung, tx);
    const alt = row ? geheimnisVon(row) : null;
    const secret = clientSecret || (row?.clientId === clientId ? alt?.clientSecret : "");
    if (!secret) throw new DatevError("Der Clientschlüssel fehlt.", { felder: ["clientSecret"] });
    const offen: OffeneAnmeldung = { ...anmeldung, clientId, clientSecret: secret, mandant, dienst };
    const ciphertext = versiegeln({ clientSecret: secret, ...(row?.mandant && alt ? alt : {}), anmeldung: offen });
    const werte = { ...(row?.mandant ? {} : { clientId, dienst }), steuer, ciphertext, letzterFehler: "", geaendertAm: now };
    if (row) await tx.update(datevVerbindungen).set(werte).where(eq(datevVerbindungen.id, umgebung));
    else await tx.insert(datevVerbindungen).values({ id: umgebung, ...werte, clientId, dienst });
    return { clientId, clientSecret: secret, tenant: "" };
  });
  const dienstAngaben = anmeldedienst(umgebung, { mandant, dienst, nonce: anmeldung.nonce });
  return { url: anmeldeadresse(dienstAngaben, client, { ...anmeldung, redirectUrl: datevRueckadresse() }) };
}

/** Die Anmeldung zum `state`, vor dem Tausch des Codes verbraucht: Eine zweite Rückleitung tauscht nichts */
const beanspruche = (actor: string, state: string, now: Date) =>
  withActor(actor, async (tx) => {
    for (const row of await tx.select().from(datevVerbindungen).for("update")) {
      const { anmeldung, ...rest } = geheimnisVon(row) ?? { clientSecret: "" };
      if (!gehoertZu(anmeldung, state, actor, now)) continue;
      await tx
        .update(datevVerbindungen)
        .set({ ciphertext: versiegeln(rest) })
        .where(eq(datevVerbindungen.id, row.id));
      return { umgebung: row.id, anmeldung: anmeldung as OffeneAnmeldung };
    }
    return null;
  });

type Offen = NonNullable<Awaited<ReturnType<typeof beanspruche>>>;

/** Woran es scheitert, steht danach bei der Verbindung; geworfen wird nur, wenn die Rückleitung zu keiner Anmeldung gehört */
export async function beendeDatev(actor: string, rueckleitung: Rueckleitung, now = new Date()): Promise<{ umgebung: DatevUmgebung }> {
  const offen = await beanspruche(actor, rueckleitung.state, now);
  if (!offen) throw new DatevError("Die Anmeldung ist abgelaufen oder wurde schon verwendet. Bitte noch einmal anmelden.");
  await abschliessen(actor, rueckleitung, offen, now).catch(async (error: unknown) => {
    if (!(error instanceof DatevError)) throw error;
    await withActor(actor, (tx) => tx.update(datevVerbindungen).set({ letzterFehler: error.message }).where(eq(datevVerbindungen.id, offen.umgebung)));
  });
  return { umgebung: offen.umgebung };
}

/** Das ID-Token kommt direkt über TLS von DATEV; `nonce` bindet es an diese Anmeldung (OpenID Connect Core 3.1.3.7) */
function passtZu(idToken: string | undefined, { nonce, clientId }: OffeneAnmeldung): boolean {
  try {
    const claims = JSON.parse(Buffer.from(idToken!.split(".")[1]!, "base64url").toString("utf8")) as { nonce?: unknown; aud?: unknown };
    return claims.nonce === nonce && [claims.aud].flat().includes(clientId);
  } catch {
    return false;
  }
}

async function abschliessen(actor: string, { code, error, beschreibung }: Rueckleitung, { umgebung, anmeldung }: Offen, now: Date): Promise<void> {
  const { clientId, clientSecret } = anmeldung;
  const client = { clientId, clientSecret, tenant: "" };
  const angaben = anmeldedienst(umgebung, anmeldung);
  if (error || !code) throw anmeldefehler(angaben, { error, error_description: beschreibung });
  const tausch = await tauscheCode(angaben, client, { code, verifier: anmeldung.verifier, redirectUrl: datevRueckadresse() });
  const { zugriffstoken, refreshToken } = tausch;
  if (!refreshToken) throw new DatevError("DATEV hat keinen dauerhaften Zugriff gegeben. Die App braucht dort den Client-Typ „Confidential“.");
  const alt = await verbinde(actor, { umgebung, anmeldung }, { ...tausch, refreshToken }, now).catch(async (grund: unknown) => {
    await widerrufe(umgebung, client, { refresh: refreshToken, zugriff: zugriffstoken });
    throw grund;
  });
  // Je Mandant gilt nur eine Anmeldung; die vorige endet, sobald die neue steht
  if (alt?.geheimnis?.tokens) await beendeTokens(umgebung, alt.clientId, alt.geheimnis, alt.geheimnis.tokens);
}

const ANDERE_APP = "OpenBuch ist jetzt über eine andere App mit DATEV verbunden und sendet diesen Stapel nicht noch einmal von selbst.";
const ANDERER_MANDANT = "Die Verbindung zu DATEV gilt jetzt für einen anderen Mandanten.";

/** „Verbunden“ steht erst da, wenn DATEV die Rechte für diesen Mandanten bestätigt hat. Liefert die vorige Anmeldung */
async function verbinde(
  actor: string,
  { umgebung, anmeldung }: Offen,
  { zugriffstoken, refreshToken, sekunden, idToken }: Awaited<ReturnType<typeof tauscheCode>> & { refreshToken: string },
  now: Date,
) {
  if (!passtZu(idToken, anmeldung)) throw new DatevError("Die Antwort von DATEV gehört nicht zu dieser Anmeldung. Bitte noch einmal anmelden.");
  const { clientId, clientSecret, mandant, dienst } = anmeldung;
  const token = (abgelehnt?: string) => (abgelehnt ? Promise.reject(new NichtVerbunden(ABGELAUFEN)) : Promise.resolve(zugriffstoken));
  const zugang: Zugang = { umgebung, clientId, token };
  const [person, pruefung] = await Promise.all([liesPerson(zugang), liesMandant(zugang, mandant, dienst)]);
  const sperre = verbindungssperren(pruefung)[0];
  if (sperre) throw new DatevError(sperre);
  const tokens = alsTokens(zugriffstoken, sekunden, refreshToken, now);
  await erkenneWiederherstellung(now);
  return withActor(actor, async (tx) => {
    const vorher = await verbindungGesperrt(umgebung, tx);
    if (vorher?.mandant && vorher.mandant !== mandant) await beendeOffene(tx, umgebung, ANDERER_MANDANT, now);
    // Ob DATEV einer anderen App die Aufträge der ersten nennt, ist offen: Was ohne Antwort blieb, geht nicht noch einmal hinaus
    else if (vorher?.mandant && vorher.clientId !== clientId)
      await nurNachsehen(tx, and(eq(datevUebertragungen.umgebung, umgebung), gt(datevUebertragungen.sendungen, 0)), ANDERE_APP);
    const werte = { clientId, dienst, mandant, person, pruefung, mandantName: pruefung.name, ciphertext: versiegeln({ clientSecret, tokens }) };
    await tx
      .update(datevVerbindungen)
      .set({ ...werte, verbundenAm: now, geprueftAm: now, gueltigBis: gueltigBis(now), entzogenAm: null, letzterFehler: "", geaendertAm: now })
      .where(eq(datevVerbindungen.id, umgebung));
    return vorher && { clientId: vorher.clientId, geheimnis: geheimnisVon(vorher) };
  });
}

const beendeTokens = (umgebung: DatevUmgebung, clientId: string, { clientSecret }: Zugangsgeheimnis, { refreshToken, zugriff }: Tokens) =>
  widerrufe(umgebung, { clientId, clientSecret }, { refresh: refreshToken, zugriff: zugriff.token });

const GETRENNT = "Die Verbindung zu DATEV wurde getrennt, bevor die Übertragung fertig war.";

/**
 * Beendet den Zugriff hier und bei DATEV; der Client bleibt eingetragen, der Stand der Monate auch. Was noch nicht übergeben ist, ist
 * wieder offen; bei allem anderen kann DATEV den Stapel schon haben, darüber entscheidet danach ein Mensch.
 */
export async function trenneDatev(actor: string, umgebung: DatevUmgebung, now = new Date()): Promise<{ widerrufen: boolean }> {
  await erkenneWiederherstellung(now);
  const alt = await withActor(actor, async (tx) => {
    const row = await verbindungGesperrt(umgebung, tx);
    if (!row?.mandant) return null;
    await beendeOffene(tx, umgebung, GETRENNT, now);
    const geheimnis = geheimnisVon(row);
    const leer = { mandant: null, mandantName: null, person: null, verbundenAm: null, gueltigBis: null, geprueftAm: null, pruefung: null };
    await tx
      .update(datevVerbindungen)
      .set({ ...leer, entzogenAm: null, letzterFehler: "", ciphertext: versiegeln({ clientSecret: geheimnis?.clientSecret ?? "" }), geaendertAm: now })
      .where(eq(datevVerbindungen.id, umgebung));
    return { clientId: row.clientId, geheimnis };
  });
  if (!alt?.geheimnis?.tokens) return { widerrufen: alt === null };
  return { widerrufen: await beendeTokens(umgebung, alt.clientId, alt.geheimnis, alt.geheimnis.tokens) };
}

/** Client-ID und Schlüssel löschen; nur ohne Verbindung, sonst bliebe der Zugriff bei DATEV offen */
export async function vergissDatevClient(actor: string, umgebung: DatevUmgebung): Promise<void> {
  await withActor(actor, (tx) => tx.delete(datevVerbindungen).where(and(eq(datevVerbindungen.id, umgebung), isNull(datevVerbindungen.mandant))));
}

export const datevSteuerSchema = z.object({ umgebung: umgebungSchema, steuer: z.enum(DATEV_STEUER) });
export async function speichereDatevSteuer(actor: string, { umgebung, steuer }: z.output<typeof datevSteuerSchema>): Promise<void> {
  await withActor(actor, (tx) => tx.update(datevVerbindungen).set({ steuer, geaendertAm: new Date() }).where(eq(datevVerbindungen.id, umgebung)));
}

/** Für die Einstellungen: was eingetragen ist und wie es um die Verbindung steht */
export async function datevVerbindungStand(umgebung: DatevUmgebung) {
  const [row, firma] = await Promise.all([verbindung(umgebung), loadCompany()]);
  const { mandant, mandantName, person, verbundenAm, gueltigBis: bis, geprueftAm, pruefung } = row ?? {};
  const verbunden = mandant && mandantName && person && verbundenAm && bis && geprueftAm && pruefung ? { mandant, mandantName, person } : null;
  return {
    ...{ umgebung, redirectUrl: datevRueckadresse(), adressProblem: datevAdressProblem(umgebung) },
    ...{
      clientId: row?.clientId ?? "",
      hatSchluessel: Boolean(row && geheimnisVon(row)?.clientSecret),
      dienst: row?.dienst ?? "buchungen",
      steuer: row?.steuer ?? "getrennt",
    },
    firma: { beraterNr: firma.datevBeraterNr, mandantNr: firma.datevMandantNr },
    verbunden: verbunden && { ...verbunden, verbundenAm: verbundenAm!, gueltigBis: bis!, geprueftAm: geprueftAm!, pruefung: pruefung! },
    ...{ entzogen: Boolean(row?.entzogenAm), letzterFehler: row?.letzterFehler ?? "" },
  };
}
export type DatevVerbindungStand = Awaited<ReturnType<typeof datevVerbindungStand>>;
