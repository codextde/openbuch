import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { z } from "zod/mini";
import { ContactCombobox } from "../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { formatSize } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { holeGeteilte, legeGeteilteAb } from "../../server/functions/teilen.ts";

/** Nach dem Teilen aus einer anderen App: Beleg oder Unterlage eines Kontakts (routes/api/teilen.ts) */
export const Route = createFileRoute("/_app/teilen")({
  validateSearch: z.object({
    datei: z.optional(z.array(z.uuid()).check(z.maxLength(20))),
    /** So viele Dateien waren zu groß und sind nicht hier */
    zugross: z.optional(z.number()),
  }),
  loaderDeps: ({ search: { datei } }) => ({ datei }),
  loader: ({ deps: { datei } }) => holeGeteilte({ data: datei ?? [] }),
  head: () => ({ meta: [{ title: tabTitel("Teilen") }] }),
  component: TeilenPage,
});

type Ziel = Parameters<typeof legeGeteilteAb>[0]["data"]["ziel"];

function TeilenPage() {
  const { dateien } = Route.useLoaderData();
  const { zugross = 0 } = Route.useSearch();
  const { busy, notice, setNotice, run } = useAction();
  const lege = useServerFn(legeGeteilteAb);
  const navigate = useNavigate();
  const router = useRouter();
  const belege = useRecht("belege");
  const kontakte = useRecht("kontakte");
  const ablegen = (ziel: Ziel, passende: readonly { id: string }[]) =>
    void run(async () => {
      const { pfad, abgelegt, fehler } = await lege({ data: { dateien: passende.map(({ id }) => id), ziel } });
      if (fehler.length === 0 && passende.length === dateien.length) return navigate({ href: pfad });
      await router.invalidate({ sync: true });
      setNotice({ tone: fehler.length > 0 ? "danger" : "ok", text: [abgelegt > 0 && `${abgelegt} abgelegt.`, ...fehler].filter(Boolean).join("\n") });
    });
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Geteilte Dateien</h1>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {zugross > 0 && (
        <div className="banner banner-danger">
          {zugross === 1 ? "Eine Datei ist größer als 20 MB und fehlt hier." : `${zugross} Dateien sind größer als 20 MB und fehlen hier.`}
        </div>
      )}
      {dateien.length === 0 ? (
        <section className="card">
          <p style={{ margin: 0 }}>Hier liegt nichts mehr. Teile die Dateien noch einmal.</p>
        </section>
      ) : (
        <>
          <section className="card" aria-label="Dateien">
            <ul className="mail-dateien">
              {dateien.map(({ id, name, size }) => (
                <li key={id}>
                  <span>
                    {name} <span className="small muted">{formatSize(size)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <div className="grid-main">
            {belege && <AlsBeleg busy={busy} ablegen={ablegen} />}
            {kontakte && <ZuKontakt busy={busy} ablegen={ablegen} />}
          </div>
        </>
      )}
    </>
  );
}

interface WegProps {
  busy: boolean;
  ablegen: (ziel: Ziel, passende: readonly { id: string }[]) => void;
}

function AlsBeleg({ busy, ablegen }: WegProps) {
  const { dateien } = Route.useLoaderData();
  const passende = dateien.filter(({ beleg }) => beleg);
  if (passende.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="als-beleg">
      <h2 id="als-beleg">Als Beleg</h2>
      <p className="muted" style={{ margin: 0 }}>
        Rechnung, Quittung oder Gutschrift, die du buchen willst.
      </p>
      <Rest alle={dateien.length} passende={passende.length} />
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => ablegen({ art: "beleg" }, passende)}>
          {passende.length === 1 ? "Beleg ablegen" : `${passende.length} Belege ablegen`}
        </button>
      </div>
    </section>
  );
}

function ZuKontakt({ busy, ablegen }: WegProps) {
  const { dateien, kontakte, heute } = Route.useLoaderData();
  const [contactId, setContactId] = useState("");
  const passende = dateien.filter(({ unterlage }) => unterlage);
  if (passende.length === 0) return null;
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ablegen({ art: "unterlage", contactId, date: String(new FormData(event.currentTarget).get("date") ?? "") }, passende);
  }
  return (
    <section className="card" aria-labelledby="zu-kontakt">
      <h2 id="zu-kontakt">Zu einem Kontakt</h2>
      <form noValidate className="stack" onSubmit={nachPruefung(absenden)}>
        <p className="muted" style={{ margin: 0 }}>
          Vertrag, Foto von der Baustelle oder was sonst zu keinem Beleg gehört.
        </p>
        <Rest alle={dateien.length} passende={passende.length} />
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <Field label="Kontakt">
            {(control) => (
              <ContactCombobox
                {...control}
                required
                contacts={kontakte}
                contactId={contactId}
                rolle="kunde"
                placeholder="Name eingeben"
                noHits="Kein Kontakt passt."
                onChoose={setContactId}
              />
            )}
          </Field>
          <Field label="Datum" hint="Danach steht die Unterlage im Verlauf.">
            {(control) => <DatumFeld {...control} name="date" required defaultValue={heute} />}
          </Field>
        </fieldset>
        <div className="actions">
          <button type="submit" className="btn" disabled={busy}>
            {passende.length === 1 ? "Beim Kontakt ablegen" : `${passende.length} Dateien beim Kontakt ablegen`}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Eine Word-Datei ist kein Beleg, eine XML-Rechnung keine Unterlage: Was hier nicht geht, bleibt für den anderen Weg liegen */
function Rest({ alle, passende }: { alle: number; passende: number }) {
  if (alle === passende) return null;
  return <p className="small muted" style={{ margin: 0 }}>{`${passende} von ${alle} Dateien; die übrigen gehen hier nicht.`}</p>;
}
