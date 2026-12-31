import { z } from "zod";
import { alleSeiten, type CloudHttp, type CloudOrdner, einmal, nachName } from "./cloud-http.ts";
import { namensfolge, nochFrisch, OrdnerError, type Quelle, serverzeit, uebersprungen } from "./quelle.ts";

/*
 * Ordner in OneDrive über Microsoft Graph 1.0: auflisten (driveitem-list-children), laden (driveitem-get-content), verschieben
 * (driveitem-move). Nur das OneDrive des angemeldeten Kontos, keine Bibliotheken von SharePoint.
 */

const eintragSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  size: z.number().default(0),
  cTag: z.string().default(""),
  lastModifiedDateTime: z.string().default(""),
  folder: z.object({}).optional(),
  file: z.object({}).optional(),
});
const seiteSchema = z.object({ value: z.array(eintragSchema), "@odata.nextLink": z.string().optional() });
type Eintrag = z.output<typeof eintragSchema>;

const FELDER = "$select=id,name,size,cTag,lastModifiedDateTime,folder,file&$top=200";

export function onedrive(http: CloudHttp) {
  const ablage = `${http.basis}/me/drive`;
  const eintrag = (id: string) => `${ablage}/items/${encodeURIComponent(id)}`;

  /** Je Seite mit der Uhr des Servers */
  const kinder = (id: string | null) =>
    alleSeiten<Eintrag & { jetzt: number }>(async (weiter) => {
      const { daten, response } = await http.lesen(seiteSchema, weiter ?? `${id === null ? `${ablage}/root` : eintrag(id)}/children?${FELDER}`);
      const naechste = daten["@odata.nextLink"] ?? null;
      // Mit dem Token nur weiter zu Microsoft
      if (naechste !== null && !naechste.startsWith(`${http.basis}/`)) throw new OrdnerError("OneDrive nennt für die nächste Seite eine fremde Adresse.");
      const jetzt = serverzeit(response);
      return { eintraege: daten.value.map((e) => ({ ...e, jetzt })), weiter: naechste };
    });

  /** Unterordner für übernommene Dateien, angelegt, wenn es ihn nicht gibt */
  async function zielordner(id: string, ziel: string): Promise<string> {
    const suchen = async () => {
      const response = await http.anfrage(`${eintrag(id)}:/${encodeURIComponent(ziel)}?$select=id,name,folder`, { erlaubt: [404] });
      if (response.status === 404) return null;
      const da = eintragSchema.parse(await response.json());
      if (!da.folder) throw new OrdnerError(`„${ziel}“ ist in OneDrive kein Ordner.`);
      return da.id;
    };
    const da = await suchen();
    if (da) return da;
    const neu = { name: ziel, folder: {}, "@microsoft.graph.conflictBehavior": "fail" };
    const response = await http.anfrage(`${eintrag(id)}/children`, { method: "POST", json: neu, erlaubt: [409] });
    // 409: Ein anderer war schneller
    const angelegt = response.status === 409 ? await suchen() : eintragSchema.parse(await response.json()).id;
    if (!angelegt) throw new OrdnerError(`Der Ordner „${ziel}“ lässt sich in OneDrive nicht anlegen.`);
    return angelegt;
  }

  return {
    ordner: async (eltern: string | null): Promise<CloudOrdner[]> =>
      nachName((await kinder(eltern)).filter((e) => e.folder)).map(({ id, name }) => ({ id, name })),
    quelle: ({ adresse, ziel }: { adresse: string; ziel: string }, unterordner = einmal(() => zielordner(adresse, ziel))): Quelle => ({
      async liste() {
        const dateien = (await kinder(adresse)).filter((e) => e.file && !uebersprungen(e.name));
        return nachName(dateien).map((e) => ({
          ...{ id: e.id, name: e.name, groesse: e.size, ...(e.cTag ? { fassung: e.cTag } : {}) },
          ...{ kennzeichen: `${e.size}-${e.cTag || e.lastModifiedDateTime}`.slice(0, 300), frisch: nochFrisch(e.jetzt, e.lastModifiedDateTime) },
        }));
      },
      lesen: (_name, id) => http.datei(`${eintrag(id!)}/content`),
      async ablegen({ name, id, fassung }) {
        const unter = await unterordner();
        const headers: Record<string, string> = fassung ? { "if-match": fassung } : {};
        // let: zählt, bis ein Name frei ist; 409 heißt, es gibt ihn schon
        for (let nr = 1; nr <= 100; nr++) {
          const neu = { parentReference: { id: unter }, name: namensfolge(name, nr), "@microsoft.graph.conflictBehavior": "fail" };
          const response = await http.anfrage(eintrag(id!), { method: "PATCH", headers, json: neu, erlaubt: [409, 412] });
          const antwort = await response.text();
          if (response.status === 412) return false;
          if (response.status !== 409) return true;
          if (!antwort.includes("nameAlreadyExists"))
            throw new OrdnerError("OneDrive kann die Datei gerade nicht verschieben, vielleicht ist sie noch geöffnet.");
        }
        throw new OrdnerError(`In „${ziel}“ gibt es schon zu viele Dateien mit dem Namen „${name}“.`);
      },
    }),
  };
}
