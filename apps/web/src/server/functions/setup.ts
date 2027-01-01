import { nurLeseHinweis } from "../nur-lesen.ts";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { betriebeAktiv, sphaerenAktiv } from "@haben/core";
import { count } from "drizzle-orm";
import { db, schema } from "../db/index.ts";
import { betreiberVerzeichnis } from "../betreiber-verzeichnis.ts";
import { customPagesForNavigation } from "../modules/eigene-seiten/index.ts";
import { berichtsTag } from "../modules/auswertungen/index.ts";
import { firmaInNavigation, navMark } from "../../lib/navigation.ts";
import { hatKanzleiZugang } from "../modules/austausch/index.ts";
import { systemversand } from "../modules/konto/index.ts";
import { hasEmployees, hatEigeneUnterlagen } from "../modules/lohn/index.ts";
import { type Company, loadCompany, loadEinrichtung, logoInfo } from "../modules/stammdaten/index.ts";
import { ausblendungLesen } from "../../lib/bereiche.ts";
import { fragenFehlen, type OffeneFrage } from "../../lib/einrichtung.ts";
import { betreiberAngaben, env } from "../env.ts";
import { type AndereFirma, andereFirmen } from "../../lib/firmen.ts";
import { ALLE_FIRMEN } from "../../openbuch/firmen/pfad.ts";
import { aktuelleFirma, mehrereFirmen, pfadZu } from "../firmen/kontext.ts";
import { eintragAngleichen } from "../firmen/verzeichnis.ts";
import { firmenListe } from "../firmen/zugang.ts";
import { oidcPublicConfig } from "../oidc.ts";
import { ssoInitialized } from "../sso-callback.ts";
import { ssoOnly, ssoSitzungAbgelaufen } from "../sso-policy.ts";
import { angemeldetePerson, sessionUser, sitzungGesperrt } from "../rollen.ts";
import { today } from "../today.ts";

/** Eingerichtet heißt im Standardmodus: es gibt ein Konto. Im SSO-Modus: ein Inhaber hat sich für diesen Issuer angemeldet. */
async function initialized(): Promise<boolean> {
  if (ssoOnly()) return ssoInitialized(db, env().OIDC_ISSUER!);
  const [row] = await db.select({ n: count() }).from(schema.user);
  return (row?.n ?? 0) > 0;
}

function einrichtungFuerNavigation(
  company: Company | null,
  einrichtung: Awaited<ReturnType<typeof loadEinrichtung>>,
  inhaber: boolean,
): { ausgeblendet: string[]; einrichtung: { fehlt: boolean; offen: OffeneFrage[] } | null } {
  if (!company) return { ausgeblendet: [], einrichtung: null };
  const fehlt = fragenFehlen({
    eingerichtet: einrichtung?.fragenAt != null,
    firmendatenGespeichert: company.companySavedAt !== null,
    firmenname: company.name,
  });
  return { ausgeblendet: ausblendungLesen(einrichtung?.ausgeblendeteBereiche ?? []), einrichtung: inhaber ? { fehlt, offen: einrichtung?.offen ?? [] } : null };
}

/** Die übrigen Firmen dieser Installation, in denen die Person einen Zugang hat, für jede Rolle */
async function weitereFirmen(userId: string, company: Company): Promise<AndereFirma[]> {
  if (!mehrereFirmen()) return [];
  const { nr } = aktuelleFirma();
  await eintragAngleichen(aktuelleFirma(), { name: company.name.trim(), farbe: company.navColor });
  const firmen = (await firmenListe(userId)).filter((firma) => firma.nr !== nr);
  return firmen.map((firma) => ({
    name: firma.name,
    url: `${pfadZu(firma)}/`,
    ...(firma.farbe ? { farbe: firma.farbe } : {}),
    ...(firma.role ? {} : { gestoert: true as const }),
  }));
}

/** Öffentlich: Betriebsart, ob Haben schon eingerichtet ist und ob jemand angemeldet ist. */
export const getAuthState = createServerFn({ method: "GET" }).handler(async () => {
  const headers = getRequestHeaders();
  const [user, init] = await Promise.all([sessionUser(headers), initialized()]);
  const inhaber = user?.role === "inhaber";
  // Mit einzelnen Rechten gilt die Navigation der Firma, gekürzt auf die Seiten des Zugangs
  const mitNavigation = inhaber || Object.keys(user?.rechte ?? {}).length > 0;
  const [company, eigeneSeiten, hatMitarbeiter, einrichtung, mitKanzlei, unterlagen] = user
    ? await Promise.all([
        loadCompany(),
        inhaber ? customPagesForNavigation() : Promise.resolve([]),
        mitNavigation ? hasEmployees() : Promise.resolve(false),
        mitNavigation ? loadEinrichtung() : Promise.resolve(null),
        hatKanzleiZugang(),
        hatEigeneUnterlagen(user.id, today()),
      ])
    : [null, [], false, null, false, false];
  const logo = company?.navLogo ? await logoInfo() : null;
  // Die App ist mit einer Firma verbunden; eine andere hat dort ihre eigene Verbindung
  const hier = user && company && !user.inApp ? await weitereFirmen(user.id, company) : [];
  return {
    oidc: oidcPublicConfig(),
    // Öffentlich, auch vor der Anmeldung: nur die vier Angaben des Betreibers (#949), `null` ohne HABEN_BETREIBER_*
    betreiber: betreiberAngaben(),
    initialized: init,
    nurLeseHinweis: user ? nurLeseHinweis() : null,
    user: user
      ? {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          rechte: user.rechte ?? {},
          unterlagen,
          schwach: user.schwach ?? false,
          nurPasskey: user.nurPasskey,
          mitPasskey: user.mitPasskey,
          appSperre: user.appSperre ?? false,
          ssoExpiresAt: user.ssoExpiresAt,
        }
      : null,
    // App-Sperre dieses Browsers (app-sperre.ts): Nach der Anmeldung geht es auf derselben Seite weiter
    gesperrt: !user && (await sitzungGesperrt(headers)),
    // Mehrere Firmen: angemeldet, aber in dieser ohne Zugang oder auf einer Seite ohne Firma; dann geht es zu „Alle Firmen“
    ohneFirma: !user && mehrereFirmen() && (await angemeldetePerson(headers)) !== null,
    // Frist abgelaufen (#2048): die App führt dann zur Anmeldung, die von selbst startet und auf dieselbe Seite zurückkehrt
    sitzungAbgelaufen: ssoSitzungAbgelaufen(headers, user !== null),
    // Für die Navigation: eine GmbH oder UG hat keine Pauschalen; erst nach der Anmeldung
    rechtsform: company?.rechtsform ?? null,
    bilanzAbJahr: company?.bilanzAbJahr ?? null,
    bilanzEinstieg: company?.bilanzEinstieg ?? null,
    // Monat, in dem das Wirtschaftsjahr beginnt (#2880): Jahr, Quartale und „kumuliert“ der Auswertungen
    wirtschaftsjahrBeginn: company?.wirtschaftsjahrBeginn ?? 1,
    // Zeitraum der Auswertungen ohne Angabe (openbuch/berichtstag.ts)
    berichtsTag: company ? await berichtsTag(company, today()) : today(),
    // Reiter der Auswertungen, die nur wenige Firmen haben (openbuch/auswertungen/Reiter.tsx)
    sphaeren: company ? sphaerenAktiv(company) : false,
    betriebe: company ? betriebeAktiv(company) : false,
    // Gründungstag (#2881): Name und Stichtag des ersten, oft kürzeren Wirtschaftsjahres auf den Seiten
    gruendung: company?.foundedOn ?? null,
    // Nummern der Konten vor den Kategorien (#1438)
    kontenrahmen: company?.kontenrahmen ?? null,
    // Mehrere Firmen (#504): in welcher Instanz man gerade arbeitet, für alle Rollen dieser Instanz
    firma: company ? firmaInNavigation(company.name) : null,
    // Bleibt auch mit neuem Namen dieselbe: Scans auf dem Gerät gehören der Firma, in der sie entstanden (openbuch/scanner)
    firmaNr: user ? aktuelleFirma().nr : 0,
    // Zeichen der Firma (#504), getrennt von der Beleggestaltung; das Logo nur auf ausdrückliche Wahl
    zeichen: company ? navMark({ color: company.navColor, logo: company.navLogo }, logo?.sha256 ?? null) : null,
    // Je Position zuerst die Links der Instanz in Dateireihenfolge, eigene Seiten nur für den Inhaber (#3242).
    eigeneSeiten: user ? [...betreiberVerzeichnis().links, ...eigeneSeiten] : [],
    // Menüpunkt SV-Meldeportal erst mit dem ersten Mitarbeiter; die Steuerberatung hat ihre eigene Navigation
    hatMitarbeiter,
    // Knöpfe „In den Austausch legen“ an den Exporten
    mitKanzlei,
    // Bereiche ohne Menüpunkt und Erinnerung an die Fragen zur Einrichtung (#266); die Steuerberatung hat ihre eigene Navigation
    ...einrichtungFuerNavigation(mitNavigation ? company : null, einrichtung, inhaber),
    // Firma wechseln (#504): die Instanzen der anderen Firmen, nur für den Inhaber; die übrigen Einträge aus HABEN_FIRMEN
    // verlassen den Server nicht (#3918)
    firmen: user ? [...hier, ...andereFirmen(env().HABEN_FIRMEN, env().BETTER_AUTH_URL, user.role, user.ssoCompanies)] : [],
    // Mit Firmenportal (#504, Stufe 2) führt „Zum Firmenportal“ dorthin, ebenfalls nur für den Inhaber
    firmenportal: hier.length > 0 ? ALLE_FIRMEN : inhaber ? (env().HABEN_FIRMENPORTAL_URL ?? null) : null,
    // Mit mehreren Firmen, für den Hinweis an Inhaber (openbuch/firmen/SystemversandHinweis.tsx)
    ohneSystemversand: inhaber && hier.length > 0 && !systemversand(),
    // Heutiger Tag in Deutschland, für Vorgaben und Grenzen von Datumsfeldern (`lib/heute.ts`); vom Server, damit Server und Browser denselben Tag rendern
    heute: today(),
  };
});
