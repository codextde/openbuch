import { formatEuro } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ChangeEvent, type FormEvent, useId, useRef, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { alsFormular } from "../../openbuch/voranmeldung-formular.ts";
import { lohnbuchungBuchenFn, lohnbueroDateiFn } from "../../server/functions/lohnbuero.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { UploadButton } from "../UploadButton.tsx";
import { DateiDialog, type Lohndatei } from "./DateiDialog.tsx";
import { monatTitel } from "./posten.ts";
import { type FormularDaten, type LohnbuchungFormular, useLohnbuchung } from "./use-lohnbuchung.ts";
import { firmaImMonat, formFehler } from "./zeilen.ts";
import { ZeilenBlock } from "./ZeilenBlock.tsx";

/*
 * Formular der Lohnbuchung aus der Abrechnung eines Lohnbüros: Monat, Kosten, was zu zahlen ist, Unterlagen. Beim Buchen kann der
 * Server nachfragen (Hinweise), etwa wenn es für den Monat schon eine Buchung gibt.
 */

type Hinweis = Extract<Awaited<ReturnType<typeof lohnbuchungBuchenFn>>, { ok: false }>["hinweise"][number];

/** Woher die Zeilen kommen, damit niemand die Beträge des Vormonats für die des neuen hält */
function HerkunftHinweis({ f }: { f: LohnbuchungFormular }) {
  if (f.fehlend.length > 0) {
    return (
      <p className="banner" role="note">
        {f.fehlend.length === 1 ? `Die Kostenstelle ${f.fehlend[0]} gibt es` : `Die Kostenstellen ${f.fehlend.join(", ")} gibt es`} in OpenBuch nicht. Wähle bei
        diesen Zeilen eine andere oder keine.
      </p>
    );
  }
  if (f.herkunft?.art === "datei") {
    return (
      <p className="banner banner-info" role="status">
        Zeilen aus „{f.herkunft.name}“ übernommen. Die Datei hängt nach dem Buchen an der Lohnbuchung.
      </p>
    );
  }
  if (f.herkunft?.art === "vorlage") {
    return (
      <div className="banner banner-info banner-aktion" role="note">
        <span>Zeilen und Beträge aus {monatTitel(f.herkunft.monat)}. Ändere, was in diesem Monat anders ist.</span>
        <button type="button" className="btn btn-sm" onClick={f.betraegeLeeren}>
          Beträge leeren
        </button>
      </div>
    );
  }
  return null;
}

function Kopf({ f, korrektur, error }: { f: LohnbuchungFormular; korrektur: boolean; error: (key: string) => string | undefined }) {
  const titel = useId();
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Abrechnung</h2>
      <div className="form-grid">
        <Field label="Monat" hint="Gebucht wird am letzten Tag des Monats" error={error("monat")}>
          {(control) => <MonthPicker {...control} value={f.monat} onChange={f.monatWaehlen} />}
        </Field>
        <Field label="Zahltag" hint="Bis dahin steht die Auszahlung in der Liquiditätsvorschau" error={error("zahltag")}>
          {(control) => <DatumFeld {...control} value={f.zahltag} onChange={f.setZahltag} required />}
        </Field>
        <Field label="Bezeichnung" hint="Nur bei einem weiteren Lauf im selben Monat, etwa „Nachberechnung“">
          {(control) => <input {...control} value={f.bezeichnung} maxLength={80} onChange={(e) => f.setBezeichnung(e.target.value)} />}
        </Field>
      </div>
      {korrektur && (
        <Field label="Grund der Korrektur" hint="Steht am Storno der alten Buchung" error={error("grund")}>
          {(control) => <input {...control} value={f.grund} maxLength={500} onChange={(e) => f.setGrund(e.target.value)} required />}
        </Field>
      )}
    </section>
  );
}

/** Gleichstand beider Seiten; bucht erst, wenn nichts mehr fehlt */
function Gleichstand({ f, id, fehler }: { f: LohnbuchungFormular; id: string; fehler: string | undefined }) {
  const { soll, haben, differenz } = f.summen;
  const offen = soll !== 0 || haben !== 0;
  return (
    <p id={id} className={fehler ? "field-error" : "small muted"} role="status" tabIndex={-1}>
      {fehler ??
        (!offen
          ? "Trage die Summen aus der Abrechnung ein. Beide Seiten müssen gleich sein."
          : differenz === 0
            ? `Beide Seiten sind gleich: ${formatEuro(soll)}.`
            : `Noch ${formatEuro(Math.abs(differenz))} Unterschied: ${differenz > 0 ? "Unter „Zu zahlen und einbehalten“" : "Unter „Kosten“"} fehlt etwas.`)}
    </p>
  );
}

function angabenVon(f: LohnbuchungFormular, ersetztId: string | null, gesehen: Hinweis["art"][]) {
  return {
    id: f.id,
    monat: f.monat,
    zahltag: f.zahltag,
    bezeichnung: f.bezeichnung.trim(),
    quelle: f.quelle,
    zeilen: f.gebucht,
    korrektur: ersetztId ? { id: ersetztId, grund: f.grund.trim() } : null,
    gesehen,
  };
}

/** Datei wählen, lesen lassen und im Dialog zuordnen */
function useDatei() {
  const lesen = useServerFn(lohnbueroDateiFn);
  const { busy, notice, run } = useAction();
  const [gelesen, setGelesen] = useState<{ file: File; datei: Lohndatei } | null>(null);
  const waehlen = ([file]: File[]) =>
    file &&
    run(async () => {
      const data = new FormData();
      data.set("file", file);
      setGelesen({ file, datei: await lesen({ data }) });
    });
  return { busy, notice, gelesen, schliessen: () => setGelesen(null), waehlen };
}

export function LohnbuchungForm({ data }: { data: FormularDaten }) {
  const navigate = useNavigate();
  const router = useRouter();
  const buchen = mitVoranmeldungFrage(alsFormular(useServerFn(lohnbuchungBuchenFn)), "buchen", ({ ok }) => ok);
  const f = useLohnbuchung(data);
  const datei = useDatei();
  const { busy, notice, run } = useAction();
  const [unterlagen, setUnterlagen] = useState<File[]>([]);
  const [hinweise, setHinweise] = useState<Hinweis[]>([]);
  const knopf = useRef<HTMLButtonElement>(null);
  const gleichstandId = useId();
  const firma = firmaImMonat(data.firma, f.monat || data.vorlage.monat);
  const { felder, buchung } = formFehler(f.zeilen, firma);
  const korrektur = data.ersetzt !== null;
  const { form, error, check } = useSubmitCheck<string>({
    monat: f.monat ? null : "Wähle den Monat.",
    zahltag: f.zahltag ? null : "Trage den Tag der Auszahlung ein.",
    grund: korrektur && f.grund.trim().length < 3 ? "Nenne den Grund der Korrektur." : null,
    ...felder,
    buchung,
  });

  const absenden = (gesehen: Hinweis["art"][]) =>
    void run(async () => {
      const formular = new FormData();
      formular.set("angaben", JSON.stringify(angabenVon(f, data.ersetzt?.id ?? null, gesehen)));
      for (const datei of [...(f.importDatei ? [f.importDatei] : []), ...unterlagen]) formular.append("file", datei);
      const ergebnis = await buchen({ data: { form: formular } });
      if (!ergebnis.ok) {
        setHinweise(ergebnis.hinweise);
        return;
      }
      await router.invalidate();
      await navigate({ to: "/lohn/buchungen/$id", params: { id: ergebnis.id } });
    });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (check()) absenden([]);
    // Fehlt nur der Gleichstand, hat kein Feld einen Fehler: Der Fokus geht auf den Satz, der den Unterschied nennt
    else if (buchung && f.monat && f.zahltag) document.getElementById(gleichstandId)?.focus();
  };
  const block = { zeilen: f.zeilen, firma, stellen: data.kostenstellen, aendern: f.aendern, entfernen: f.entfernen, meldung: error };

  return (
    <form ref={form} className="card form-card" onSubmit={onSubmit} noValidate aria-label={korrektur ? "Lohnbuchung korrigieren" : "Lohn buchen"}>
      <div className="form-card-head">
        <div className="lohndatei">
          <p className="small muted">Hast du einen DATEV-Buchungsstapel oder eine CSV vom Lohnbüro? Dann füllt OpenBuch die Zeilen daraus.</p>
          <UploadButton accept=".csv,.txt,text/csv,text/plain" inputLabel="Datei des Lohnbüros" disabled={datei.busy || busy} onFiles={datei.waehlen}>
            {datei.busy ? "Liest …" : "Datei einlesen"}
          </UploadButton>
        </div>
        <NoticeBanner notice={datei.notice} />
        <HerkunftHinweis f={f} />
      </div>
      <Kopf f={f} korrektur={korrektur} error={error} />
      <ZeilenBlock
        {...block}
        seite="soll"
        titel="Kosten"
        hinweis="Bruttolöhne und was du als Arbeitgeber dazu zahlst. Zeilen ohne Betrag bucht OpenBuch nicht."
        summe={f.summen.soll}
        hinzufuegen={() => f.hinzufuegen("soll")}
      />
      <ZeilenBlock
        {...block}
        seite="haben"
        titel="Zu zahlen und einbehalten"
        hinweis="Nettolöhne, Finanzamt und Krankenkassen, dazu Einbehalte, Sachbezüge und Erstattungen."
        summe={f.summen.haben}
        hinzufuegen={() => f.hinzufuegen("haben")}
      />
      <section className="form-section" aria-labelledby={`${gleichstandId}-unterlagen`}>
        <h2 id={`${gleichstandId}-unterlagen`}>Unterlagen</h2>
        <Field label="Lohnjournal oder Buchungsbeleg" hint="PDF oder Bild, freiwillig. Du kannst sie auch später anhängen.">
          {(control) => (
            <FilePicker
              {...control}
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e: ChangeEvent<HTMLInputElement>) => setUnterlagen([...(e.target.files ?? [])])}
            />
          )}
        </Field>
      </section>
      <div className="lohnbuchung-ende">
        <Gleichstand f={f} id={gleichstandId} fehler={error("buchung")} />
        <NoticeBanner notice={notice} />
      </div>
      <div className="actions form-footer">
        <button ref={knopf} type="submit" className="btn btn-primary" disabled={busy} aria-describedby={gleichstandId}>
          {korrektur ? "Stornieren und neu buchen" : "Buchen"}
        </button>
      </div>
      {datei.gelesen && (
        <DateiDialog
          file={datei.gelesen.file}
          start={datei.gelesen.datei}
          firma={firma}
          gemerkt={data.zuordnung}
          monat={f.monat}
          onClose={datei.schliessen}
          onUebernehmen={(uebernahme) => {
            f.uebernehmen(datei.gelesen!.file, uebernahme);
            datei.schliessen();
          }}
        />
      )}
      <ConfirmDialog
        open={hinweise.length > 0}
        title={`Lohn ${monatTitel(f.monat || data.vorlage.monat)} trotzdem buchen?`}
        confirmLabel="Trotzdem buchen"
        facts={[{ label: "Gesamtkosten", value: formatEuro(f.summen.soll), strong: true }]}
        fokusDanach={knopf}
        onConfirm={() => absenden(hinweise.map((h) => h.art))}
        onClose={() => setHinweise([])}
      >
        {hinweise.map((h) => (
          <p key={h.art}>{h.text}</p>
        ))}
      </ConfirmDialog>
    </form>
  );
}
