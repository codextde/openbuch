import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ausgehend, imEigenenNetz } from "../../ausgehend.ts";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { belegordner, belegordnerDateien, CLOUD_ARTEN, type CloudArt, ORDNER_ARTEN } from "../../db/openbuch/belegordner.ts";
import { cloudStand } from "./cloud-anmeldung.ts";
import { cloud, kontoTrennen, type Trennung } from "./cloud-konto.ts";
import { basisOrdner, lokaleQuelle, lokalPruefen, unterordner } from "./lokal.ts";
import { OrdnerError, type Quelle, zielProblem } from "./quelle.ts";
import { type DavAbruf, webdavQuelle } from "./webdav.ts";

/*
 * Belegordner anlegen, ändern, entfernen und anzeigen. Das Passwort eines WebDAV-Servers liegt verschlüsselt in ciphertext und geht nie an
 * den Browser zurück; den Zugang zur Cloud hat das Konto (cloud-konto.ts).
 */

export type Belegordner = typeof belegordner.$inferSelect;

export const ordnerSchema = z.object({
  /** fehlt: neuer Ordner */
  id: z.uuid().optional(),
  art: z.enum(ORDNER_ARTEN),
  name: z.string().trim().min(1, "Name fehlt").max(100),
  adresse: z.string().trim().max(1000),
  /** Nur Cloud: der Weg zum Ordner, zum Anzeigen */
  pfad: z.string().trim().max(1000).default(""),
  benutzer: z.string().trim().max(200).default(""),
  /** leer: gespeichertes behalten */
  passwort: z.string().max(500).default(""),
  ziel: z.string().trim().min(1, "Name des Unterordners fehlt").max(100).default("Übernommen"),
  aktiv: z.boolean().default(true),
});
export type OrdnerEingabe = z.input<typeof ordnerSchema>;

// let: für Tests austauschbar, ein nachgebauter Server statt des Netzes
let abruf: DavAbruf = ausgehend;
export function setDavAbruf(neu: DavAbruf | null) {
  abruf = neu ?? ausgehend;
}

/** Adresse mit Schrägstrich am Ende, ohne Zugangsdaten und Parameter; http nur im eigenen Netz, weil das Passwort sonst offen durchs Internet ginge */
async function davAdresse(eingabe: string): Promise<string> {
  const am = { felder: ["adresse"] };
  const url = URL.canParse(eingabe) ? new URL(eingabe) : null;
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password)
    throw new OrdnerError("Trag die WebDAV-Adresse des Ordners ein, beginnend mit https:// und ohne Benutzername und Passwort.", am);
  if (url.protocol === "http:" && !(await imEigenenNetz(url.hostname.replace(/^\[|\]$/g, ""))))
    throw new OrdnerError("Ohne Verschlüsselung geht es nur im eigenen Netz. Nimm die Adresse mit https://.", am);
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}/`;
}

export const istCloud = (art: Belegordner["art"]): art is CloudArt => CLOUD_ARTEN.some((a) => a === art);

export function quelleVon(ordner: Pick<Belegordner, "art" | "adresse" | "benutzer" | "ciphertext" | "ziel">, passwort?: string): Quelle {
  if (ordner.art === "ordner") return lokaleQuelle(ordner);
  if (istCloud(ordner.art)) return cloud(ordner.art).quelle(ordner);
  const gespeichert = passwort ?? (ordner.ciphertext ? gespeicherterZugang(ordner.ciphertext) : "");
  if (gespeichert === null) throw new OrdnerError(ZUGANG_UNLESBAR);
  return webdavQuelle({ ...ordner, passwort: gespeichert }, abruf);
}

async function vorhandener(id: string): Promise<Belegordner> {
  const [ordner] = await db.select().from(belegordner).where(eq(belegordner.id, id));
  if (!ordner) throw new OrdnerError("Den Belegordner gibt es nicht mehr.");
  return ordner;
}

/** Das gespeicherte Passwort gilt nur für denselben Server und Benutzer */
function passwortFuer(data: z.output<typeof ordnerSchema>, adresse: string, bisher: Belegordner | null): string {
  if (data.passwort) return data.passwort;
  const selber = bisher?.ciphertext && bisher.benutzer === data.benutzer && new URL(bisher.adresse).origin === new URL(adresse).origin;
  if (!selber) throw new OrdnerError("Trag das Passwort ein.", { felder: ["passwort"] });
  const text = gespeicherterZugang(bisher.ciphertext!);
  if (text === null) throw new OrdnerError(ZUGANG_UNLESBAR, { felder: ["passwort"] });
  return text;
}

/** Wo der Ordner liegt, in der Form, in der er gespeichert wird; in der Cloud ist es die Kennung aus der Auswahl */
async function adresseVon({ art, adresse }: z.output<typeof ordnerSchema>): Promise<string> {
  if (art === "ordner") return adresse.split("/").filter(Boolean).join("/");
  if (art === "webdav") return davAdresse(adresse);
  // In Dropbox sieht die App nur ihren eigenen Ordner, und der darf es selbst sein
  if (!adresse && art !== "dropbox") throw new OrdnerError("Wähl einen Ordner aus.", { felder: ["adresse"] });
  return adresse;
}

export async function ordnerSpeichern(actor: string, input: OrdnerEingabe): Promise<{ id: string }> {
  const data = ordnerSchema.parse(input);
  const problem = zielProblem(data.ziel);
  if (problem) throw new OrdnerError(problem, { felder: ["ziel"] });
  const bisher = data.id ? await vorhandener(data.id) : null;
  if (bisher && bisher.art !== data.art) throw new OrdnerError("Die Art eines Belegordners lässt sich nicht ändern.");
  const webdav = data.art === "webdav";
  const adresse = await adresseVon(data);
  const passwort = webdav ? passwortFuer(data, adresse, bisher) : null;
  const werte = {
    ...{ art: data.art, name: data.name, adresse, ziel: data.ziel, aktiv: data.aktiv },
    ...{ benutzer: webdav ? data.benutzer : "", pfad: istCloud(data.art) ? data.pfad : "" },
    ciphertext: passwort === null ? null : encrypt(new TextEncoder().encode(passwort)),
    letzterFehler: "",
  };
  const [doppelt] = await db
    .select({ name: belegordner.name })
    .from(belegordner)
    .where(and(eq(belegordner.art, data.art), eq(belegordner.adresse, adresse), data.id ? ne(belegordner.id, data.id) : undefined));
  if (doppelt) throw new OrdnerError(`Diesen Ordner überwacht schon „${doppelt.name}“.`, { felder: ["adresse"] });
  if (data.art === "ordner") await lokalPruefen(adresse);
  else await quelleVon(werte, passwort ?? undefined).liste();
  return withActor(actor, async (tx) => {
    const zeilen = bisher
      ? await tx.update(belegordner).set(werte).where(eq(belegordner.id, bisher.id)).returning()
      : await tx.insert(belegordner).values(werte).returning();
    return { id: zeilen[0]!.id };
  });
}

/** Die Belege bleiben; nur OpenBuch sieht nicht mehr nach. Mit dem letzten Ordner eines Anbieters geht auch die Anmeldung dort */
export async function ordnerEntfernen(actor: string, id: string): Promise<Trennung | null> {
  const [weg] = await withActor(actor, (tx) => tx.delete(belegordner).where(eq(belegordner.id, id)).returning({ art: belegordner.art }));
  return weg && istCloud(weg.art) ? kontoTrennen(actor, weg.art) : null;
}

const LETZTE = 20;

export async function ordnerUebersicht() {
  const [d, doc] = [belegordnerDateien, schema.documents];
  const [ordner, dateien, auswahl, clouds] = await Promise.all([
    db.select().from(belegordner).orderBy(belegordner.angelegtAm),
    db
      .select({ id: d.id, ordnerId: d.ordnerId, name: d.name, ergebnis: d.ergebnis, grund: d.grund, documentId: d.documentId, am: d.am, beleg: doc.filename })
      .from(d)
      .leftJoin(doc, eq(doc.id, d.documentId))
      .orderBy(desc(d.am), desc(d.id))
      .limit(LETZTE * 5),
    basisOrdner()
      ? unterordner().then(
          (namen) => ({ namen, fehler: "" }),
          (error: Error) => ({ namen: [] as string[], fehler: error.message }),
        )
      : null,
    cloudStand(),
  ]);
  return {
    /** null: Der Betreiber hat keinen Ordner freigegeben */
    lokal: auswahl,
    clouds,
    ordner: ordner.map(({ ciphertext, laeuftSeit, ...rest }) => ({
      ...rest,
      mitPasswort: ciphertext !== null,
      laeuft: laeuftSeit !== null,
      dateien: dateien.filter((x) => x.ordnerId === rest.id).slice(0, LETZTE),
    })),
  };
}

/** Ordner, die ein Lauf ansehen soll */
export const faelligeOrdner = (minuten: { server: number; netz: number }): Promise<{ id: string; name: string }[]> =>
  db
    .select({ id: belegordner.id, name: belegordner.name })
    .from(belegordner)
    .where(
      and(
        eq(belegordner.aktiv, true),
        sql`(${belegordner.letzterLauf} is null or ${belegordner.letzterLauf} < now() - make_interval(mins => case ${belegordner.art} when 'ordner' then ${minuten.server}::int else ${minuten.netz}::int end))`,
      ),
    );

export const ordnerLaden = vorhandener;
