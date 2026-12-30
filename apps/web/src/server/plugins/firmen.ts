import { definePlugin } from "nitro";
import { firmenBereit } from "../firmen/verzeichnis.ts";
import { firmenFertigstellen } from "../modules/firmen/index.ts";

// Firmen, deren Datenbank der Start gerade angelegt hat, bekommen Stammdaten und ihren Zugang (modules/firmen/fertigstellen.ts)
export default definePlugin(() => {
  firmenBereit()
    .then(firmenFertigstellen)
    .catch((error: unknown) => console.error("Neue Firma", error));
});
