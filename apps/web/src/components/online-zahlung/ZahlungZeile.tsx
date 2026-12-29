import { formatEuro } from "@haben/core";
import type { ReactNode } from "react";
import { formatDateTime } from "../../lib/format.ts";
import { ANBIETER_NAME, zahlungLook } from "../../lib/online-zahlung.ts";
import { zahlungsartNamen } from "../../lib/zahlungsarten.ts";
import type { RechnungOnlineZahlung } from "../../server/modules/online-zahlung/index.ts";
import { Status } from "../Status.tsx";

type Zahlung = NonNullable<RechnungOnlineZahlung>["zahlungen"][number];

/** Eine Online-Zahlung mit Betrag, Weg und Stand */
export function ZahlungZeile({ zahlung: z, children }: { zahlung: Zahlung; children?: ReactNode }) {
  const { text, ...look } = zahlungLook(z);
  const weg = [ANBIETER_NAME[z.provider], ...zahlungsartNamen(z.provider === "paypal" ? [] : [z.methode])].join(", ");
  const teil = z.wartet && z.erstattet > 0 ? `${formatEuro(z.erstattet)} sind erstattet.` : "";
  const meldung = z.status === "fehlgeschlagen" ? z.grund : [teil, z.fehler].filter(Boolean).join(" ");
  return (
    <div className="history-row">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {children}
        {formatEuro(z.betrag)}
        {z.skonto > 0 && ` nach ${formatEuro(z.skonto)} Skonto`}
        <span className="small muted" style={{ display: "block" }}>
          {formatDateTime(z.bezahltAm ?? z.begonnen)} · {weg}
        </span>
        {meldung && (
          <span className="small" style={{ display: "block" }}>
            {meldung}
          </span>
        )}
      </div>
      <Status {...look}>{text}</Status>
    </div>
  );
}
