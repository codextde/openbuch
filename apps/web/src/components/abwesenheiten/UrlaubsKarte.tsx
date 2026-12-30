import { kalenderjahr, tageText, type Urlaubsjahr } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { loescheUrlaubBuchungFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ScrollTable } from "../ScrollTable.tsx";
import type { Stand } from "./AbwesenheitDialog.tsx";
import { AbgeltungDialog, BuchungDialog, type Buchungsvorgabe, HinweisDialog } from "./UrlaubDialoge.tsx";

type Offen = { art: "buchung"; vorgabe: Buchungsvorgabe } | { art: "hinweis"; zeile: Urlaubsjahr } | { art: "abgeltung" };

const GRUND = { elternzeit: "in Elternzeit", unbezahlt: "unbezahlt frei" } as const;

/** Was am Konto noch zu tun ist, mit dem Knopf dazu */
function Punkt({ text, knopf, onClick }: { text: ReactNode; knopf?: string | undefined; onClick?: () => void }) {
  const darf = useRecht("lohn");
  return (
    <li>
      <p className="small">{text}</p>
      {darf && knopf && (
        <button type="button" className="btn btn-sm" onClick={onClick}>
          {knopf}
        </button>
      )}
    </li>
  );
}

function Punkte({ stand, onOffen }: { stand: Stand; onOffen: (o: Offen) => void }) {
  const jahr = kalenderjahr(stand.heute);
  const laufend = stand.konto.find((z) => z.jahr === jahr);
  const gewarnt = stand.buchungen.some((b) => b.art === "hinweis" && b.jahr === jahr);
  const beschaeftigt = stand.person.austritt === null || stand.person.austritt >= stand.heute;
  const rest = laufend ? laufend.rest - laufend.geplant : 0;
  return (
    <ul className="lohn-verlauf">
      {stand.person.urlaubstage === null && (
        <Punkt
          text={
            <>
              In den{" "}
              <Link to="/lohn/mitarbeiter/$id" params={{ id: stand.person.id }}>
                Stammdaten
              </Link>{" "}
              fehlen die Urlaubstage. OpenBuch rechnet mit dem gesetzlichen Mindesturlaub.
            </>
          }
        />
      )}
      {stand.konto.flatMap((z) =>
        z.verfaellt.map((v) => (
          <Punkt key={`${z.jahr}-${v.am}`} text={`Am ${formatDate(v.am)} verfallen ${tageText(v.tage)} Tage, wenn sie bis dahin nicht genommen sind.`} />
        )),
      )}
      {beschaeftigt && laufend && rest > 0 && !gewarnt && stand.verfall !== "nie" && (
        <Punkt
          text={`${stand.person.name} weiß noch nicht, dass Resturlaub ${jahr} verfallen kann. Ohne diesen Hinweis verfällt er nicht.`}
          knopf="Hinweisen"
          onClick={() => onOffen({ art: "hinweis", zeile: laufend })}
        />
      )}
      {stand.kuerzungen.map((k) => (
        <Punkt
          key={`${k.jahr}-${k.grund}`}
          text={`${k.monate === 1 ? "Ein voller Monat" : `${k.monate} volle Monate`} ${GRUND[k.grund]} in ${k.jahr}: ${
            k.grund === "elternzeit"
              ? "Die Firma darf den Urlaub um je ein Zwölftel kürzen, muss das der Person aber vor dem Ende der Beschäftigung erklären (§ 17 Abs. 1 BEEG)."
              : "Für diese Monate entsteht kein Urlaub (BAG 9 AZR 315/17)."
          }`}
          knopf={`${tageText(k.tage)} Tage kürzen`}
          onClick={() =>
            onOffen({
              art: "buchung",
              vorgabe: {
                jahr: k.jahr,
                art: "korrektur",
                tage: `-${tageText(k.tage)}`,
                notiz: `${k.monate} ${k.monate === 1 ? "Monat" : "Monate"} ${GRUND[k.grund]}`,
              },
            })
          }
        />
      ))}
      {stand.abgeltung && (
        <Punkt
          text={`Die Beschäftigung endet am ${formatDate(stand.person.austritt!)}. ${tageText(stand.abgeltung.tage)} Tage Urlaub, die bis dahin nicht genommen sind, zahlst du aus (§ 7 Abs. 4 BUrlG).`}
          knopf="Auszahlen"
          onClick={() => onOffen({ art: "abgeltung" })}
        />
      )}
    </ul>
  );
}

const ART = { anfangsbestand: "Resturlaub aus dem Vorjahr", korrektur: "Korrektur", hinweis: "Auf den Verfall hingewiesen", auszahlung: "Ausgezahlt" } as const;

function Buchungen({ stand }: { stand: Stand }) {
  const router = useRouter();
  const loeschen = useServerFn(loescheUrlaubBuchungFn);
  const darf = useRecht("lohn");
  const { busy, notice, run } = useAction();
  if (stand.buchungen.length === 0 && stand.vortragJahr === null) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Einträge auf dem Konto</h3>
      <NoticeBanner notice={notice} />
      <ul className="lohn-verlauf">
        {stand.vortragJahr !== null && (
          <li>
            <p className="small">
              {stand.vortragJahr}: genommene Tage und Resturlaub aus dem bisherigen Programm, eingetragen beim <Link to="/lohn/umstieg">Umstieg</Link>.
            </p>
          </li>
        )}
        {stand.buchungen.map((b) => {
          const titel = `${ART[b.art]} ${b.jahr}`;
          return (
            <li key={b.id}>
              <div>
                <strong>{titel}</strong>
                <p className="small">{[formatDate(b.datum), ...(b.tage ? [`${tageText(b.tage)} Tage`] : []), ...(b.notiz ? [b.notiz] : [])].join(", ")}</p>
              </div>
              {darf && b.art !== "auszahlung" && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await loeschen({ data: { id: b.id, employeeId: stand.person.id } });
                      await router.invalidate({ sync: true });
                    }, "Eintrag entfernt.")
                  }
                >
                  Entfernen<span className="visually-hidden">: {titel}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SPALTEN: [string, (z: Urlaubsjahr) => number][] = [
  ["Anspruch", (z) => z.anspruch + z.korrektur],
  ["Aus dem Vorjahr", (z) => z.uebertrag],
  ["Genommen", (z) => z.genommen],
  ["Eingetragen", (z) => z.geplant],
  ["Verfallen, ausgezahlt", (z) => z.verfallen + z.ausgezahlt],
  ["Noch frei", (z) => z.rest - z.geplant],
];

export function UrlaubsKarte({ stand }: { stand: Stand }) {
  const darf = useRecht("lohn");
  const [offen, setOffen] = useState<Offen | null>(null);
  return (
    <section className="card stack" aria-labelledby="urlaub-heading">
      <h2 id="urlaub-heading" style={{ margin: 0 }}>
        Urlaubskonto
      </h2>
      <ScrollTable className="report-table stack-table" aria-label="Urlaubskonto je Jahr">
        <thead>
          <tr>
            <th scope="col">Jahr</th>
            {SPALTEN.map(([name]) => (
              <th key={name} scope="col" className="num">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {stand.konto.map((z) => (
            <tr key={z.jahr}>
              <th scope="row">{z.jahr}</th>
              {SPALTEN.map(([name, wert]) => (
                <td key={name} className="num" data-label={name}>
                  {tageText(wert(z))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      <Punkte stand={stand} onOffen={setOffen} />
      <Buchungen stand={stand} />
      {darf && (
        <div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOffen({ art: "buchung", vorgabe: { jahr: kalenderjahr(stand.heute), art: "anfangsbestand", tage: "", notiz: "" } })}
          >
            Resturlaub oder Korrektur eintragen
          </button>
        </div>
      )}
      {offen?.art === "buchung" && <BuchungDialog stand={stand} vorgabe={offen.vorgabe} onClose={() => setOffen(null)} />}
      {offen?.art === "hinweis" && <HinweisDialog stand={stand} zeile={offen.zeile} onClose={() => setOffen(null)} />}
      {offen?.art === "abgeltung" && <AbgeltungDialog stand={stand} onClose={() => setOffen(null)} />}
    </section>
  );
}
