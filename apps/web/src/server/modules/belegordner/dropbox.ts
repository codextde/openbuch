import { z } from "zod";
import { alleSeiten, type CloudHttp, type CloudOrdner, einmal, nachName } from "./cloud-http.ts";
import { nochFrisch, OrdnerError, type Quelle, serverzeit, uebersprungen } from "./quelle.ts";

/*
 * Ordner in Dropbox über die API v2 (files/list_folder, files/download, files/create_folder_v2, files/move_v2). Die App des Betreibers sieht nur ihren eigenen
 * Ordner unter „Apps“; Pfade beginnen dort. Der Pfad ist die Kennung einer Datei, Groß- und Kleinschreibung zählt in Dropbox nicht.
 */

const eintragSchema = z.object({
  ".tag": z.string(),
  name: z.string(),
  path_lower: z.string().default(""),
  size: z.number().default(0),
  content_hash: z.string().default(""),
  server_modified: z.string().default(""),
  is_downloadable: z.boolean().default(true),
});
const seiteSchema = z.object({ entries: z.array(eintragSchema), cursor: z.string(), has_more: z.boolean() });

/** Kopfzeilen sind ASCII: Umlaute im JSON als \uXXXX */
const alsKopf = (wert: object) => JSON.stringify(wert).replace(/[\u007f-\uffff]/g, (z) => `\\u${z.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Laden geht über einen eigenen Rechner */
export const inhaltsadresse = (basis: string) => basis.replace("https://api.", "https://content.");

export function dropbox(http: CloudHttp) {
  const kinder = (pfad: string) =>
    alleSeiten<z.output<typeof eintragSchema> & { jetzt: number }>(async (weiter) => {
      const [url, json] = weiter ? ["list_folder/continue", { cursor: weiter }] : ["list_folder", { path: pfad, limit: 1000 }];
      const { daten, response } = await http.lesen(seiteSchema, `${http.basis}/files/${url}`, { method: "POST", json });
      const jetzt = serverzeit(response);
      return { eintraege: daten.entries.map((e) => ({ ...e, jetzt })), weiter: daten.has_more ? daten.cursor : null };
    });

  const kennzeichenVon = (e: z.output<typeof eintragSchema>) => e.content_hash || `${e.size}-${e.server_modified}`;

  async function zielordner(pfad: string, ziel: string): Promise<string> {
    const response = await http.anfrage(`${http.basis}/files/create_folder_v2`, { method: "POST", json: { path: `${pfad}/${ziel}` }, erlaubt: [409] });
    // 409 path/conflict/folder: Es gibt ihn schon
    if (response.status === 409 && !(await response.text()).includes("conflict/folder"))
      throw new OrdnerError(`Der Ordner „${ziel}“ lässt sich in Dropbox nicht anlegen.`);
    return `${pfad}/${ziel}`;
  }

  return {
    ordner: async (eltern: string | null): Promise<CloudOrdner[]> =>
      nachName((await kinder(eltern ?? "")).filter((e) => e[".tag"] === "folder")).map((e) => ({ id: e.path_lower, name: e.name })),
    quelle: ({ adresse, ziel }: { adresse: string; ziel: string }, unterordner = einmal(() => zielordner(adresse, ziel))): Quelle => ({
      async liste() {
        const dateien = (await kinder(adresse)).filter((e) => e[".tag"] === "file" && e.is_downloadable && !uebersprungen(e.name));
        return nachName(dateien).map((e) => ({
          ...{ id: e.path_lower, name: e.name, groesse: e.size },
          ...{ kennzeichen: kennzeichenVon(e), frisch: nochFrisch(e.jetzt, e.server_modified) },
        }));
      },
      lesen: (_name, id) =>
        http.datei(`${inhaltsadresse(http.basis)}/files/download`, { method: "POST", headers: { "Dropbox-API-Arg": alsKopf({ path: id }) } }),
      async ablegen({ name, id, kennzeichen }) {
        // autorename: Ist der Name dort vergeben, hängt Dropbox „ (1)“ an
        const json = { from_path: id, to_path: `${await unterordner()}/${name}`, autorename: true };
        // Eine Bedingung beim Verschieben kennt Dropbox nicht: gleich davor noch einmal nachsehen
        const { daten } = await http.lesen(eintragSchema, `${http.basis}/files/get_metadata`, { method: "POST", json: { path: id } });
        if (kennzeichenVon(daten) !== kennzeichen) return false;
        const response = await http.anfrage(`${http.basis}/files/move_v2`, { method: "POST", json });
        await response.body?.cancel();
        return true;
      },
    }),
  };
}
