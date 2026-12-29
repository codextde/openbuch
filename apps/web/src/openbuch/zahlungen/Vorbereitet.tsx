import { formatDecimal, formatEuro, skontoOffer } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { ibanAnzeige } from "../../components/IbanInput.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { groupedIban, ladeUeberweisung } from "../../components/SepaDatei.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatDate } from "../../lib/format.ts";
import { meldungMitFokus } from "../../lib/fokus-woanders.ts";
import { useAction } from "../../lib/use-action.ts";
import { erzeugeUeberweisungenFn, getGirocode, type getVorbereitet, loescheVorbereiteteFn } from "../../server/functions/zahlungen.ts";
import type { getSenden } from "../../server/functions/zahlungsauftraege.ts";
import type { Zahlungsgirocode, Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { zeilenName } from "./art.ts";
import { BelegbetragDialog } from "./BelegbetragDialog.tsx";
import { ErzeugteDateien } from "./ErzeugteDateien.tsx";
import { GirocodeDialog } from "./Girocode.tsx";
import { UeberweisungenKopf } from "./Kopf.tsx";
import { SendenDialog, type Sendeauswahl } from "./SendenDialog.tsx";
import { LEERE_UEBERWEISUNG, UeberweisungDialog, type UeberweisungEingabe } from "./UeberweisungDialog.tsx";
import { UmbuchungDialog, type UmbuchungEingabe } from "./UmbuchungDialog.tsx";
import { VorbereitetFilter, type VorbereitetSuche, gefiltert } from "./VorbereitetFilter.tsx";
import { VorlageDialog, vorlageAus } from "./VorlageDialog.tsx";
import { ZahlungZeile } from "./ZahlungZeile.tsx";

type Data = Awaited<ReturnType<typeof getVorbereitet>> & { senden: Awaited<ReturnType<typeof getSenden>> };

type Dialog =
  | { art: "frei"; vorgabe: UeberweisungEingabe }
  | { art: "eigen"; vorgabe: UmbuchungEingabe }
  | { art: "beleg"; zeile: Zahlungszeile }
  | { art: "vorlage"; zeile: Zahlungszeile }
  | { art: "girocode"; code: Zahlungsgirocode }
  | { art: "loeschen"; zeile: Zahlungszeile };

const LEERE_UMBUCHUNG: UmbuchungEingabe = { id: null, vonKontoId: null, nachKontoId: null, betrag: "", faellig: "", zweck: "" };

/** Der offene Betrag ist ganz unterwegs: nicht mit „Alle auswählen“ und nur nach Rückfrage noch einmal */
export const schonUnterwegs = (z: Zahlungszeile): boolean => z.beleg !== null && z.beleg.unterwegs + z.betrag > z.beleg.offen;

export function Vorbereitet({ data, filter }: { data: Data; filter: VorbereitetSuche }) {
  const router = useRouter();
  const { notice, setNotice } = useAction();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const loeschen = useServerFn(loescheVorbereiteteFn);
  const { run, notice: fehler } = useAction();

  async function fertig(meldung: string) {
    await router.invalidate({ sync: true });
    setDialog(null);
    setNotice({ tone: "ok", text: meldung });
  }

  const neu = () => setDialog({ art: "frei", vorgabe: LEERE_UEBERWEISUNG });
  return (
    <>
      <UeberweisungenKopf
        aktion={
          <MoreActionsMenu
            text="Überweisung vorbereiten"
            items={[
              { key: "frei", label: "An einen Empfänger", onSelect: neu },
              {
                key: "eigen",
                label: "Zwischen eigenen Konten",
                disabled: data.accounts.length < 2,
                ...(data.accounts.length < 2 && { hinweis: "Braucht zwei Bankkonten mit IBAN" }),
                onSelect: () => setDialog({ art: "eigen", vorgabe: LEERE_UMBUCHUNG }),
              },
            ]}
          />
        }
      />
      <div className="muted small" style={{ maxWidth: 760 }}>
        <ol style={{ margin: "0 0 8px", paddingLeft: 20 }}>
          <li>
            Konto, Ausführungsdatum und offene <Link to="/belege">Belege</Link>, Löhne oder eigene Überweisungen auswählen.
          </li>
          <li>Datei erzeugen: OpenBuch legt sie im SEPA-Format (pain.001) an und lädt sie herunter.</li>
          <li>Die Datei im Online-Banking hochladen. Erst dort geht das Geld raus.</li>
          {Object.keys(data.senden.arten).length > 0 && <li>Oder ohne Datei: „An die Bank senden“ und mit PIN und TAN freigeben.</li>}
        </ol>
        <p style={{ margin: 0 }}>
          Gebucht wird dabei nichts: Bezahlt ist ein Beleg erst, wenn der <Link to="/bank">Bankabgleich</Link> die Abbuchung zuordnet. Die Referenz jeder
          Überweisung hilft ihm dabei.
        </p>
      </div>
      <NoticeBanner notice={fehler ?? notice} />
      {data.senden.offen > 0 && (
        <div className="banner banner-warn">
          {data.senden.offen === 1 ? "Ein Auftrag an die Bank ist" : `${data.senden.offen} Aufträge an die Bank sind`} noch offen.{" "}
          <Link to="/ueberweisungen/bank">Ansehen</Link>
        </div>
      )}
      <Auswahlformular data={data} filter={filter} onDialog={setDialog} />
      <ErzeugteDateien transfers={data.transfers} />
      {dialog?.art === "frei" && (
        <UeberweisungDialog
          titel={dialog.vorgabe.id ? "Überweisung ändern" : "Überweisung vorbereiten"}
          vorgabe={dialog.vorgabe}
          heute={data.today}
          onClose={() => setDialog(null)}
          onDone={fertig}
        />
      )}
      {dialog?.art === "eigen" && <UmbuchungDialog vorgabe={dialog.vorgabe} konten={data.accounts} onClose={() => setDialog(null)} onDone={fertig} />}
      {dialog?.art === "beleg" && <BelegbetragDialog zeile={dialog.zeile} onClose={() => setDialog(null)} onDone={fertig} />}
      {dialog?.art === "vorlage" && <VorlageDialog vorlage={vorlageAus(dialog.zeile)} heute={data.today} onClose={() => setDialog(null)} onDone={fertig} />}
      {dialog?.art === "girocode" && <GirocodeDialog code={dialog.code} onClose={() => setDialog(null)} />}
      {dialog?.art === "loeschen" && (
        <ConfirmDialog
          open
          title="Vorbereitete Überweisung löschen?"
          confirmLabel="Löschen"
          danger
          facts={[
            { label: "Empfänger", value: dialog.zeile.titel },
            { label: "Betrag", value: formatEuro(dialog.zeile.betrag), strong: true },
          ]}
          onConfirm={() =>
            void run(async () => {
              await loeschen({ data: { ids: [dialog.zeile.id!] } });
              await fertig("Überweisung gelöscht.");
            })
          }
          onClose={() => setDialog((jetzt) => (jetzt?.art === "loeschen" ? null : jetzt))}
        >
          <p>Sie steht noch in keiner Datei, es geht also kein Geld verloren.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

const zuEingabe = (z: Zahlungszeile): UeberweisungEingabe => ({
  id: z.id,
  empfaenger: z.empfaenger,
  contactId: z.contactId ?? "",
  iban: ibanAnzeige(z.iban ?? ""),
  bic: z.bic,
  betrag: formatDecimal(z.betrag),
  faellig: z.faellig ?? "",
  zweck: z.zweck,
  notiz: z.notiz,
});

const zuUmbuchung = (z: Zahlungszeile): UmbuchungEingabe => ({
  id: z.id,
  vonKontoId: z.vonKonto?.id ?? null,
  nachKontoId: z.nachKontoId,
  betrag: formatDecimal(z.betrag),
  faellig: z.faellig ?? "",
  zweck: z.zweck,
});

const umgeschaltet = (menge: Set<string>, key: string, an: boolean) => new Set(an ? [...menge, key] : [...menge].filter((k) => k !== key));

function Auswahlformular({ data, filter, onDialog }: { data: Data; filter: VorbereitetSuche; onDialog: (dialog: Dialog) => void }) {
  const router = useRouter();
  const erzeugen = useServerFn(erzeugeUeberweisungenFn);
  const girocode = useServerFn(getGirocode);
  const { busy, notice, setNotice, run } = useAction();
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [skonto, setSkonto] = useState<Set<string>>(new Set());
  const [konto, setKonto] = useState(data.accounts.find((a) => a.purpose === "geschaeft")?.id ?? data.accounts[0]?.id ?? "");
  const [datum, setDatum] = useState(data.today);
  const [jeTermin, setJeTermin] = useState(false);
  const [rueckfrage, setRueckfrage] = useState<"datei" | "senden" | null>(null);
  const [senden, setSenden] = useState<Sendeauswahl | null>(null);
  const angebot = (z: Zahlungszeile) => (z.beleg?.documentDate ? skontoOffer(z.beleg.skontoTerms, z.beleg.documentDate, datum, z.beleg.offen) : null);
  const betragVon = (z: Zahlungszeile) => z.betrag - (skonto.has(z.key) ? (angebot(z)?.amount ?? 0) : 0);
  const gezeigt = gefiltert(data.zeilen, filter, data.today);
  const auswahl = data.zeilen.filter((z) => z.problem === null && gewaehlt.has(z.key));
  const summe = auswahl.reduce((s, z) => s + betragVon(z), 0);
  const doppelt = auswahl.filter(schonUnterwegs);
  const arten = data.senden.arten[konto] ?? [];
  const eingabe = (trotzdem: boolean): Sendeauswahl => ({
    bankAccountId: konto,
    executionDate: datum,
    terminJeZahlung: jeTermin,
    trotzdem,
    items: auswahl.map((z) => ({ key: z.key, skonto: skonto.has(z.key) && angebot(z) !== null })),
  });

  function waehlen(z: Zahlungszeile, an: boolean) {
    setGewaehlt(umgeschaltet(gewaehlt, z.key, an));
    // Eine Umbuchung geht nur vom eigenen Konto ab; solange keine andere gewählt ist, folgt das Auftraggeberkonto ihr
    if (an && z.vonKonto && !auswahl.some((a) => a.vonKonto)) setKonto(z.vonKonto.id);
  }

  async function absenden(trotzdem: boolean) {
    const knopf = document.activeElement;
    const erzeugt: { datei?: { id: string; filename: string } } = {};
    const data = eingabe(trotzdem);
    const ok = await run(async () => {
      erzeugt.datei = await erzeugen({ data });
    });
    if (!ok || !erzeugt.datei) return;
    const { id, filename } = erzeugt.datei;
    ladeUeberweisung(id, filename);
    setGewaehlt(new Set());
    setSkonto(new Set());
    await router.invalidate();
    // Ohne Auswahl bleibt der Knopf gesperrt: Der Fokus geht auf die Meldung (DESIGN.md, Gesperrte Knöpfe)
    const { length } = data.items;
    setNotice(meldungMitFokus(`${filename} erzeugt: ${length} Überweisung${length === 1 ? "" : "en"} über ${formatEuro(summe)}.`, knopf));
  }

  if (data.accounts.length === 0) {
    return (
      <section className="card">
        <p className="muted" style={{ margin: 0 }}>
          Für eine Überweisung braucht OpenBuch das Konto, von dem sie abgeht. Lege es unter <Link to="/bank">Bank</Link> an.
        </p>
      </section>
    );
  }

  return (
    <form
      noValidate
      className="card"
      aria-label="SEPA-Überweisung erzeugen"
      onSubmit={nachPruefung((event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (doppelt.length > 0) setRueckfrage("datei");
        else void absenden(false);
      })}
    >
      <div className="form-grid">
        <Field label="Konto, von dem das Geld abgeht (Auftraggeberkonto)">
          {(control) => (
            <select {...control} name="account" value={konto} onChange={(e) => setKonto(e.target.value)}>
              {data.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {groupedIban(a.iban)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Ausführungsdatum">{(control) => <DatumFeld {...control} value={datum} min={data.today} required onChange={setDatum} />}</Field>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={jeTermin} onChange={(e) => setJeTermin(e.target.checked)} />
        <span>
          Jede an ihrem eigenen Termin ausführen
          <span className="field-hint" style={{ display: "block" }}>
            Fälligkeit oder letzter Tag der Skontofrist; ohne Termin gilt das Datum oben
          </span>
        </span>
      </label>
      {data.zeilen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Nichts zu überweisen. Hier stehen offene <Link to="/belege">Belege</Link>, die per Bank zu bezahlen sind, festgeschriebene Löhne, Steuern, die du{" "}
          <Link to="/ueberweisungen/einstellungen">überweist</Link>, und was du oben vorbereitest.
        </p>
      ) : (
        <>
          <VorbereitetFilter filter={filter} zeilen={data.zeilen} gezeigt={gezeigt.length} />
          <div className="table">
            <div className="table-row head transfer-cols zahlung-cols">
              <div />
              <div>Fällig</div>
              <div>Empfänger</div>
              <div>Konto</div>
              <div className="num">Betrag</div>
              <div />
            </div>
            {gezeigt.map((z) => (
              <ZahlungZeile
                key={z.key}
                zeile={z}
                gewaehlt={gewaehlt.has(z.key)}
                onWahl={(an) => waehlen(z, an)}
                skonto={skonto.has(z.key)}
                onSkonto={(an) => setSkonto(umgeschaltet(skonto, z.key, an))}
                angebot={angebot(z)}
                betrag={betragVon(z)}
                onBearbeiten={() =>
                  onDialog(
                    z.art === "eigen"
                      ? { art: "eigen", vorgabe: zuUmbuchung(z) }
                      : z.beleg
                        ? { art: "beleg", zeile: z }
                        : { art: "frei", vorgabe: zuEingabe(z) },
                  )
                }
                onVorlage={() => onDialog({ art: "vorlage", zeile: z })}
                onGirocode={() => void run(async () => onDialog({ art: "girocode", code: await girocode({ data: { key: z.key } }) }))}
                onLoeschen={() => onDialog({ art: "loeschen", zeile: z })}
              />
            ))}
            {gezeigt.length === 0 && <p className="muted">Keine passende Überweisung.</p>}
          </div>
        </>
      )}
      <div className="actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <div className="actions" style={{ alignItems: "center" }}>
          <button
            type="button"
            className="btn"
            onClick={() => setGewaehlt(new Set(gezeigt.filter((z) => z.problem === null && !schonUnterwegs(z)).map((z) => z.key)))}
            disabled={gezeigt.every((z) => z.problem !== null)}
          >
            Alle auswählen
          </button>
          <span className="small muted" aria-live="polite">
            {auswahl.length} ausgewählt · {formatEuro(summe)}
          </span>
        </div>
        <div className="actions">
          <button type="submit" className={arten.length > 0 ? "btn" : "btn btn-primary"} disabled={busy || auswahl.length === 0}>
            SEPA-Datei erzeugen
          </button>
          {arten.length > 0 && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || auswahl.length === 0}
              onClick={() => (doppelt.length > 0 ? setRueckfrage("senden") : setSenden(eingabe(false)))}
            >
              An die Bank senden …
            </button>
          )}
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <DoppeltRueckfrage
        open={rueckfrage !== null}
        doppelt={doppelt}
        onConfirm={() => (rueckfrage === "senden" ? setSenden(eingabe(true)) : void absenden(true))}
        onClose={() => setRueckfrage(null)}
      />
      {senden && (
        <SendenDialog
          auswahl={senden}
          summe={summe}
          kontoName={data.accounts.find((a) => a.id === konto)?.name ?? ""}
          arten={arten}
          heute={data.today}
          ich={data.senden.ich}
          onClose={(angelegt) => {
            setSenden(null);
            if (!angelegt) return;
            setGewaehlt(new Set());
            setSkonto(new Set());
            void router.invalidate();
          }}
        />
      )}
    </form>
  );
}

/** Vor einer zweiten Überweisung zu einem Beleg, dessen offener Betrag schon unterwegs ist */
function DoppeltRueckfrage({
  open,
  doppelt,
  onConfirm,
  onClose,
}: {
  open: boolean;
  doppelt: readonly Zahlungszeile[];
  onConfirm: () => void;
  onClose: () => void;
}) {
  const letzte = doppelt[0]?.beleg?.letzte;
  return (
    <ConfirmDialog
      open={open}
      title={doppelt.length === 1 ? "Noch einmal überweisen?" : `${doppelt.length} Belege noch einmal überweisen?`}
      confirmLabel="Trotzdem weiter"
      danger
      facts={doppelt.slice(0, 8).map((z) => ({ label: zeilenName(z), value: `${formatEuro(z.beleg?.unterwegs ?? 0)} unterwegs` }))}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        Dazu gibt es schon eine Überweisung{letzte ? `, zuletzt vom ${formatDate(letzte.erzeugtAm)}` : ""}. Führt die Bank beide aus, geht das Geld doppelt
        raus. Hast du die erste Datei nie hochgeladen, vermerke das unter „Erzeugt“ als „Nicht ausgeführt“.
      </p>
    </ConfirmDialog>
  );
}
