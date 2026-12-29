import { amountError, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { entwurfLoeschenFn, entwurfNeuBerechnenFn, festschreibenFn, nachbuchenFn, stornierenFn, type getLohn } from "../../server/functions/lohn.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";
import { Status, type StatusLook } from "../Status.tsx";
import { ScrollTable } from "../ScrollTable.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { NewTabLink } from "../NewTabLink.tsx";

/*
 * Eine Abrechnung im Monat: Beträge, Hinweise und je nach Stand die Aktionen. Ein Entwurf lässt sich neu rechnen (auf
 * Wunsch mit einem anderen Entgelt oder einer Einmalzahlung dieses Monats), löschen und festschreiben (das bucht sie); eine festgeschriebene nur
 * stornieren (mit Gegenbuchung). Eine vor der Lohnbuchung festgeschriebene Abrechnung lässt sich nachbuchen.
 */

type Lohn = Awaited<ReturnType<typeof getLohn>>;
export type Abrechnung = Lohn["monat"]["zeilen"][number]["payslips"][number];

const STUFE = { A: "Stufe A", B: "Stufe B", C: "Stufe C" } as const;

function status(p: Abrechnung): StatusLook & { detail: string | null } {
  if (p.storno) return { text: "Storniert", tone: "danger", detail: `am ${formatDate(p.storno.date)}` };
  if (p.lockedAt) return { text: "Festgeschrieben", tone: "ok", detail: p.gebucht ? "und gebucht" : null };
  if (p.gegenpruefen) return { text: "Entwurf", tone: "warn", emphasis: "notice", draft: true, detail: "gegenprüfen" };
  return { text: "Entwurf", draft: true, detail: null };
}

const einmalzahlung = (p: Abrechnung) => p.bestandteile.find((b) => !b.laufend);
const laufend = (p: Abrechnung) => p.bestandteile.filter((b) => b.laufend).reduce((s, b) => s + b.betrag, 0);

function Betraege({ p }: { p: Abrechnung }) {
  const einmal = einmalzahlung(p);
  const zeilen: [string, number][] = [
    ["Brutto", p.brutto],
    ...(einmal ? [[`Davon einmalig: ${einmal.bezeichnung}`, einmal.betrag] satisfies [string, number]] : []),
    ["Lohnsteuer", -p.lohnsteuer],
    ["Solidaritätszuschlag", -p.soli],
    ["Kirchensteuer", -p.kirchensteuer],
    ["Sozialversicherung (Anteil Beschäftigte)", -p.svArbeitnehmer],
    ["Netto", p.netto],
    ...(p.auszahlung === p.netto ? [] : [["Zuschuss zur privaten Kranken- und Pflegeversicherung", p.auszahlung - p.netto] satisfies [string, number]]),
    ["Auszahlung", p.auszahlung],
    ["Arbeitgeber zusätzlich (Anteile, Umlagen, Pauschsteuer)", p.svArbeitgeber],
  ];
  return (
    <ScrollTable className="report-table" aria-label="Beträge">
      <tbody>
        {zeilen.map(([label, betrag]) => (
          <tr key={label} style={label === "Auszahlung" ? { fontWeight: 600 } : undefined}>
            <th scope="row">{label}</th>
            <td className="num">{formatEuro(betrag)}</td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}

/** Zustand der Aktionen; liegt in der Karte, damit die Meldung bleibt, wenn der Entwurf nach dem Festschreiben verschwindet */
type Aktion = ReturnType<typeof useAction>;

function abrechnungFakten(name: string, p: Abrechnung) {
  return [
    { label: "Person", value: name },
    { label: "Brutto", value: formatEuro(p.brutto) },
    { label: "Auszahlung", value: formatEuro(p.auszahlung), strong: true },
  ];
}

function EntwurfAktionen({ p, name, aktion }: { p: Abrechnung; name: string; aktion: Aktion }) {
  const router = useRouter();
  const neu = useServerFn(entwurfNeuBerechnenFn);
  const loeschen = useServerFn(entwurfLoeschenFn);
  const fest = useServerFn(festschreibenFn);
  const { busy, setNotice, run } = aktion;
  const { eintritt, monatsgehalt } = p.mitarbeiter.lohn;
  const bisher = einmalzahlung(p);
  const [entgelt, setEntgelt] = useState(laufend(p) === monatsgehalt ? "" : formatDecimal(laufend(p)));
  const [einmalName, setEinmalName] = useState(bisher?.bezeichnung ?? "");
  const [einmalBetrag, setEinmalBetrag] = useState(bisher ? formatDecimal(bisher.betrag) : "");
  const [vorarbeitgeber, setVorarbeitgeber] = useState(bisher?.vorarbeitgeber === undefined ? "" : formatDecimal(bisher.vorarbeitgeber));
  // Nach einem Eintritt im laufenden Jahr hängt die Steuer auf die Einmalzahlung am Lohn davor (§ 39b Abs. 3 EStG)
  const eintrittImJahr = p.mitarbeiter.lohn.art !== "minijob" && eintritt >= `${p.year}-02-01`;
  const [grund, setGrund] = useState(p.sv.ueberschreitung?.grund ?? "");
  const [geprueft, setGeprueft] = useState(false);
  const [bestaetigen, setBestaetigen] = useState(false);
  const [loeschenFragen, setLoeschenFragen] = useState(false);
  const sperre = p.fehlend.length > 0 || p.veraltet || (p.gegenpruefen && !geprueft);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <form
        noValidate
        className="actions"
        style={{ alignItems: "end" }}
        aria-label="Entwurf neu berechnen"
        onSubmit={nachPruefung((event) => {
          event.preventDefault();
          const betrag = entgelt.trim() ? parseEuro(entgelt) : null;
          if (entgelt.trim() && !betrag) {
            setNotice({ tone: "danger", text: amountError("das Entgelt") });
            return;
          }
          const einmal = einmalBetrag.trim() ? parseEuro(einmalBetrag) : null;
          if ((einmalBetrag.trim() || einmalName.trim()) && !einmal) {
            setNotice({ tone: "danger", text: amountError("die Einmalzahlung") });
            return;
          }
          const vorher = vorarbeitgeber.trim() ? parseEuro(vorarbeitgeber) : null;
          if (vorarbeitgeber.trim() && vorher === null) {
            setNotice({ tone: "danger", text: amountError("den Lohn früherer Arbeitgeber") });
            return;
          }
          void run(async () => {
            await neu({
              data: {
                id: p.id,
                entgelt: betrag,
                grund,
                einmalzahlung: einmal ? { bezeichnung: einmalName, betrag: einmal, vorarbeitgeber: eintrittImJahr ? vorher : null } : null,
              },
            });
            await router.invalidate();
          }, "Entwurf neu berechnet.");
        })}
      >
        <Field label="Entgelt dieses Monats" describedBy={`entgelt-hinweis-${p.id}`}>
          {(control) => (
            <input {...control} inputMode="decimal" value={entgelt} onChange={(e) => setEntgelt(e.target.value)} placeholder={formatEuro(monatsgehalt)} />
          )}
        </Field>
        {p.mitarbeiter.lohn.art === "minijob" && (
          <Field label="Grund für mehr als die Minijob-Grenze" describedBy={`entgelt-hinweis-${p.id}`}>
            {(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={200} />}
          </Field>
        )}
        <Field label="Einmalzahlung" describedBy={`einmal-hinweis-${p.id}`}>
          {(control) => (
            <input
              {...control}
              value={einmalName}
              onChange={(e) => setEinmalName(e.target.value)}
              maxLength={100}
              placeholder="Weihnachtsgeld"
              autoComplete="off"
            />
          )}
        </Field>
        <Field label="Betrag der Einmalzahlung" describedBy={`einmal-hinweis-${p.id}`}>
          {(control) => <input {...control} inputMode="decimal" value={einmalBetrag} onChange={(e) => setEinmalBetrag(e.target.value)} placeholder="0,00" />}
        </Field>
        {eintrittImJahr && (
          <Field label={`Lohn früherer Arbeitgeber ${p.year}`} describedBy={`einmal-hinweis-${p.id}`}>
            {(control) => (
              <input {...control} inputMode="decimal" value={vorarbeitgeber} onChange={(e) => setVorarbeitgeber(e.target.value)} placeholder="0,00" />
            )}
          </Field>
        )}
        <button type="submit" className="btn btn-sm" disabled={busy}>
          Neu berechnen
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => setLoeschenFragen(true)}>
          Entwurf löschen
        </button>
      </form>
      {/* Unter der Zeile statt am Feld: Feld und Knöpfe stehen unten bündig (DESIGN.md, Felder) */}
      <p id={`entgelt-hinweis-${p.id}`} className="field-hint" style={{ margin: 0 }}>
        Leer lassen für das Monatsgehalt
        {p.mitarbeiter.lohn.art === "minijob" &&
          ". Über die Minijob-Grenze geht es nur unvorhergesehen, etwa als Krankheitsvertretung, höchstens zweimal in zwölf Monaten"}
      </p>
      <p id={`einmal-hinweis-${p.id}`} className="field-hint" style={{ margin: 0 }}>
        Weihnachtsgeld, Urlaubsgeld oder eine Prämie gehören in die Einmalzahlung, nicht ins Entgelt: Steuer und Beiträge rechnen sich dafür anders
        {eintrittImJahr && ". Den Lohn früherer Arbeitgeber nennt die Lohnsteuerbescheinigung; ohne trag 0 ein"}
      </p>
      {p.gegenpruefen && (
        <label className="checkbox">
          <input type="checkbox" checked={geprueft} onChange={(e) => setGeprueft(e.target.checked)} />
          Gegen ein Lohnprogramm oder die Steuerberatung gegengeprüft
        </label>
      )}
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy || sperre} onClick={() => setBestaetigen(true)}>
          Festschreiben
        </button>
      </div>
      <ConfirmDialog
        open={bestaetigen}
        title={`Abrechnung mit Zahltag ${formatDate(p.zahltag)} festschreiben?`}
        facts={abrechnungFakten(name, p)}
        confirmLabel="Festschreiben"
        onConfirm={() =>
          void run(async () => {
            await fest({ data: { id: p.id, gegengeprueft: geprueft } });
            await router.invalidate();
          }, "Abrechnung festgeschrieben.")
        }
        onClose={() => setBestaetigen(false)}
      >
        <p>Festgeschrieben ist die Abrechnung unveränderbar und gebucht; korrigieren geht dann nur mit Storno.</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={loeschenFragen}
        title={`Entwurf mit Zahltag ${formatDate(p.zahltag)} löschen?`}
        facts={abrechnungFakten(name, p)}
        confirmLabel="Entwurf löschen"
        danger
        onConfirm={() =>
          void run(async () => {
            await loeschen({ data: p.id });
            await router.invalidate();
          })
        }
        onClose={() => setLoeschenFragen(false)}
      >
        <p>Der Entwurf verschwindet; es ist noch nichts gebucht. Einen neuen legt „Monat abrechnen“ an.</p>
      </ConfirmDialog>
    </div>
  );
}

/** Festgeschrieben, aber noch nicht gebucht: vor der Lohnbuchung festgeschrieben */
function Nachbuchen({ p, aktion }: { p: Abrechnung; aktion: Aktion }) {
  const router = useRouter();
  const buchen = useServerFn(nachbuchenFn);
  const { busy, run } = aktion;
  return (
    <div className="banner banner-info stack" role="note" style={{ gap: 8 }}>
      <span>Diese Abrechnung ist festgeschrieben, aber noch nicht gebucht.</span>
      <div className="actions">
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await buchen({ data: p.id });
              await router.invalidate();
            }, "Abrechnung gebucht.")
          }
        >
          Jetzt buchen
        </button>
      </div>
    </div>
  );
}

function Storno({ p, name, aktion }: { p: Abrechnung; name: string; aktion: Aktion }) {
  const router = useRouter();
  const storno = useServerFn(stornierenFn);
  const { busy, run } = aktion;
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  return (
    <div className="actions">
      <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => setOffen(true)}>
        Stornieren
      </button>
      <ConfirmDialog
        open={offen}
        title={`Abrechnung mit Zahltag ${formatDate(p.zahltag)} stornieren?`}
        facts={abrechnungFakten(name, p)}
        confirmLabel="Stornieren"
        danger
        onConfirm={() =>
          void run(async () => {
            const r = await storno({ data: { id: p.id, grund } });
            await router.invalidate();
            if (r.meldung) throw new Error(`Storniert. Eine neue Abrechnung ließ sich nicht rechnen: ${r.meldung}`);
          }, "Storniert; die neue Abrechnung steht als Entwurf bereit.")
        }
        onClose={() => setOffen(false)}
      >
        <p>
          Haben hält das Storno mit Tag und Grund fest, lässt die Abrechnung unverändert, bucht gegen und legt gleich einen neuen Entwurf für denselben Monat
          an.
        </p>
        <Field label="Grund des Stornos">{(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} maxLength={500} />}</Field>
      </ConfirmDialog>
    </div>
  );
}

/** `nummer`: die wievielte Abrechnung des Mitarbeiters im Monat, damit jede Karte nach Stornos einen eigenen Namen hat */
export function AbrechnungKarte({ p, nummer, name }: { p: Abrechnung; nummer: number; name: string }) {
  const aktion = useAction();
  const s = status(p);
  const titel = `${nummer}. Abrechnung ${STUFE[p.stufe]}, Zahltag ${formatDate(p.zahltag)}`;
  // Die Aufforderung zum Gegenprüfen gilt nur bis zum Festschreiben
  const hinweise = p.lockedAt ? p.hinweise.filter((h) => !h.startsWith("Gegenprüfen:")) : p.hinweise;
  return (
    <section className="stack" style={{ gap: 10 }} aria-label={`${titel}, ${[s.text, s.detail].filter(Boolean).join(" ")}`}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>{titel}</h3>
        <Status tone={s.tone} emphasis={s.emphasis} draft={s.draft} inline edge detail={s.detail}>
          {s.text}
        </Status>
      </div>
      <Betraege p={p} />
      {hinweise.map((h) => (
        <div key={h} className="banner banner-info" role="note">
          {h}
        </div>
      ))}
      {!p.lockedAt && p.fehlend.length > 0 && (
        <div className="banner banner-danger" role="note">
          Für die Entgeltbescheinigung fehlt: {p.fehlend.join(", ")}. Ergänze die Stammdaten und rechne den Entwurf neu.
        </div>
      )}
      {!p.lockedAt && laufend(p) > p.mitarbeiter.lohn.monatsgehalt && (
        <div className="banner" role="note">
          Das Entgelt dieses Monats liegt über dem Monatsgehalt und ist als laufender Lohn versteuert. Ist darin eine Einmalzahlung enthalten, trag sie getrennt
          ein.
        </div>
      )}
      {p.veraltet && (
        <div className="banner banner-danger" role="note">
          Die Stammdaten haben sich seit dem Entwurf geändert. Rechne den Entwurf neu, bevor du ihn festschreibst.
        </div>
      )}
      {p.ueberholt && (
        <div className="banner" role="note">
          Mit den heutigen Stammdaten käme für diesen Monat etwas anderes heraus. Soll die Änderung hier gelten, storniere die Abrechnung; der neue Entwurf ist
          dann richtig gerechnet.
        </div>
      )}
      {p.storno?.reason && <p className="small muted">Grund des Stornos: {p.storno.reason}</p>}
      <div className="actions">
        <NewTabLink href={`/api/lohn/abrechnung/${p.id}`}>{p.lockedAt ? "Entgeltabrechnung (PDF)" : "Entwurf ansehen (PDF)"}</NewTabLink>
      </div>
      {!p.lockedAt && <EntwurfAktionen p={p} name={name} aktion={aktion} />}
      {p.lockedAt && !p.storno && !p.gebucht && <Nachbuchen p={p} aktion={aktion} />}
      {p.lockedAt && !p.storno && <Storno p={p} name={name} aktion={aktion} />}
      <NoticeBanner notice={aktion.notice} />
    </section>
  );
}
