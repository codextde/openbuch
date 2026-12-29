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
  raeumeAuf: () => Promise<void>;
  meldeGeld: () => Promise<void>;
  runDueOnlineZahlungen: () => Promise<{ bezahlt: number; gebucht: number; fehler: string[] }>;
}

/** Stündliche Jobs von OpenBuch, nach denen von Haben; scheduler.ts reicht die Module herein */
export const openbuchJobs = ({ runDueOnlineZahlungen, raeumeAuf, meldeGeld }: Module): ScheduledJob[] => [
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
    // Nach allen Kontoabrufen und der automatischen Zuordnung: Was schon einen Beleg hat, fehlt niemandem mehr
    task: "money_notifications",
    label: "Meldungen zu den Konten",
    run: async () => {
      await meldeGeld();
      return true;
    },
  },
  {
    task: "notification_cleanup",
    label: "Alte Benachrichtigungen",
    run: async () => {
      await raeumeAuf();
      return true;
    },
  },
];

interface Minuetlich {
  erinnereAnAufgaben: () => Promise<void>;
  versendeMails: () => Promise<{ mails: number; fehler: string[] }>;
  versendePush: () => Promise<number>;
}

/** Jede Minute: Erinnerungen auf die Stunde genau, danach hinaus, was vorgemerkt ist */
export const benachrichtigungsJob = ({ erinnereAnAufgaben, versendeMails, versendePush }: Minuetlich): ScheduledJob => ({
  task: "notifications",
  label: "Benachrichtigungen",
  run: async () => {
    await erinnereAnAufgaben();
    const geraete = await versendePush();
    if (geraete > 0) console.log(`Benachrichtigungen: Mitteilungen an ${geraete} ${geraete === 1 ? "Gerät" : "Geräte"}`);
    const { mails, fehler } = await versendeMails();
    if (mails > 0) console.log(`Benachrichtigungen: ${mails} ${mails === 1 ? "E-Mail" : "E-Mails"} gesendet`);
    for (const meldung of fehler) console.warn(meldung);
    return fehler.length === 0;
  },
});
