import { seitenSchlange } from "../../seiten-schlange.ts";

/** Ein Beleg, der auf diesem Weg nicht geht; ein zweiter Versuch hilft nicht */
export class GehtNichtError extends Error {}

const umwandeln = seitenSchlange(Number.POSITIVE_INFINITY, 60_000, (meldung, voruebergehend) =>
  voruebergehend ? new Error(meldung) : new GehtNichtError(meldung),
);

export const BILDER = ["jpg", "png", "webp", "heic"];

export const bildAlsPdf = (bytes: Uint8Array): Promise<Uint8Array> =>
  umwandeln({
    aktion: "zusammenstellen",
    quellen: [{ art: "bild", bytes: Buffer.from(bytes).toString("base64") }],
    seiten: [{ quelle: 0, seite: 1, drehung: 0 }],
  });
