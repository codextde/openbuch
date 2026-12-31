import { eq } from "drizzle-orm";
import { posten, postenDateien } from "../../db/openbuch/posten.ts";
import { unterlagen } from "../unterlagen/index.ts";
import { PostenError } from "./fehler.ts";

/** Unterlagen am Posten: Mietvertrag, Darlehensvertrag, Übergabeprotokoll */
export const {
  list: postenDateienVon,
  load: postenDateiLaden,
  add: postenDateiAblegen,
  update: postenDateiAendern,
  remove: postenDateiLoeschen,
} = unterlagen({
  tabelle: postenDateien,
  spalte: "postenId",
  ort: "am Posten",
  fehler: (meldung) => new PostenError(meldung),
  async sperren(tx, postenId) {
    const [zeile] = await tx.select({ id: posten.id, art: posten.art }).from(posten).where(eq(posten.id, postenId)).for("no key update");
    // Zu Reisekosten gehören die Belege der Reise, keine eigenen Unterlagen
    if (!zeile || zeile.art === "reisekosten") throw new PostenError("Den Posten gibt es nicht.");
  },
});
