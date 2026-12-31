import { uvBezeichnung } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getUnfallversicherung, loescheTarifstelleFn, saveTarifstelleFn } from "../../server/functions/lohn-unfallversicherung.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { KartenKopf } from "../lohn/KartenKopf.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

export type UvSeite = Awaited<ReturnType<typeof getUnfallversicherung>>;
type Tarifstelle = UvSeite["tarifstellen"][number];

const jahrOk = (t: string) => /^20\d\d$/.test(t.trim());

function TarifstelleDialog({ stelle, jahr, onClose }: { stelle: Tarifstelle | null; jahr: number; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveTarifstelleFn);
  const loeschen = useServerFn(loescheTarifstelleFn);
  const { busy, notice, run } = useAction();
  const [nummer, setNummer] = useState(stelle?.nummer ?? "");
  const [name, setName] = useState(stelle?.name ?? "");
  const [ab, setAb] = useState(String(stelle?.abJahr ?? jahr));
  const [bis, setBis] = useState(String(stelle?.bisJahr ?? ""));
  const pruefung = useSubmitCheck({
    nummer: nummer.trim() ? null : "Trag die Nummer aus dem Bescheid ein.",
    ab: jahrOk(ab) ? null : "Trag das Jahr mit vier Ziffern ein.",
    bis: bis.trim() === "" || (jahrOk(bis) && bis >= ab) ? null : "Trag ein Jahr ab dem ersten ein, oder lass das Feld leer.",
  });
  const fertig = async (arbeit: () => Promise<unknown>) => {
    await run(async () => {
      await arbeit();
      await router.invalidate({ sync: true });
      onClose();
    });
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void fertig(() => speichern({ data: { id: stelle?.id ?? null, nummer, name, abJahr: Number(ab), bisJahr: bis.trim() ? Number(bis) : null } }));
  }
  return (
    <FormDialog open title={stelle ? "Gefahrtarifstelle ändern" : "Gefahrtarifstelle anlegen"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <div className="form-row cols-2">
          <Field label="Nummer" error={pruefung.error("nummer")}>
            {(control) => <input {...control} value={nummer} onChange={(e) => setNummer(e.target.value)} className="mono" maxLength={8} autoComplete="off" />}
          </Field>
          <Field label="Bezeichnung" hint="Freiwillig, zum Beispiel Büro">
            {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Gilt ab dem Jahr" error={pruefung.error("ab")}>
            {(control) => <input {...control} value={ab} onChange={(e) => setAb(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" />}
          </Field>
          <Field label="Bis zum Jahr" hint="Leer, solange der Bescheid gilt" error={pruefung.error("bis")}>
            {(control) => <input {...control} value={bis} onChange={(e) => setBis(e.target.value)} inputMode="numeric" maxLength={4} autoComplete="off" />}
          </Field>
        </div>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {stelle && (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void fertig(() => loeschen({ data: stelle.id }))}>
              Löschen
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

const gilt = (t: Tarifstelle) => (t.bisJahr === null ? `seit ${t.abJahr}` : t.bisJahr === t.abJahr ? `nur ${t.abJahr}` : `${t.abJahr} bis ${t.bisJahr}`);

export function Tarifstellen({ data }: { data: UvSeite }) {
  const [offen, setOffen] = useState<{ stelle: Tarifstelle | null } | null>(null);
  return (
    <section className="card stack" aria-labelledby="tarif-heading">
      <KartenKopf id="tarif-heading" titel="Gefahrtarifstellen">
        <button type="button" className="btn btn-sm" onClick={() => setOffen({ stelle: null })}>
          Anlegen
        </button>
      </KartenKopf>
      {data.tarifstellen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine. Sie stehen im Veranlagungsbescheid der Berufsgenossenschaft, zum Beispiel eine für die Werkstatt und eine für das Büro.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {data.tarifstellen.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{uvBezeichnung(t)}</strong>
                <p className="small muted">{gilt(t)}</p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ stelle: t })}>
                Ändern<span className="visually-hidden">: {uvBezeichnung(t)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {offen && <TarifstelleDialog key={offen.stelle?.id ?? "neu"} stelle={offen.stelle} jahr={data.jahr} onClose={() => setOffen(null)} />}
    </section>
  );
}
