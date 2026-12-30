import { formatEuro, ossQuartalKey, ossQuartalText } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDate } from "../../lib/format.ts";
import { OSS_PORTAL } from "../../lib/oss-seite.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { fileOssMeldung, withdrawOssMeldung } from "../../server/functions/oss.ts";
import type { OssMeldungAnsicht } from "../../server/modules/oss/index.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Datei für das BZStOnline-Portal und der Vermerk, dass die Erklärung abgegeben ist */
export function OssAbgabe({ meldung, heute }: { meldung: OssMeldungAnsicht; heute: string }) {
  if (meldung.meldung) return <Abgegeben meldung={meldung} am={meldung.meldung.abgegebenAm} />;
  return <Abgeben meldung={meldung} heute={heute} />;
}

function Abgeben({ meldung, heute }: { meldung: OssMeldungAnsicht; heute: string }) {
  const router = useRouter();
  const vermerken = useServerFn(fileOssMeldung);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(heute);
  const [fragen, setFragen] = useState(false);
  const { form, error, check } = useSubmitCheck({
    am: !am
      ? "Wähle den Tag der Abgabe."
      : am > heute
        ? `Wähle einen Tag bis ${formatDate(heute)}.`
        : am <= meldung.bis
          ? "Das Quartal war an diesem Tag noch nicht vorbei."
          : null,
  });
  const key = ossQuartalKey(meldung);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (check()) setFragen(true);
  }

  return (
    <form ref={form} className="card" onSubmit={onSubmit} noValidate aria-labelledby="oss-abgabe">
      <h2 id="oss-abgabe">Im Portal abgeben</h2>
      {meldung.vorbei ? (
        <ol className="stack" style={{ margin: 0, paddingInlineStart: "1.2em", gap: 8 }}>
          <li>
            {meldung.mitDatei ? (
              <>
                <a href={`/api/oss/${key}/datei`} download>
                  Datei für den Import herunterladen
                </a>{" "}
                oder die Zeilen oben abschreiben.
              </>
            ) : (
              "Es gibt nichts zu melden: Gib im Formular eine Nullmeldung ab."
            )}
          </li>
          <li>
            Im <NewTabLink href={OSS_PORTAL}>BZStOnline-Portal</NewTabLink> das Formular „Steuererklärung für die OSS EU-Regelung“ für das{" "}
            {ossQuartalText(meldung)} öffnen
            {meldung.mitDatei && ", die Datei importieren"}, prüfen und absenden.
          </li>
          {meldung.zahlung.betrag > 0 && <li>{formatEuro(meldung.zahlung.betrag)} mit dem Kassenzeichen aus dem Portal überweisen.</li>}
          <li>Hier vermerken, dass die Erklärung abgegeben ist.</li>
        </ol>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Das Quartal läuft noch bis zum {formatDate(meldung.bis)}. Die Zahlen oben sind der Zwischenstand.
        </p>
      )}
      {meldung.vorbei && (
        <>
          <Field
            label="Abgegeben am"
            error={error("am")}
            hint="Danach ändert sich dieses Quartal nicht mehr; Änderungen gehen als Berichtigung in die nächste Erklärung."
          >
            {(control) => <DatumFeld {...control} value={am} max={heute} onChange={setAm} required />}
          </Field>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Abgabe vermerken
            </button>
          </div>
        </>
      )}
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragen}
        title="Erklärung als abgegeben vermerken?"
        confirmLabel="Abgabe vermerken"
        facts={[
          { label: "Quartal", value: ossQuartalText(meldung) },
          { label: "Tag der Abgabe", value: am ? formatDate(am) : "" },
          { label: "Zu zahlen", value: formatEuro(meldung.zahlung.betrag) },
        ]}
        onClose={() => setFragen(false)}
        onConfirm={() => {
          void run(async () => {
            await vermerken({ data: { quartal: key, abgegebenAm: am, kennung: meldung.kennung } });
            await router.invalidate();
          });
        }}
      >
        Haben hält die Zeilen fest, wie sie oben stehen. Vergleiche sie vorher mit der Erklärung im Portal.
      </ConfirmDialog>
    </form>
  );
}

function Abgegeben({ meldung, am }: { meldung: OssMeldungAnsicht; am: string }) {
  const router = useRouter();
  const zurueck = useServerFn(withdrawOssMeldung);
  const { busy, notice, run } = useAction();
  const [fragen, setFragen] = useState(false);
  return (
    <section className="card" aria-labelledby="oss-abgabe">
      <h2 id="oss-abgabe">Abgegeben am {formatDate(am)}</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Die Zeilen oben sind festgehalten, wie du sie erklärt hast.
      </p>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => setFragen(true)}>
          Vermerk zurücknehmen
        </button>
      </div>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragen}
        title="Vermerk zurücknehmen?"
        confirmLabel="Zurücknehmen"
        onClose={() => setFragen(false)}
        onConfirm={() => {
          void run(async () => {
            await zurueck({ data: ossQuartalKey(meldung) });
            await router.invalidate();
          });
        }}
      >
        Nur, wenn die Erklärung doch nicht abgegeben ist. An der Erklärung im Portal ändert das nichts.
      </ConfirmDialog>
    </section>
  );
}
