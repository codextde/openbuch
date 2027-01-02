import { amountError, barausgabeHinweis, bargeldGrenzeHinweis, barSumme, type ExpenseCategory, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { CategoryCombobox } from "../../components/CategoryCombobox.tsx";
import { Combobox } from "../../components/Combobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { EigenesKontoWahl } from "../../components/EigenesKontoWahl.tsx";
import { Field, type FieldControlProps } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { kategorieAngebot } from "../../components/KategorieFelder.tsx";
import { gruppeVon } from "../../components/KategorieGruppen.ts";
import { searchOptions } from "../../lib/combobox.ts";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { BUCHUNG_ABGEBROCHEN, type Notice } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import type { getCashBook } from "../../server/functions/cash.ts";
import { erfasseBelegzahlungFn } from "../../server/functions/beleg-zahlung.ts";
import { bucheKassenausgabeFn, erstatteBarFn, zahleTrinkgeldAusFn } from "../../server/functions/kasse.ts";
import type { BankKostenwahl } from "./-bank-kostenstellen.tsx";
import { type EigeneArt, eigeneArtHinweis } from "./-kasse-arten.ts";
import { KasseKostenstellen } from "./-kasse-kostenstellen.tsx";
import { nachtragAus, NachtragFeld } from "../../openbuch/ladenkasse/NachtragFeld.tsx";

/* Formulare unter „Eintragen“ für die Arten, die OpenBuch zur Kasse von Haben dazutut */

type Data = Awaited<ReturnType<typeof getCashBook>>;

interface FormProps {
  data: Data;
  /** Auswahl der Art, das erste Feld des Formulars */
  artFeld: ReactNode;
  onNotice: (n: Notice) => void;
}

export function EigeneArtForm({ art, ...props }: FormProps & { art: EigeneArt }) {
  if (art === "ausgabe") return <AusgabeForm {...props} />;
  if (art === "trinkgeld") return <TrinkgeldForm {...props} />;
  return art === "belegbar" ? <BelegBarForm {...props} /> : <ErstattungForm {...props} />;
}

/** Rahmen, Datum und Absenden; `buchen` liefert den Satz für die Meldung und leert danach das Formular */
function Rahmen({
  art,
  data,
  artFeld,
  onNotice,
  pruefung,
  date,
  setDate,
  buchen,
  children,
}: FormProps & {
  art: EigeneArt;
  pruefung: { form: (element: HTMLElement | null) => void; check: () => boolean };
  date: string;
  setDate: (date: string) => void;
  buchen: (form: FormData) => Promise<string>;
  children: ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pruefung.check()) return;
    setBusy(true);
    onNotice(null);
    try {
      const text = await buchen(new FormData(event.currentTarget));
      await router.invalidate();
      const gezeigt = date >= data.zeitraum.von && date <= data.zeitraum.bis;
      onNotice({ tone: "ok", text: gezeigt ? text : `${text} Das Datum liegt außerhalb des gezeigten Zeitraums.` });
    } catch (error) {
      if (error !== BUCHUNG_ABGEBROCHEN) onNotice({ tone: "danger", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form ref={pruefung.form} noValidate className="card" onSubmit={(e) => void onSubmit(e)} aria-label="Kassenbuchung eintragen">
      <h2 style={{ margin: 0, fontSize: 16 }}>Eintragen</h2>
      <div className="form-grid">
        {artFeld}
        <Field label="Datum">{(control) => <DatumFeld {...control} value={date} onChange={setDate} max={data.today} required />}</Field>
        <p className="small muted" style={{ margin: 0, gridColumn: "1 / -1" }}>
          {eigeneArtHinweis[art]}
        </p>
        {children}
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Bucht …" : "Buchen"}
        </button>
      </div>
    </form>
  );
}

const vorgabeDatum = (data: Data) => [data.zeitraum.bis, data.today].sort()[0]!;

type Zeile = { id: string; kategorie: string; ownAccountId: string; wofuer: string; betrag: string; kosten: BankKostenwahl };

const leereZeile = (): Zeile => ({ id: crypto.randomUUID(), kategorie: "", ownAccountId: "", wofuer: "", betrag: "", kosten: {} });
const cents = (z: Zeile) => parseEuro(z.betrag) ?? 0;

function AusgabeForm(props: FormProps) {
  const { data } = props;
  const buche = useServerFn(bucheKassenausgabeFn);
  const [date, setDate] = useState(vorgabeDatum(data));
  const [empfaenger, setEmpfaenger] = useState("");
  const [grund, setGrund] = useState("");
  const [zeilen, setZeilen] = useState([leereZeile()]);
  const gruende = useId();
  const pruefung = useSubmitCheck(
    Object.fromEntries(
      zeilen.flatMap((z) => [
        [`kategorie-${z.id}`, z.kategorie ? null : "Wähle eine Kategorie."],
        [`betrag-${z.id}`, cents(z) > 0 ? null : amountError("einen Betrag über 0")],
      ]),
    ),
    { feldregeln: true },
  );
  const summe = zeilen.reduce((s, z) => s + cents(z), 0);
  const setze = (id: string, teil: Partial<Zeile>) => setZeilen((alle) => alle.map((z) => (z.id === id ? { ...z, ...teil } : z)));

  async function buchen() {
    await buche({
      data: {
        date,
        empfaenger,
        grund,
        zeilen: zeilen.map((z) => ({
          kategorie: z.kategorie as ExpenseCategory,
          wofuer: z.wofuer,
          betrag: cents(z),
          ownAccountId: z.ownAccountId || null,
          ...z.kosten,
        })) as Parameters<typeof buche>[0]["data"]["zeilen"],
      },
    });
    setZeilen([leereZeile()]);
    setEmpfaenger("");
    setGrund("");
    return `Ausgabe über ${formatEuro(summe)} mit Eigenbeleg gebucht.`;
  }

  return (
    <Rahmen {...props} art="ausgabe" pruefung={pruefung} date={date} setDate={setDate} buchen={buchen}>
      <Field label="Bezahlt an">
        {(control) => <input {...control} required maxLength={200} value={empfaenger} onChange={(e) => setEmpfaenger(e.target.value)} />}
      </Field>
      <Field label="Warum gibt es keinen Beleg?">
        {(control) => (
          <>
            <input {...control} required maxLength={200} list={gruende} value={grund} onChange={(e) => setGrund(e.target.value)} />
            <datalist id={gruende}>
              <option value="Beleg verloren" />
              <option value="Automat druckt keinen Beleg" />
              <option value="Beleg nicht erhalten" />
            </datalist>
          </>
        )}
      </Field>
      {zeilen.map((z, i) => (
        <AusgabeZeile
          key={z.id}
          zeile={z}
          nummer={zeilen.length > 1 ? i + 1 : null}
          data={data}
          fehler={pruefung.error}
          onChange={(teil) => setze(z.id, teil)}
          onEntfernen={() => setZeilen((alle) => alle.filter((a) => a.id !== z.id))}
        />
      ))}
      <div className="actions" style={{ gridColumn: "1 / -1" }}>
        <button type="button" className="btn btn-sm" disabled={zeilen.length >= 20} onClick={() => setZeilen((alle) => [...alle, leereZeile()])}>
          Auf weitere Kategorie aufteilen
        </button>
        {zeilen.length > 1 && (
          <strong className="small" style={{ alignSelf: "center" }}>
            Zusammen {formatEuro(summe)}
          </strong>
        )}
      </div>
      <Grenze hinweis={barausgabeHinweis({ summe, datum: date, anlage: zeilen.every((z) => z.kategorie === "anlage" || z.kategorie === "hardware") })} />
    </Rahmen>
  );
}

function AusgabeZeile({
  zeile: z,
  nummer,
  data,
  fehler,
  onChange,
  onEntfernen,
}: {
  zeile: Zeile;
  nummer: number | null;
  data: Data;
  fehler: (key: string) => string | undefined;
  onChange: (teil: Partial<Zeile>) => void;
  onEntfernen: () => void;
}) {
  const kategorien = kategorieAngebot({ kategorien: data.kategorien, kleinunternehmer: false } as Parameters<typeof kategorieAngebot>[0]);
  const zusatz = nummer === null ? "" : ` ${nummer}`;
  return (
    <fieldset className="fieldset-plain kasse-ausgabe" aria-label={nummer === null ? "Ausgabe" : `Teil ${nummer}`}>
      <Field label={`Kategorie${zusatz}`} error={fehler(`kategorie-${z.id}`)}>
        {(control) => (
          <CategoryCombobox
            {...control}
            categories={kategorien}
            gruppe={gruppeVon}
            sortieren={false}
            value={z.kategorie}
            onChoose={(kategorie) => onChange({ kategorie, ownAccountId: "" })}
          />
        )}
      </Field>
      <Field label={`Wofür${zusatz}`}>
        {(control) => <input {...control} required maxLength={200} value={z.wofuer} onChange={(e) => onChange({ wofuer: e.target.value })} />}
      </Field>
      <Field label={`Betrag${zusatz} (€)`} error={fehler(`betrag-${z.id}`)}>
        {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={z.betrag} onChange={(e) => onChange({ betrag: e.target.value })} />}
      </Field>
      {nummer !== null && (
        <button type="button" className="btn btn-ghost btn-icon btn-danger" aria-label={`Teil ${nummer} entfernen`} onClick={onEntfernen}>
          <Icon name="close" />
        </button>
      )}
      <EigenesKontoWahl accounts={data.ownAccounts} category={z.kategorie} value={z.ownAccountId} onChange={(ownAccountId) => onChange({ ownAccountId })} />
      <KasseKostenstellen art="ausgabe" kostenstellen={data.kostenstellen} wert={z.kosten} onChange={(kosten) => onChange({ kosten })} />
    </fieldset>
  );
}

function BelegBarForm(props: FormProps) {
  const { data } = props;
  const zahle = mitVoranmeldungFrage(useServerFn(erfasseBelegzahlungFn));
  const [date, setDate] = useState(vorgabeDatum(data));
  const [id, setId] = useState("");
  const [betrag, setBetrag] = useState("");
  const beleg = data.belege.find((b) => b.id === id);
  const amount = parseEuro(betrag);
  const pruefung = useSubmitCheck({
    beleg: beleg ? null : "Wähle einen Beleg.",
    betrag: amount !== null && amount > 0 ? null : amountError("einen Betrag über 0"),
  });

  async function buchen() {
    await zahle({ data: { documentId: id, weg: "kasse", date, amount: amount!, offen: beleg!.offen } });
    setId("");
    setBetrag("");
    return `Beleg ${beleg!.number || beleg!.supplierName} über ${formatEuro(amount!)} bar bezahlt.`;
  }

  return (
    <Rahmen {...props} art="belegbar" pruefung={pruefung} date={date} setDate={setDate} buchen={buchen}>
      <Field label="Beleg" error={pruefung.error("beleg")} hint={data.belege.length === 0 && "Kein gebuchter Beleg in Euro ist offen."}>
        {(control) => (
          <PostenWahl
            control={control}
            posten={data.belege.map((b) => ({ id: b.id, name: [b.supplierName, b.number].filter(Boolean).join(" · "), datum: b.date, offen: b.offen }))}
            value={id}
            onChoose={(p) => {
              setId(p.id);
              setBetrag(formatDecimal(p.offen));
            }}
          />
        )}
      </Field>
      <Field
        label="Betrag (€)"
        error={pruefung.error("betrag")}
        hint={beleg && amount !== null && amount < beleg.offen && `Offen bleiben ${formatEuro(beleg.offen - amount)}.`}
      >
        {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
      </Field>
      <Grenze hinweis={barausgabeHinweis({ summe: barSumme(beleg?.bar ?? [], date, amount ?? 0), datum: date, anlage: beleg?.anlage ?? false })} />
    </Rahmen>
  );
}

function TrinkgeldForm(props: FormProps) {
  const { data } = props;
  const zahleAus = useServerFn(zahleTrinkgeldAusFn);
  const [date, setDate] = useState(vorgabeDatum(data));
  const [betrag, setBetrag] = useState(data.trinkgeldOffen > 0 ? formatDecimal(data.trinkgeldOffen) : "");
  const amount = parseEuro(betrag);
  const pruefung = useSubmitCheck({ betrag: amount !== null && amount > 0 ? null : amountError("einen Betrag über 0") }, { feldregeln: true });

  async function buchen() {
    const { number } = await zahleAus({ data: { date, amount: amount! } });
    setBetrag("");
    return `Nr. ${number} gebucht: ${formatEuro(amount!)} Trinkgeld ausgezahlt.`;
  }

  return (
    <Rahmen {...props} art="trinkgeld" pruefung={pruefung} date={date} setDate={setDate} buchen={buchen}>
      <Field
        label="Betrag (€)"
        error={pruefung.error("betrag")}
        hint={data.trinkgeldOffen > 0 ? `Noch nicht ausgezahlt: ${formatEuro(data.trinkgeldOffen)}.` : "Es ist kein Trinkgeld offen."}
      >
        {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
      </Field>
    </Rahmen>
  );
}

function ErstattungForm(props: FormProps) {
  const { data } = props;
  const erstatte = useServerFn(erstatteBarFn);
  const [date, setDate] = useState(vorgabeDatum(data));
  const [id, setId] = useState("");
  const [betrag, setBetrag] = useState("");
  const posten = data.erstattungen.find((e) => e.id === id);
  const amount = parseEuro(betrag);
  const pruefung = useSubmitCheck({
    rechnung: posten ? null : "Wähle eine Stornorechnung oder Korrektur.",
    betrag: amount !== null && amount > 0 ? null : amountError("einen Betrag über 0"),
  });

  async function buchen(form: FormData) {
    const { number } = await erstatte({ data: { invoiceId: id, date, amount: amount!, offen: posten!.offen, nachtrag: nachtragAus(form) } });
    setId("");
    setBetrag("");
    return `Nr. ${number} gebucht: ${formatEuro(amount!)} bar erstattet zu ${posten!.number}.`;
  }

  return (
    <Rahmen {...props} art="erstattung" pruefung={pruefung} date={date} setDate={setDate} buchen={buchen}>
      <Field
        label="Stornorechnung oder Korrektur"
        error={pruefung.error("rechnung")}
        hint={
          data.erstattungen.length === 0 && (
            <>
              Es ist nichts zu erstatten. Storniere oder korrigiere zuerst die <Link to="/rechnungen">Rechnung</Link>.
            </>
          )
        }
      >
        {(control) => (
          <PostenWahl
            control={control}
            posten={data.erstattungen.map((e) => ({ id: e.id, name: [e.number, e.customer].filter(Boolean).join(" · "), datum: e.date, offen: e.offen }))}
            value={id}
            onChoose={(p) => {
              setId(p.id);
              setBetrag(formatDecimal(p.offen));
            }}
          />
        )}
      </Field>
      <Field label="Betrag (€)" error={pruefung.error("betrag")}>
        {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
      </Field>
      <Grenze hinweis={bargeldGrenzeHinweis(amount ?? 0, date)} />
      <NachtragFeld ladenkasse={data.ladenkasse} datum={date} />
    </Rahmen>
  );
}

type Posten = { id: string; name: string; datum: string; offen: number };

/** Offenen Beleg oder offene Rechnung nach Name, Nummer oder Betrag suchen */
function PostenWahl({ control, posten, value, onChoose }: { control: FieldControlProps; posten: Posten[]; value: string; onChoose: (p: Posten) => void }) {
  const [text, setText] = useState<string | null>(null);
  const gewaehlt = posten.find((p) => p.id === value);
  const describe = (p: Posten) => ({ key: p.id, label: p.name, meta: `${formatEuro(p.offen)} offen, vom ${formatDate(p.datum)}` });
  return (
    <Combobox
      {...control}
      value={text ?? gewaehlt?.name ?? ""}
      onInput={setText}
      onBlur={() => setText(null)}
      search={() => searchOptions(posten, text ?? "", (p) => [p.name, formatDecimal(p.offen), formatDate(p.datum)])}
      describe={describe}
      onPick={(p) => {
        setText(null);
        onChoose(p);
      }}
      placeholder="Suchen …"
      commitOnTab
    />
  );
}

function Grenze({ hinweis }: { hinweis: string | null }) {
  return (
    hinweis && (
      <p className="small kasse-grenze" role="status" style={{ gridColumn: "1 / -1" }}>
        {hinweis}
      </p>
    )
  );
}
