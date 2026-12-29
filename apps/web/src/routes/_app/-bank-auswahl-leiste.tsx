import { isKapitalgesellschaft } from "@haben/core";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { useGbrPartnerFeld } from "../../components/GbrPartnerSelect.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { privatSammelFn } from "../../server/functions/bank-abgleich.ts";
import { blendeEinFn } from "../../server/functions/bank-ausblenden.ts";
import { AusblendenDialog } from "./-bank-ausblenden.tsx";
import type { Data } from "./-bank-daten.ts";
import { mitMinus, sammelSumme, umsaetzeText } from "./-bank-sammel.ts";
import { type Auswahl, useSammelaktion } from "./-bank-sammel-aktion.ts";
import { SammelKategorieDialog } from "./-bank-sammel-kategorie.tsx";

const bankRoute = getRouteApi("/_app/bank");

/** Leiste im Kopf der Liste, sobald Umsätze markiert sind: Zahl, offene Summe und was mit allen auf einmal geht */
export function AuswahlLeiste({ b, data }: { b: Auswahl; data: Data }) {
  const [dialog, setDialog] = useState<"kategorie" | "privat" | "ausblenden" | null>(null);
  const gesellschaft = isKapitalgesellschaft(bankRoute.useRouteContext().rechtsform);
  const vorschlaege = b.auswahl.filter((u) => u.bestaetigung);
  const n = b.auswahl.length;
  const ausfuehren = useSammelaktion(b);
  const einblenden = useServerFn(blendeEinFn);
  const ids = b.auswahl.map((u) => u.id);
  const versteckt = b.auswahl.every((u) => u.ausgeblendet);
  const schliessen = () => setDialog(null);
  return (
    <div className="tx-confirm-bar">
      <span className="small tx-auswahl">
        {n} ausgewählt<span className="amount">{mitMinus(sammelSumme(b.auswahl))}</span>
      </span>
      {vorschlaege.length > 0 && (
        <button type="button" className="btn btn-primary btn-sm" disabled={b.busy} onClick={() => void b.confirm(vorschlaege.map((u) => u.id))}>
          {`${vorschlaege.length} bestätigen`}
        </button>
      )}
      <button type="button" className="btn btn-sm" disabled={b.busy} onClick={() => setDialog("kategorie")}>
        Kategorie …
      </button>
      <MoreActionsMenu
        label="Weitere Aktionen für die Auswahl"
        ghost
        schwebend
        items={[
          { key: "privat", label: gesellschaft ? "An Gesellschafter buchen …" : "Als privat buchen …", disabled: b.busy, onSelect: () => setDialog("privat") },
          versteckt
            ? {
                key: "einblenden",
                label: "Wieder einblenden",
                disabled: b.busy,
                onSelect: () => void ausfuehren(() => einblenden({ data: { transactionIds: ids } }), "eingeblendet"),
              }
            : { key: "ausblenden", label: "Ausblenden …", disabled: b.busy, onSelect: () => setDialog("ausblenden") },
          { key: "keine", label: "Auswahl aufheben", trenner: true, onSelect: () => b.setAlle(false) },
        ]}
      />
      {dialog === "kategorie" && <SammelKategorieDialog b={b} data={data} onClose={schliessen} />}
      {dialog === "ausblenden" && <AusblendenDialog ids={ids} onAusblenden={(aktion) => void ausfuehren(aktion, "ausgeblendet")} onClose={schliessen} />}
      {dialog === "privat" && <SammelPrivat b={b} data={data} gesellschaft={gesellschaft} onClose={schliessen} />}
    </div>
  );
}

/** Private Zahlungen gemeinsam buchen; auf einem privaten Konto wird nur gekennzeichnet */
function SammelPrivat({ b, data, gesellschaft, onClose }: { b: Auswahl; data: Data; gesellschaft: boolean; onClose: () => void }) {
  const privatFn = useServerFn(privatSammelFn);
  const ausfuehren = useSammelaktion(b);
  const privateKonten = new Set(data.accounts.filter((a) => a.purpose === "privat").map((a) => a.id));
  const kennzeichnen = b.auswahl.filter((u) => privateKonten.has(u.bankAccountId));
  const buchen = b.auswahl.filter((u) => !privateKonten.has(u.bankAccountId));
  const partner = useGbrPartnerFeld(buchen.length > 0 ? data.gbrPartners : null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!partner.check()) return;
    void ausfuehren(
      () => privatFn({ data: { transactionIds: b.auswahl.map((u) => u.id), partnerNumber: partner.partnerNumber } }),
      buchen.length > 0 ? "gebucht" : "gekennzeichnet",
    );
    onClose();
  }
  return (
    <FormDialog open title={gesellschaft ? "An Gesellschafter buchen" : "Als privat buchen"} onClose={onClose}>
      <form ref={partner.form} onSubmit={onSubmit} noValidate>
        {buchen.length > 0 && (
          <p style={{ margin: 0 }}>
            {umsaetzeText(buchen.length)} über zusammen {mitMinus(sammelSumme(buchen))}{" "}
            {gesellschaft
              ? "auf das Verrechnungskonto des Gesellschafters: Das Geld schuldet er der Gesellschaft, oder sie ihm."
              : "als Privatentnahme oder Privateinlage. Das ändert deinen Gewinn nicht."}
          </p>
        )}
        {kennzeichnen.length > 0 && (
          <p style={{ margin: 0 }}>
            {umsaetzeText(kennzeichnen.length)} vom privaten Konto als „kein Betriebsvorgang“ kennzeichnen. Gebucht wird dafür nichts.
          </p>
        )}
        {partner.feld}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            {buchen.length > 0 ? `${umsaetzeText(b.auswahl.length)} buchen` : `${umsaetzeText(b.auswahl.length)} kennzeichnen`}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
