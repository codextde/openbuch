import type { getErstattung, getErstattungen } from "../../server/functions/lohn-erstattung.ts";
import type { StatusLook } from "../Status.tsx";

export type Erstattungen = Awaited<ReturnType<typeof getErstattungen>>;
export type ErstattungZeile = Erstattungen["zeilen"][number];
export type ErstattungDetail = NonNullable<Awaited<ReturnType<typeof getErstattung>>>;

export const ERSTATTUNG_STATUS: Record<ErstattungZeile["status"], StatusLook> = {
  offen: { text: "Zu beantragen", tone: "warn", emphasis: "notice" },
  beantragt: { text: "Beantragt", tone: "info" },
  erhalten: { text: "Erhalten", tone: "ok" },
};
