// Rechnung nach DIN 5008 Form B. Alle Texte und Beträge kommen fertig
// formatiert als JSON über sys.inputs.data; hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
#import "entwurf.typ": entwurf-vermerk, zahlung-mit-codes
#import "footer-format.typ": fuss-groesse, footer-wrap, fussspalten, umbrechbar, zellentext, nummernfeld
#import "text-bloecke.typ": zellenbloecke
#import "angebot-zeile.typ": laufend-block, plan-tabelle
#import "barrierefreiheit.typ": logo-bild, mit-bild, titel-h1
#import "raender.typ": satzspiegel
#import "blatt.typ": briefbogen, folgekopf, fuss-abstand, fuss-ganz, platzhalter-unten, rand-unten, schrift, mit-marke, mit-rabatt-spalte, nummern-zeilen, positions-zeile, spalten-ausrichtung, tabellen-plan, ungeteilt
#import "briefkopf.typ": anschrift-feld, betreff-beginn, info-beginn, info-gemeldet, info-melden, info-waechst, logo-an-anschrift, logo-platz
// Pflichtangaben einer GmbH oder UG (§ 35a GmbHG); ohne sie bleibt der Fuß wie bisher. Hier ab Werk als Zeile unter den
// Spalten, mit look.legalPosition „spalte“ als eigene Spalte daneben, je Angabe eine Zeile
#let legal = d.at("legal", default: none)

// Grautöne für Text, Beschriftungen und Linien, aus der Akzentfarbe abgeleitet (accentPalette in packages/core)
#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)
// Akzentfarbe aus den Einstellungen (Überschriften, Linien), immer gesetzt
#let accent = rgb(d.accent)
// Logo und Marken aus dem Briefkopf-Profil, Maße in mm (templateInputs in pdf.ts)
#let look = d.at("look", default: (logoHeight: 18, logoWidth: 60, logoLeft: false, foldMarks: true, backgroundPages: "erste"))
// 165 mm breit oder schmaler neben dem Briefpapier (raender.typ)
#let spiegel = satzspiegel(look)
#let satzbreite = spiegel.breite
#let oben = spiegel.oben
// Schrift aus dem Profil, Vorgabe IBM Plex Sans
#let font = d.at("font", default: (regular: "IBM Plex Sans", medium: "IBM Plex Sans Medm", semibold: "IBM Plex Sans SmBld"))

// Familien aus LETTERHEAD_FONTS (packages/core); das Gewicht wählt den Schnitt
#let medium(body) = text(font: font.medium, weight: 500, body)
#let semibold(body) = text(font: font.semibold, weight: 600, body)

// Eigene Schriftgröße und eigener Schnitt je Bereich (blatt.typ)
#let bereich = schrift.with(d, look)

// Auszeichnungen aus parseTextFormatting (packages/core)
#let run-style(run, inhalt) = {
  let body = inhalt
  if run.bold { body = semibold(body) }
  if run.italic { body = emph(body) }
  if run.underline { body = underline(body) }
  body
}
#let legal-spalte = legal != none and d.at("look", default: (:)).at("legalPosition", default: "layout") == "spalte"
#set document(title: d.docTitle, author: d.author)
#set text(font: font.regular, size: 9.5pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.55em, spacing: 0.9em)

// Pflichtangaben als eine Zeile: Jede Angabe, die in die Breite passt, hält zusammen; umbrochen wird dann nur an einem
// Trenner, und der bleibt am Ende der Zeile
#let legal-text(breite) = {
  set text(size: fuss-groesse(d), fill: muted)
  set par(leading: 0.45em)
  context legal.split(" · ").map(teil => if measure(text(teil)).width <= breite { teil.replace(" ", "\u{00A0}") } else { umbrechbar(teil, breite) }).join("\u{00A0}· ")
}

// Pflichtangaben als Zeile über die ganze Breite unter den Spalten, durch eine feine Linie abgesetzt. Umbrochen wird erst,
// wenn sie nicht in die Breite passt (legal-text).
#let legal-foot = if legal == none or legal-spalte { none } else {
  set block(spacing: 0pt)
  v(2.4mm)
  line(length: 100%, stroke: 0.25pt + rule)
  v(1.8mm)
  legal-text(satzbreite)
}

// Leer, wenn das Briefpapier selbst den Fuß trägt
#let foot-spalten = if d.footer.len() == 0 { none } else { bereich("footer", groesse: false, {
  set block(spacing: 0pt)
  line(length: 100%, stroke: 0.4pt + rule)
  v(3mm)
  fussspalten(d, satzbreite, muted, run-style, register: if legal-spalte { legal.split(" · ") } else { () })
  if legal-foot != none { legal-foot }
}) }

#set page(
  paper: "a4",
  margin: (top: oben, bottom: 34mm, left: spiegel.links, right: spiegel.rechts),
  // Entwurf: Vermerk über jeder Seite (entwurf.typ)
  foreground: entwurf-vermerk(d.at("draft", default: none)),
  // Fest statt 30 % des Rands: Wächst der Rand um die Pflichtangaben, bekommt der Fuß den ganzen Zuwachs
  footer-descent: fuss-abstand(look, foot-spalten),
  header-ascent: 3mm,
  header: folgekopf(d, muted),
  background: context {
    // Briefpapier hinter allem; PNG oder JPEG auf die ganze Seite
    let bild = briefbogen(d, look)
    if bild != none {
      place(top + left, image(bild, width: 100%, height: 100%, fit: "cover"))
    }
    if look.foldMarks {
      // Falz- und Lochmarken (Form B)
      place(top + left, dx: 4mm, dy: 105mm, line(length: 4mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 148.5mm, line(length: 6mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 210mm, line(length: 4mm, stroke: 0.4pt + rule))
    }
  },
  footer: fuss-ganz(d, look, muted, foot-spalten),
)

// Der Fuß hängt oben im unteren Rand und wächst nach unten: Mit festem Rand liefe er über das Blatt, wenn die Zeile mit den
// Pflichtangaben oder eigene Spalten umbrechen. Darum wächst der Rand mit.
#let hoehe(inhalt) = measure(block(width: satzbreite, inhalt)).height
#show: doc => context {
  let pflicht = if legal-foot == none { 0mm } else { hoehe(legal-foot) }
  // 5 mm für die Seitenzahl, der Abstand wie footer-descent, 3 mm bis zur Blattkante
  let rand = rand-unten(look, (34mm + pflicht).to-absolute(), hoehe(foot-spalten) + 5mm + fuss-abstand(look, foot-spalten) + 3mm)
  set page(margin: (top: oben, bottom: rand, left: spiegel.links, right: spiegel.rechts))
  platzhalter-unten(look)
  doc
}

// Logo oben im Briefkopf oder an der Anschrift (look.logoPlace), Seite und größte Maße aus dem Profil
#logo-an-anschrift(d, look, spiegel)
#if d.at("logo", default: none) != none and logo-platz(d, look, spiegel) == none {
  // look.logoPosition kam nach logoLeft in den Vertrag; „mitte“ steht mittig auf dem Blatt, mit eigenen Rändern mittig dazwischen
  let stelle = look.at("logoPosition", default: if look.logoLeft { "links" } else { "rechts" })
  let mitte = if spiegel.eigen { 0mm } else { 105mm - (25mm + satzbreite / 2) }
  place(top + if stelle == "links" { left } else if stelle == "mitte" { center } else { right }, dy: 20mm - oben, dx: if stelle == "mitte" { mitte } else { 0mm }, logo-bild(d.logo, d.author, look.logoHeight * 1mm, look.logoWidth * 1mm))
}

// Anschriftfeld 45 mm von oben, 85 × 45 mm ab 20 mm von links (DIN 5008 Form B); der Text steht wie Betreff und Tabelle
// auf der Fluchtlinie 25 mm, im Fenster bleibt links 5 mm Luft
#place(top + left, dx: spiegel.anschrift, dy: spiegel.anschrift-oben - oben, anschrift-feld(d, look, muted, d.senderLine, d.recipient))

// Informationsblock: ab 125 mm von links, 58 mm von oben wie in den übrigen Layouts (DIN 5008 nennt 50 mm), rechtsbündig
// mit Tabelle und Fuß (bis 190 mm). Passt er nicht bis vor den Betreff, stehen die Bezüge (Auftrag, Lieferschein,
// Leitweg-ID …) zweispaltig vor dem Betreff, ebenso alle Angaben, wenn eigene Ränder rechts keinen Platz lassen
#let info-grid(zeilen) = grid(
  columns: (auto, 1fr),
  column-gutter: 4mm,
  row-gutter: 2.2mm,
  ..zeilen.map(m => (text(fill: muted, m.label), align(right, m.value))).flatten()
)
#let ist-referenz(m) = m.at("group", default: none) == "referenz"
#let info-oben = info-beginn(d, look, spiegel)
#let info-block(zeilen) = bereich("meta", box(width: spiegel.info-breite, { set text(size: 8.5pt); info-grid(zeilen) }))
#let info-passt() = not spiegel.info-unten and measure(info-block(d.meta)).height <= spiegel.betreff - info-oben - 6mm
#context if not spiegel.info-unten {
  let zeilen = if info-passt() { d.meta } else { d.meta.filter(m => not ist-referenz(m)) }
  place(top + left, dx: spiegel.info-links - spiegel.links, dy: info-oben - oben, { info-block(zeilen); info-melden(d, look, spiegel, info-block(zeilen)) })
}

// Betreffzeile bei 98,46 mm von oben oder ab look.contentTop; davor die Bezüge, wenn der Infoblock zu lang wäre
#context v(betreff-beginn(d, look, spiegel) - oben)
#if info-waechst(d, look, spiegel) { context v(calc.max(0pt, (info-oben + 5mm).to-absolute() + info-gemeldet() - betreff-beginn(d, look, spiegel).to-absolute())) }
#context if not info-passt() {
  let rest = if spiegel.info-unten { d.meta } else { d.meta.filter(ist-referenz) }
  if rest.len() > 0 {
    set text(size: 8.5pt)
    let haelfte = calc.ceil(rest.len() / 2)
    bereich("meta", grid(columns: (1fr, 1fr), column-gutter: 10mm, info-grid(rest.slice(0, haelfte)), info-grid(rest.slice(haelfte))))
    v(5mm)
  }
}

#bereich("heading", titel-h1(groesse: 16pt, semibold(d.title)))
#if d.reference != none {
  v(-1mm)
  text(fill: muted, d.reference)
}

#v(5mm)

// Einleitung (Kopftext) über den Positionen
#let intro = d.at("intro", default: none)
#if intro != none {
  bereich("text", zellenbloecke(d.introBlocks, footer-wrap, run-style))
  v(4mm)
}

#let head(body) = bereich("tableHeader", medium(text(size: 8pt, fill: accent, body)))
// Spalten aus der Gestaltung (blatt.typ), auf dem Lieferschein nur Position, Beschreibung und Menge; neben breiten Rändern stehen
// die Nummern klein über der Beschreibung (raender.typ)
#let innen = (x: 1.6mm, y: 2.2mm)
#let bezeichnung(l) = bereich("itemTitle", zellentext(l.description))
#bereich("table", context {
  let plan = tabellen-plan(d, head, n => innen, ohne: if spiegel.schmal { ("itemNumber", "gtin") } else { () })
  show: plan.passend
  let spalten = plan.spalten
  table(
  columns: plan.breiten,
  align: spalten-ausrichtung(spalten),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
  inset: innen,
  table.header(..spalten.map(s => head(s.label))),
  ..d.lines.map(l => {
    // Bezeichnung, darunter die mehrzeilige Beschreibung der Position
    let detail = l.at("detail", default: none)
    // Kennzeichen optionaler und alternativer Positionen im Angebot, Positionsrabatt unter dem Text
    let tag = l.at("kindLabel", default: none)
    let discount = if mit-rabatt-spalte(spalten) { none } else { l.at("discount", default: none) }
    let nummern = nummern-zeilen(d, l, spalten)
    let desc = if (detail, tag, discount, l.at("image", default: none)).all(x => x == none) and nummern.len() == 0 { bezeichnung(l) } else {
      let parts = nummern.map(nummer => text(size: 8pt, fill: muted, zellentext(nummer)))
      if tag != none { parts.push(medium(text(size: 8pt, fill: muted, zellentext(tag)))) }
      parts.push(if detail == none and tag == none { bezeichnung(l) } else { medium(bezeichnung(l)) })
      parts = mit-bild(l, parts, 1.4mm)
      if detail != none { parts.push(text(size: 8.5pt, fill: muted, zellenbloecke(l.detailBlocks, footer-wrap, run-style))) }
      if discount != none { parts.push(text(size: 8.5pt, fill: muted, zellentext(discount))) }
      stack(spacing: 1.4mm, ..parts)
    }
    let zeile = positions-zeile(d, l, spalten, desc, muted)
    zeile.at(0) = mit-marke(l, zeile.at(0))
    zeile = ungeteilt(look, plan, zeile)
    // Überschrift als eigene Zeile über die ganze Breite, Zwischensumme als eigene Zeile unter der Beschreibung mit dem
    // Betrag in der letzten Spalte (#2084), dazwischen die Textzeile (#1210); ohne die Felder bleibt eine Position eine Zeile
    let n = zeile.len()
    let ueberschrift = l.at("heading", default: none)
    let zwischen = l.at("subtotal", default: none)
    let textzeile = l.at("textAfterBlocks", default: none)
    // Mehr Luft darüber und keine Linie darunter: Die Überschrift beginnt ihre Gruppe (#2259)
    (if ueberschrift != none { (table.cell(colspan: n, align: left, stroke: (bottom: none), pad(top: 3mm, medium(zellentext(ueberschrift)))),) } else { () }) + zeile + (
      if textzeile != none { ("", table.cell(colspan: n - 1, align: left, zellenbloecke(textzeile, footer-wrap, run-style))) } else { () }
    ) + (
      if zwischen != none { ("", table.cell(colspan: n - 2, align: left, medium(zwischen.label)), medium(zwischen.value)) } else { () }
    )
  }).flatten()
  )
})

#v(3mm)

#if d.totals != none { bereich("totals", context {
  // Mindestens 80 mm, sonst so breit wie die längste Zeile: Breite Schriften und große Beträge brächen sonst um.
  // Beide Spalten richten sich nach ihrer breitesten Zeile; 3 mm Abstand dazwischen, 1,6 mm Innenabstand je Zellenseite
  let zeilen = (..d.totals.rows, d.totals.gross)
  let breitest(werte) = calc.max(0pt, ..werte.map(wert => measure(text(wert)).width))
  let inhalt = breitest(zeilen.map(zeile => zeile.label)) + breitest(zeilen.map(zeile => zeile.value)) + 4 * 1.6mm + 3mm
  let breite = calc.min(satzbreite.to-absolute(), calc.max(80mm.to-absolute(), inhalt.to-absolute()))
  align(right, block(width: breite, breakable: false, {
  set block(spacing: 0pt)
  if d.totals.rows.len() > 0 {
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 2.2mm,
      inset: (x: 1.6mm),
      ..d.totals.rows.map(r => (text(fill: muted, r.label), r.value)).flatten()
    )
    v(2.2mm)
  }
  line(length: 100%, stroke: 0.6pt + accent)
  v(2.2mm)
  grid(
    columns: (1fr, auto),
    align: (left, right),
    inset: (x: 1.6mm),
    semibold(d.totals.gross.label),
    semibold(d.totals.gross.value),
  )
  // Bruttopreise: Netto und Umsatzsteuer je Satz, die im Gesamtbetrag enthalten sind
  let included = d.totals.at("included", default: none)
  if included != none and included.rows.len() > 0 {
    v(2.2mm)
    set text(size: 8.5pt)
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 1.8mm,
      inset: (x: 1.6mm),
      grid.cell(colspan: 2, text(fill: muted, included.label + ":")),
      ..included.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten()
    )
  }
  // Fremdwährung: Umsatzsteuer in Euro mit dem Kurs
  let euro-tax = d.totals.at("euroTax", default: none)
  if euro-tax != none and euro-tax.rows.len() > 0 {
    v(2.2mm)
    set text(size: 8.5pt)
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 1.8mm,
      inset: (x: 1.6mm),
      grid.cell(colspan: 2, text(fill: muted, euro-tax.label + ":")),
      ..euro-tax.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten()
    )
  }
}))
}) }

#v(8mm)

#show: inhalt => bereich("text", inhalt)
#laufend-block(d.at("recurring", default: none), semibold, muted)

// Zahlungsplan im Angebot und auf Wunsch in der Auftragsbestätigung
#let plan = d.at("plan", default: none)
#if plan != none {
  block(breakable: false, {
    semibold(plan.title)
    v(1mm)
    plan-tabelle(plan, head, zellentext, table, stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) })
  })
  v(4mm)
}

#if d.taxNote != none {
  block(breakable: false, semibold(d.taxNote))
  v(2mm)
}
// GiroCode und Zahlungslink: scannen statt abtippen
#zahlung-mit-codes(d, d.payment, muted)
#let signature = d.at("signature", default: none)
#if signature != none {
  // Empfangsbestätigung auf dem Lieferschein
  block(breakable: false, {
    signature.text
    v(14mm)
    block(width: 80mm, {
      line(length: 100%, stroke: 0.5pt + muted)
      v(1.5mm)
      text(size: 8pt, fill: muted, signature.label)
    })
  })
}
#if d.note != none {
  v(2mm)
  zellenbloecke(d.noteBlocks, footer-wrap, run-style)
}
