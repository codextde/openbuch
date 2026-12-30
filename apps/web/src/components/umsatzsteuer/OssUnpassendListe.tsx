import { landName, type OssBehandlung } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { adoptOss, type getOss } from "../../server/functions/oss.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Eintrag = Awaited<ReturnType<typeof getOss>>["unpassend"][number];

const KNOPF: Record<OssBehandlung, string> = { oss_ware: "Als Ware umstellen", oss_digital: "Als digitale Leistung umstellen", oss_dienst: "Land übernehmen" };

/** Angebote und Vorlagen, deren Steuer nach einem Wechsel, Umzug oder neuem Satz nicht mehr passt */
export function OssUnpassendListe({ eintraege }: { eintraege: readonly Eintrag[] }) {
  const router = useRouter();
  const umstellen = useServerFn(adoptOss);
  // Eine Vorlage ändert, wer sie auch speichern darf
  const darfUmstellen = useRecht("festschreiben");
  const { busy, notice, run } = useAction();
  if (eintraege.length === 0 && !notice) return null;
  const uebernehmen = (eintrag: Eintrag, treatment: OssBehandlung) =>
    run(async () => {
      await umstellen({ data: { id: eintrag.id, treatment } });
      await router.invalidate();
    }, `Vorlage „${eintrag.name}“ umgestellt.`);
  return (
    <section className="card" aria-labelledby="oss-unpassend">
      <h2 id="oss-unpassend">Land oder Einstellung geändert</h2>
      <NoticeBanner notice={notice} />
      {eintraege.length > 0 && (
        <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 12 }}>
          {eintraege.map((e) => (
            <li key={e.id} className="stack" style={{ gap: 4 }}>
              <span>
                {e.art === "vorlage" ? (
                  <Link to="/rechnungen/wiederkehrend/$id" params={{ id: e.id }}>
                    Vorlage {e.name}
                  </Link>
                ) : (
                  <Link to="/angebote/$id" params={{ id: e.id }}>
                    Angebot {e.name}
                  </Link>
                )}{" "}
                <span className="muted">{e.kunde}</span>
              </span>
              <span className="small">{e.problem}.</span>
              {darfUmstellen && e.uebernahme.length > 0 && (
                <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {e.uebernahme.map((ziel) => (
                    <button key={ziel} type="button" className="btn" disabled={busy} onClick={() => void uebernehmen(e, ziel)}>
                      {KNOPF[ziel]}
                      {e.land && ` (${landName(e.land)})`}
                    </button>
                  ))}
                </span>
              )}
              {e.art === "angebot" && <span className="small muted">Ein abgeschicktes Angebot bleibt, wie es ist; ändere es mit einer neuen Fassung.</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
