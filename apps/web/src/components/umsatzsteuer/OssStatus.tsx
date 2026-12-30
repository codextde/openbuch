import type { OssQuartalStand } from "../../server/modules/oss/index.ts";
import { daysUntil, formatDate } from "../../lib/format.ts";
import { Status } from "../Status.tsx";

/** Stand einer Meldung: läuft noch, offen, überfällig oder abgegeben */
export function OssStatus({ stand, laeuft, heute }: { stand: Pick<OssQuartalStand, "meldung" | "frist">; laeuft: boolean; heute: string }) {
  if (stand.meldung) return <Status tone="ok">Abgegeben am {formatDate(stand.meldung.abgegebenAm)}</Status>;
  if (laeuft) return <Status>Läuft noch</Status>;
  if (heute > stand.frist)
    return (
      <Status tone="danger" emphasis="urgent">
        Überfällig
      </Status>
    );
  return (
    <Status tone="warn" emphasis={daysUntil(stand.frist, new Date(heute)) <= 7 ? "urgent" : "notice"}>
      Abzugeben
    </Status>
  );
}
