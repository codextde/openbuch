// Feinheiten des Blatts (packages/core/src/openbuch/blatt.ts): Kopf und Übertrag auf Folgeseiten, Seitenzahl, Spalten der
// Positionen, Schriftgrößen und Ränder oben und unten. Ohne die Felder bleibt alles wie im Layout. Auch hier wird nichts
// berechnet: Der Übertrag steht fertig an jeder Position (lines[].carry), gewählt wird nur, welcher auf die Seite gehört.
#import "footer-format.typ": nummernfeld

#let positions-marke = <openbuch-position>
#let marken-auf(passt) = query(positions-marke).filter(m => passt(m.location().page()))

// Vor die erste Zelle einer Position: Auf welcher Seite sie beginnt, entscheidet über den Übertrag
#let mit-marke(l, zelle) = {
  let wert = l.at("carry", default: none)
  if wert == none { return zelle }
  let stelle = metadata(wert)
  [#stelle#positions-marke#zelle]
}

#let uebertrag-zeile(d, wert) = text(size: 8.5pt, number-width: "tabular", [#d.labels.at("carry", default: "Übertrag")#h(4mm)#wert])

// Unten auf jeder Seite, nach der die Positionen weitergehen; steht im Abstand zwischen Text und Fuß
#let uebertrag-unten(d, muted, dy: -7.6mm) = context {
  let seite = here().page()
  let bis = marken-auf(p => p <= seite)
  if bis.len() > 0 and marken-auf(p => p > seite).len() > 0 {
    place(top + right, dy: dy, text(fill: muted, uebertrag-zeile(d, bis.last().value)))
  }
}

// Kopf der Folgeseiten: Belegart, Nummer und Kunde, darunter rechts der Übertrag, wenn die Positionen hier weitergehen
#let folgekopf(d, muted) = context {
  let seite = here().page()
  if seite > 1 {
    let kopf = d.at("followHeader", default: none)
    let davor = marken-auf(p => p < seite)
    let weiter = davor.len() > 0 and marken-auf(p => p >= seite).len() > 0
    if kopf != none { place(bottom + left, dy: -5mm, box(width: 100%, text(size: 7.5pt, fill: muted, kopf))) }
    if weiter { place(bottom + right, text(fill: muted, uebertrag-zeile(d, davor.last().value))) }
  }
}

// Briefpapier dieser Seite als Dateiname: eine eigene Folgeseite (nur in der Vorschau, sonst legt der Server sie unter das
// PDF), sonst dasselbe Bild auf allen Seiten oder nur auf der ersten
#let briefbogen(d, look) = {
  let bild = d.at("background", default: none)
  if counter(page).get().first() == 1 { bild } else { d.at("backgroundNext", default: if look.backgroundPages == "alle" { bild }) }
}

// „Seite 1 von 3“ ab zwei Seiten, rechts, in der Mitte oder gar nicht (look.pageNumber)
#let seitenzahl-zeile(d, look, muted) = {
  let stelle = look.at("pageNumber", default: "rechts")
  if stelle != "aus" {
    context {
      let total = counter(page).final().first()
      if total > 1 {
        v(2.5mm)
        let labels = d.at("labels", default: (page: ("Seite", "von", "")))
        align(if stelle == "mitte" { center } else { right }, text(size: 7pt, fill: muted)[#labels.page.at(0) #counter(page).display() #labels.page.at(1) #total#labels.page.at(2)])
      }
    }
  }
}

// Eigene Schriftgröße und eigener Schnitt eines Bereichs (look.type): „text“, „heading“, „table“ oder „totals“. Wirkt auf jedes
// Stück Text darin, auch auf die mit fester Größe wie den Tabellenkopf. Manche Schriften haben je Schnitt eine eigene Familie
// (LETTERHEAD_FONTS); eine Schmuckschrift des Layouts bleibt, sie hat ihre Schnitte in einer
#let schrift(d, look, bereich, inhalt) = {
  let wahl = look.at("type", default: (:)).at(bereich, default: none)
  if wahl == none { return inhalt }
  show text: set text(size: wahl.size / 100 * 1em)
  let fett = wahl.weight == "fett"
  let familien = (d.font.regular, d.font.medium, d.font.semibold).map(lower)
  if wahl.weight == "layout" { inhalt } else {
    show text: it => {
      set text(weight: if fett { 600 } else { 400 })
      if familien.contains(text.font) { set text(font: if fett { d.font.semibold } else { d.font.regular }); it } else { it }
    }
    inhalt
  }
}

// Spalten der Positionstabelle in der Reihenfolge der Gestaltung; ohne nennt, was ein Layout anders unterbringt
#let tabellen-spalten(d, ohne: ()) = d.tableColumns.filter(s => not ohne.contains(s.key))
#let spalten-breiten(spalten) = spalten.map(s => if s.key == "description" { 1fr } else { auto })
#let spalten-ausrichtung(spalten) = spalten.map(s => if ("pos", "itemNumber", "gtin", "description").contains(s.key) { left } else { right })
#let spalten-stelle(spalten, key) = spalten.position(s => s.key == key)

// Zellen einer Position; desc ist die gesetzte Bezeichnung mit allem darunter
#let positions-zellen(l, spalten, desc) = {
  let zellen = (
    pos: l.pos,
    itemNumber: nummernfeld(l.at("itemNumber", default: ""), 25mm),
    gtin: l.at("gtin", default: ""),
    description: desc,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    discount: l.at("discountShort", default: ""),
    vat: l.rate,
    net: l.net,
  )
  spalten.map(s => zellen.at(s.key))
}

// Nummern über der Bezeichnung, wo ihre Spalten keinen Platz haben
#let nummern-zeilen(d, l) = d.tableColumns.filter(s => ("itemNumber", "gtin").contains(s.key)).map(s => (s.label, l.at(s.key, default: ""))).filter(((label, wert)) => wert != "").map(((label, wert)) => label + " " + wert)
#let mit-rabatt-spalte(d) = d.tableColumns.any(s => s.key == "discount")

// Eine Position bleibt auf einer Seite (look.keepRows), außer sie ist selbst fast so hoch wie eine: Dann liefe sie unten aus dem
// Blatt. Gemessen wird in einer schmalen Spalte, also eher zu hoch
#let ungeteilt(look, desc, zellen) = {
  if not look.at("keepRows", default: false) or measure(block(width: 60mm, desc)).height > 120mm { return zellen }
  zellen.map(zelle => table.cell(breakable: false, zelle))
}

// Ränder neben dem Briefpapier. Typst kennt nur einen Rand für alle Seiten: Es gilt der untere Rand der Folgeseiten, und auf der
// ersten hält ein Platzhalter am Ende der Seite den Rest frei. Nur in context
#let unten-frei(look) = {
  let erste = look.at("marginBottom", default: none)
  if erste == none { 0pt } else { calc.max(0pt, (erste * 1mm).to-absolute() - page.margin.bottom.length.to-absolute()) }
}
#let platzhalter-unten(look) = context {
  let hoehe = unten-frei(look)
  if hoehe > 0pt { place(bottom, float: true, clearance: 0pt, block(height: hoehe, width: 100%)) }
}
// Unterer Rand der Seite: der eigene, aber nie weniger, als Fuß und Seitenzahl brauchen
#let rand-unten(look, ueblich, noetig) = {
  let eigen = look.at("marginBottomNext", default: none)
  if eigen == none { calc.max(ueblich, noetig) } else { calc.max((eigen * 1mm).to-absolute(), noetig) }
}

// Abstand vom Text zum Fuß: Steht der Fuß auf dem Briefpapier, rückt die Seitenzahl neben einem eigenen Rand näher heran
#let fuss-abstand(look, inhalt) = if inhalt == none and "marginBottomNext" in look { 6mm } else { 10.2mm }

// Fuß einer Seite mit Übertrag und Seitenzahl; hält die erste Seite unten mehr frei als die folgenden, steht er dort höher
#let fuss-ganz(d, look, muted, inhalt) = context {
  let hub = if here().page() == 1 { unten-frei(look) } else { 0mm }
  move(dy: -hub, block(width: 100%, {
    uebertrag-unten(d, muted, dy: 2.6mm - fuss-abstand(look, inhalt))
    inhalt
    seitenzahl-zeile(d, look, muted)
  }))
}
