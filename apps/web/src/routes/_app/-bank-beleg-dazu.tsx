import { formatEuro, NOTIZ_MAX_ZEICHEN } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { CategoryCombobox } from "../../components/CategoryCombobox.tsx";
import { BELEG_DATEITYPEN } from "../../components/DocumentUpload.tsx";
import { EigenesKontoWahl } from "../../components/EigenesKontoWahl.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { kategorieAngebot } from "../../components/KategorieFelder.tsx";
import { gruppeVon } from "../../components/KategorieGruppen.ts";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { UploadButton } from "../../components/UploadButton.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { belegZumUmsatzFn, eigenbelegZumUmsatzFn } from "../../server/functions/bank-beleg-dazu.ts";
import { type BankKostenwahl, BankKostenstellenWahl } from "./-bank-kostenstellen.tsx";
import type { Zuordnung } from "./-bank-zuordnung-zustand.ts";

/*
 * Beleg zu einer Abbuchung: hochladen oder fotografieren, dann steht er mit den Angaben des Umsatzes zum Prüfen da und
 * „Buchen und zuordnen“ erledigt beides. Gibt es keinen, schreibt OpenBuch einen Eigenbeleg und ordnet ihn gleich zu.
 */

export function BelegDazu({ z }: { z: Zuordnung }) {
  const { tx, detail, busy } = z;
  const navigate = useNavigate();
  const hochladen = useServerFn(belegZumUmsatzFn);
  const [ohneBeleg, setOhneBeleg] = useState(false);
  const { busy: laedt, notice, run } = useAction();
  const erfasst = useRecht("belege");
  const bucht = useRecht("buchen");
  if (tx.amount >= 0 || tx.open === 0 || !erfasst) return null;

  const senden = ([file]: File[]) => {
    if (!file) return;
    const data = new FormData();
    data.set("transactionId", tx.id);
    data.set("file", file);
    void run(async () => {
      const { id } = await hochladen({ data });
      await navigate({ to: "/belege/$id", params: { id } });
    });
  };
  const gesperrt = busy || laedt;
  return (
    <section className="beleg-dazu" aria-label="Beleg zum Umsatz">
      {detail.offeneBelege.map((b) => (
        <p key={b.id} className="small beleg-dazu-offen">
          <span>
            Beleg hochgeladen, noch nicht gebucht: <strong>{b.supplierName || b.filename}</strong>
            {b.gross > 0 && `, ${formatEuro(b.gross)}`}
          </span>
          <Link to="/belege/$id" params={{ id: b.id }} className="btn btn-sm">
            Beleg prüfen
          </Link>
        </p>
      ))}
      <NoticeBanner notice={notice} />
      {detail.gebuehren && <Gebuehrenrechnung {...detail.gebuehren} />}
      <div className="beleg-dazu-knoepfe">
        <UploadButton
          className="btn btn-sm camera-only"
          accept="image/*"
          capture="environment"
          inputLabel="Beleg fotografieren"
          disabled={gesperrt}
          onFiles={senden}
        >
          Foto aufnehmen
        </UploadButton>
        <UploadButton className="btn btn-sm" accept={BELEG_DATEITYPEN} inputLabel="Belegdatei" disabled={gesperrt} onFiles={senden}>
          {laedt ? "Wird abgelegt …" : detail.gebuehren ? "Gebührenrechnung hochladen" : "Beleg hochladen"}
        </UploadButton>
        {bucht && tx.open === tx.amount && !detail.privatKonto && (
          <button type="button" className="btn btn-sm" disabled={gesperrt} onClick={() => setOhneBeleg(true)}>
            Kein Beleg …
          </button>
        )}
      </div>
      {ohneBeleg && <EigenbelegDialog z={z} onClose={() => setOhneBeleg(false)} />}
    </section>
  );
}

/** Die Rechnung des Dienstleisters gilt für alle Gebühren des Monats, nicht für die eine gewählte */
function Gebuehrenrechnung({ monat, summe, anzahl, steuer, kleinunternehmer }: NonNullable<Zuordnung["detail"]["gebuehren"]>) {
  const eu = steuer === "eu";
  return (
    <div className="small stack" style={{ gap: 4 }}>
      <p style={{ margin: 0 }}>
        <strong>
          Offene Gebühren {monat}: {formatEuro(-summe)}
        </strong>
        {anzahl > 1 && ` in ${anzahl} Zeilen`}. Lade die Rechnung des Dienstleisters über den Monat hoch: OpenBuch ordnet ihr beim Buchen alle zu.
      </p>
      <p className="muted" style={{ margin: 0 }}>
        {eu ? "Sie kommt aus Irland ohne Umsatzsteuer. " : "Kommt sie ohne Umsatzsteuer aus einem anderen EU-Land, wähle am Beleg „§ 13b, EU-Leistung“. "}
        {kleinunternehmer
          ? "Die Umsatzsteuer darauf schuldest du auch als Kleinunternehmer, gibst sie in einer Voranmeldung an und bekommst sie nicht zurück."
          : eu && "Die Umsatzsteuer darauf schuldest du selbst (§ 13b UStG) und ziehst sie gleich wieder als Vorsteuer ab."}
      </p>
    </div>
  );
}

const GRUENDE = ["Beleg verloren", "Automat druckt keinen Beleg", "Beleg nicht erhalten"] as const;

function EigenbelegDialog({ z, onClose }: { z: Zuordnung; onClose: () => void }) {
  const { tx, optionen, runAndAdvance } = z;
  const erstellen = useServerFn(eigenbelegZumUmsatzFn);
  const { kategorieOptionen, kostenstellen, kostenVorgabe } = optionen;
  const kategorien = kategorieAngebot({ ...kategorieOptionen, kategorien: kategorieOptionen.kategorien.filter((k) => k.art === "ausgabe") });
  const [empfaenger, setEmpfaenger] = useState(tx.counterpartyName.slice(0, 200));
  const [wofuer, setWofuer] = useState("");
  const [grund, setGrund] = useState("");
  const [kategorie, setKategorie] = useState("");
  const [ownAccountId, setOwnAccountId] = useState("");
  const [kosten, setKosten] = useState<BankKostenwahl>({});
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({
    empfaenger: empfaenger.trim() ? null : "Gib an, wer das Geld bekommen hat.",
    wofuer: wofuer.trim() ? null : "Gib an, wofür das Geld war.",
    kategorie: kategorie ? null : "Wähle eine Kategorie.",
    grund: grund.trim() ? null : "Gib an, warum es keinen Beleg gibt.",
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const data = { transactionId: tx.id, empfaenger, wofuer, grund, kategorie, ownAccountId: ownAccountId || null, ...kosten } as Parameters<
        typeof erstellen
      >[0]["data"];
      await erstellen({ data });
      onClose();
      await runAndAdvance(async () => {}, true);
    });
  }

  return (
    <FormDialog open title="Ohne Beleg buchen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p style={{ marginBottom: 0 }}>
          OpenBuch schreibt einen Eigenbeleg über {formatEuro(-tx.amount)} vom {formatDate(tx.bookingDate)}, bucht ihn und ordnet ihn dem Umsatz zu. Vorsteuer
          gibt es daraus nicht, dafür bräuchtest du eine Rechnung.
        </p>
        <Field label="Bezahlt an" error={error("empfaenger")}>
          {(control) => <input {...control} maxLength={200} value={empfaenger} onChange={(e) => setEmpfaenger(e.target.value)} />}
        </Field>
        <Field label="Wofür" error={error("wofuer")}>
          {(control) => <input {...control} maxLength={200} value={wofuer} onChange={(e) => setWofuer(e.target.value)} />}
        </Field>
        <Field label="Kategorie" error={error("kategorie")}>
          {(control) => (
            <CategoryCombobox
              {...control}
              categories={kategorien}
              gruppe={gruppeVon}
              sortieren={false}
              value={kategorie}
              onChoose={(wert) => {
                setKategorie(wert);
                setOwnAccountId("");
              }}
            />
          )}
        </Field>
        <EigenesKontoWahl accounts={kategorieOptionen.ownAccounts ?? []} category={kategorie} value={ownAccountId} onChange={setOwnAccountId} />
        <BankKostenstellenWahl kostenstellen={kostenstellen} wert={kosten} vorgabe={kostenVorgabe} onChange={setKosten} />
        <Field label="Warum gibt es keinen Beleg?" error={error("grund")}>
          {(control) => (
            <>
              <input {...control} maxLength={NOTIZ_MAX_ZEICHEN} list="eigenbeleg-gruende" value={grund} onChange={(e) => setGrund(e.target.value)} />
              <datalist id="eigenbeleg-gruende">
                {GRUENDE.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Buchen und zuordnen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
