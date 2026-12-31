import { expect, it } from "vitest";
import type { Frist } from "../finanzamt/fristen.ts";
import { naechsteFrist } from "./naechste-frist.ts";

const frist = (id: string, art: Frist["art"], datum: string, titel: string): Frist => ({
  id,
  art,
  datum,
  titel,
  detail: "",
  status: "offen",
  link: "/fristen",
});

/* Ein pausierter Webhook steht vom Tag der Pause an unter Fristen, ein abgelaufenes Token noch eine Woche: beide also vor jeder Steuerfrist */
it("Token und Webhook verdecken keine andere offene Frist, allein stehen sie da", () => {
  const webhook = frist("webhook-1", "zugang", "2026-11-02", "Webhook „n8n.example.com“ pausiert");
  const token = frist("token-1-2026-12-30", "zugang", "2026-12-30", "API-Token „Shop“ läuft ab");
  const bank = frist("zugang-1-2027-01-04", "zugang", "2027-01-04", "Freigabe für Beispielbank erneuern");
  const ustva = frist("ustva-2026-12", "ustva", "2027-01-11", "Umsatzsteuer-Voranmeldung Dezember 2026");
  expect(naechsteFrist([webhook, token, ustva])).toEqual({ name: ustva.titel, tag: ustva.datum });
  expect(naechsteFrist([webhook, token, { ...ustva, status: "erledigt" }])).toEqual({ name: "Webhook pausiert", tag: webhook.datum });
  // Ohne die Freigabe der Bank fehlen Umsätze für die nächste Meldung; sie zählt wie bisher nach ihrem Tag
  expect(naechsteFrist([webhook, bank, ustva])?.tag).toBe(bank.datum);
});
