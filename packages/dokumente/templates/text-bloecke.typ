// Absätze und Listen aus parseTextBlocks (packages/core, #1977). abschnitte setzt die Auszeichnungen eines Texts (formatted
// der Vorlage); ein Text ohne Liste setzt genau wie abschnitte allein. Eine Liste ist ein Raster: das Zeichen rechtsbündig in
// der Breite des längsten (9. und 10. untereinander), daneben der Text mit hängendem Einzug. Zwischen Absatz und Liste
// der Abstand zweier Zeilen, so stehen beide im selben Zeilenraster.
#let textbloecke(bloecke, abschnitte, listentext: auto) = {
  let punkttext = if listentext == auto { abschnitte } else { listentext }
  for (i, teil) in bloecke.enumerate() {
    if teil.kind == "list" {
      // Am Rand des Texts der Abstand der Vorlage wie bei einem Absatz, zwischen zwei Blöcken der Zeilenabstand
      let rand(innen) = if innen { par.leading } else { auto }
      context block(above: rand(i > 0), below: rand(i + 1 < bloecke.len()), grid(
        columns: (auto, 1fr),
        column-gutter: 0.5em,
        row-gutter: par.leading,
        align: (right, left),
        ..teil.items.map(punkt => (punkt.marker, punkttext(punkt.runs))).flatten(),
      ))
    } else {
      abschnitte(teil.runs)
      // Typst verwirft den letzten Umbruch eines Absatzes; so bleibt eine Leerzeile vor der Liste stehen
      if i + 1 < bloecke.len() { linebreak() }
    }
  }
}

// Webadressen in Belegtexten: nur http, https und mailto. Satzzeichen am Ende und eine Klammer um die Adresse gehören nicht
// dazu, ein Klammerpaar in ihr schon (…/Umlaut_(Schrift))
#let adresse = regex("(?i)\\b(?:https?://|mailto:)(?:[^\\s()<>„“”»«\"]|\\([^\\s()]*\\))*(?:\\([^\\s()]*\\)|[^\\s()<>„“”»«\".,;:!?'’*_])")

// Abschnitte, an den Webadressen getrennt; die Adresse trägt ihr Ziel als `ziel`
#let mit-adressen(runs) = {
  let ergebnis = ()
  for run in runs {
    let stelle = 0
    for treffer in run.text.matches(adresse) {
      if treffer.start > stelle { ergebnis.push((..run, text: run.text.slice(stelle, treffer.start))) }
      ergebnis.push((..run, text: treffer.text, ziel: treffer.text))
      stelle = treffer.end
    }
    if stelle < run.text.len() { ergebnis.push((..run, text: run.text.slice(stelle))) }
  }
  ergebnis
}

// Den Absatz inline setzen, damit Zeilenumbrüche und Abstände vor Listen erhalten bleiben.
// Listenpunkte haben hinter dem Aufzählungszeichen ihre eigene, schmalere Rasterspalte.
#let zellenbloecke(bloecke, umbrechen, stil) = {
  let verlinkt(run, inhalt) = if "ziel" in run { link(run.ziel, stil(run, inhalt)) } else { stil(run, inhalt) }
  let gesetzt(runs, breite) = umbrechen(mit-adressen(runs), breite, verlinkt)
  layout(platz => textbloecke(
    bloecke,
    runs => gesetzt(runs, platz.width),
    listentext: runs => layout(spalte => gesetzt(runs, spalte.width)),
  ))
}
