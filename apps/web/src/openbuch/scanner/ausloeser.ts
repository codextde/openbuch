import { type Ecken, flaeche, groessteBewegung } from "./geometrie.ts";

/** So lange muss das Blatt ruhig liegen, bis die Kamera von selbst auslöst */
const RUHE_MS = 900;
const ZITTERN = 0.03;
/** Ab dieser Bewegung liegt etwas anderes unter der Kamera */
const NEUES_BLATT = 0.12;

export type Stand = "sucht" | "naeher" | "ruhig" | "aufgenommen" | "ausloesen";

/**
 * Entscheidet je Bild der Kamera, ob sie auslöst: Blatt erkannt, groß genug, die Hand ruhig. Nach einer Aufnahme wartet sie,
 * bis das Blatt weg oder deutlich bewegt war, sonst stünde dieselbe Seite mehrmals im Beleg.
 */
export function ausloeser() {
  // let: was die Kamera zuletzt sah; jedes Bild ändert es
  let anker: { ecken: Ecken; seit: number } | null = null;
  // let: das aufgenommene Blatt, bis es weg oder bewegt ist
  let vorige: Ecken | null = null;
  // let: Bilder ohne Fund in Folge
  let ohneBlatt = 0;

  return {
    sieht(ecken: Ecken | null, jetzt: number): Stand {
      if (!ecken) {
        anker = null;
        // Einzelne Bilder ohne Fund sind Flackern, kein neues Blatt
        if (++ohneBlatt >= 3) vorige = null;
        return vorige ? "aufgenommen" : "sucht";
      }
      ohneBlatt = 0;
      if (vorige) {
        if (groessteBewegung(vorige, ecken) < NEUES_BLATT) return "aufgenommen";
        vorige = null;
      }
      if (flaeche(ecken) < 0.18) {
        anker = null;
        return "naeher";
      }
      if (!anker || groessteBewegung(anker.ecken, ecken) > ZITTERN) anker = { ecken, seit: jetzt };
      return jetzt - anker.seit >= RUHE_MS ? "ausloesen" : "ruhig";
    },
    aufgenommen(ecken: Ecken | null) {
      vorige = ecken;
      anker = null;
      ohneBlatt = 0;
    },
  };
}
