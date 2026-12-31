import { formatEuro, kalenderjahr, kalenderjahrZeitraum, parseEuro, steuerabzug } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { postenVorgangFn } from "../../server/functions/posten.ts";
import { betragFehler, type PostenDaten, Rahmen } from "./Vorgaenge.tsx";

/** Der Anteil gehört in das Jahr, dessen Gewinn er teilt: vorgeschlagen ist das Ende des letzten */
function vorschlag(beginn: string, heute: string): string {
  const jahresende = kalenderjahrZeitraum(kalenderjahr(heute) - 1).bis;
  return jahresende < beginn ? heute : jahresende;
}

/** Was vom Gewinnanteil ans Finanzamt geht (§ 43 Abs. 1 Satz 1 Nr. 3, § 43a Abs. 1 EStG, § 4 SolzG), ohne Kirchensteuer */
function Abzug({ betrag }: { betrag: number }) {
  const { kapest, soli } = steuerabzug(betrag, 0);
  return (
    <p className="small" role="status" style={{ margin: 0 }}>
      Davon ans Finanzamt: {formatEuro(kapest)} Kapitalertragsteuer und {formatEuro(soli)} Solidaritätszuschlag. Auszuzahlen sind{" "}
      <strong>{formatEuro(betrag - kapest - soli)}</strong>, bei Kirchensteuer entsprechend weniger.
    </p>
  );
}

export function GewinnanteilDialog({ d, onClose }: { d: PostenDaten; onClose: () => void }) {
  const router = useRouter();
  const buchen = useServerFn(postenVorgangFn);
  const { busy, notice, run } = useAction();
  const [datum, setDatum] = useState(() => vorschlag(d.posten.beginn, d.today));
  const [betrag, setBetrag] = useState("");
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({ datum: datumFehler(datum, d.posten.beginn, d.today), betrag: betragFehler(cents) });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || cents === null) return;
    void run(async () => {
      await buchen({ data: { postenId: d.posten.id, vorgang: "zinsen", datum, betrag: cents } });
      await router.invalidate();
      onClose();
    });
  };
  return (
    <Rahmen {...{ busy, onClose, onSubmit }} title="Gewinnanteil gutschreiben" knopf="Buchen" formular={form} meldung={<NoticeBanner notice={notice} />}>
      <p className="small muted">
        Aufwand für dich; bis zur Zahlung schuldest du ihn dem stillen Gesellschafter. Auszahlung und Steuer ordnest du danach im Bankabgleich diesem Posten zu.
      </p>
      <div className="form-row cols-2">
        <Field label="Gebucht am" hint="Ende des Geschäftsjahres, dessen Gewinn geteilt wird" error={error("datum")}>
          {(control) => <DatumFeld {...control} min={d.posten.beginn} max={d.today} value={datum} onChange={setDatum} required />}
        </Field>
        <Field label="Gewinnanteil (€)" hint="Vor Abzug der Steuer" error={error("betrag")}>
          {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />}
        </Field>
      </div>
      {cents !== null && cents > 0 && <Abzug betrag={cents} />}
    </Rahmen>
  );
}
