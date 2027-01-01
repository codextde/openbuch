import { amountError, barausgabeHinweis, barSumme, formatDecimal, formatEuro, isKapitalgesellschaft, ownerLabels, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { GbrPartnerSelect } from "../../../components/GbrPartnerSelect.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Select } from "../../../components/Select.tsx";
import { formatDate } from "../../../lib/format.ts";
import { siehtSeite } from "../../../lib/rollen.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { mitVoranmeldungFrage } from "../../../lib/voranmeldung-rueckfrage.ts";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { erfasseBelegzahlungFn, storniereBelegzahlungFn } from "../../../server/functions/beleg-zahlung.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/* Ein Beleg auf Rechnung, später bar oder privat bezahlt: erfassen, auch in Teilen, und stornieren */

type Zahlungsweg = NonNullable<Detail["zahlungsweg"]>;

const WEG = { kasse: "bar", privat: "privat", posten: "über", darlehen: "über" } as const;

/** Erfasste Zahlungen mit Storno, in der Karte „Zahlungen“ */
export function SpaetereZahlungen({ spaeter, rolle }: { spaeter: Zahlungsweg["spaeter"]; rolle: string }) {
  const bucht = useRecht("buchen");
  const stornieren = useServerFn(storniereBelegzahlungFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [auswahl, setAuswahl] = useState<Zahlungsweg["spaeter"][number] | null>(null);
  return (
    <>
      {spaeter.map((z) => (
        <div key={z.id} className="history-row">
          <span>
            {[WEG[z.weg], z.ueber].filter(Boolean).join(" ")} am {formatDate(z.date)}
            {z.cashNumber !== null && (
              <span className="small muted">
                {" "}
                · {siehtSeite(rolle, "/kasse") ? <Link to="/kasse">Kassenbuch Nr. {z.cashNumber}</Link> : `Kassenbuch Nr. ${z.cashNumber}`}
              </span>
            )}
            {bucht && (
              <>
                {" · "}
                <button type="button" className="link-button small" disabled={busy} onClick={() => setAuswahl(z)}>
                  Stornieren …
                </button>
              </>
            )}
          </span>
          <span className="small muted">{formatEuro(z.amount)}</span>
        </div>
      ))}
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={auswahl !== null}
        title="Zahlung stornieren?"
        confirmLabel="Zahlung stornieren"
        danger
        onConfirm={() => {
          const id = auswahl!.id;
          setAuswahl(null);
          void run(async () => {
            await stornieren({ data: id });
            await router.invalidate();
          });
        }}
        onClose={() => setAuswahl(null)}
      >
        <p>
          OpenBuch bucht {auswahl && formatEuro(auswahl.amount)} mit heutigem Datum zurück{auswahl?.weg === "kasse" && ", auch im Kassenbuch"}. Der Beleg ist
          danach wieder offen.
        </p>
      </ConfirmDialog>
    </>
  );
}

export function ZahlungErfassen({ data, erfassen }: { data: Detail; erfassen: NonNullable<Zahlungsweg["erfassen"]> }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOffen(true)}>
        Zahlung erfassen …
      </button>
      {offen && <ErfassenDialog data={data} erfassen={erfassen} onClose={() => setOffen(false)} />}
    </>
  );
}

function ErfassenDialog({ data, erfassen, onClose }: { data: Detail; erfassen: NonNullable<Zahlungsweg["erfassen"]>; onClose: () => void }) {
  const buchen = mitVoranmeldungFrage(useServerFn(erfasseBelegzahlungFn));
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [weg, setWeg] = useState<"kasse" | "privat">("kasse");
  const [date, setDate] = useState(data.today);
  const [betrag, setBetrag] = useState(formatDecimal(erfassen.offen));
  const [skonto, setSkonto] = useState(false);
  const [partnerNumber, setPartnerNumber] = useState<number>();
  const amount = parseEuro(betrag);
  const rest = amount === null ? 0 : erfassen.offen - amount;
  const { spaeter = [], anlage = false } = data.zahlungsweg ?? {};
  const bar = spaeter.filter((z) => z.weg === "kasse").map((z) => ({ datum: z.date, betrag: z.amount }));
  const grenze = weg === "kasse" ? barausgabeHinweis({ summe: barSumme(bar, date, amount ?? 0), datum: date, anlage }) : null;
  const partner = weg === "privat" ? erfassen.gbrPartners : null;
  const { form, error, check } = useSubmitCheck({
    date: date ? null : "Gib den Tag der Zahlung an.",
    betrag: amount === null || amount <= 0 ? amountError("den Betrag", erfassen.offen) : rest < 0 ? `Offen sind nur ${formatEuro(erfassen.offen)}.` : null,
    partner: partner && !partnerNumber ? "Wähle einen Gesellschafter." : null,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check() || amount === null) return;
    void run(async () => {
      await buchen({
        data: {
          documentId: data.document.id,
          weg,
          date,
          amount,
          skonto: skonto && rest > 0,
          offen: erfassen.offen,
          partnerNumber: partner ? partnerNumber : undefined,
        },
      });
      await router.invalidate();
    }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title="Zahlung erfassen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          Offen sind {formatEuro(erfassen.offen)}. Eine Zahlung über die Bank ordnest du im <Link to="/bank">Bankabgleich</Link> zu.
        </p>
        <Field label="Bezahlt">
          {(control) => (
            <Select
              {...control}
              value={weg}
              options={[
                { value: "kasse", label: "Bar aus der Kasse", description: "Bekommt eine Zeile im Kassenbuch." },
                {
                  value: "privat",
                  label: ownerLabels(data.rechtsform).documentPaid,
                  description: isKapitalgesellschaft(data.rechtsform) ? "Die Gesellschaft schuldet es dem Gesellschafter." : "Zählt als Privateinlage.",
                },
              ]}
              onChange={(neu) => setWeg(neu as typeof weg)}
            />
          )}
        </Field>
        {partner && <GbrPartnerSelect partners={partner} value={partnerNumber} onChange={setPartnerNumber} error={error("partner")} />}
        <div className="form-row">
          <Field label="Am" error={error("date")}>
            {(control) => <DatumFeld {...control} value={date} min={data.document.documentDate ?? undefined} max={data.today} onChange={setDate} />}
          </Field>
          <Field label="Betrag in Euro" error={error("betrag")}>
            {(control) => <input {...control} inputMode="decimal" className="amount" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
          </Field>
        </div>
        {grenze && (
          <p className="small" role="status" style={{ margin: 0, color: "var(--danger-ink)" }}>
            {grenze}
          </p>
        )}
        {rest > 0 && amount !== null && amount > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={skonto} onChange={(e) => setSkonto(e.target.checked)} />
            Rest von {formatEuro(rest)} als Skonto ausbuchen, sonst bleibt er offen
          </label>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Zahlung buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
