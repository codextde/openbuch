import { currentMonth, currentYear, MINIJOB_ZENTRALE } from "@haben/core";
import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { z } from "zod/mini";
import { ConfirmDialog } from "../../../../components/ConfirmDialog.tsx";
import { FormDialog } from "../../../../components/FormDialog.tsx";
import { KasseForm, NEUE_KASSE } from "../../../../components/lohn/KasseForm.tsx";
import { satzLesen, satzText, satzTexte } from "../../../../components/lohn/kassensatz.ts";
import { KassensatzFelder } from "../../../../components/lohn/KassensatzFelder.tsx";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { formatMonthLabel, formatMonthValue } from "../../../../lib/month-picker.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { useAction } from "../../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../../lib/use-submit-check.ts";
import { getKrankenkasse, getKrankenkassen, loescheKassensatzFn, loescheKrankenkasseFn, saveKassensatzFn } from "../../../../server/functions/krankenkassen.ts";

/* Eine Krankenkasse anlegen (`neu`) oder bearbeiten: Angaben, Zahlung und der Verlauf ihrer Sätze */

export const Route = createFileRoute("/_app/lohn/krankenkassen/$id")({
  validateSearch: z.object({ aus: z.optional(z.string()) }),
  loaderDeps: ({ search }) => ({ aus: search.aus }),
  loader: async ({ params, deps }) => {
    if (params.id === "neu") {
      const vorlage = deps.aus ? (await getKrankenkassen({ data: { jahr: currentYear() } })).ohneEintrag.find((k) => k.betriebsnummer === deps.aus) : null;
      return { kasse: null, vorlage: vorlage ?? null };
    }
    const kasse = await getKrankenkasse({ data: params.id });
    if (!kasse) throw notFound();
    return { kasse, vorlage: null };
  },
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(loaderData?.kasse?.name ?? "Krankenkasse anlegen") }] }),
  component: KrankenkassePage,
});

type Kasse = NonNullable<Awaited<ReturnType<typeof getKrankenkasse>>>;

/** Januar des nächsten Jahres, wenn das Jahr fast vorbei ist, sonst der laufende Monat */
function vorgeschlagenerMonat(): string {
  const { year, month } = currentMonth();
  return month >= 11 ? formatMonthValue(year + 1, 1) : formatMonthValue(year, month);
}

function SaetzeDialog({ kasse, onClose }: { kasse: Kasse; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveKassensatzFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState(() => satzTexte(kasse.saetze.at(-1) ?? null, vorgeschlagenerMonat()));
  const { werte, fehler } = satzLesen(t);
  const pruefung = useSubmitCheck(fehler);
  const ersetzt = kasse.saetze.some((s) => s.gueltigAb === werte.gueltigAb);

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { ...werte, kasseId: kasse.id } });
      await router.invalidate({ sync: true });
      onClose();
    });
  }

  return (
    <FormDialog open title={`Sätze ${kasse.name}`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden}>
        <KassensatzFelder t={t} setT={setT} error={pruefung.error} />
        {ersetzt && (
          <p className="field-hint" style={{ margin: 0 }}>
            Ab {formatMonthLabel(t.monat)} stehen schon Sätze; sie werden ersetzt.
          </p>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Sätze speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function Saetze({ kasse }: { kasse: Kasse }) {
  const router = useRouter();
  const loeschen = useServerFn(loescheKassensatzFn);
  const { busy, notice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const [fragen, setFragen] = useState<string | null>(null);
  const monat = (gueltigAb: string) => formatMonthLabel(gueltigAb.slice(0, 7));
  return (
    <section className="card stack" aria-labelledby="saetze-heading">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h2 id="saetze-heading" style={{ margin: 0 }}>
          Sätze
        </h2>
        <button type="button" className="btn" onClick={() => setOffen(true)}>
          Neue Sätze eintragen
        </button>
      </div>
      <ul className="lohn-verlauf">
        {[...kasse.saetze].reverse().map((s, i) => (
          <li key={s.id}>
            <div>
              <strong>Ab {monat(s.gueltigAb)}</strong>
              <p className="small">{satzText(s)}</p>
            </div>
            {i < kasse.saetze.length - 1 && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setFragen(s.id)}>
                Löschen<span className="visually-hidden"> ab {monat(s.gueltigAb)}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ margin: 0 }}>
        Festgeschriebene Abrechnungen behalten ihre Sätze. Weicht ein festgeschriebener Monat davon ab, steht das auf der Lohnseite an der Abrechnung.
      </p>
      <NoticeBanner notice={notice} />
      {offen && <SaetzeDialog kasse={kasse} onClose={() => setOffen(false)} />}
      <ConfirmDialog
        open={fragen !== null}
        title={`Sätze ab ${monat(kasse.saetze.find((s) => s.id === fragen)?.gueltigAb ?? "2026-01")} löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() =>
          void run(async () => {
            await loeschen({ data: fragen! });
            await router.invalidate();
          })
        }
        onClose={() => setFragen(null)}
      >
        <p>Für ihre Monate gelten dann die Sätze davor.</p>
      </ConfirmDialog>
    </section>
  );
}

function KrankenkassePage() {
  const { kasse, vorlage } = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const loeschen = useServerFn(loescheKrankenkasseFn);
  const { busy, notice, run } = useAction();
  const [fragen, setFragen] = useState(false);
  const jetzt = currentMonth();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/krankenkassen">Krankenkassen</Link>
          </div>
          <h1>{kasse?.name ?? "Krankenkasse anlegen"}</h1>
        </div>
        {kasse && kasse.personen.length === 0 && (
          <div className="actions">
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragen(true)}>
              Löschen
            </button>
          </div>
        )}
      </div>
      <div className="stack">
        <NoticeBanner notice={notice} />
        {kasse && kasse.betriebsnummer !== MINIJOB_ZENTRALE.betriebsnummer && <Saetze kasse={kasse} />}
        <KasseForm
          key={kasse?.id ?? "neu"}
          id={kasse?.id ?? null}
          initial={kasse ?? { ...NEUE_KASSE, ...(vorlage ? { name: vorlage.name, betriebsnummer: vorlage.betriebsnummer } : {}) }}
          {...(vorlage
            ? {
                ersteSaetze: satzTexte(
                  {
                    gueltigAb: "",
                    zusatzbeitrag: vorlage.zusatzbeitrag,
                    u1Tarife: vorlage.u1 === null ? [] : [{ erstattung: 8000, satz: vorlage.u1 }],
                    u1Erstattung: vorlage.u1 === null ? null : 8000,
                    u2: vorlage.u2,
                  },
                  formatMonthValue(jetzt.year, jetzt.month),
                ),
              }
            : {})}
          onSaved={async (id) => {
            await router.invalidate();
            if (!kasse) await navigate({ to: "/lohn/krankenkassen/$id", params: { id } });
          }}
        />
        {kasse && kasse.personen.length > 0 && (
          <p className="small muted" style={{ margin: 0 }}>
            Versichert:{" "}
            {kasse.personen.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ", "}
                <Link to="/lohn/mitarbeiter/$id" params={{ id: p.id }}>
                  {p.name}
                </Link>
              </span>
            ))}
          </p>
        )}
      </div>
      {kasse && (
        <ConfirmDialog
          open={fragen}
          title={`${kasse.name} löschen?`}
          confirmLabel="Löschen"
          danger
          onConfirm={() =>
            void run(async () => {
              await loeschen({ data: kasse.id });
              await navigate({ to: "/lohn/krankenkassen" });
            })
          }
          onClose={() => setFragen(false)}
        >
          <p>Das geht nur, solange sie in keinen Lohndaten steht.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
