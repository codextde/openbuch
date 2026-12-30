import { formatDecimal, formatEuro, zweckAusfuellen } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { ibanAnzeige } from "../../components/IbanInput.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { groupedIban } from "../../components/SepaDatei.tsx";
import { useAction } from "../../lib/use-action.ts";
import { type getVorlagen, loescheVorlageFn } from "../../server/functions/zahlungen.ts";
import type { Vorlage } from "../../server/modules/zahlungen/index.ts";
import { UeberweisungenKopf } from "./Kopf.tsx";
import { ausVorlage, LEERE_UEBERWEISUNG, UeberweisungDialog, type UeberweisungEingabe } from "./UeberweisungDialog.tsx";
import { LEERE_VORLAGE, VorlageDialog, type VorlageEingabe } from "./VorlageDialog.tsx";

export function Vorlagen({ data: { vorlagen, today } }: { data: Awaited<ReturnType<typeof getVorlagen>> }) {
  const router = useRouter();
  const loeschen = useServerFn(loescheVorlageFn);
  const { notice, setNotice, run } = useAction();
  const [bearbeitet, setBearbeitet] = useState<VorlageEingabe | null>(null);
  const [neue, setNeue] = useState<UeberweisungEingabe | null>(null);
  const [weg, setWeg] = useState<Vorlage | null>(null);

  async function fertig(meldung: string) {
    await router.invalidate({ sync: true });
    setBearbeitet(null);
    setNeue(null);
    setNotice({ tone: "ok", text: meldung });
  }

  const neu = (
    <button type="button" className="btn btn-primary" onClick={() => setBearbeitet(LEERE_VORLAGE)}>
      Neue Vorlage
    </button>
  );
  return (
    <>
      <UeberweisungenKopf aktion={vorlagen.length > 0 && neu} />
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Für alles, was du immer wieder überweist, etwa Miete oder Abschläge. Platzhalter wie {"{monat}"} füllt OpenBuch beim Verwenden aus.
      </p>
      <NoticeBanner notice={notice} />
      <section className="card" aria-label="Vorlagen">
        {vorlagen.length === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Noch keine Vorlage. Du kannst auch eine <Link to="/ueberweisungen/erzeugt">erzeugte Überweisung</Link> als Vorlage speichern.
            </p>
            <div style={{ alignSelf: "flex-start" }}>{neu}</div>
          </>
        ) : (
          <div className="table">
            <div className="table-row head zahlung-vorlage-cols">
              <div>Vorlage</div>
              <div>Verwendungszweck</div>
              <div className="num">Betrag</div>
              <div />
            </div>
            {vorlagen.map((v) => (
              <div key={v.id} className="table-row zahlung-vorlage-cols">
                <div className="zahlung-wer">
                  <span style={{ fontWeight: 500 }}>{v.name}</span>
                  {v.empfaenger !== v.name && <span className="small muted">{v.empfaenger}</span>}
                  <span className="small mono">{groupedIban(v.iban)}</span>
                </div>
                <div className="small">{zweckAusfuellen(v.zweck, today, today) || "–"}</div>
                <div className="num">{v.betrag === null ? "offen" : formatEuro(v.betrag)}</div>
                <div className="actions" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Vorlage ${v.name} verwenden`}
                    onClick={() => setNeue({ ...LEERE_UEBERWEISUNG, ...ausVorlage(v, "", today) })}
                  >
                    Verwenden
                  </button>
                  <MoreActionsMenu
                    label={`Aktionen für ${v.name}`}
                    ghost
                    schwebend
                    items={[
                      {
                        key: "aendern",
                        label: "Ändern …",
                        onSelect: () => setBearbeitet({ ...v, iban: ibanAnzeige(v.iban), betrag: v.betrag === null ? "" : formatDecimal(v.betrag) }),
                      },
                      { key: "loeschen", label: "Löschen …", danger: true, trenner: true, onSelect: () => setWeg(v) },
                    ]}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      {bearbeitet && <VorlageDialog vorlage={bearbeitet} heute={today} onClose={() => setBearbeitet(null)} onDone={fertig} />}
      {neue && <UeberweisungDialog titel="Überweisung vorbereiten" vorgabe={neue} heute={today} onClose={() => setNeue(null)} onDone={fertig} />}
      <ConfirmDialog
        open={weg !== null}
        title={`Vorlage „${weg?.name}“ löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={() =>
          void run(async () => {
            await loeschen({ data: { id: weg!.id } });
            await fertig("Vorlage gelöscht.");
          })
        }
        onClose={() => setWeg(null)}
      >
        <p>Überweisungen, die du daraus vorbereitet hast, bleiben.</p>
      </ConfirmDialog>
    </>
  );
}
