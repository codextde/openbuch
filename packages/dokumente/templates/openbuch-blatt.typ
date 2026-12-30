// Schlichtes Blatt A4: Betrieb, Angaben als Tabelle, Abschnitte mit Absätzen und auf Wunsch Felder für die Unterschrift.
// Alle Texte kommen fertig formatiert als JSON über sys.inputs.data.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 10.5pt, fill: ink, lang: "de", region: "de", number-type: "lining")
#set page(
  paper: "a4",
  margin: (top: 25mm, bottom: 20mm, left: 25mm, right: 20mm),
  footer: context text(size: 0.8em, fill: muted, [#d.docTitle, #d.created #h(1fr) #counter(page).display("1 / 1", both: true)]),
)

#for line in d.company { block(above: 0.6em, below: 0.6em, line) }
#v(10mm)
#titel-h1[#semibold(text(size: 1.75em, d.title))]
#if d.intro != "" [#v(2mm) #d.intro]
#v(4mm)
#if d.rows.len() > 0 {
  table(
    columns: (48mm, 1fr),
    stroke: (x: none, top: none, bottom: 0.4pt + rule),
    inset: (x: 0pt, y: 2.4mm),
    ..d.rows.map(r => (text(fill: muted, r.label), r.value)).flatten(),
  )
}
#for s in d.sections {
  v(6mm)
  block(breakable: false, sticky: true)[#semibold(text(size: 1.1em, s.title))]
  for p in s.items {
    block(above: 3mm, below: 0mm, breakable: false)[
      #if p.head != "" [#semibold(p.head) \ ]
      #p.text
      #if p.note != "" [ \ #text(fill: muted, p.note)]
    ]
  }
  // Felder zum Ausfüllen: vorhandene Werte stehen da, sonst eine Linie oder Kästchen zum Ankreuzen
  if s.fields.len() > 0 {
    v(2mm)
    table(
      columns: (62mm, 1fr),
      stroke: (x: none, top: none, bottom: 0.4pt + rule),
      inset: (x: 0pt, y: 2.4mm),
      ..s.fields.map(f => (
        text(fill: muted, f.label),
        if f.options.len() > 0 {
          for o in f.options [#box[#box(width: 3mm, height: 3mm, baseline: 0.4mm, stroke: 0.7pt + ink)#h(1.5mm)#o] #h(4mm)]
        } else { f.value },
      )).flatten(),
    )
  }
}
#if d.signature.len() > 0 {
  v(22mm)
  grid(
    columns: (1fr,) * d.signature.len(),
    gutter: 8mm,
    ..d.signature.map(s => block(width: 100%, stroke: (top: 0.6pt + ink), inset: (top: 2mm), text(size: 0.85em, fill: muted, s))),
  )
}
