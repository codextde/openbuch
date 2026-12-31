import { auslagenSumme, formatEuro, isPersonengesellschaft, REISEPOSTEN, REISEPOSTEN_KEYS } from "@haben/core";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { reiseBuchenFn, reiseLoeschenFn, reiseSpeichernFn } from "../../server/functions/reisen.ts";
import { Reisefahrten } from "./Reisefahrten.tsx";
import { ReiseKopf } from "./ReiseKopf.tsx";
import { Reiseausgaben, Reisebelege } from "./Reisekosten.tsx";
import { Reisetage } from "./Reisetage.tsx";
import { type Formulardaten, type ReiseZustand, useReise } from "./use-reise.ts";
import { ausgabeFehler, auslageFehler, eingabeVon, ERST_BEIM_BUCHEN, fahrtFehler, kopfFehler } from "./zustand.ts";

/* „Reise erfassen“: rechnet beim Tippen mit, speichert als Entwurf oder bucht */

const zeilenfehler = (key: string, fehler: Record<string, string | null>) => Object.entries(fehler).map(([feld, text]) => [`${key}.${feld}`, text] as const);

function alleFehler({ f, belege }: ReiseZustand, data: Formulardaten): Record<string, string | null> {
  const rechnung = (documentId: string) => belege.find((b) => b.documentId === documentId)?.datum ?? "";
  return {
    ...kopfFehler(f, { gbr: isPersonengesellschaft(data.rechtsform), today: data.today }),
    ...Object.fromEntries([
      ...f.fahrten.flatMap((x) => zeilenfehler(x.key, fahrtFehler(x, f))),
      ...f.ausgaben.flatMap((x) => zeilenfehler(x.key, ausgabeFehler(x, data.today))),
      ...(f.reisender === "inhaber" ? f.belege : []).flatMap((x) => zeilenfehler(x.documentId, auslageFehler(x, rechnung(x.documentId), data.today))),
    ]),
  };
}

function Zusammen({ z }: { z: ReiseZustand }) {
  const titel = useId();
  const { abrechnung, f, belege, hinweise } = z;
  const ausgelegt = belege.flatMap((b) => {
    const wahl = f.belege.find((x) => x.documentId === b.documentId);
    return wahl ? [{ betrag: b.offen ?? b.betrag, ausgelegt: wahl.ausgelegt }] : [];
  });
  const auslagen = auslagenSumme(ausgelegt);
  const zeilen = [
    ...REISEPOSTEN_KEYS.map((p) => ({ name: REISEPOSTEN[p], betrag: abrechnung.summen[p] })),
    { name: "Ausgelegte Belege", betrag: auslagen },
  ].filter((x) => x.betrag !== 0);
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Zusammen</h2>
      <dl className="reise-zusammen">
        {zeilen.map((x) => (
          <div key={x.name}>
            <dt>{x.name}</dt>
            <dd className="amount">{formatEuro(x.betrag)}</dd>
          </div>
        ))}
        <div className="reise-gesamt">
          <dt>{f.reisender === "mitarbeiter" ? "Auszuzahlen" : "Summe"}</dt>
          <dd className="amount">
            <span role="status">{formatEuro(abrechnung.gesamt + auslagen)}</span>
          </dd>
        </div>
      </dl>
      {hinweise.map((h) => (
        <p key={h} className="small muted">
          {h}
        </p>
      ))}
    </section>
  );
}

function useAktionen(z: ReiseZustand) {
  const navigate = useNavigate();
  const router = useRouter();
  const [speichern, buchen, loeschen] = [useServerFn(reiseSpeichernFn), useServerFn(reiseBuchenFn), useServerFn(reiseLoeschenFn)];
  const { busy, notice, run } = useAction();
  const { id } = z.f;
  const zurReise = async () => {
    await router.invalidate();
    await navigate({ to: "/reisekosten/$id", params: { id } });
  };
  return {
    ...{ busy, notice },
    speichern: () => run(() => speichern({ data: eingabeVon(z.f) }).then(zurReise)),
    buchen: () => run(() => buchen({ data: eingabeVon(z.f) }).then(zurReise)),
    loeschen: () =>
      run(async () => {
        await loeschen({ data: id });
        await router.invalidate();
        await navigate({ to: "/reisekosten" });
      }),
  };
}

export function ReiseForm({ data, kopie = false }: { data: Formulardaten; kopie?: boolean }) {
  const z = useReise(data, kopie);
  const aktionen = useAktionen(z);
  const [geprueft, setGeprueft] = useState(false);
  const [loeschen, setLoeschen] = useState(false);
  const fehler = alleFehler(z, data);
  const { form, error, check } = useSubmitCheck(fehler);
  // Was schon an einem Feld steht, braucht keine zweite Meldung
  const probleme = geprueft && !Object.values(fehler).some(Boolean) ? z.probleme : [];
  const zeile = (key: string) => (feld: string) => error(`${key}.${feld}`);
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    setGeprueft(true);
    if (check() && z.probleme.length === 0) void aktionen.buchen();
  };
  return (
    <form ref={form} className="card form-card reise-form" onSubmit={absenden} aria-label="Reise" noValidate>
      <fieldset className="fieldset-plain" disabled={aktionen.busy}>
        <ReiseKopf z={z} data={data} error={error} />
        <Reisetage z={z} />
        <Reisefahrten z={z} fehler={zeile} />
        <Reisebelege z={z} fehler={zeile} />
        <Reiseausgaben z={z} fehler={zeile} />
        <Zusammen z={z} />
      </fieldset>
      <div className="reise-ende">
        {probleme.map((p) => (
          <p key={p} className="banner" role="alert">
            {p}
          </p>
        ))}
        <NoticeBanner notice={aktionen.notice} />
      </div>
      <div className="actions form-footer">
        {data.vorhanden !== null && !kopie && (
          <button type="button" className="btn btn-danger" disabled={aktionen.busy} onClick={() => setLoeschen(true)}>
            Entwurf löschen
          </button>
        )}
        {/* Ein Entwurf darf Lücken haben, die erst das Buchen anmahnt */}
        <button type="button" className="btn" disabled={aktionen.busy} onClick={() => check(ERST_BEIM_BUCHEN) && void aktionen.speichern()}>
          Als Entwurf speichern
        </button>
        <button type="submit" className="btn btn-primary" disabled={aktionen.busy}>
          Buchen
        </button>
      </div>
      <ConfirmDialog
        open={loeschen}
        title="Entwurf löschen?"
        confirmLabel="Löschen"
        danger
        gesperrt={aktionen.busy}
        onConfirm={aktionen.loeschen}
        onClose={() => setLoeschen(false)}
      >
        Die Reise ist noch nicht gebucht. Ihre Belege bleiben unter „Belege“.
      </ConfirmDialog>
    </form>
  );
}
