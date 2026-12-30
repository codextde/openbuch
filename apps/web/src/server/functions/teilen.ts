import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bezeichnungAus } from "../../openbuch/unterlagen/dateitypen.ts";
import { clientError, UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { uploadDocument } from "../modules/belege/index.ts";
import { addContactFile, listContactChoices } from "../modules/stammdaten/index.ts";
import { unterlagePruefen } from "../office-dateien.ts";
import { hatRecht, verlangeRecht } from "../rechte/konto.ts";
import { sniff } from "../storage.ts";
import { fertigerUpload, uploadsEntfernen } from "../teil-upload.ts";
import { today } from "../today.ts";

/* Geteilte Dateien der installierten App (routes/api/teilen.ts): was sie sein können, und wohin sie sollen */

const uploads = z.array(z.uuid()).max(20);

function kannUnterlageSein(datei: { bytes: Uint8Array; filename: string }): boolean {
  try {
    unterlagePruefen(datei, (meldung) => new UserError(meldung));
    return true;
  } catch (error) {
    if (error instanceof UserError) return false;
    throw error;
  }
}

/** Abgelaufene und schon abgelegte fehlen in der Liste */
async function leseGeteilte(userId: string, ids: readonly string[]) {
  const dateien = [];
  for (const id of ids) {
    const datei = await fertigerUpload(userId, id).catch((error: unknown) => {
      if (error instanceof UserError) return null;
      throw error;
    });
    if (datei) dateien.push({ id, filename: datei.name, bytes: new Uint8Array(await datei.arrayBuffer()) });
  }
  return dateien;
}

export const holeGeteilte = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(uploads)
  .handler(async ({ data, context }) => {
    const dateien = await leseGeteilte(context.user.id, data);
    const kontakte = hatRecht(context.user, "kontakte") ? await listContactChoices("kunde") : [];
    return {
      dateien: dateien.map((datei) => ({
        id: datei.id,
        name: datei.filename,
        size: datei.bytes.byteLength,
        beleg: sniff(datei.bytes) !== null,
        unterlage: kannUnterlageSein(datei),
      })),
      // Eine Unterlage gibt es zu jedem Kontakt; die Auswahl zeigte sonst nur Kunden
      kontakte: kontakte.map((kontakt) => ({ ...kontakt, isCustomer: true })),
      heute: today(),
    };
  });

const ziel = z.discriminatedUnion("art", [
  z.object({ art: z.literal("beleg") }),
  z.object({ art: z.literal("unterlage"), contactId: z.uuid("Kontakt fehlt."), date: z.iso.date("Datum fehlt oder gibt es nicht") }),
]);

/** Legt die Dateien nacheinander ab; was scheitert, bleibt liegen und steht mit dem Grund in `fehler` */
export const legeGeteilteAb = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ dateien: uploads, ziel }))
  .handler(async ({ data, context: { user } }) => {
    verlangeRecht(user, data.ziel.art === "beleg" ? "belege" : "kontakte");
    const belege: string[] = [];
    const fehler: string[] = [];
    const ablegen = async (datei: { bytes: Uint8Array; filename: string }) => {
      if (data.ziel.art === "beleg") {
        const { id } = await uploadDocument(user.id, datei, { background: (work) => void work.catch((error) => console.error("Belegauslesung", error)) });
        belege.push(id);
        return;
      }
      await addContactFile(user.id, data.ziel.contactId, { label: bezeichnungAus(datei.filename), date: data.ziel.date }, datei);
    };
    const dateien = await leseGeteilte(user.id, data.dateien);
    if (dateien.length === 0) throw clientError("Die geteilten Dateien sind nicht mehr da. Teile sie noch einmal.");
    for (const { id, ...datei } of dateien) {
      try {
        await ablegen(datei);
        await uploadsEntfernen([id]);
      } catch (error) {
        if (!(error instanceof UserError)) throw error;
        fehler.push(error.message);
      }
    }
    const pfad = data.ziel.art === "unterlage" ? `/kontakte/${data.ziel.contactId}` : belege.length === 1 ? `/belege/${belege[0]}` : "/belege";
    return { pfad, abgelegt: dateien.length - fehler.length, fehler };
  });
