import { and, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ausgehend, imEigenenNetz } from "../../ausgehend.ts";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { belegordner, belegordnerDateien, ORDNER_ARTEN } from "../../db/openbuch/belegordner.ts";
import { basisOrdner, lokaleQuelle, lokalPruefen, unterordner } from "./lokal.ts";
import { OrdnerError, type Quelle, zielProblem } from "./quelle.ts";
import { type DavAbruf, webdavQuelle } from "./webdav.ts";

/* Belegordner anlegen, ändern, entfernen und anzeigen. Das Passwort liegt verschlüsselt in ciphertext und geht nie an den Browser zurück. */

export type Belegordner = typeof belegordner.$inferSelect;

export const ordnerSchema = z.object({
  /** fehlt: neuer Ordner */
  id: z.uuid().optional(),
  art: z.enum(ORDNER_ARTEN),
  name: z.string().trim().min(1, "Name fehlt").max(100),
  adresse: z.string().trim().max(1000),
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

export function quelleVon(ordner: Pick<Belegordner, "art" | "adresse" | "benutzer" | "ciphertext" | "ziel">, passwort?: string): Quelle {
  if (ordner.art === "ordner") return lokaleQuelle(ordner);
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

export async function ordnerSpeichern(actor: string, input: OrdnerEingabe): Promise<{ id: string }> {
  const data = ordnerSchema.parse(input);
  const problem = zielProblem(data.ziel);
  if (problem) throw new OrdnerError(problem, { felder: ["ziel"] });
  const bisher = data.id ? await vorhandener(data.id) : null;
  if (bisher && bisher.art !== data.art) throw new OrdnerError("Die Art eines Belegordners lässt sich nicht ändern.");
  const lokal = data.art === "ordner";
  const adresse = lokal ? data.adresse.split("/").filter(Boolean).join("/") : await davAdresse(data.adresse);
  const passwort = lokal ? null : passwortFuer(data, adresse, bisher);
  const werte = {
    ...{ art: data.art, name: data.name, adresse, ziel: data.ziel, aktiv: data.aktiv },
    benutzer: lokal ? "" : data.benutzer,
    ciphertext: passwort === null ? null : encrypt(new TextEncoder().encode(passwort)),
    letzterFehler: "",
  };
  const [doppelt] = await db
    .select({ name: belegordner.name })
    .from(belegordner)
    .where(and(eq(belegordner.art, data.art), eq(belegordner.adresse, adresse), data.id ? ne(belegordner.id, data.id) : undefined));
  if (doppelt) throw new OrdnerError(`Diesen Ordner überwacht schon „${doppelt.name}“.`, { felder: ["adresse"] });
  if (lokal) await lokalPruefen(adresse);
  else await quelleVon(werte, passwort!).liste();
  return withActor(actor, async (tx) => {
    const zeilen = bisher
      ? await tx.update(belegordner).set(werte).where(eq(belegordner.id, bisher.id)).returning()
      : await tx.insert(belegordner).values(werte).returning();
    return { id: zeilen[0]!.id };
  });
}

/** Die Belege bleiben; nur OpenBuch sieht nicht mehr nach */
export const ordnerEntfernen = (actor: string, id: string): Promise<unknown> => withActor(actor, (tx) => tx.delete(belegordner).where(eq(belegordner.id, id)));

const LETZTE = 20;

export async function ordnerUebersicht() {
  const [d, doc] = [belegordnerDateien, schema.documents];
  const [ordner, dateien, auswahl] = await Promise.all([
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
  ]);
  return {
    /** null: Der Betreiber hat keinen Ordner freigegeben */
    lokal: auswahl,
    ordner: ordner.map(({ ciphertext, laeuftSeit, ...rest }) => ({
      ...rest,
      mitPasswort: ciphertext !== null,
      laeuft: laeuftSeit !== null,
      dateien: dateien.filter((x) => x.ordnerId === rest.id).slice(0, LETZTE),
    })),
  };
}

/** Ordner, die ein Lauf ansehen soll */
export const faelligeOrdner = (minuten: Record<Belegordner["art"], number>): Promise<{ id: string; name: string }[]> =>
  db
    .select({ id: belegordner.id, name: belegordner.name })
    .from(belegordner)
    .where(
      and(
        eq(belegordner.aktiv, true),
        sql`(${belegordner.letzterLauf} is null or ${belegordner.letzterLauf} < now() - make_interval(mins => case ${belegordner.art} when 'webdav' then ${minuten.webdav}::int else ${minuten.ordner}::int end))`,
      ),
    );

export const ordnerLaden = vorhandener;
