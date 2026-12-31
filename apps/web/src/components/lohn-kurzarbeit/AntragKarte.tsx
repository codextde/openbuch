import { addDays, datumText, formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { vermerkeKurzarbeitAntragFn } from "../../server/functions/lohn-kurzarbeit.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { KartenKopf } from "../lohn/KartenKopf.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status } from "../Status.tsx";
import type { KurzarbeitMonat } from "./MonatDialog.tsx";
import type { KurzarbeitDaten } from "./ZeitraumDialog.tsx";

function Zustand({ m, heute }: { m: KurzarbeitMonat; heute: string }) {
  if (m.antrag)
    return m.antrag.geaendert ? (
      <Status tone="warn" emphasis="notice">
        Korrektur nötig
      </Status>
    ) : (
      <Status tone="ok">Beantragt</Status>
    );
  if (m.frist < heute)
    return (
      <Status tone="danger" emphasis="urgent">
        Frist vorbei
      </Status>
    );
  return (
    <Status tone="warn" emphasis={m.frist <= addDays(heute, 7) ? "urgent" : "notice"}>
      {`Offen bis ${datumText(m.frist)}`}
    </Status>
  );
}

const Dateien = ({ pfad, name }: { pfad: string; name: string }) => (
  <>
    <NewTabLink className="btn btn-sm" href={`${pfad}/pdf`}>
      {name}
    </NewTabLink>
    <a className="btn btn-sm" href={`${pfad}/csv`}>
      <Icon name="download" /> CSV<span className="visually-hidden">: {name}</span>
    </a>
  </>
);

/** Antrag des Monats bei der Agentur für Arbeit und Listen für die Krankenkassen, sobald Abrechnungen festgeschrieben sind */
export function AntragKarte({ data, m }: { data: KurzarbeitDaten; m: KurzarbeitMonat }) {
  const router = useRouter();
  const vermerken = useServerFn(vermerkeKurzarbeitAntragFn);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(data.heute);
  const pruefung = useSubmitCheck({ am: am ? null : "Trag das Datum ein." }, { feldregeln: true });
  const eingetragen = m.personen.filter((p) => p.eintrag);
  const offen = eingetragen.length - m.festgeschrieben;
  const pfad = `/api/lohn/kurzarbeit/${m.id}/${data.monat}`;
  const zuVermerken = m.festgeschrieben > 0 && offen === 0 && data.monatVorbei && (!m.antrag || m.antrag.geaendert);
  return (
    <section className="card stack" aria-labelledby={`antrag-${m.id}`}>
      <KartenKopf id={`antrag-${m.id}`} titel={`Antrag für ${data.name}`}>
        {(m.festgeschrieben > 0 || m.antrag) && <Zustand m={m} heute={data.heute} />}
      </KartenKopf>
      {m.festgeschrieben === 0 && !m.antrag ? (
        <p className="muted" style={{ margin: 0 }}>
          Der Antrag entsteht aus den festgeschriebenen Abrechnungen. Er muss bis zum {datumText(m.frist)} bei der Agentur für Arbeit sein, sonst verfällt das
          Geld.
        </p>
      ) : (
        <>
          <p style={{ margin: 0 }}>
            <strong>{formatEuro(m.summe)}</strong> Kurzarbeitergeld für {data.name}
            {m.antrag && `, beantragt am ${datumText(m.antrag.gestelltAm)} mit ${formatEuro(m.antrag.betrag)}`}.{" "}
            {offen > 0 &&
              `${offen === 1 ? "Eine Abrechnung ist" : `${offen} Abrechnungen sind`} noch nicht festgeschrieben und ${offen === 1 ? "fehlt" : "fehlen"} in der Liste.`}
          </p>
          <div className="banner banner-info" role="note">
            OpenBuch sendet nichts an die Agentur für Arbeit. Stell den Antrag in ihrem eService und lade die Liste dort hoch, oder schick beides mit der Post.
            Ab 2028 nimmt sie ihn nur noch elektronisch an.
          </div>
          <div className="actions">
            <Dateien pfad={`${pfad}/agentur`} name={m.antrag ? "Korrekturliste mit Angaben zum Antrag" : "Abrechnungsliste mit Angaben zum Antrag"} />
          </div>
          {m.kassen.map((k) => (
            <div key={k.betriebsnummer} className="stack">
              <p style={{ margin: 0 }}>
                <strong>{formatEuro(k.betrag)}</strong> Krankengeld erstattet {k.name}. Schick ihr diese Liste.
              </p>
              <div className="actions">
                <Dateien pfad={`${pfad}/kasse-${k.betriebsnummer}`} name={`Liste für ${k.name}`} />
              </div>
            </div>
          ))}
          {zuVermerken && (
            <form
              ref={pruefung.form}
              noValidate
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                if (!pruefung.check()) return;
                void run(async () => {
                  await vermerken({ data: { id: m.id, monat: data.monat, gestelltAm: am } });
                  await router.invalidate({ sync: true });
                });
              }}
            >
              <Field label={m.antrag ? "Korrektur beantragt am" : "Antrag gestellt am"} error={pruefung.error("am")}>
                {(control) => <DatumFeld {...control} value={am} onChange={setAm} />}
              </Field>
              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Als beantragt vermerken
                </button>
              </div>
            </form>
          )}
          <NoticeBanner notice={notice} />
          <p className="small muted" style={{ margin: 0 }}>
            Kommt das Geld, ordne den Eingang im Bankabgleich „Kurzarbeitergeld von der Agentur für Arbeit“ zu.
          </p>
        </>
      )}
    </section>
  );
}
