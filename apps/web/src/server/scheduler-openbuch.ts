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
  runDueMonatsAfa: () => Promise<{ gebucht: number }>;
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
  runDueQonto: () => Promise<{ ok: boolean; meldung: string } | null>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({ runDueOnlineZahlungen, runDueMonatsAfa, runDueQonto }: Module): ScheduledJob[] => [
  {
    task: "qonto_sync",
    label: "Qonto-Abruf",
    run: async () => {
      const ergebnis = await runDueQonto();
      if (ergebnis) (ergebnis.ok ? console.log : console.warn)(ergebnis.meldung);
      return ergebnis?.ok !== false;
    },
  },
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
    // Nur eingeschaltet, sonst sofort fertig; am Monatsletzten bucht der erste Lauf des Tages
    task: "asset_depreciation",
    label: "Monatliche AfA",
    run: async () => {
      const { gebucht } = await runDueMonatsAfa();
      if (gebucht > 0) console.log(`Monatliche AfA: ${gebucht} Buchungen`);
      return true;
    },
  },
];
