import { z } from "zod";
import { alleSeiten, type CloudHttp, type CloudOrdner, einmal, nachName } from "./cloud-http.ts";
import { nochFrisch, OrdnerError, type Quelle, serverzeit, uebersprungen } from "./quelle.ts";

/*
 * Ordner in Google Drive über die Drive API v3 (files.list, files.get mit alt=media, files.update), auch in geteilten Ablagen. Namen sind
 * dort nicht eindeutig: Jede Datei hat ihre Kennung, und beim Verschieben wird nichts überschrieben.
 */

const ORDNER = "application/vnd.google-apps.folder";
const dateiSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  mimeType: z.string().default(""),
  size: z.coerce.number().default(0),
  md5Checksum: z.string().default(""),
  modifiedTime: z.string().default(""),
});
const seiteSchema = z.object({ files: z.array(dateiSchema), nextPageToken: z.string().optional() });
const ablagenSchema = z.object({ drives: z.array(z.object({ id: z.string().min(1), name: z.string() })), nextPageToken: z.string().optional() });

/** Zeichenkette in einer Suchanfrage */
const zitiert = (wert: string) => `'${wert.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const ALLE_ABLAGEN = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };

export function googledrive(http: CloudHttp) {
  const datei = (id: string, parameter: Record<string, string>) =>
    `${http.basis}/files/${encodeURIComponent(id)}?${new URLSearchParams({ supportsAllDrives: "true", ...parameter })}`;

  const suchen = (bedingung: string) =>
    alleSeiten<z.output<typeof dateiSchema> & { jetzt: number }>(async (weiter) => {
      const parameter = new URLSearchParams({
        ...{ q: `${bedingung} and trashed = false`, pageSize: "1000", fields: "nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime)" },
        ...ALLE_ABLAGEN,
        ...(weiter ? { pageToken: weiter } : {}),
      });
      const { daten, response } = await http.lesen(seiteSchema, `${http.basis}/files?${parameter}`);
      const jetzt = serverzeit(response);
      return { eintraege: daten.files.map((d) => ({ ...d, jetzt })), weiter: daten.nextPageToken ?? null };
    });

  const geteilteAblagen = () =>
    alleSeiten<CloudOrdner>(async (weiter) => {
      const parameter = new URLSearchParams({ pageSize: "100", ...(weiter ? { pageToken: weiter } : {}) });
      const { daten } = await http.lesen(ablagenSchema, `${http.basis}/drives?${parameter}`);
      return { eintraege: daten.drives.map(({ id, name }) => ({ id, name })), weiter: daten.nextPageToken ?? null };
    });

  async function zielordner(id: string, ziel: string): Promise<string> {
    const [da] = await suchen(`${zitiert(id)} in parents and mimeType = '${ORDNER}' and name = ${zitiert(ziel)}`);
    if (da) return da.id;
    const neu = { name: ziel, mimeType: ORDNER, parents: [id] };
    const { daten } = await http.lesen(z.object({ id: z.string().min(1) }), `${http.basis}/files?supportsAllDrives=true&fields=id`, {
      method: "POST",
      json: neu,
    });
    return daten.id;
  }

  const kennzeichenVon = ({ id, md5Checksum, modifiedTime }: Pick<z.output<typeof dateiSchema>, "id" | "md5Checksum" | "modifiedTime">) =>
    `${id}-${md5Checksum || modifiedTime}`.slice(0, 300);

  return {
    /** Ganz oben: „Meine Ablage“ und danach die geteilten Ablagen */
    async ordner(eltern: string | null): Promise<CloudOrdner[]> {
      const unter = nachName(await suchen(`${zitiert(eltern ?? "root")} in parents and mimeType = '${ORDNER}'`)).map(({ id, name }) => ({ id, name }));
      return eltern === null ? [...unter, ...nachName(await geteilteAblagen())] : unter;
    },
    quelle: ({ adresse, ziel }: { adresse: string; ziel: string }, unterordner = einmal(() => zielordner(adresse, ziel))): Quelle => ({
      async liste() {
        // In einem Ordner im Papierkorb fände die Suche still nichts mehr
        const { daten } = await http.lesen(z.object({ trashed: z.boolean().default(false) }), datei(adresse, { fields: "trashed" }));
        if (daten.trashed) throw new OrdnerError("Der Ordner liegt in Google Drive im Papierkorb. Stell ihn wieder her oder wähl einen anderen.");
        // Dokumente, Tabellen und Verknüpfungen von Google sind keine Dateien zum Laden
        const dateien = await suchen(`${zitiert(adresse)} in parents`);
        return nachName(dateien.filter((d) => !d.mimeType.startsWith("application/vnd.google-apps.") && !uebersprungen(d.name))).map((d) => ({
          ...{ id: d.id, name: d.name, groesse: d.size },
          ...{ kennzeichen: kennzeichenVon(d), frisch: nochFrisch(d.jetzt, d.modifiedTime) },
        }));
      },
      lesen: (_name, id) => http.datei(datei(id!, { alt: "media" })),
      async ablegen({ id, kennzeichen }) {
        const unter = await unterordner();
        // Eine Bedingung beim Verschieben kennt die Drive API nicht: gleich davor noch einmal nachsehen
        const { daten } = await http.lesen(dateiSchema, datei(id!, { fields: "id,name,md5Checksum,modifiedTime" }));
        if (kennzeichenVon(daten) !== kennzeichen) return false;
        const response = await http.anfrage(datei(id!, { addParents: unter, removeParents: adresse, fields: "id" }), { method: "PATCH", json: {} });
        await response.body?.cancel();
        return true;
      },
    }),
  };
}
