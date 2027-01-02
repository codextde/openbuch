import { amountError, cashDifferenceText, type BareinnahmeAngabe, formatEuro, kleinunternehmerImMonat, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { BareinnahmeFelder, bareinnahmeWahl } from "../../components/BareinnahmeFelder.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { RechtLink } from "../../openbuch/rechte/use-recht.tsx";
import { createCashIncomeFn, type getCashBook } from "../../server/functions/cash.ts";
import { bucheKassenausgabeFn, eroeffneKasseFn } from "../../server/functions/kasse.ts";
import { bucheKassendifferenzFn } from "../../server/functions/ladenkasse.ts";
import type { BankKostenwahl } from "./-bank-kostenstellen.tsx";
import { KasseKostenstellen } from "./-kasse-kostenstellen.tsx";

/* Was über dem Formular der Kasse offen ist: Anfangsbestand, ungeklärte Differenz, Kartenzahlungen ohne Auszahlung */

type Data = Awaited<ReturnType<typeof getCashBook>>;
type Props = { data: Data; onNotice: (n: Notice) => void };

export function KasseHinweise({ data, onNotice }: Props) {
  const [dialog, setDialog] = useState<"eroeffnen" | "differenz" | null>(null);
  const { differenz, karten, eroeffenbar, ladenkasse } = data;
  const zu = () => setDialog(null);
  return (
    <>
      {ladenkasse && (
        <div className="banner banner-info kasse-hinweis">
          <span>
            Bargeld von Kunden kassierst du über die Ladenkasse „{ladenkasse.name}“, auch für Rechnungen. Hier trägst du alles andere ein, etwa bare Ausgaben.
          </span>
          <RechtLink to="/ladenkasse" className="btn btn-sm">
            Zur Ladenkasse
          </RechtLink>
        </div>
      )}
      {eroeffenbar && (
        <div className="banner banner-info kasse-hinweis">
          <span>Führst du die Kasse schon länger, trag zuerst ein, was am ersten Tag darin war.</span>
          <button type="button" className="btn btn-sm" onClick={() => setDialog("eroeffnen")}>
            Kasse eröffnen …
          </button>
        </div>
      )}
      {differenz && (
        <div className="banner kasse-hinweis">
          <span>
            Beim Zählen {differenz.vorgangId ? "der Ladenkasse " : ""}am {formatDate(differenz.datum)} {cashDifferenceText(differenz.differenz)} von{" "}
            <strong>{formatEuro(Math.abs(differenz.differenz))}</strong>. Suche zuerst die Ursache; bleibt sie offen, buche die Differenz.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setDialog("differenz")}>
            Differenz buchen …
          </button>
        </div>
      )}
      {karten.length > 0 && <OffeneKarten karten={karten} />}
      {dialog === "eroeffnen" && <EroeffnenDialog data={data} onNotice={onNotice} onClose={zu} />}
      {dialog === "differenz" && differenz && <DifferenzDialog data={data} differenz={differenz} onNotice={onNotice} onClose={zu} />}
    </>
  );
}

function OffeneKarten({ karten }: { karten: Data["karten"] }) {
  const anbieter = [...new Set(karten.map((k) => k.anbieter))];
  return (
    <section className="card kasse-karten" aria-labelledby="kasse-karten">
      <h2 id="kasse-karten">Kartenzahlungen, noch nicht ausgezahlt</h2>
      <dl className="facts">
        {anbieter.map((name) => {
          const tage = karten.filter((k) => k.anbieter === name);
          return (
            <div key={name} className="kasse-karten-zeile">
              <dt>
                {name}{" "}
                <span className="small muted">
                  {tage.length === 1 ? `vom ${formatDate(tage[0]!.datum)}` : `${tage.length} Tage seit ${formatDate(tage[0]!.datum)}`}
                </span>
              </dt>
              <dd className="num">{formatEuro(tage.reduce((s, k) => s + k.betrag, 0))}</dd>
            </div>
          );
        })}
      </dl>
      <p className="small muted" style={{ margin: 0 }}>
        Kommt das Geld an, ordnest du die Auszahlung im Bankabgleich diesen Zahlungen zu; die Gebühr bucht OpenBuch dabei mit.
      </p>
    </section>
  );
}

type DialogProps = Props & { onClose: () => void };

/** Absenden mit Meldung auf der Seite; Fehler bleiben im Dialog */
function useDialogBuchung(onNotice: Props["onNotice"], onClose: () => void) {
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const buche = (work: () => Promise<string>) =>
    void run(async () => {
      const text = await work();
      await router.invalidate({ sync: true });
      onClose();
      onNotice({ tone: "ok", text });
    });
  return { busy, notice, buche };
}

function EroeffnenDialog({ data, onNotice, onClose }: DialogProps) {
  const eroeffne = useServerFn(eroeffneKasseFn);
  const { busy, notice, buche } = useDialogBuchung(onNotice, onClose);
  const [date, setDate] = useState("");
  const [betrag, setBetrag] = useState("");
  const amount = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({ betrag: amount !== null && amount > 0 ? null : amountError("einen Betrag über 0") }, { feldregeln: true });
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    buche(async () => `Nr. ${(await eroeffne({ data: { date, amount: amount! } })).number} gebucht: Anfangsbestand ${formatEuro(amount!)}.`);
  }
  return (
    <FormDialog open title="Kasse eröffnen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          Zähle das Bargeld und trag den Bestand am Anfang des ersten Tages ein. Gebucht wird gegen Saldenvorträge, nicht als Einlage. Beginnst du mit einer
          leeren Kasse und legst Wechselgeld hinein, ist das eine Einlage.
        </p>
        <div className="form-row">
          <Field label="Erster Tag">{(control) => <DatumFeld {...control} value={date} onChange={setDate} max={data.today} required />}</Field>
          <Field label="Bestand (€)" error={error("betrag")}>
            {(control) => <input {...control} inputMode="decimal" placeholder="0,00" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
          </Field>
        </div>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Eintragen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function DifferenzDialog({ data, differenz: { datum, differenz, vorgangId }, onNotice, onClose }: DialogProps & { differenz: NonNullable<Data["differenz"]> }) {
  const einnehmen = useServerFn(createCashIncomeFn);
  const ausgeben = useServerFn(bucheKassenausgabeFn);
  const bucheAusLadenkasse = useServerFn(bucheKassendifferenzFn);
  const { busy, notice, buche } = useDialogBuchung(onNotice, onClose);
  const kleinunternehmer = kleinunternehmerImMonat(data.kleinunternehmer, datum);
  const [gewaehlt, setGewaehlt] = useState<BareinnahmeAngabe | null>(null);
  const [kosten, setKosten] = useState<BankKostenwahl>({});
  const [ursache, setUrsache] = useState("");
  const steuer = bareinnahmeWahl(gewaehlt, kleinunternehmer, data.mitSphaeren);
  const { form, check } = useSubmitCheck({}, { feldregeln: true });
  const fehlt = differenz < 0;
  const betrag = Math.abs(differenz);
  const text = `Kassendifferenz laut Zählung vom ${formatDate(datum)}`;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    buche(async () => {
      if (vorgangId) await bucheAusLadenkasse({ data: { vorgangId, ursache, steuer: fehlt ? null : steuer, ...kosten } });
      else if (fehlt) {
        const zeile = { kategorie: "sonstiges" as const, wofuer: text, betrag, ...kosten };
        await ausgeben({ data: { date: datum, empfaenger: "Kassendifferenz", grund: ursache, zeilen: [zeile] } });
      } else await einnehmen({ data: { date: datum, amount: betrag, text: `${text}: ${ursache}`, steuer, ...kosten } });
      return `${fehlt ? "Fehlbetrag" : "Überschuss"} von ${formatEuro(betrag)} gebucht.`;
    });
  }
  return (
    <FormDialog open title={`${fehlt ? "Fehlbetrag" : "Überschuss"} buchen: ${formatEuro(betrag)}`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          {fehlt
            ? "Gebucht wird sonstiger Aufwand an Kasse, ohne Vorsteuer, mit einem Eigenbeleg."
            : "Ein Überschuss kommt meist aus einem Verkauf, der nicht eingetragen ist. Gebucht wird er deshalb als Bareinnahme mit der Umsatzsteuer, die du wählst."}
        </p>
        <Field label="Was weißt du zur Ursache?">
          {(control) => (
            <input
              {...control}
              required
              maxLength={200}
              placeholder="z. B. Ursache nicht gefunden"
              value={ursache}
              onChange={(e) => setUrsache(e.target.value)}
            />
          )}
        </Field>
        {!fehlt && <BareinnahmeFelder kleinunternehmer={kleinunternehmer} mitSphaeren={data.mitSphaeren} value={steuer} onChange={setGewaehlt} />}
        <KasseKostenstellen art="differenz" kostenstellen={data.kostenstellen} wert={kosten} onChange={setKosten} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
