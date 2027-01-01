import { fangeKartenAb, testKarten } from "../src/server/modules/ladenkasse/karte/test-karte.ts";
import { fangeFiskalyAb, testFiskaly } from "../src/server/modules/ladenkasse/tse/test-fiskaly.ts";

/**
 * Nur der E2E-Server für ladenkasse.spec.ts lädt diesen Nachbau: eine TSE bei fiskaly, die wirklich signiert, und ein SumUp-Gerät,
 * an dem der Kunde jede Karte gleich bezahlt. Anfragen an die echten Anbieter sind ausgeschlossen. E2E_KASSE_STUB=echt gibt
 * sich als echter Zugang aus, für Bilder der Doku.
 */
const echt = process.env.E2E_KASSE_STUB === "echt";
fangeFiskalyAb(testFiskaly({ umgebung: echt ? "LIVE" : "TEST", exportSofort: true }));
const karten = testKarten(echt ? "echt" : "test");
karten.kunde = "zahlt";
fangeKartenAb(karten);
