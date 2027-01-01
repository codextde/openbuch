import {
  amountError,
  type BasisPoints,
  ertragElternDerRechnung,
  formatEuro,
  formatHundredths,
  netOf,
  parseEuro,
  RECURRENCE_KEYS,
  type Recurrence,
  recurrenceLabel,
  TAX_TREATMENTS,
} from "@haben/core";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ContactCombobox, replaceContactChoice, savedAsChoice } from "../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { EigenesKontoWahl, passendesKonto } from "../../components/EigenesKontoWahl.tsx";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { NewContactDialog } from "../../components/NewContactDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { UmsatzgrenzeDialog } from "../../components/UmsatzgrenzeDialog.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { formatDate } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import type { UmsatzgrenzeBestaetigung } from "../../lib/kleinunternehmer.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { saveDauereinnahme } from "../../server/functions/openbuch-dauerbelege.ts";
import { einnahmeErfassenFn, type getEinnahmeVorgaben } from "../../server/functions/openbuch-ohne-datei.ts";
import { alsFormular } from "../voranmeldung-formular.ts";

type Vorgaben = Awaited<ReturnType<typeof getEinnahmeVorgaben>>;
type Art = "einnahme" | "minderung";

/** Alles andere, etwa Verkäufe ins Ausland, braucht eine Rechnung mit eigenen Pflichtangaben */
const BEHANDLUNGEN = ["regulaer", "steuerfrei", "steuerfrei_vorsteuer", "nicht_steuerbar"] as const;
type Behandlung = (typeof BEHANDLUNGEN)[number] | "kleinunternehmer";
const waehlbar = (treatment: string): treatment is Behandlung => treatment === "kleinunternehmer" || BEHANDLUNGEN.some((b) => b === treatment);

const SAETZE = [1900, 700] as const satisfies readonly BasisPoints[];

const text = (wert: string) => wert.trim();

/** Bruttobeträge je Satz; ohne Umsatzsteuer ein Betrag zu 0 %. null, wenn einer unlesbar ist oder keiner dasteht */
function betraegeVon(behandlung: Behandlung, eingaben: Record<number, string>): { satz: BasisPoints; brutto: number }[] | null {
  const saetze: readonly BasisPoints[] = behandlung === "regulaer" ? SAETZE : [0];
  const zeilen = saetze.filter((satz) => text(eingaben[satz] ?? "")).map((satz) => ({ satz, brutto: parseEuro(eingaben[satz]!) }));
  if (zeilen.length === 0 || zeilen.some((z) => z.brutto === null || z.brutto <= 0)) return null;
  return zeilen.map(({ satz, brutto }) => ({ satz, brutto: brutto! }));
}

function useEinnahme(vorgaben: Vorgaben) {
  const heute = useHeute();
  const { dauer } = vorgaben;
  const [art, setArt] = useState<Art>("einnahme");
  const [wiederholen, setWiederholen] = useState<Recurrence | "">(dauer?.recurrence ?? "");
  const [ende, setEnde] = useState(dauer?.endDate ?? "");
  const [bezugId, setBezugId] = useState("");
  const [kunden, setKunden] = useState(vorgaben.kunden);
  const [kontaktId, setKontaktId] = useState(dauer?.kontaktId ?? "");
  const [datum, setDatum] = useState(dauer?.nextDate ?? heute);
  const [leistung, setLeistung] = useState("");
  const [nummer, setNummer] = useState("");
  const [wofuer, setWofuer] = useState(dauer?.angaben.wofuer ?? "");
  const [gewaehlt, setGewaehlt] = useState<Behandlung>(vorgaben.kleinunternehmer ? "kleinunternehmer" : (dauer?.angaben.behandlung ?? "regulaer"));
  const [vorschrift, setVorschrift] = useState(dauer?.angaben.vorschrift ?? "");
  const [eingaben, setEingaben] = useState<Record<number, string>>(() =>
    Object.fromEntries((dauer?.angaben.betraege ?? []).map((b) => [b.satz, formatHundredths(b.brutto)])),
  );
  const [konto, setKonto] = useState(dauer?.angaben.ownAccountId ?? "");
  const [datei, setDatei] = useState<File | null>(null);
  const minderbar = vorgaben.minderbar.filter((r) => waehlbar(r.taxTreatment));
  const bezug = art === "minderung" ? minderbar.find((r) => r.id === bezugId) : undefined;
  // Die Minderung folgt der Steuer der Rechnung (§ 17 Abs. 1 UStG)
  const behandlung = bezug ? (bezug.taxTreatment as Behandlung) : gewaehlt;
  const betraege = betraegeVon(behandlung, eingaben);
  const steuerfrei = behandlung === "steuerfrei" || behandlung === "steuerfrei_vorsteuer";
  const eltern = art === "einnahme" && betraege?.length === 1 ? ertragElternDerRechnung(behandlung, betraege[0]!.satz) : null;
  const ownAccountId = eltern ? passendesKonto(vorgaben.erloeskonten, eltern, konto) : "";
  const intervall = art === "einnahme" ? wiederholen : "";
  const pruefung = useSubmitCheck(
    {
      wofuer: text(wofuer).length < 3 ? "Trag ein, wofür das Geld ist." : null,
      betrag: betraege ? null : amountError("mindestens einen Betrag", 119_00),
      vorschrift: steuerfrei && !bezug && !text(vorschrift) ? "Trag die Vorschrift ein, etwa „§ 4 Nr. 11 UStG“." : null,
      ende: intervall && ende && ende < datum ? "Das Ende liegt vor dem ersten Termin." : null,
    },
    { feldregeln: true },
  );
  const angaben = () => ({
    art,
    bezugId: bezug?.id ?? null,
    nummer: text(nummer),
    datum,
    leistung: leistung || null,
    kontaktId: kontaktId || null,
    wofuer,
    behandlung,
    vorschrift: steuerfrei ? vorschrift : "",
    betraege: betraege ?? [],
    ownAccountId: ownAccountId || null,
  });
  const dauerAngaben = (recurrence: Recurrence) => ({ ...angaben(), recurrence, nextDate: datum, endDate: ende || null });
  const stand = JSON.stringify([wofuer, nummer, kontaktId, eingaben, wiederholen, ende]);
  const [anfang] = useState(stand);
  const geaendert = stand !== anfang;
  const felder = { art, setArt, setBezugId, kunden, setKunden, kontaktId, setKontaktId, datum, setDatum, leistung, setLeistung, nummer, setNummer };
  const wieder = { dauer, intervall, setWiederholen, ende, setEnde, dauerAngaben };
  const weitere = { wofuer, setWofuer, setGewaehlt, vorschrift, setVorschrift, eingaben, setEingaben, setKonto, datei, setDatei };
  return { ...felder, ...weitere, ...wieder, minderbar, bezug, behandlung, betraege, steuerfrei, eltern, ownAccountId, pruefung, angaben, geaendert };
}

type Zustand = ReturnType<typeof useEinnahme>;

function knopf(z: Zustand): string {
  if (z.dauer) return "Speichern";
  if (z.intervall) return "Wiederkehrend anlegen";
  return z.art === "einnahme" ? "Einnahme buchen" : "Minderung buchen";
}

/** Einnahme oder Minderung ohne eigene Rechnung: ein offener Posten wie eine übernommene Rechnung, notfalls mit Eigenbeleg */
export function EinnahmeForm({ vorgaben }: { vorgaben: Vorgaben }) {
  const z = useEinnahme(vorgaben);
  const navigate = useNavigate();
  const erfassen = mitVoranmeldungFrage(alsFormular(useServerFn(einnahmeErfassenFn)), "buchen", ({ status }) => status === "final");
  const dauerSpeichern = useServerFn(saveDauereinnahme);
  const { busy, notice, run } = useAction();
  const [warnung, setWarnung] = useState<UmsatzgrenzeBestaetigung | null>(null);

  const speichern = (bestaetigt?: UmsatzgrenzeBestaetigung) =>
    void run(async () => {
      if (z.intervall) {
        const { grund } = await dauerSpeichern({ data: { id: z.dauer?.id ?? null, angaben: z.dauerAngaben(z.intervall) } });
        // Neu ist sie schon gespeichert, ein zweiter Versuch legte sie doppelt an: Der Grund steht in der Liste an ihr
        if (grund && z.dauer) throw new Error(grund);
        return navigate({ to: "/dauerbelege", ignoreBlocker: true });
      }
      const form = new FormData();
      form.set("angaben", JSON.stringify({ ...z.angaben(), ...(bestaetigt ? { bestaetigt } : {}) }));
      if (z.datei) form.set("file", z.datei);
      const ergebnis = await erfassen({ data: { form } });
      if (ergebnis.status === "final") return navigate({ to: "/rechnungen/$id", params: { id: ergebnis.id }, ignoreBlocker: true });
      const { umsatz, rechnung, grenze, vorjahresumsatz } = ergebnis;
      setWarnung({ umsatz, rechnung, grenze, ...(vorjahresumsatz === undefined ? {} : { vorjahresumsatz }) });
    });

  return (
    <section className="card" aria-label="Angaben zur Einnahme">
      <VerlassenNachfragen geaendert={z.geaendert} />
      <form
        ref={z.pruefung.form}
        noValidate
        className="stack"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (z.pruefung.check()) speichern();
        }}
      >
        {!z.dauer && (
          <Optionsfelder<Art>
            label="Was möchtest du erfassen?"
            options={[
              { value: "einnahme", label: "Einnahme" },
              { value: "minderung", label: "Einnahmenminderung" },
            ]}
            value={z.art}
            onChange={z.setArt}
          />
        )}
        <p className="small muted" style={{ margin: 0 }}>
          {z.art === "einnahme"
            ? "Für Verkäufe ohne Rechnung aus OpenBuch, etwa Tageseinnahmen oder die Abrechnung einer Plattform. Zuschüsse und Erstattungen buchst du direkt am Umsatz in der Bank."
            : "Für Geld, das du zurückgibst oder nicht bekommst, etwa ein Bonus oder eine Kulanzzahlung. Eine Rechnung aus OpenBuch korrigierst du an der Rechnung selbst."}
        </p>
        {z.art === "minderung" && <BezugFeld z={z} />}
        {!z.bezug && <KundeFeld z={z} />}
        <Field label="Wofür" error={z.pruefung.error("wofuer")} hint={z.intervall ? "„Miete {zeitraum}“ wird je Termin zu „Miete Januar 2027“." : undefined}>
          {(control) => <input {...control} value={z.wofuer} maxLength={300} onChange={(e) => z.setWofuer(e.target.value)} />}
        </Field>
        <TerminFelder z={z} />
        <SteuerFelder z={z} kleinunternehmer={vorgaben.kleinunternehmer} />
        {z.eltern && (
          <EigenesKontoWahl
            accounts={vorgaben.erloeskonten}
            category={z.eltern}
            value={z.ownAccountId}
            onChange={z.setKonto}
            label="Erlöskonto"
            leer="Standardkonto"
            hint={null}
          />
        )}
        {!z.intervall && (
          <Field label="Beleg (optional)" hint="PDF oder Foto bis 20 MB. Ohne Datei schreibt OpenBuch einen Eigenbeleg.">
            {(control) => (
              <FilePicker
                {...control}
                accept="application/pdf,image/jpeg,image/png,image/webp,image/heic"
                onChange={(event) => z.setDatei(event.target.files?.[0] ?? null)}
              />
            )}
          </Field>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Speichert …" : knopf(z)}
          </button>
        </div>
      </form>
      {warnung && (
        <UmsatzgrenzeDialog
          warnung={warnung}
          action="übernehmen"
          onClose={() => setWarnung(null)}
          onConfirm={() => {
            setWarnung(null);
            speichern(warnung);
          }}
        >
          <p>Bei Abbruch wird nichts gebucht.</p>
        </UmsatzgrenzeDialog>
      )}
    </section>
  );
}

function KundeFeld({ z }: { z: Zustand }) {
  const [neuerKunde, setNeuerKunde] = useState<string | null>(null);
  return (
    <>
      <Field label="Kunde" hint="Leer: Die Einnahme steht beim Sammelkontakt, etwa für Barverkäufe.">
        {(control) => (
          <ContactCombobox
            {...control}
            rolle="kunde"
            contacts={z.kunden}
            contactId={z.kontaktId}
            placeholder="Diverse Kunden"
            onChoose={z.setKontaktId}
            onCreate={setNeuerKunde}
            onContactSaved={(saved) => z.setKunden((liste) => replaceContactChoice(liste, saved, "kunde"))}
          />
        )}
      </Field>
      <NewContactDialog
        rolle="kunde"
        name={neuerKunde}
        onSaved={(saved) => {
          z.setKunden((liste) => [...liste.filter((k) => k.id !== saved.id), savedAsChoice(saved)]);
          z.setKontaktId(saved.id);
        }}
        onPickExisting={z.setKontaktId}
        onClose={() => setNeuerKunde(null)}
      />
    </>
  );
}

/** Datum und Leistung einer einzelnen Einnahme; mit Intervall der nächste Termin und das Ende */
function TerminFelder({ z }: { z: Zustand }) {
  return (
    <>
      <div className="form-row cols-3">
        <Field label={z.dauer ? "Nächster Termin" : z.intervall ? "Erster Termin" : "Datum"}>
          {(control) => <DatumFeld {...control} value={z.datum} onChange={z.setDatum} required />}
        </Field>
        {!z.intervall && (
          <>
            <Field label="Leistung am" hint="Nur wenn sie an einem anderen Tag war">
              {(control) => <DatumFeld {...control} value={z.leistung} onChange={z.setLeistung} />}
            </Field>
            <Field label="Nummer" hint="Leer: OpenBuch vergibt eine">
              {(control) => <input {...control} value={z.nummer} maxLength={40} onChange={(e) => z.setNummer(e.target.value)} />}
            </Field>
          </>
        )}
        {z.art === "einnahme" && z.intervall && <WiederholenFeld z={z} />}
        {z.intervall && (
          <Field label="Endet nach dem (optional)" error={z.pruefung.error("ende")}>
            {(control) => <DatumFeld {...control} value={z.ende} onChange={z.setEnde} />}
          </Field>
        )}
      </div>
      {z.art === "einnahme" && !z.intervall && <WiederholenFeld z={z} />}
      {z.intervall && (
        <p className="small muted" style={{ margin: 0 }}>
          Zu jedem Termin bucht OpenBuch eine Einnahme mit Eigenbeleg, etwa für eine Miete mit Vertrag. Musst du deinem Kunden eine Rechnung schreiben, nimm
          eine wiederkehrende Rechnung.
        </p>
      )}
    </>
  );
}

function WiederholenFeld({ z }: { z: Zustand }) {
  return (
    <Field label="Wiederholen">
      {(control) => (
        <select {...control} value={z.intervall} onChange={(e) => z.setWiederholen(e.target.value as Recurrence | "")}>
          {!z.dauer && <option value="">Nein, einmalig</option>}
          {RECURRENCE_KEYS.map((r) => (
            <option key={r} value={r}>
              {recurrenceLabel(r)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function BezugFeld({ z }: { z: Zustand }) {
  return (
    <Field label="Mindert" hint="Einnahmen und Rechnungen aus anderen Programmen. Ohne Auswahl steht die Minderung für sich.">
      {(control) => (
        <select {...control} value={z.bezug?.id ?? ""} onChange={(e) => z.setBezugId(e.target.value)}>
          <option value="">Keine bestimmte Rechnung</option>
          {z.minderbar.map((r) => (
            <option key={r.id} value={r.id}>
              {r.number} vom {formatDate(r.issueDate)}, {formatEuro(r.gross)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function SteuerFelder({ z, kleinunternehmer }: { z: Zustand; kleinunternehmer: boolean }) {
  const feld = (satz: BasisPoints, label: string, error?: string) => {
    const brutto = parseEuro(z.eingaben[satz] ?? "");
    const steuer = satz > 0 && brutto && brutto > 0 ? brutto - netOf(brutto, satz, "brutto") : null;
    return (
      <Field key={satz} label={label} error={error} hint={steuer === null ? undefined : `Darin ${formatEuro(steuer)} Umsatzsteuer`}>
        {(control) => (
          <input
            {...control}
            className="amount"
            inputMode="decimal"
            value={z.eingaben[satz] ?? ""}
            onChange={(e) => z.setEingaben({ ...z.eingaben, [satz]: e.target.value })}
          />
        )}
      </Field>
    );
  };
  const fehler = z.pruefung.error("betrag");
  return (
    <>
      {!kleinunternehmer && (
        <Field label="Umsatzsteuer" hint={z.bezug ? "Folgt der geminderten Rechnung." : undefined}>
          {(control) => (
            <select {...control} value={z.behandlung} disabled={Boolean(z.bezug)} onChange={(e) => z.setGewaehlt(e.target.value as Behandlung)}>
              {BEHANDLUNGEN.map((b) => (
                <option key={b} value={b}>
                  {b === "regulaer" ? "Mit Umsatzsteuer (19 % oder 7 %)" : TAX_TREATMENTS[b].label}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {z.steuerfrei && !z.bezug && (
        <Field label="Vorschrift der Steuerbefreiung" error={z.pruefung.error("vorschrift")}>
          {(control) => <input {...control} value={z.vorschrift} maxLength={500} onChange={(e) => z.setVorschrift(e.target.value)} />}
        </Field>
      )}
      {z.behandlung === "regulaer" ? (
        <div className="form-row cols-2">
          {feld(1900, "Betrag mit 19 % Umsatzsteuer", fehler)}
          {feld(700, "Betrag mit 7 % Umsatzsteuer")}
        </div>
      ) : (
        feld(0, "Betrag", fehler)
      )}
    </>
  );
}
