import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { useRecht } from "../openbuch/rechte/use-recht.tsx";
import type { LinkKind } from "../server/db/openbuch/kundenportal.ts";
import { formatDate, formatDateTime } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { copyText } from "../lib/zwischenablage.ts";
import { createKundenlink, getKundenlinks, unlockKundenlink, withdrawKundenlink } from "../server/functions/kundenportal.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Status, type StatusProps } from "./Status.tsx";

type Daten = Awaited<ReturnType<typeof getKundenlinks>>;
type Kundenlink = Daten["links"][number];
type Antwort = Daten["antworten"][number];

function zustand(link: Kundenlink): { text: string; look: Pick<StatusProps, "tone" | "emphasis"> } {
  if (link.revokedAt) return { text: "Zurückgezogen", look: {} };
  if (link.lockedAt) return { text: "Gesperrt", look: { tone: "warn", emphasis: "notice" } };
  if (link.expiresAt < new Date()) return { text: "Abgelaufen", look: {} };
  return { text: "Gilt", look: { tone: "ok" } };
}

const herkunft = (link: Kundenlink) => (link.origin === "mail" ? `An ${link.recipient}` : link.origin === "beleg" ? "Auf dem Beleg" : "Kopiert");

function LinkZeile({ link, busy, onWithdraw, onUnlock }: { link: Kundenlink; busy: boolean; onWithdraw: () => void; onUnlock: () => void }) {
  const { text, look } = zustand(link);
  const offen = !link.revokedAt && link.expiresAt >= new Date();
  return (
    <div className="history-row">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {herkunft(link)}
        <span className="small muted" style={{ display: "block" }}>
          {formatDateTime(link.createdAt)}
          {link.openedAt ? ` · geöffnet ${formatDateTime(link.openedAt)}` : " · noch nicht geöffnet"}
          {offen && ` · bis ${formatDate(link.expiresAt)}`}
        </span>
        {link.lockedAt && offen && (
          <span className="small" style={{ display: "block" }}>
            Zu viele falsche Eingaben. Gib ihn frei, wenn der Kunde sich meldet.
          </span>
        )}
      </div>
      <div className="actions" style={{ alignItems: "center" }}>
        <Status {...look}>{text}</Status>
        {link.lockedAt && offen && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onUnlock}>
            Freigeben
          </button>
        )}
        {offen && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onWithdraw}>
            Zurückziehen
          </button>
        )}
      </div>
    </div>
  );
}

const KUNDENART = { privat: "Privatperson", unternehmen: "Unternehmen" } as const;

function AntwortCard({ antwort: a }: { antwort: Antwort }) {
  const fakten: [string, string][] = [
    ["Von", a.ort ? `${a.name}, ${a.ort}` : a.name],
    ["Zeitpunkt", formatDateTime(a.am)],
    ...(a.email ? [["E-Mail", a.email] satisfies [string, string]] : []),
    ...(a.kundenart ? [["Als", KUNDENART[a.kundenart]] satisfies [string, string]] : []),
    ...(a.grund ? [["Grund", a.grund] satisfies [string, string]] : []),
    ...(a.sofortBeginnen ? [["Beginn", "vor Ablauf der Widerrufsfrist verlangt"] satisfies [string, string]] : []),
    ...(a.ip ? [["IP-Adresse", a.ip] satisfies [string, string]] : []),
  ];
  return (
    <section className="card" aria-labelledby={`antwort-${a.id}`}>
      <h2 id={`antwort-${a.id}`}>
        {a.antwort === "abgelehnt" ? "Online abgelehnt" : a.weg === "online" ? "Online angenommen" : "Vor Ort unterschrieben"}
        {a.unterschrieben && a.weg === "online" && ", mit Unterschrift"}
      </h2>
      {a.widerrufe.map((w) => (
        <div key={w.id} className="banner banner-warn" role="status">
          <span>
            {w.umfang ? `Teil widerrufen am ${formatDateTime(w.am)}: ${w.umfang}. ` : `Vertrag widerrufen am ${formatDateTime(w.am)}. `}
            {`Erklärt von ${w.name} (${w.email}). Prüf, ob die Widerrufsfrist noch lief.`}
          </span>
        </div>
      ))}
      <dl className="facts">
        {fakten.map(([name, wert]) => (
          <div key={name} style={{ display: "contents" }}>
            <dt>{name}</dt>
            <dd style={{ overflowWrap: "anywhere" }}>{wert}</dd>
          </div>
        ))}
      </dl>
      {a.pdf && (
        <div className="actions">
          <NewTabLink className="btn btn-sm" href={`/api/angebotsannahme/${a.id}`}>
            Annahme (PDF)
          </NewTabLink>
        </div>
      )}
    </section>
  );
}

/** Kundenlinks eines festgeschriebenen Belegs und, am Angebot, was der Kunde geantwortet hat. Ohne Kundenportal fehlt die Karte */
export function KundenlinkCard({ kind, id }: { kind: LinkKind; id: string }) {
  const laden = useServerFn(getKundenlinks);
  const erstellen = useServerFn(createKundenlink);
  const zurueckziehen = useServerFn(withdrawKundenlink);
  const freigeben = useServerFn(unlockKundenlink);
  const darf = useRecht("verkauf");
  const { busy, notice, setNotice, run } = useAction();
  const [daten, setDaten] = useState<Daten | null>(null);
  const [neu, setNeu] = useState<string | null>(null);
  const [weg, setWeg] = useState<Kundenlink | null>(null);
  const holen = useCallback(async () => setDaten(await laden({ data: { kind, id } })), [laden, kind, id]);
  useEffect(() => {
    // Ohne Verbindung fehlt nur diese Karte, der Beleg steht trotzdem da
    if (darf) holen().catch(() => setDaten(null));
  }, [darf, holen]);

  if (!daten || (!daten.active && daten.links.length === 0 && daten.antworten.length === 0)) return null;
  const vertrag = daten.antworten.some((a) => a.weg === "online" && a.antwort === "angenommen" && a.kundenart === "privat");

  const onCreate = () =>
    run(async () => {
      const { url } = await erstellen({ data: { kind, id } });
      setNeu(url);
      await holen();
      setNotice({ tone: "ok", text: (await copyText(url)) ? "Der Link ist kopiert." : "Der Link ist erstellt. Kopier ihn aus dem Feld." });
    });

  const aendern = (aktion: typeof freigeben, link: Kundenlink, meldung: string) =>
    run(async () => {
      await aktion({ data: link.id });
      await holen();
    }, meldung);

  return (
    <>
      {daten.antworten.map((a) => (
        <AntwortCard key={a.id} antwort={a} />
      ))}
      {(daten.active || daten.links.length > 0) && (
        <section className="card" aria-labelledby="kundenlink-heading">
          <h2 id="kundenlink-heading">Kundenlink</h2>
          {daten.links.map((link) => (
            <LinkZeile
              key={link.id}
              link={link}
              busy={busy}
              onWithdraw={() => setWeg(link)}
              onUnlock={() => void aendern(freigeben, link, "Der Link ist wieder frei.")}
            />
          ))}
          {neu && (
            <Field label="Neuer Link" hint="Er steht nur jetzt hier. Danach kennt OpenBuch ihn nicht mehr; leg dann einen neuen an.">
              {(control) => <input {...control} readOnly value={neu} onFocus={(e) => e.currentTarget.select()} />}
            </Field>
          )}
          <NoticeBanner notice={notice} />
          {daten.active && (
            <>
              <p className="small muted" style={{ margin: 0 }}>
                {kind === "angebot"
                  ? "Der Kunde sieht das Angebot nach Eingabe seiner Postleitzahl und kann es annehmen oder ablehnen."
                  : "Der Kunde sieht den Beleg nach Eingabe seiner Postleitzahl."}
              </p>
              <div className="actions">
                <button type="button" className="btn" disabled={busy} onClick={() => void onCreate()}>
                  Link kopieren
                </button>
              </div>
            </>
          )}
          <ConfirmDialog
            open={weg !== null}
            title="Kundenlink zurückziehen?"
            confirmLabel="Zurückziehen"
            danger
            onClose={() => setWeg(null)}
            onConfirm={() => {
              const link = weg;
              if (link) void aendern(zurueckziehen, link, "Der Link ist zurückgezogen.");
            }}
          >
            <p>Er öffnet den Beleg dann nicht mehr. Einen neuen kannst du jederzeit anlegen.</p>
            {vertrag && (
              <p>
                Über den Link kann der Kunde den Vertrag widerrufen (§ 356a BGB). Zieh ihn nur zurück, wenn der Kunde einen anderen hat, sonst fehlt ihm diese
                Möglichkeit.
              </p>
            )}
          </ConfirmDialog>
        </section>
      )}
    </>
  );
}
