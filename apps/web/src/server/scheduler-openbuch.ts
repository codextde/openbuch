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

interface Module {
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
  mahnlauf: () => Promise<{ gesendet: number; fehler: string[] }>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({ runDueOnlineZahlungen, mahnlauf }: Module): ScheduledJob[] => [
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
];
