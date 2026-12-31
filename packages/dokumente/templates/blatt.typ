// Feinheiten des Blatts (packages/core/src/openbuch/blatt.ts): Kopf und Übertrag auf Folgeseiten, Seitenzahl, Spalten der
// Positionen, Schriftgrößen und Ränder oben und unten. Ohne die Felder bleibt alles wie im Layout. Auch hier wird nichts
// berechnet: Der Übertrag steht fertig an jeder Position (lines[].carry), gewählt wird nur, welcher auf die Seite gehört.
#import "footer-format.typ": nummernfeld
#import "angebot-zeile.typ": angebots-zeile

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
    // Mindestens 5 mm vom Blattrand, damit ein Drucker sie nicht abschneidet: Bei wenig Rand rückt sie zum Text hinunter. Kommt sie dabei
    // neben den Übertrag, wird sie schmaler, und was nicht in die Zeile passt, fällt weg
    let hoch = calc.clamp(d.at("look", default: (:)).at("marginTop", default: 20) - 9.9, 0, 5) * 1mm
    let zeile = text(size: 7.5pt, fill: muted, kopf)
    if kopf != none and hoch >= 2.8mm { place(bottom + left, dy: -hoch, box(width: 100%, zeile)) }
    if kopf != none and hoch < 2.8mm {
      set text(top-edge: "cap-height", bottom-edge: "baseline")
      set par(leading: 0.65em)
      place(bottom + left, dy: 1.1mm - hoch, box(width: 100% - 45mm, height: 3.8mm, inset: (top: 0.8mm), clip: true, align(top + left, zeile)))
    }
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

// Kopfzeile und Bezeichnung stehen in der Tabelle: Ihre Größe zählt ab der Größe der Tabelle, ein eigener Schnitt geht dem der
// Tabelle vor. Die äußere Regel erkennt ihren Text an dieser Angabe, die nur zwischen chinesischer und lateinischer Schrift wirkt
#let innere-bereiche = ("tableHeader", "itemTitle")

// Eigene Schriftgröße und eigener Schnitt eines Bereichs (look.type), etwa „text“, „table“ oder „footer“. Wirkt auf jedes
// Stück Text darin, auch auf die mit fester Größe wie den Tabellenkopf. Manche Schriften haben je Schnitt eine eigene Familie
// (LETTERHEAD_FONTS); eine Schmuckschrift des Layouts bleibt, sie hat ihre Schnitte in einer
#let schrift(d, look, bereich, inhalt, groesse: true) = {
  let wahl = look.at("type", default: (:)).at(bereich, default: none)
  if wahl == none { return inhalt }
  // Setzt ein Bereich seine Größe selbst (der Fuß), gilt hier nur der Schnitt
  show text: set text(size: if groesse { wahl.size / 100 * 1em } else { 1em })
  let fett = wahl.weight == "fett"
  let familien = (d.font.regular, d.font.medium, d.font.semibold).map(lower)
  let innen = innere-bereiche.contains(bereich)
  if wahl.weight == "layout" { inhalt } else {
    show text: it => {
      if not innen and text.cjk-latin-spacing == none { return it }
      set text(weight: if fett { 600 } else { 400 })
      if familien.contains(text.font) { set text(font: if fett { d.font.semibold } else { d.font.regular }); it } else { it }
    }
    if innen { set text(cjk-latin-spacing: none); inhalt } else { inhalt }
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

// Zellen einer Position, im Angebot mit den Kennzeichen optionaler und alternativer Positionen
#let positions-zeile(d, l, spalten, desc, farbe) = angebots-zeile(
  l,
  positions-zellen(l, spalten, desc),
  farbe,
  d.labels.at("notInTotal", default: none),
  beschreibung: spalten-stelle(spalten, "description"),
  betrag: if d.at("noPrices", default: false) { none } else { auto },
)

// Nummern über der Bezeichnung, wo ihre Spalten keinen Platz haben
#let nummern-zeilen(d, l, spalten) = d.tableColumns.filter(s => ("itemNumber", "gtin").contains(s.key) and not spalten.contains(s)).map(s => (s.label, l.at(s.key, default: ""))).filter(((label, wert)) => wert != "").map(((label, wert)) => label + " " + wert)
#let mit-rabatt-spalte(spalten) = spalten.any(s => s.key == "discount")

// Schmaler wird die Beschreibung nicht: Sonst stünde dort neben breiten Spalten ein Buchstabe je Zeile
#let beschreibung-mindestens = 45mm

// Spalten der Tabelle, ihre Breiten und die Textbreite der Beschreibung, gemessen in der Schrift der Tabelle: nur in context darin.
// Lassen die übrigen der Beschreibung zu wenig Platz, stehen erst die GTIN und dann die Artikelnummer über der Bezeichnung und
// zuletzt der Rabatt als Satz darunter. Reicht auch das nicht, wird eine in der Gestaltung vergrößerte Tabelle so weit kleiner, dass
// die Zahlen nebeneinander passen (`passend`): bis auf 100 %, dann mit 25 mm für die Beschreibung, zuletzt bis auf 80 %. Sonst brechen
// die übrigen Spalten um, und `beschreibung` ist none.
// kopf: Schrift der Spaltenköpfe; innen: Innenabstände für n Spalten; ueber: wie weit die Tabelle über den Satzspiegel ragt
#let tabellen-plan(d, kopf, innen, ohne: (), ueber: 0mm) = {
  let platz = page.width - page.margin.left.length.to-absolute() - page.margin.right.length.to-absolute() + 2 * ueber.to-absolute()
  let verkleinert(faktor) = inhalt => { show text: set text(size: faktor * 1em); inhalt }
  let breite(spalten, passend: inhalt => inhalt) = measure(passend(table(
    columns: spalten.len(),
    inset: innen(spalten.len()),
    ..spalten.map(s => if s.key == "description" { box(width: beschreibung-mindestens) } else { kopf(s.label) }),
    ..d.lines.map(l => positions-zeile(d, l, spalten, [], black) + {
      let zwischen = l.at("subtotal", default: none)
      if zwischen == none { () } else { ([],) * (spalten.len() - 1) + (text(font: d.font.semibold, weight: 600, zwischen.value),) }
    }).flatten(),
  ))).width
  let weicht = ("gtin", "itemNumber", "discount").filter(key => not ohne.contains(key) and d.tableColumns.any(s => s.key == key))
  for anzahl in range(weicht.len() + 1) {
    let spalten = tabellen-spalten(d, ohne: ohne + weicht.slice(0, anzahl))
    let frei = platz - breite(spalten)
    if frei >= -0.1pt { return (spalten: spalten, breiten: spalten-breiten(spalten), beschreibung: beschreibung-mindestens + frei, passend: inhalt => inhalt) }
  }
  let spalten = tabellen-spalten(d, ohne: ohne + weicht)
  let schriften = d.at("look", default: (:)).at("type", default: (:))
  if "table" in schriften or "tableHeader" in schriften {
    let groesse = schriften.at("table", default: (size: 100)).size
    let stufen(von, bis, schmal) = range(int(von), int(bis) - 1, step: -5).map(stufe => (stufe / groesse, schmal))
    for (faktor, schmal) in stufen(groesse - 5, 100, 0mm) + stufen(calc.min(groesse, 100), 80, 20mm) {
      let frei = platz + schmal.to-absolute() - breite(spalten, passend: verkleinert(faktor))
      if frei >= -0.1pt {
        return (spalten: spalten, breiten: spalten-breiten(spalten), beschreibung: beschreibung-mindestens - schmal + frei, passend: verkleinert(faktor))
      }
    }
  }
  (spalten: spalten, breiten: spalten.map(s => if s.key == "description" { beschreibung-mindestens } else { auto }), beschreibung: none, passend: inhalt => inhalt)
}

// Eine Position bleibt auf einer Seite (look.keepRows), solange sie neben dem Tabellenkopf auf eine passt: Eine höhere liefe unten aus
// dem Blatt. Ab 120 mm bricht sie auch sonst um, sonst bliebe davor eine halbe Seite leer. Gemessen in der Breite und Schrift ihrer
// Spalte (tabellen-plan), nur in context
#let ungeteilt(look, plan, zeile) = {
  if not look.at("keepRows", default: false) or plan.beschreibung == none { return zeile }
  // 20 mm für den Tabellenkopf und die Innenabstände, auch in der größten Schrift
  let platz = page.height - page.margin.top.length.to-absolute() - page.margin.bottom.length.to-absolute() - 20mm.to-absolute()
  let desc = zeile.at(spalten-stelle(plan.spalten, "description"))
  if measure(block(width: plan.beschreibung, desc)).height > calc.min(platz, 120mm.to-absolute()) { zeile } else { zeile.map(zelle => table.cell(breakable: false, zelle)) }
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
