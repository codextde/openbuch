import { amountError, type DirektKategorie, formatEuro, istOss, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { KategorieFelder, kategorieWahlFuer, type KategorieWahl } from "../../components/KategorieFelder.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { regelTrefferFn, speichereRegelFn } from "../../server/functions/bank-abgleich.ts";
import { BankKostenstellenWahl } from "./-bank-kostenstellen.tsx";
import { type RegelDaten, type RegelEntwurf, regelArten } from "./-bank-regel.ts";

/* Formular einer Regel; darunter stehen die offenen Umsätze, die sie jetzt trifft */

const grenze = (text: string) => (text.trim() ? parseEuro(text) : null);
const grenzeFehler = (text: string) => (text.trim() ? amountError(text) : null);

export function RegelDialog({ data, entwurf, onClose }: { data: RegelDaten; entwurf: RegelEntwurf; onClose: () => void }) {
  const speichern = useServerFn(speichereRegelFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [r, setR] = useState(entwurf);
  const setze = (teil: Partial<RegelEntwurf>) => setR((alt) => ({ ...alt, ...teil }));
  const vorzeichen = r.richtung === "eingang" ? 1 : -1;
  const options = {
    kategorien: data.kategorien.filter((k) => k.art === (r.richtung === "eingang" ? "einnahme" : "ausgabe") && k.value !== "steuerfrei" && !istOss(k.value)),
    kleinunternehmer: data.kleinunternehmer,
    ownAccounts: data.ownAccounts,
  };
  const wahl: KategorieWahl =
    r.kategorie === null
      ? kategorieWahlFuer(options, vorzeichen)
      : { kategorie: r.kategorie as DirektKategorie, steuersatz: r.steuersatz ?? 0, ...(r.ownAccountId && { ownAccountId: r.ownAccountId }) };
  const ohneText = !r.gegenpartei.trim() && !r.zweck.trim();
  const { form, check, error } = useSubmitCheck(
    {
      gegenpartei: ohneText ? "Gib einen Namen oder einen Text im Verwendungszweck an." : null,
      von: grenzeFehler(r.von),
      bis: grenzeFehler(r.bis) ?? ((grenze(r.von) ?? 0) > (grenze(r.bis) ?? Infinity) ? "Liegt unter dem niedrigsten Betrag." : null),
    },
    { feldregeln: true },
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const { von, bis, ...regel } = r;
    void run(async () => {
      const buchung = r.art === "kategorie" ? { kategorie: wahl.kategorie, steuersatz: wahl.steuersatz, ownAccountId: wahl.ownAccountId ?? null } : {};
      await speichern({ data: { ...regel, ...buchung, betragVon: grenze(von), betragBis: grenze(bis) } });
      await router.invalidate();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title={r.id ? "Regel ändern" : "Neue Regel"} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <Field label="Name der Regel">
          {(control) => (
            <input {...control} required maxLength={100} value={r.name} onChange={(e) => setze({ name: e.target.value })} placeholder="Kontoführung" />
          )}
        </Field>
        <Merkmale r={r} setze={setze} data={data} error={error} />
        <Treffer r={r} />
        <Field label="Buchen als">
          {(control) => (
            <select {...control} value={r.art} onChange={(e) => setze({ art: e.target.value as RegelEntwurf["art"] })}>
              {regelArten(r.richtung, data.mitPrivat).map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {r.art === "kategorie" && (
          <KategorieFelder
            options={options}
            value={wahl}
            amount={null}
            onChange={(neu) => setze({ kategorie: neu.kategorie, steuersatz: neu.steuersatz, ownAccountId: neu.ownAccountId ?? null })}
          />
        )}
        {r.art !== "privat" && <BankKostenstellenWahl kostenstellen={data.kostenstellen} wert={r} onChange={(kosten) => setze(kosten)} />}
        <Automatik r={r} setze={setze} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Regel speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type Setze = (teil: Partial<RegelEntwurf>) => void;

function Merkmale({
  r,
  setze,
  data,
  error,
}: {
  r: RegelEntwurf;
  setze: Setze;
  data: RegelDaten;
  error: (feld: "gegenpartei" | "von" | "bis") => string | undefined;
}) {
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Umsätze">
          {(control) => (
            <select
              {...control}
              value={r.richtung}
              onChange={(e) =>
                setze({ richtung: e.target.value as RegelEntwurf["richtung"], art: "kategorie", kategorie: null, steuersatz: null, ownAccountId: null })
              }
            >
              <option value="ausgang">Ausgänge</option>
              <option value="eingang">Eingänge</option>
            </select>
          )}
        </Field>
        <Field label="Konto">
          {(control) => (
            <select {...control} value={r.bankAccountId ?? ""} onChange={(e) => setze({ bankAccountId: e.target.value || null })}>
              <option value="">Alle Konten</option>
              {data.konten.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <Field label="Name enthält" hint="Mehrere Namen mit Komma trennen. Einer davon genügt." error={error("gegenpartei")}>
        {(control) => <input {...control} maxLength={500} value={r.gegenpartei} onChange={(e) => setze({ gegenpartei: e.target.value })} />}
      </Field>
      <Field label="Verwendungszweck enthält">
        {(control) => <input {...control} maxLength={500} value={r.zweck} onChange={(e) => setze({ zweck: e.target.value })} />}
      </Field>
      <div className="form-row cols-2">
        <Field label="Betrag von (€)" error={error("von")}>
          {(control) => <input {...control} inputMode="decimal" value={r.von} onChange={(e) => setze({ von: e.target.value })} placeholder="egal" />}
        </Field>
        <Field label="Betrag bis (€)" error={error("bis")}>
          {(control) => <input {...control} inputMode="decimal" value={r.bis} onChange={(e) => setze({ bis: e.target.value })} placeholder="egal" />}
        </Field>
      </div>
    </>
  );
}

function Automatik({ r, setze }: { r: RegelEntwurf; setze: Setze }) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <label className="checkbox">
        <input type="checkbox" checked={r.automatisch} onChange={(e) => setze({ automatisch: e.target.checked })} />
        Neue Umsätze ohne Klick buchen
      </label>
      {r.automatisch && (
        <p className="muted small" style={{ margin: 0 }}>
          Gilt für Umsätze, die ab jetzt dazukommen; ältere bleiben ein Vorschlag. Schon gemeldete Monate bucht OpenBuch nicht selbst. Unter Bank zeigt der
          Filter „Automatisch zugeordnet“, was so gebucht ist.
        </p>
      )}
      <label className="checkbox">
        <input type="checkbox" checked={!r.aktiv} onChange={(e) => setze({ aktiv: !e.target.checked })} />
        Regel pausieren
      </label>
    </div>
  );
}

type Trefferliste = Awaited<ReturnType<typeof regelTrefferFn>>;

/** Nach der Tipp-Pause: welche offenen Umsätze die Regel jetzt trifft */
function Treffer({ r }: { r: RegelEntwurf }) {
  const suchen = useServerFn(regelTrefferFn);
  const [treffer, setTreffer] = useState<Trefferliste | null>(null);
  const { richtung, gegenpartei, zweck, von, bis, bankAccountId } = r;
  const gueltig = Boolean(gegenpartei.trim() || zweck.trim()) && !grenzeFehler(von) && !grenzeFehler(bis);
  useEffect(() => {
    if (!gueltig) {
      setTreffer(null);
      return;
    }
    const lauf = { gilt: true };
    const uhr = setTimeout(() => {
      suchen({ data: { richtung, gegenpartei, zweck, betragVon: grenze(von), betragBis: grenze(bis), bankAccountId } }).then(
        (neu) => lauf.gilt && setTreffer(neu),
        () => lauf.gilt && setTreffer(null),
      );
    }, 300);
    return () => {
      lauf.gilt = false;
      clearTimeout(uhr);
    };
  }, [gueltig, suchen, richtung, gegenpartei, zweck, von, bis, bankAccountId]);
  if (!treffer) return null;
  return (
    <div className="regel-treffer" role="status">
      <div className="section-label">
        {treffer.anzahl === 0 ? "Trifft gerade keinen offenen Umsatz" : `Trifft ${treffer.anzahl} offene${treffer.anzahl === 1 ? "n Umsatz" : " Umsätze"}`}
      </div>
      {treffer.neueste.map((u) => (
        <div key={u.id} className="regel-treffer-zeile">
          <span>
            {formatDate(u.bookingDate)} · {u.counterpartyName || u.purpose}
          </span>
          <span className="amount">{formatEuro(u.amount)}</span>
        </div>
      ))}
    </div>
  );
}
