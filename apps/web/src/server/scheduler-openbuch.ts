import { alteAdressenLoeschen } from "./anmeldung-geraet.ts";
import type { Job } from "./metriken.ts";

/**
 * Ein Hintergrundjob: `label` steht im Log, `run` gibt false zurück, wenn er Fehler gemeldet hat, ohne zu werfen
 * (etwa eine abgelaufene Bankverbindung). Beides zählt in /api/metrics als gescheiterter Lauf.
 */
export interface ScheduledJob {
  task: Job;
  label: string;
  run: () => Promise<boolean>;
}

/** Jobs von OpenBuch im Minutentakt; sie laufen neben den stündlichen */
export const openbuchMinutenjobs = ({
  sicherheitshinweise,
}: {
  sicherheitshinweise: () => Promise<{ gesendet: number; fehler: string[] }>;
}): ScheduledJob[] => [
  {
    task: "security_mails",
    label: "Sicherheitshinweise",
    run: async () => {
      const { gesendet, fehler } = await sicherheitshinweise();
      if (gesendet > 0) console.log(`Sicherheitshinweise: ${gesendet} gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
];

interface Module {
  versendeAusstehende: () => Promise<{ gesendet: number; fehler: string[] }>;
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
  mahnlauf: () => Promise<{ gesendet: number; fehler: string[] }>;
  schluesselAufraeumen: () => Promise<number>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({ versendeAusstehende, runDueOnlineZahlungen, mahnlauf, schluesselAufraeumen }: Module): ScheduledJob[] => [
  {
    // Die Umsätze der Zahlungsdienstleister sind da schon abgerufen (psp_sync), bezahlte Rechnungen werden gleich gebucht
    task: "online_payments",
    label: "Online-Zahlungen",
    run: async () => {
      const { bezahlt, gebucht, fehler } = await runDueOnlineZahlungen();
      if (bezahlt > 0 || gebucht > 0) console.log(`Online-Zahlungen: ${bezahlt} eingegangen, ${gebucht} gebucht`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    // Nach Kontoabruf, Zuordnung und Online-Zahlungen: Was gerade eingegangen ist, wird nicht mehr gemahnt
    task: "dunning_run",
    label: "Mahnlauf",
    run: async () => {
      const { gesendet, fehler } = await mahnlauf();
      if (gesendet > 0) console.log(`Mahnlauf: ${gesendet} ${gesendet === 1 ? "Mahnung" : "Mahnungen"} per E-Mail gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "exchange_mails",
    label: "E-Mails zum Austausch",
    run: async () => {
      const { gesendet, fehler } = await versendeAusstehende();
      if (gesendet > 0) console.log(`E-Mails zum Austausch: ${gesendet} gesendet`);
      for (const meldung of fehler) console.warn(meldung);
      return fehler.length === 0;
    },
  },
  {
    task: "login_addresses",
    label: "IP-Adressen der Anmeldungen",
    run: async () => {
      const geloescht = await alteAdressenLoeschen();
      if (geloescht > 0) console.log(`IP-Adressen der Anmeldungen: ${geloescht} nach Ablauf der Frist gelöscht`);
      return true;
    },
  },
  {
    task: "api_key_cleanup",
    label: "Wiederholungsschlüssel der REST-API",
    run: async () => {
      const geloescht = await schluesselAufraeumen();
      if (geloescht > 0) console.log(`Wiederholungsschlüssel der REST-API: ${geloescht} nach einem Tag gelöscht`);
      return true;
    },
  },
];
