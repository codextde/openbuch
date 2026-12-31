import { entgeltName, formatDecimal, formatEuro, kalenderjahr, kalenderjahrZeitraum, parseEuro, POSTEN_ARTEN, type PostenTeil } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { getPosten } from "../../server/functions/posten.ts";
import { getZinsvorschlag, postenBarFn, postenVorgangFn } from "../../server/functions/posten.ts";

/* Buchungen am Posten ohne Bank: einbehalten, Zinsen zuschreiben, bar */

export type PostenDaten = Awaited<ReturnType<typeof getPosten>>;

const BETRAG = "Schreib den Betrag wie 1.500,00.";
export const betragFehler = (cents: number | null) => (cents === null || cents <= 0 ? BETRAG : null);

export function Rahmen(props: {
  title: string;
  busy: boolean;
  onClose: () => void;
  knopf: string;
  formular: ReturnType<typeof useSubmitCheck>["form"];
  onSubmit: (e: FormEvent) => void;
  meldung: ReactNode;
  children: ReactNode;
}) {
  const { title, busy, onClose, knopf, formular, onSubmit, meldung, children } = props;
  return (
    <FormDialog open title={title} onClose={onClose} gesperrt={busy}>
      <form ref={formular} className="stack" onSubmit={onSubmit} noValidate>
        {children}
        {meldung}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {knopf}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const EINBEHALT = {
  kautionErhalten: "Was du für einen Schaden behältst, ist Schadenersatz: ein Ertrag ohne Umsatzsteuer. Den Rest zahlst du zurück.",
  kautionGezahlt:
    "Was die andere Seite behält, ist für dich eine Ausgabe. Vorsteuer gibt es nur mit einer Rechnung, dann verrechnest du stattdessen den Beleg.",
} as const;

export function EinbehaltDialog({ d, onClose }: { d: PostenDaten; onClose: () => void }) {
  const router = useRouter();
  const buchen = useServerFn(postenVorgangFn);
  const { busy, notice, run } = useAction();
  const gezahlt = d.posten.art === "kautionGezahlt";
  const [datum, setDatum] = useState(d.today);
  const [betrag, setBetrag] = useState("");
  const [text, setText] = useState("");
  const [kategorie, setKategorie] = useState(d.kategorien[0]!.value);
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    datum: datumFehler(datum, d.posten.beginn, d.today),
    betrag: betragFehler(cents) ?? (cents! > Math.abs(d.bestand) ? `Offen sind ${formatEuro(Math.abs(d.bestand))}.` : null),
    text: text.trim().length < 3 ? "Schreib dazu, wofür." : null,
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || cents === null) return;
    void run(async () => {
      await buchen({ data: { postenId: d.posten.id, vorgang: "einbehalt", datum, betrag: cents, text, ...(gezahlt && { kategorie }) } });
      await router.invalidate();
      onClose();
    });
  };
  return (
    <Rahmen {...{ busy, onClose, onSubmit }} title="Einen Teil einbehalten" knopf="Buchen" formular={form} meldung={<NoticeBanner notice={notice} />}>
      <p className="small muted">{EINBEHALT[gezahlt ? "kautionGezahlt" : "kautionErhalten"]}</p>
      <div className="form-row cols-2">
        <Field label="Datum" error={error("datum")}>
          {(control) => <DatumFeld {...control} min={d.posten.beginn} max={d.today} value={datum} onChange={setDatum} required />}
        </Field>
        <Field label="Betrag (€)" error={error("betrag")}>
          {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />}
        </Field>
      </div>
      <Field label="Wofür" error={error("text")}>
        {(control) => (
          <input {...control} value={text} maxLength={300} placeholder="z. B. Kratzer im Parkett" onChange={(e) => setText(e.target.value)} required />
        )}
      </Field>
      {gezahlt && (
        <Field label="Ausgabe für">
          {(control) => (
            <select {...control} value={kategorie} onChange={(e) => setKategorie(e.target.value as typeof kategorie)}>
              {d.kategorien.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </Rahmen>
  );
}

/** Seit Jahresbeginn, bei einem jüngeren Posten seit seinem Beginn */
const zinsbeginn = (beginn: string, heute: string) => [beginn, kalenderjahrZeitraum(kalenderjahr(heute)).von].toSorted().at(-1)!;

export function ZinsenDialog({ d, onClose }: { d: PostenDaten; onClose: () => void }) {
  const router = useRouter();
  const [buchen, vorschlagen] = [useServerFn(postenVorgangFn), useServerFn(getZinsvorschlag)];
  const { busy, notice, run } = useAction();
  const [von, setVon] = useState(() => zinsbeginn(d.posten.beginn, d.today));
  const [bis, setBis] = useState(d.today);
  const [betrag, setBetrag] = useState("");
  const [gebucht, setGebucht] = useState(0);
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    von: datumFehler(von, d.posten.beginn, d.today),
    bis: datumFehler(bis, von, d.today),
    betrag: betragFehler(cents),
  });
  const ausrechnen = () =>
    void run(async () => {
      const vorschlag = await vorschlagen({ data: { id: d.posten.id, von, bis } });
      setGebucht(vorschlag?.gebucht ?? 0);
      setBetrag(vorschlag ? formatDecimal(Math.max(0, vorschlag.zinsen - vorschlag.gebucht)) : "");
    });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || cents === null) return;
    void run(async () => {
      await buchen({ data: { postenId: d.posten.id, vorgang: "zinsen", datum: bis, betrag: cents } });
      await router.invalidate();
      onClose();
    });
  };
  const schuld = POSTEN_ARTEN[d.posten.art].seite === "verbindlichkeit";
  return (
    <Rahmen {...{ busy, onClose, onSubmit }} title="Zinsen zuschreiben" knopf="Buchen" formular={form} meldung={<NoticeBanner notice={notice} />}>
      <p className="small muted">
        Für Zinsen, die nicht gezahlt, sondern dem Darlehen zugeschlagen werden:{" "}
        {schuld ? "Aufwand für die Gesellschaft, die Schuld wächst." : "Ertrag, die Forderung wächst."}
        {" Gezahlte Zinsen ordnest du im Bankabgleich zu."}
      </p>
      <div className="form-row cols-2">
        <Field label="Von" error={error("von")}>
          {(control) => <DatumFeld {...control} min={d.posten.beginn} max={d.today} value={von} onChange={setVon} required />}
        </Field>
        <Field label="Bis" hint="Gebucht wird an diesem Tag." error={error("bis")}>
          {(control) => <DatumFeld {...control} min={von} max={d.today} value={bis} onChange={setBis} required />}
        </Field>
      </div>
      <Field
        label="Zinsen (€)"
        hint={
          gebucht > 0
            ? `Abgezogen sind ${formatEuro(gebucht)} Zinsen, die in dieser Zeit schon gebucht sind.`
            : d.posten.zinssatz
              ? "Taggenau mit 365 Tagen im Jahr auf den offenen Betrag."
              : "Mit einem Zinssatz am Posten rechnet OpenBuch sie aus."
        }
        error={error("betrag")}
      >
        {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />}
      </Field>
      {d.posten.zinssatz && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={ausrechnen} disabled={busy}>
          Mit {(d.posten.zinssatz / 100).toLocaleString("de-DE")} % ausrechnen
        </button>
      )}
    </Rahmen>
  );
}

/** Welche Richtung bar üblich ist: Wer schuldet, zahlt aus */
const ueblich = ({ posten, bestand }: PostenDaten): "ein" | "aus" => {
  if (bestand !== 0) return bestand > 0 ? "aus" : "ein";
  return POSTEN_ARTEN[posten.art].seite === "forderung" ? "aus" : "ein";
};

export function BarDialog({ d, onClose }: { d: PostenDaten; onClose: () => void }) {
  const router = useRouter();
  const buchen = useServerFn(postenBarFn);
  const { busy, notice, run } = useAction();
  const [richtung, setRichtung] = useState(() => ueblich(d));
  const [teil, setTeil] = useState<PostenTeil>("kapital");
  const [date, setDate] = useState(d.today);
  const [betrag, setBetrag] = useState(d.bestand === 0 ? "" : formatDecimal(Math.abs(d.bestand)));
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({ date: datumFehler(date, d.posten.beginn, d.today), betrag: betragFehler(cents) });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || cents === null) return;
    void run(async () => {
      await buchen({ data: { postenId: d.posten.id, teil, date, amount: richtung === "ein" ? cents : -cents } });
      await router.invalidate();
      onClose();
    });
  };
  return (
    <Rahmen {...{ busy, onClose, onSubmit }} title="Bar buchen" knopf="Buchen" formular={form} meldung={<NoticeBanner notice={notice} />}>
      <p className="small muted">Kommt als Zeile ins Kassenbuch. Dort lässt sie sich auch stornieren.</p>
      <div className="form-row cols-2">
        <Field label="Richtung">
          {(control) => (
            <select {...control} value={richtung} onChange={(e) => setRichtung(e.target.value as "ein" | "aus")}>
              <option value="ein">Geld kommt in die Kasse</option>
              <option value="aus">Geld geht aus der Kasse</option>
            </select>
          )}
        </Field>
        {POSTEN_ARTEN[d.posten.art].zinsen && (
          <Field label="Wofür">
            {(control) => (
              <select {...control} value={teil} onChange={(e) => setTeil(e.target.value as PostenTeil)}>
                <option value="kapital">{d.posten.art === "stilleBeteiligung" ? "Einlage" : "Darlehen"}</option>
                <option value="zins">{entgeltName(d.posten.art)}</option>
              </select>
            )}
          </Field>
        )}
      </div>
      <div className="form-row cols-2">
        <Field label="Datum" error={error("date")}>
          {(control) => <DatumFeld {...control} min={d.posten.beginn} max={d.today} value={date} onChange={setDate} required />}
        </Field>
        <Field label="Betrag (€)" error={error("betrag")}>
          {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />}
        </Field>
      </div>
    </Rahmen>
  );
}
