import { isKapitalgesellschaft, ownerLabels } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Select, type SelectOption } from "../../../components/Select.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { setzeAbbuchungFn } from "../../../server/functions/beleg-zahlung.ts";
import { ZahlungsangabenZeile } from "./-beleg-zahlungsangaben.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/** Bezahlung früherer Belege desselben Lieferanten, für den Hinweis unter „Bezahlung“ (#295) */
function paymentHintText(payment: "bank" | "privat" | "kasse", gesellschaft: boolean): string {
  if (payment === "bank") return "über das Geschäftskonto bezahlt";
  if (payment === "kasse") return "bar aus der Kasse bezahlt";
  return gesellschaft ? "vom Gesellschafter ausgelegt" : "privat bezahlt";
}

/**
 * Feld „Bezahlung“ in den Belegdaten (#1975): Geschäftskonto, privat oder Kasse als Auswahl, darunter der Hinweis aus
 * früheren Belegen und an einer Gutschrift über die Bank das Häkchen „Erstattet bereits Bezahltes“. Bei „Privat bezahlt
 * (Privateinlage)“ steht darunter „Bezahlt am“ (#3625), vorbelegt mit dem Belegdatum.
 */
export function Bezahlung({ f, data }: { f: DocumentFormState; data: Detail }) {
  const { payment, setPayment, erstattetBezahltes, setErstattetBezahltes, gross, touch } = f;
  const optionen: SelectOption[] = [
    { value: "bank", label: "Über das Geschäftskonto", description: "Die Zahlung ordnest du im Bankabgleich zu." },
    { value: "abbuchung", label: "Wird abgebucht", description: "Der Lieferant zieht ein. Der Beleg bleibt offen, steht aber nicht unter Überweisungen." },
    { value: "privat", label: ownerLabels(data.rechtsform).documentPaid },
    { value: "kasse", label: "Bar aus der Kasse", description: "Haben legt eine Zeile im Kassenbuch an." },
  ];
  const router = useRouter();
  const setzeAbbuchung = useServerFn(setzeAbbuchungFn);
  const { run, notice } = useAction();
  const bucht = useRecht("buchen");
  const abbuchung = data.zahlungsweg?.angaben.abbuchung ?? false;
  /** „Wird abgebucht“ ist Bank mit einer Angabe daneben (beleg-zahlungsangaben), die gleich gespeichert wird */
  function waehle(next: string) {
    const neu = next === "abbuchung" ? "bank" : (next as typeof payment);
    if (neu !== payment) touch(setPayment)(neu);
    if ((next === "abbuchung") === abbuchung || neu !== "bank") return;
    void run(async () => {
      await setzeAbbuchung({ data: { documentId: data.document.id, abbuchung: next === "abbuchung" } });
      await router.invalidate();
    });
  }
  return (
    <div className="beleg-bezahlung">
      <Field label="Bezahlung" hint={data.paymentHint ? <BezahlungHinweis f={f} data={data} /> : undefined}>
        {(control) => <Select {...control} value={payment === "bank" && abbuchung ? "abbuchung" : payment} options={optionen} onChange={waehle} />}
      </Field>
      <NoticeBanner notice={notice} />
      {payment === "bank" && data.zahlungsweg && data.document.status !== "gebucht" && (
        <ZahlungsangabenZeile documentId={data.document.id} weg={data.zahlungsweg} inhaber={bucht && !f.fieldsDisabled} />
      )}
      {/* Nur bei privat bezahlt (#3625): der Tag des Abflusses, vorbelegt mit dem Belegdatum und nicht davor */}
      {payment === "privat" && (
        <Field
          label="Bezahlt am"
          error={f.error("paidAt")}
          hint="Leer oder das Belegdatum: wie bisher. Ein späterer Tag bis heute bucht den Beleg am Belegdatum und die Zahlung an diesem Tag; die Vorsteuer zählt im Monat des Belegdatums, soweit die Leistung bis dahin ausgeführt ist."
        >
          {(control) => (
            <DatumFeld
              {...control}
              value={f.paidAt}
              min={f.documentDate || undefined}
              max={data.today}
              onChange={touch(f.setPaidAt)}
              disabled={f.fieldsDisabled}
            />
          )}
        </Field>
      )}
      {/* Nur an einer Gutschrift über die Bank: sie mindert ein schon bezahltes Entgelt, die Vorsteuer wartet auf den Ausgleich */}
      {gross !== null && gross < 0 && payment === "bank" && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={erstattetBezahltes}
              aria-describedby="erstattet-hinweis"
              onChange={(e) => touch(setErstattetBezahltes)(e.target.checked)}
            />
            Erstattet bereits Bezahltes (Guthaben aus einer Jahresabrechnung, Bonus)
          </label>
          <span id="erstattet-hinweis" className="field-hint">
            Dann mindert die Gutschrift die Vorsteuer erst, wenn das Geld zurückkommt oder verrechnet wird. Ohne Haken mindert sie die Vorsteuer im Belegmonat.
          </span>
          <details>
            <summary className="small">Details zum Konto</summary>
            <p className="small muted" style={{ margin: "8px 0 0" }}>
              Bis das Geld zurückkommt, steht die Vorsteuer auf dem Zwischenkonto „Vorsteuer in Folgeperiode abziehbar“ (SKR03 1548, SKR04 1434).
            </p>
          </details>
        </div>
      )}
    </div>
  );
}

/** Wie Belege des Lieferanten bisher bezahlt wurden (#295), mit „übernehmen“, solange etwas anderes gewählt ist */
function BezahlungHinweis({ f, data }: { f: DocumentFormState; data: Detail }) {
  const hint = data.paymentHint!;
  return (
    <>
      Bisher {hint.count === hint.total ? `${hint.count}×` : `${hint.count} von ${hint.total} Belegen`}{" "}
      {paymentHintText(hint.payment, isKapitalgesellschaft(data.rechtsform))}, zuletzt am {formatDate(hint.last)}
      {f.payment !== hint.payment && (
        <>
          {", "}
          <button type="button" className="link-button" onClick={() => f.touch(f.setPayment)(hint.payment)}>
            übernehmen
          </button>
        </>
      )}
    </>
  );
}
