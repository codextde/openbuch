/* Stammdatendatei mit erfundenen Kassen im Aufbau der Version 3.0.0; die echte darf nicht veröffentlicht werden */

export interface TestKasse {
  nummer: string;
  name: string;
  art?: string;
  ende?: { bis: string; nachfolger: string };
  zusatz?: [ab: string, satz: string][];
  /** Tarife in der Folge U1_1, U1_2 …, dazu U2 */
  umlagen?: [ab: string, u1: [erstattung: string, satz: string][], u2: string][];
}

const umlage = (id: string, erstattung: string, satz: string) =>
  `<Umlage id="${id}"><Erstattungssatz>${erstattung}</Erstattungssatz><Bbg_U1_U2_Mutterschaft>1</Bbg_U1_U2_Mutterschaft><Umlagesatz>${satz}</Umlagesatz></Umlage>`;

export const stammdatendateiXml = (kassen: readonly TestKasse[], version = "3.0.0"): string => `<?xml version="1.0" encoding="UTF-8"?>
<Stammdatendatei xmlns="http://www.gkv-spitzenverband.de/Stammdatendatei/3.0" versionsnummer="${version}">
<Steuerungsdaten><Datum_Erstellung>2026-12-30T12:01:28</Datum_Erstellung></Steuerungsdaten>
${kassen
  .map(
    (k) => `<Einzugsstelle bbnr="${k.nummer}" kassenart="${k.art ?? "15"}"${k.ende ? ` gueltig_bis="${k.ende.bis}" nachfolge_bn="${k.ende.nachfolger}"` : ""}>
<Adressdaten><Kurzbezeichnung>${k.name}</Kurzbezeichnung></Adressdaten>
<Abrechnungsdaten>${(k.umlagen ?? [])
      .map(([ab, u1, u2]) => `<Ume gueltig_ab="${ab}">${u1.map(([e, s], i) => umlage(`U1_${i + 1}`, e, s)).join("")}${umlage("U2_1", "100.00", u2)}</Ume>`)
      .join(
        "",
      )}${(k.zusatz ?? []).map(([ab, satz]) => `<Kibs><Beitragssatz>${satz}</Beitragssatz><Ag_Gueltig_Ab>${ab}</Ag_Gueltig_Ab></Kibs>`).join("")}</Abrechnungsdaten>
</Einzugsstelle>`,
  )
  .join("\n")}
</Stammdatendatei>`;
