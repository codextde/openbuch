/**
 * Personen, die ein Text mit @ nennt, etwa „@Max Mustermann“ oder „@Max“. Der volle Name gewinnt; ein Vorname allein zählt nur,
 * wenn ihn genau eine Person trägt.
 */
export function genannte<P extends { name: string }>(text: string, personen: readonly P[]): P[] {
  const klein = text.toLocaleLowerCase("de");
  const steht = (name: string) => {
    const gesucht = `@${name.toLocaleLowerCase("de")}`;
    const stelle = klein.indexOf(gesucht);
    // Hinter dem Namen darf kein Buchstabe folgen: „@Max“ meint nicht „@Maximilian“
    return stelle >= 0 && !/^[\p{L}\p{N}]/u.test(klein.slice(stelle + gesucht.length));
  };
  const vorname = (name: string) => name.trim().split(/\s+/)[0] ?? "";
  return personen.filter(
    ({ name }) =>
      name.trim() !== "" && (steht(name.trim()) || (steht(vorname(name)) && personen.filter((andere) => vorname(andere.name) === vorname(name)).length === 1)),
  );
}
