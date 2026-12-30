import { formatEuro } from "@haben/core";
import { FormDialog } from "../../components/FormDialog.tsx";
import { groupedIban } from "../../lib/format.ts";
import type { Zahlungsgirocode } from "../../server/modules/zahlungen/index.ts";

/** QR-Code und seine Angaben zum Gegenlesen */
export function GirocodeAngaben({ code }: { code: Zahlungsgirocode }) {
  return (
    <div className="stack">
      <div className="girocode-bild">
        <img
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(code.svg)}`}
          width={200}
          height={200}
          alt={`GiroCode: ${formatEuro(code.betrag)} an ${code.name}`}
        />
      </div>
      <dl className="facts">
        <dt>Empfänger</dt>
        <dd>{code.name}</dd>
        <dt>IBAN</dt>
        <dd className="mono">{groupedIban(code.iban)}</dd>
        <dt>Betrag</dt>
        <dd className="amount">{formatEuro(code.betrag)}</dd>
        <dt>Verwendungszweck</dt>
        <dd style={{ overflowWrap: "anywhere" }}>{code.zweck || "–"}</dd>
      </dl>
    </div>
  );
}

export function GirocodeDialog({ code, onClose }: { code: Zahlungsgirocode; onClose: () => void }) {
  return (
    <FormDialog open title="Mit der Banking-App bezahlen" onClose={onClose}>
      <div className="form-dialog-message">
        {code.warnung && (
          <p className="banner banner-danger" role="alert" style={{ margin: 0 }}>
            {code.warnung}. Prüfe das, bevor du bezahlst.
          </p>
        )}
        <GirocodeAngaben code={code} />
        <p className="small muted" style={{ margin: 0 }}>
          Code scannen und in der App freigeben. OpenBuch erfährt davon erst über den Kontoauszug; erzeuge zu dieser Überweisung deshalb nicht zusätzlich eine
          Datei.
        </p>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
        </div>
      </div>
    </FormDialog>
  );
}
