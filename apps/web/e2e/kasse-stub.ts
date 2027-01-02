import { fangeKartenAb, testKarten } from "../src/server/modules/ladenkasse/test/karte.ts";
import { fangeFiskalyAb, testFiskaly } from "../src/server/modules/ladenkasse/test/fiskaly.ts";

/**
 * Nur der E2E-Server für ladenkasse.spec.ts lädt diesen Nachbau: eine Test-TSE bei fiskaly, die wirklich signiert, und ein
 * SumUp-Gerät, an dem der Kunde jede Karte gleich bezahlt. Anfragen an die echten Anbieter sind ausgeschlossen. Der Nachbau ist
 * immer eine Testkasse: Seinen Zertifikaten fehlt der Aussteller einer zertifizierten TSE, echt nähme OpenBuch ihn nicht.
 */
fangeFiskalyAb(testFiskaly({ umgebung: "TEST", exportSofort: true }));
const karten = testKarten("test");
karten.kunde = "zahlt";
fangeKartenAb(karten);
