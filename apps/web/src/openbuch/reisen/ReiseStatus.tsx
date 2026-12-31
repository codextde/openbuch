import { type Cents, formatEuro } from "@haben/core";
import { Status } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import type { Reisestand } from "../../server/modules/reisen/index.ts";

export function ReiseStatus({ stand, offen }: { stand: Reisestand; offen: Cents | null }) {
  if (stand === "storniert") return <Status>Storniert</Status>;
  if (stand === "entwurf") return <Status>Entwurf</Status>;
  if (offen !== null)
    return (
      <Status tone="warn" emphasis="notice" detail={formatEuro(offen)}>
        Auszuzahlen
      </Status>
    );
  return <Status tone="ok">Gebucht</Status>;
}

export const reisezeit = (r: { beginn: string; ende: string }): string =>
  r.beginn === r.ende ? formatDate(r.beginn) : `${formatDate(r.beginn)} – ${formatDate(r.ende)}`;
