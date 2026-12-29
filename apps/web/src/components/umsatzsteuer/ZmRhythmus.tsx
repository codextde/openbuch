import { isZmJahr, istZmMonat, monthsOfPeriod, periodKey, periodLabel, quarterOfMonth, type VatPeriod, type ZmWechsel } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { speichereZmWechselFn } from "../../server/functions/zm.ts";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

const quartalDes = (period: VatPeriod): VatPeriod => (istZmMonat(period) ? { year: period.year, month: quarterOfMonth(period.month) } : period);
const monate = (quartal: VatPeriod) => monthsOfPeriod(quartal);
const folgequartal = ({ year, month }: VatPeriod): VatPeriod => (month === 44 ? { year: year + 1, month: 41 } : { year, month: month + 1 });

/** Wechsel speichern und dort weitermachen, wo derselbe Monat jetzt gemeldet wird */
function useZmWechsel(period: VatPeriod) {
  const speichern = useServerFn(speichereZmWechselFn);
  const navigate = useNavigate();
  const router = useRouter();
  const action = useAction();
  const wechseln = (wechsel: ZmWechsel) =>
    action.run(async () => {
      await speichern({ data: wechsel });
      const quartal = quartalDes(period);
      const betroffen = monate(quartal).some((m) => m.year * 12 + m.month >= wechsel.year * 12 + wechsel.month);
      const ziel = betroffen ? (wechsel.monatlich ? monate(quartal)[0]! : quartal) : period;
      await router.invalidate();
      if (periodKey(ziel) !== periodKey(period)) await navigate({ to: "/umsatzsteuer/zm/$quartal", params: { quartal: periodKey(ziel) } });
    });
  return { ...action, wechseln };
}

const beschriftung = ({ monatlich, ...ab }: ZmWechsel) =>
  monatlich ? `Ab ${periodLabel(ab)} monatlich melden` : `Ab ${periodLabel(quartalDes(ab))} je Quartal melden`;

/** Der Vorschlag aus der Vorprüfung mit einem Klick */
export function ZmWechselKnopf({ wechsel, period }: { wechsel: ZmWechsel; period: VatPeriod }) {
  const { busy, notice, wechseln } = useZmWechsel(period);
  return (
    <>
      <span className="actions" style={{ marginTop: 8 }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void wechseln(wechsel)}>
          {beschriftung(wechsel)}
        </button>
      </span>
      <NoticeBanner notice={notice} />
    </>
  );
}

/** Monatlich oder je Quartal melden, von Hand gewählt; jährlich steht beim Voranmeldungszeitraum */
export function ZmRhythmus({ period, monatlichAb, jaehrlich }: { period: VatPeriod; monatlichAb: VatPeriod | null; jaehrlich: boolean }) {
  const [offen, setOffen] = useState(false);
  const { busy, notice, wechseln } = useZmWechsel(period);
  const monatlich = monatlichAb !== null;
  const quartal = quartalDes(period);
  const naechstes = folgequartal(quartal);
  // Zum Monat ab jedem Monat dieses Quartals, zurück zum Quartal nur mit einem Quartalsbeginn
  const auswahl = monatlich ? [quartal, naechstes].map((q) => monate(q)[0]!) : [...monate(quartal), monate(naechstes)[0]!];
  const [ab, setAb] = useState(() => periodKey(auswahl[0]!));
  if (isZmJahr(period) || jaehrlich) return null;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const beginn = auswahl.find((m) => periodKey(m) === ab) ?? auswahl[0]!;
    void wechseln({ ...beginn, monatlich: !monatlich });
  }

  return (
    <section className="card" aria-labelledby="zm-rhythmus-heading">
      <h2 id="zm-rhythmus-heading">Meldezeitraum</h2>
      <p className="small" style={{ margin: 0 }}>
        {monatlich ? "Du meldest monatlich, sonstige Leistungen im letzten Monat des Quartals." : "Du meldest je Quartal."}
      </p>
      {offen ? (
        <form className="stack" style={{ gap: 12 }} onSubmit={onSubmit} noValidate>
          <Field
            label={monatlich ? "Wieder je Quartal ab" : "Monatlich ab"}
            hint={
              monatlich
                ? "Möglich, wenn die Lieferungen in keinem der vier Quartale davor über 50.000 € lagen."
                : "Pflicht ab dem Monat, mit dem die innergemeinschaftlichen Lieferungen eines Quartals 50.000 € übersteigen. Meldest du freiwillig monatlich, zeig das dem Bundeszentralamt für Steuern an."
            }
          >
            {(control) => (
              <select {...control} value={ab} onChange={(e) => setAb(e.target.value)}>
                {auswahl.map((m) => (
                  <option key={periodKey(m)} value={periodKey(m)}>
                    {periodLabel(monatlich ? quartalDes(m) : m)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Speichern
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setOffen(false)}>
              Abbrechen
            </button>
          </div>
          <NoticeBanner notice={notice} />
        </form>
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setOffen(true)}>
            {monatlich ? "Wieder je Quartal melden" : "Monatlich melden"}
          </button>
        </div>
      )}
    </section>
  );
}
