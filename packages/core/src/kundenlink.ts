/*
 * Platzhalter {kundenlink} in E-Mails: der Link ins Kundenportal. Er entsteht erst beim Senden (kundenlinks/mail-link.ts), bis dahin
 * bleibt der Platzhalter stehen.
 */
export const KUNDENLINK_PLATZHALTER = "{kundenlink}";

export const KUNDENLINK = { label: "Link ins Kundenportal", group: "Beleg", description: "entsteht beim Senden, leer ohne Kundenportal" } as const;
