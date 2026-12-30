import { gekuerzterDateiname } from "@haben/core";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { DATEI_MAX, DATEIENDUNGEN, NOTIZ_MAX, ORDNER_MAX, type Seite, andereSeite } from "../../../openbuch/austausch/begriffe.ts";
import { removeFiles } from "../../datei-entfernen.ts";
import { gepruefteDateiAblegen, type HochgeladeneDatei } from "../../datei-pruefen.ts";
import { withActor } from "../../db/actor.ts";
import { lockFileUse } from "../../db/file-in-use.ts";
import { db } from "../../db/index.ts";
import { openbuchAustauschDateien as d } from "../../db/openbuch/austausch.ts";
import { UserError } from "../../errors.ts";
import { loadFile, sha256Of, sniff } from "../../storage.ts";
import { meldeNeues } from "./benachrichtigung.ts";
import type { Person } from "./rueckfragen.ts";

/*
 * Dateien zwischen Firma und Steuerberatung, die kein Beleg sind: Lohnabrechnungen, Verträge, Bescheide, Exporte. Beide
 * Seiten sehen alles. Neu ist eine Datei, bis die andere Seite sie öffnet. Löschen kann die Firma jede, die Kanzlei ihre eigenen.
 */

export class AustauschDateiFehler extends UserError {}

export const dateiAngabenSchema = z.object({
  ordner: z.string().trim().max(ORDNER_MAX, `Der Ordner hat höchstens ${ORDNER_MAX} Zeichen.`),
  notiz: z.string().trim().max(NOTIZ_MAX, `Die Notiz hat höchstens ${NOTIZ_MAX} Zeichen.`),
});
export type DateiAngaben = z.output<typeof dateiAngabenSchema>;

const name = (filename: string) => gekuerzterDateiname(filename.split(/[\\/]/).pop() ?? "", 200, "ende");

/** Anfänge ausführbarer Dateien (Windows, Linux, macOS), auch unter einem harmlosen Namen */
const PROGRAMME = ["4d5a", "7f454c46", "cffaedfe", "cefaedfe", "cafebabe"];

/** Was gegen die Datei spricht, oder null */
export function dateiEinwand({ filename, size }: { filename: string; size: number }, bytes?: Uint8Array): string | null {
  if (size === 0) return `${filename}: Die Datei ist leer.`;
  if (size > DATEI_MAX) return `${filename}: größer als 100 MB.`;
  const endung = /\.([^.]+)$/.exec(name(filename))?.[1]?.toLowerCase();
  const anfang = bytes ? Buffer.from(bytes.subarray(0, 4)).toString("hex") : "";
  if (!endung || !DATEIENDUNGEN.includes(endung) || PROGRAMME.some((programm) => anfang.startsWith(programm)))
    return `${filename}: Diese Art von Datei geht nicht. Erlaubt sind Dokumente, Tabellen, Bilder, E-Mails und ZIP.`;
  return null;
}

export interface AustauschDatei {
  id: string;
  seite: Seite;
  filename: string;
  size: number;
  ordner: string;
  notiz: string;
  name: string;
  hochgeladenAt: Date;
  geoeffnetAt: Date | null;
}

/** Alle Dateien, die neuesten zuerst */
export const ladeDateien = (): Promise<AustauschDatei[]> =>
  db
    .select({
      id: d.id,
      seite: d.seite,
      filename: d.filename,
      size: d.size,
      ordner: d.ordner,
      notiz: d.notiz,
      name: d.name,
      hochgeladenAt: d.hochgeladenAt,
      geoeffnetAt: d.geoeffnetAt,
    })
    .from(d)
    .orderBy(desc(d.hochgeladenAt), desc(d.id));

/** Wie viele Dateien der anderen Seite noch niemand geöffnet hat */
export async function neueDateien(seite: Seite): Promise<number> {
  const [zeile] = await db
    .select({ anzahl: count() })
    .from(d)
    .where(and(eq(d.seite, andereSeite(seite)), isNull(d.geoeffnetAt)));
  return zeile?.anzahl ?? 0;
}

/** Legt eine Datei ab. Dieselbe Datei derselben Seite im selben Ordner kommt nicht doppelt hinein */
export async function legeDateiAb(person: Person, datei: HochgeladeneDatei, eingabe: DateiAngaben): Promise<{ id: string; schonDa: boolean }> {
  const { ordner, notiz } = dateiAngabenSchema.parse(eingabe);
  const einwand = dateiEinwand({ filename: datei.filename, size: datei.bytes.byteLength }, datei.bytes);
  if (einwand) throw new AustauschDateiFehler(einwand);
  const filename = name(datei.filename);
  const sha256 = sha256Of(datei.bytes);
  const ergebnis = await withActor(person.id, async (tx) => {
    await lockFileUse(tx, sha256);
    const [gleiche] = await tx
      .select({ id: d.id })
      .from(d)
      .where(and(eq(d.sha256, sha256), eq(d.seite, person.seite), eq(d.filename, filename), eq(d.ordner, ordner)));
    if (gleiche) return { id: gleiche.id, schonDa: true };
    const { size } = await gepruefteDateiAblegen(tx, datei, { sha256, filename, mimeType: "" });
    const [neu] = await tx
      .insert(d)
      .values({ seite: person.seite, sha256, filename, size, ordner, notiz, von: person.id, name: person.name })
      .returning({ id: d.id });
    return { id: neu!.id, schonDa: false };
  });
  if (!ergebnis.schonDa) meldeNeues(andereSeite(person.seite));
  return ergebnis;
}

/** Datei zum Öffnen. Holt die andere Seite sie zum ersten Mal, steht das danach an der Datei */
export async function oeffneDatei(person: Person, id: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const [datei] = await db.select({ sha256: d.sha256, filename: d.filename, seite: d.seite, geoeffnetAt: d.geoeffnetAt }).from(d).where(eq(d.id, id));
  if (!datei) return null;
  const bytes = await loadFile(datei.sha256);
  if (datei.seite !== person.seite && !datei.geoeffnetAt)
    await withActor(person.id, (tx) =>
      tx
        .update(d)
        .set({ geoeffnetAt: sql`now()` })
        .where(and(eq(d.id, id), isNull(d.geoeffnetAt))),
    );
  return { bytes, filename: datei.filename, mimeType: sniff(bytes)?.mimeType ?? "application/octet-stream" };
}

export const darfDateiAendern = (person: Pick<Person, "seite">, datei: { seite: Seite }): boolean => person.seite === "firma" || datei.seite === "kanzlei";

const FEHLT = "Diese Datei gibt es nicht mehr.";

export async function aendereDatei(person: Person, id: string, eingabe: DateiAngaben): Promise<void> {
  const werte = dateiAngabenSchema.parse(eingabe);
  await withActor(person.id, async (tx) => {
    const [datei] = await tx.select().from(d).where(eq(d.id, id)).for("update");
    if (!datei) throw new AustauschDateiFehler(FEHLT);
    if (!darfDateiAendern(person, datei)) throw new AustauschDateiFehler("Diese Datei hat dein Mandant abgelegt.");
    if (datei.ordner !== werte.ordner || datei.notiz !== werte.notiz) await tx.update(d).set(werte).where(eq(d.id, id));
  });
}

/** Löscht die Datei; was darin stand, geht mit, solange sie sonst niemand nutzt. Zweimal löschen schadet nicht */
export async function loescheDatei(person: Person, id: string): Promise<void> {
  const geloescht = await withActor(person.id, async (tx) => {
    const [datei] = await tx.select({ seite: d.seite, sha256: d.sha256 }).from(d).where(eq(d.id, id)).for("update");
    if (!datei) return null;
    if (!darfDateiAendern(person, datei)) throw new AustauschDateiFehler("Diese Datei hat dein Mandant abgelegt. Löschen kann er sie selbst.");
    await tx.delete(d).where(eq(d.id, id));
    return datei.sha256;
  });
  if (geloescht) await removeFiles([geloescht]);
}

/** Entfernt die Zeile, nachdem die Datei als Beleg abgelegt ist; das darf jeder, der Belege anlegen darf */
export async function nimmDateiHeraus(person: Pick<Person, "id">, id: string): Promise<void> {
  const [datei] = await withActor(person.id, (tx) => tx.delete(d).where(eq(d.id, id)).returning({ sha256: d.sha256 }));
  if (datei) await removeFiles([datei.sha256]);
}
