import { eq } from "drizzle-orm";
import { z } from "zod";
import { adressProblem, anmeldeadresse, anmeldefehler, gehoertZu, neueAnmeldung, type Rueckleitung, tauscheCode } from "../../anbieter-anmeldung.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { belegordner, belegordnerKonten, CLOUD_ARTEN, type CloudArt } from "../../db/openbuch/belegordner.ts";
import { env } from "../../env.ts";
import { ANBIETER, dienstVon } from "./cloud-anbieter.ts";
import { geheimnisVon, type Kontogeheimnis, kontoZeile, ordnerDort, versiegeln } from "./cloud-konto.ts";
import { OrdnerError } from "./quelle.ts";

/* „Bei Google anmelden“ und so weiter in den Belegordnern: Client eintragen, anmelden, Rückleitung */

export const cloudRueckadresse = () => `${env().BETTER_AUTH_URL.replace(/\/$/, "")}/api/belegordner/callback`;

export const cloudArtSchema = z.enum(CLOUD_ARTEN);
export const cloudClientSchema = z.object({
  art: cloudArtSchema,
  clientId: z.string().trim().min(1, "Client-ID fehlt").max(200),
  /** leer: den gespeicherten behalten */
  clientSecret: z.string().trim().max(500).default(""),
  tenant: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9.-]*$/, "Verzeichnis-ID (GUID) oder Domäne, z. B. firma.onmicrosoft.com")
    .default(""),
});

/** Client merken und die Adresse der Anmeldung liefern; eine bestehende Verbindung bleibt, bis die neue steht */
export async function starteCloud(actor: string, input: z.input<typeof cloudClientSchema>, now = new Date()): Promise<{ url: string }> {
  const { art, clientId, clientSecret, tenant } = cloudClientSchema.parse(input);
  const redirectUrl = cloudRueckadresse();
  const problem = adressProblem(ANBIETER[art].bei, redirectUrl);
  if (problem) throw new OrdnerError(problem);
  const anmeldung = neueAnmeldung(actor, now);
  const client = await withActor(actor, async (tx) => {
    const [row] = await tx.select().from(belegordnerKonten).where(eq(belegordnerKonten.id, art)).for("update");
    const alt = row ? geheimnisVon(row) : null;
    const secret = clientSecret || (row?.clientId === clientId ? alt?.clientSecret : "");
    if (!secret) throw new OrdnerError("Der Clientschlüssel fehlt.", { felder: ["clientSecret"] });
    const neu = { clientId, clientSecret: secret, tenant };
    const ciphertext = versiegeln({
      ...(alt ?? { clientSecret: secret }),
      ...(row?.adresse ? {} : { clientSecret: secret }),
      anmeldung: { ...anmeldung, ...neu },
    });
    const werte = { ...(row?.adresse ? {} : { clientId, tenant }), ciphertext, letzterFehler: "", geaendertAm: now };
    if (row) await tx.update(belegordnerKonten).set(werte).where(eq(belegordnerKonten.id, art));
    else await tx.insert(belegordnerKonten).values({ id: art, ...werte, clientId, tenant });
    return neu;
  });
  return { url: anmeldeadresse(dienstVon(art, tenant), client, { ...anmeldung, redirectUrl }) };
}

/** Die Anmeldung zum `state`, vor dem Tausch des Codes verbraucht: Eine zweite Rückleitung tauscht nichts */
const beanspruche = (actor: string, state: string, now: Date) =>
  withActor(actor, async (tx) => {
    for (const row of await tx.select().from(belegordnerKonten).for("update")) {
      const { anmeldung, ...geheimnis } = geheimnisVon(row) ?? ({} as Partial<Kontogeheimnis>);
      if (!gehoertZu(anmeldung, state, actor, now)) continue;
      const rest: Kontogeheimnis = { ...geheimnis, clientSecret: geheimnis.clientSecret ?? "" };
      await tx
        .update(belegordnerKonten)
        .set({ ciphertext: versiegeln(rest) })
        .where(eq(belegordnerKonten.id, row.id));
      return { art: row.id, anmeldung: anmeldung as NonNullable<Kontogeheimnis["anmeldung"]> };
    }
    return null;
  });

type Offen = NonNullable<Awaited<ReturnType<typeof beanspruche>>>;

/** Woran es scheitert, steht danach beim Konto; geworfen wird nur, wenn die Rückleitung zu keiner Anmeldung gehört */
export async function beendeCloud(actor: string, rueckleitung: Rueckleitung, now = new Date()): Promise<{ art: CloudArt }> {
  const offen = await beanspruche(actor, rueckleitung.state, now);
  if (!offen) throw new OrdnerError("Die Anmeldung ist abgelaufen oder wurde schon verwendet. Bitte noch einmal anmelden.");
  await abschliessen(actor, rueckleitung, offen, now).catch(async (error: unknown) => {
    if (!(error instanceof OrdnerError)) throw error;
    await withActor(actor, (tx) => tx.update(belegordnerKonten).set({ letzterFehler: error.message }).where(eq(belegordnerKonten.id, offen.art)));
  });
  return { art: offen.art };
}

async function abschliessen(actor: string, { code, error, beschreibung }: Rueckleitung, { art, anmeldung }: Offen, now: Date) {
  const { bei, rechte, konto: kontoVon, widerrufen, name } = ANBIETER[art];
  const { clientId, clientSecret, tenant } = anmeldung;
  const client = { clientId, clientSecret, tenant };
  const dienst = dienstVon(art, tenant);
  if (error || !code) throw anmeldefehler(dienst, { error, error_description: beschreibung });
  const tausch = await tauscheCode(dienst, client, { code, verifier: anmeldung.verifier, redirectUrl: cloudRueckadresse() });
  // Microsoft nennt die Rechte mit oder ohne Adresse davor; bei Google lässt sich das Häkchen einzeln abwählen
  if (!rechte.every((recht) => tausch.rechte.some((da) => da === recht || recht.endsWith(`/${da}`))))
    throw new OrdnerError(
      `${bei} hat den Zugriff auf Dateien nicht erlaubt. Prüf die Rechte der App, melde dich noch einmal an und lass alle Häkchen gesetzt.`,
    );
  const { refreshToken } = tausch;
  if (!refreshToken) throw new OrdnerError(`${bei} hat keinen dauerhaften Zugriff gegeben. Bitte noch einmal anmelden.`);
  const konto = await kontoVon(tausch);
  if (!konto) throw new OrdnerError(`${bei} hat nicht gesagt, zu welchem Konto die Anmeldung gehört. Bitte noch einmal anmelden.`);
  const alt = await withActor(actor, async (tx) => {
    const vorher = await kontoZeile(art, tx);
    const anderes = Boolean(vorher?.kontoId) && vorher!.kontoId !== konto.accountId;
    if (anderes && (await ordnerDort(art, tx)).length > 0)
      throw new OrdnerError(`Deine Belegordner in ${name} gehören zu ${vorher!.adresse}. Melde dich damit an, oder entferne sie zuerst.`);
    const ciphertext = versiegeln({ clientSecret, refreshToken, tokenAm: now.toISOString() });
    const werte = { clientId, tenant, ciphertext, adresse: konto.address, kontoId: konto.accountId, verbundenAm: now };
    await tx
      .update(belegordnerKonten)
      .set({ ...werte, entzogenAm: null, letzterFehler: "", geaendertAm: now })
      .where(eq(belegordnerKonten.id, art));
    // Was am alten Zugriff scheiterte, sieht OpenBuch gleich wieder nach
    await tx.update(belegordner).set({ letzterLauf: null, letzterFehler: "" }).where(eq(belegordner.art, art));
    return anderes ? vorher! : null;
  });
  const { refreshToken: alterToken, clientSecret: altesGeheimnis = "" } = (alt && geheimnisVon(alt)) ?? {};
  if (alt && alterToken) await widerrufen({ clientId: alt.clientId, clientSecret: altesGeheimnis, tenant: alt.tenant }, alterToken);
}

/** Für die Seite: je Anbieter der eingetragene Client, das Konto und woran die letzte Anmeldung scheiterte */
export async function cloudStand() {
  const zeilen = await db.select().from(belegordnerKonten);
  const redirectUrl = cloudRueckadresse();
  const fuer = (art: CloudArt) => {
    const row = zeilen.find((z) => z.id === art);
    return {
      ...{ name: ANBIETER[art].name, bei: ANBIETER[art].bei, clientId: row?.clientId ?? "", tenant: row?.tenant ?? "", hatSchluessel: Boolean(row) },
      ...{ konto: row?.adresse ?? null, entzogen: Boolean(row?.entzogenAm), letzterFehler: row?.letzterFehler ?? "" },
      adressProblem: adressProblem(ANBIETER[art].bei, redirectUrl),
    };
  };
  return { redirectUrl, onedrive: fuer("onedrive"), googledrive: fuer("googledrive"), dropbox: fuer("dropbox") };
}
