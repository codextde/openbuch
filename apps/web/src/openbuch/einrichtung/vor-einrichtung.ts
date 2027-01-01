/**
 * Angaben für die Aufgaben aus den Einstellungen, solange die Fragen zur Einrichtung fehlen: Firmendaten, ELSTER-Zertifikat und
 * das erste Backup fragt erst sie. Was scheitert, überfällig ist oder abläuft, steht trotzdem da
 */
export const vorEinrichtung = <D extends { companyIssues: unknown[]; backup: { state: string } }>(data: D) =>
  [
    { ...data, companyIssues: [] },
    data.backup.state === "keins" ? { ...(data.backup as D["backup"]), state: "ok" as const } : (data.backup as D["backup"]),
    false,
  ] as const;
