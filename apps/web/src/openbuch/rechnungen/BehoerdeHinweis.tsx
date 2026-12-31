import { NewTabLink } from "../../components/NewTabLink.tsx";
import { hilfeAdresse } from "../hilfe/ziele.ts";

/** Eingang des Bundes für E-Rechnungen (OZG-RE); die frühere ZRE ist seit September 2025 abgeschaltet */
const OZG_RE = "https://xrechnung-bdr.de/";

/** An einer Rechnung mit Leitweg-ID: Behörden nehmen sie über ihr Portal an, das OpenBuch nicht selbst bedient */
export function BehoerdeHinweis({ format, buyer }: { format: string; buyer: unknown }) {
  const { leitwegId } = (buyer ?? {}) as { leitwegId?: string };
  if (!leitwegId || !format.startsWith("xrechnung")) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Rechnung an eine Behörde: Den Bund erreichst du über die <NewTabLink href={OZG_RE}>OZG-RE</NewTabLink>. Lade die XRechnung dort hoch oder sende sie per
      E-Mail von der Adresse deines Kontos bei der OZG-RE. Länder und Gemeinden haben eigene Portale. Nach dem Hochladen markierst du die Rechnung als
      versendet. <NewTabLink href={hilfeAdresse("rechnungen-versenden#an-behörden")}>So geht es</NewTabLink>
    </p>
  );
}
