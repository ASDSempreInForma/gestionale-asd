import { useState, useEffect, useMemo } from 'react'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { supabase } from '../../supabase.js'
import CampoDocumento from '../../CampoDocumento.jsx'
import { apriDocumentoStorage } from '../../scansioneDocumento.js'

/* =====================================================================
   DOCUMENTI PER LA COMMERCIALISTA (10/12/2026, richiesta di Solomon)
   A gennaio vanno mandati alla commercialista, in PDF, tutti i fogli dei
   compensi firmati e la dichiarazione di fine anno di ogni istruttore e
   collaboratore: con questi lei fa le Certificazioni Uniche.
   - La segreteria carica qui le copie firmate (foto → ritaglio → PDF, anche
     più pagine in un solo PDF): tabella compensi_documenti, file in
     documenti-soci/_compensi/<anno>/<istruttore_id>/ (copiati anche dal
     backup notturno su OneDrive).
   - "Fogli precedenti": i fogli su carta dei mesi pagati prima del
     gestionale (quelli che in Compensi sono nel "saldo iniziale").
   - Il pulsante "Scarica pacchetto" fa uno zip con una cartella per persona
     + riepilogo Excel (CF, rapporto, totale dell'anno).
   ===================================================================== */

const BUCKET = 'documenti-soci'
const C = '#4A5560'
const BD = '#E5E7EB'
const SUB = '#6B7280'
const VERDE = '#15803D'
const ROSSO = '#B91C1C'

const TIPI = {
  foglio_pagamento: 'Foglio compensi firmato',
  foglio_precedente: 'Foglio precedente al gestionale',
  dichiarazione_annuale: 'Dichiarazione di fine anno',
  altro: 'Altro documento',
}

const euro = (n) => `€ ${Number(n || 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const dataIt = (iso) => iso ? new Date(iso + (iso.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('it-IT') : ''
const nomeVisto = (t) => `${t.cognome} ${t.nome}`.trim()
const pulito = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const rapporto = (t) => t.tipo_contratto === 'partita_iva' ? 'Partita IVA' : 'Collaborazione sportiva'
// Partita IVA (regola di Solomon, 10/12/2026): alla commercialista vanno tutte le FATTURE
// ricevute, non i fogli compensi né la dichiarazione di fine anno. Nel DB si usano gli stessi
// tipi (foglio_pagamento / foglio_precedente): cambia solo come vengono chiamati e nominati.
const isPiva = (t) => t.tipo_contratto === 'partita_iva'
const annoPredefinito = () => { const d = new Date(); return d.getMonth() <= 2 ? d.getFullYear() - 1 : d.getFullYear() }

// Una o più pagine (foto già "scansionate" o PDF) → un solo PDF
async function unisciInPdf(pagine) {
  const pdf = await PDFDocument.create()
  for (const p of pagine) {
    const f = p.scansionato
    const bytes = new Uint8Array(await f.arrayBuffer())
    if (f.type === 'application/pdf') {
      const src = await PDFDocument.load(bytes, { ignoreEncryption: true })
      const copiate = await pdf.copyPages(src, src.getPageIndices())
      copiate.forEach(pg => pdf.addPage(pg))
    } else {
      const img = f.type === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
      // pagina A4 con l'immagine adattata
      const A4 = [595.28, 841.89]
      const orizz = img.width > img.height
      const [W, H] = orizz ? [A4[1], A4[0]] : A4
      const m = 18
      const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height)
      const pg = pdf.addPage([W, H])
      pg.drawImage(img, { x: (W - img.width * s) / 2, y: (H - img.height * s) / 2, width: img.width * s, height: img.height * s })
    }
  }
  return { bytes: await pdf.save(), pagine: pdf.getPageCount() }
}

export default function DocumentiCommercialista() {
  const [anno, setAnno] = useState(annoPredefinito())
  const [istruttori, setIstruttori] = useState([])
  const [pagamenti, setPagamenti] = useState([])
  const [saldi, setSaldi] = useState([])
  const [documenti, setDocumenti] = useState([])
  const [caricando, setCaricando] = useState(true)
  const [errore, setErrore] = useState(null)
  const [aperto, setAperto] = useState(null)        // istruttore_id espanso
  const [carica, setCarica] = useState(null)        // { istruttore, tipo, pagamento? }
  const [zip, setZip] = useState(null)              // messaggio avanzamento pacchetto

  async function ricarica() {
    setCaricando(true); setErrore(null)
    const [i, p, s, d] = await Promise.all([
      supabase.from('istruttori').select('id, nome, cognome, nome_legale, cf, tipo, tipo_contratto, partita_iva, attivo').order('cognome'),
      supabase.from('compensi_pagamenti').select('id, istruttore_id, periodo_label, data_inizio, data_fine, importo_totale, data_pagamento').eq('anno', anno).eq('pagato', true).order('data_fine'),
      supabase.from('compensi_saldo_iniziale').select('istruttore_id, importo, note').eq('anno', anno),
      supabase.from('compensi_documenti').select('*').eq('anno', anno).order('created_at'),
    ])
    const err = i.error || p.error || s.error || d.error
    if (err) setErrore(err.message)
    setIstruttori(i.data || []); setPagamenti(p.data || []); setSaldi(s.data || []); setDocumenti(d.data || [])
    setCaricando(false)
  }
  useEffect(() => { ricarica() }, [anno])

  // Una riga per persona che ha avuto compensi nell'anno (o documenti caricati)
  const righe = useMemo(() => {
    return istruttori.map(t => {
      const pag = pagamenti.filter(p => p.istruttore_id === t.id)
      const saldo = Number(saldi.find(s => s.istruttore_id === t.id)?.importo || 0)
      const docs = documenti.filter(d => d.istruttore_id === t.id)
      const totale = pag.reduce((a, p) => a + Number(p.importo_totale || 0), 0) + saldo
      const pagConFoglio = pag.filter(p => docs.some(d => d.tipo === 'foglio_pagamento' && d.pagamento_id === p.id))
      const precedenti = docs.filter(d => d.tipo === 'foglio_precedente')
      const dichiarazione = docs.some(d => d.tipo === 'dichiarazione_annuale')
      const mancano = []
      const piva = isPiva(t)
      if (pag.length > pagConFoglio.length) mancano.push(`${pag.length - pagConFoglio.length} ${piva ? 'fatture' : 'fogli firmati'}`)
      if (saldo > 0 && precedenti.length === 0) mancano.push(piva ? 'fatture prima del gestionale' : 'fogli prima del gestionale')
      if (!dichiarazione && !piva) mancano.push('dichiarazione di fine anno')
      if (!t.cf) mancano.push('codice fiscale')
      return { t, pag, saldo, docs, totale, pagConFoglio, precedenti, dichiarazione, mancano }
    }).filter(r => r.totale > 0 || r.docs.length > 0)
  }, [istruttori, pagamenti, saldi, documenti])

  const completi = righe.filter(r => r.mancano.length === 0).length

  async function elimina(d) {
    if (!window.confirm(`Eliminare "${d.descrizione || TIPI[d.tipo]}"?`)) return
    const { error } = await supabase.from('compensi_documenti').delete().eq('id', d.id)
    if (error) { alert('Errore: ' + error.message); return }
    await supabase.storage.from(BUCKET).remove([d.percorso])
    ricarica()
  }

  async function scaricaPacchetto() {
    const conMancanze = righe.filter(r => r.mancano.length)
    if (conMancanze.length && !window.confirm(
      `Per ${conMancanze.length} ${conMancanze.length === 1 ? 'persona mancano' : 'persone mancano'} ancora dei documenti:\n\n` +
      conMancanze.map(r => `• ${nomeVisto(r.t)}: ${r.mancano.join(', ')}`).join('\n') +
      `\n\nScaricare comunque il pacchetto con quello che c'è?`)) return
    try {
      const z = new JSZip()
      const radice = z.folder(`Compensi_${anno}_ASD_Sempre_In_Forma`)
      let n = 0
      const totFile = righe.reduce((a, r) => a + r.docs.length, 0)
      for (const r of righe) {
        const cartella = radice.folder(pulito(`${r.t.cognome}_${r.t.nome_legale || r.t.nome}`))
        const usati = new Set()
        for (const d of r.docs) {
          setZip(`Preparo i file… ${++n}/${totFile}`)
          const { data, error } = await supabase.storage.from(BUCKET).download(d.percorso)
          if (error) throw new Error(`${nomeVisto(r.t)}: ${error.message}`)
          let nome
          const pref = isPiva(r.t) ? 'fattura' : 'compensi'
          if (d.tipo === 'foglio_pagamento') {
            const p = r.pag.find(x => x.id === d.pagamento_id)
            nome = `${pref}_${p?.data_fine?.slice(0, 7) || 'pagamento'}_${pulito(p?.periodo_label || d.descrizione || '')}`
          } else if (d.tipo === 'foglio_precedente') nome = `${pref}_prima_del_gestionale_${pulito(d.descrizione || '')}`
          else if (d.tipo === 'dichiarazione_annuale') nome = `dichiarazione_fine_anno_${anno}`
          else nome = `altro_${pulito(d.descrizione || '')}`
          nome = nome.replace(/_+$/, '')
          let finale = `${nome}.pdf`, k = 2
          while (usati.has(finale)) finale = `${nome}_${k++}.pdf`
          usati.add(finale)
          cartella.file(finale, data)
        }
      }
      // Riepilogo Excel
      const fogli = righe.map(r => ({
        'Cognome': r.t.cognome,
        'Nome': r.t.nome_legale || r.t.nome,
        'Codice fiscale': r.t.cf || '',
        'Rapporto': rapporto(r.t),
        'Partita IVA': r.t.partita_iva || '',
        [`Totale compensi ${anno} (€)`]: Math.round(r.totale * 100) / 100,
        'di cui pagati prima del gestionale (€)': Math.round(r.saldo * 100) / 100,
        'Pagamenti registrati': r.pag.length,
        'Fogli firmati / fatture presenti': r.pagConFoglio.length + r.precedenti.length,
        'Dichiarazione fine anno': isPiva(r.t) ? 'non serve (P.IVA)' : (r.dichiarazione ? 'sì' : 'NO'),
        'Mancano': r.mancano.join(', '),
      }))
      const ws = XLSX.utils.json_to_sheet(fogli)
      ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 18 }, { wch: 22 }, { wch: 14 }, { wch: 20 }, { wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 40 }]
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, `Compensi ${anno}`)
      radice.file(`Riepilogo_compensi_${anno}.xlsx`, XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))

      setZip('Creo lo zip…')
      const blob = await z.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `Compensi_${anno}_ASD_Sempre_In_Forma.zip`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (e) {
      alert('Errore nella preparazione del pacchetto: ' + (e?.message || e))
    } finally {
      setZip(null)
    }
  }

  return (
    <div style={{ padding: '20px 22px', maxWidth: 1050, fontFamily: 'inherit' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 700, color: '#111827' }}>📦 Documenti per la commercialista</div>
          <div style={{ fontSize: 12.5, color: SUB, marginTop: 2 }}>Fogli dei compensi firmati e dichiarazioni di fine anno, per le Certificazioni Uniche</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <select value={anno} onChange={e => setAnno(Number(e.target.value))}
            style={{ padding: '7px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13 }}>
            {[0, 1, 2].map(k => { const a = new Date().getFullYear() - k; return <option key={a} value={a}>Anno {a}</option> })}
          </select>
          <button onClick={scaricaPacchetto} disabled={!!zip || caricando || !righe.length}
            style={{ background: C, color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: zip ? 'wait' : 'pointer', opacity: righe.length ? 1 : 0.5 }}>
            {zip || '⬇️ Scarica pacchetto (zip)'}
          </button>
        </div>
      </div>

      {errore && <div style={{ background: '#FEF2F2', color: ROSSO, borderRadius: 8, padding: 10, fontSize: 13, margin: '10px 0' }}>Errore: {errore}</div>}

      {!caricando && righe.length > 0 && (
        <div style={{ background: completi === righe.length ? '#F0FDF4' : '#FFFBEB', border: `1px solid ${completi === righe.length ? '#BBF7D0' : '#FDE68A'}`,
          borderRadius: 10, padding: '10px 14px', fontSize: 13, margin: '12px 0' }}>
          {completi === righe.length
            ? <>✅ Tutto pronto: {righe.length} persone con documentazione completa per il {anno}.</>
            : <><strong>{completi} su {righe.length}</strong> persone hanno tutti i documenti. Clicca su una riga per caricare quelli che mancano.</>}
        </div>
      )}

      {caricando ? <div style={{ color: SUB, fontSize: 13, padding: 20 }}>Carico…</div> : righe.length === 0 ? (
        <div style={{ color: SUB, fontSize: 13, padding: 20 }}>Nessun compenso registrato per il {anno}.</div>
      ) : (
        <div style={{ background: 'white', border: `1px solid ${BD}`, borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 1fr 0.9fr 1fr 0.9fr', gap: 8, padding: '9px 14px', background: '#F9FAFB',
            fontSize: 11, fontWeight: 700, color: SUB, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            <div>Persona</div><div>Codice fiscale</div><div>Rapporto</div><div style={{ textAlign: 'right' }}>Totale {anno}</div><div>Fogli firmati / fatture</div><div>Dichiarazione</div>
          </div>
          {righe.map(r => {
            const fogliAttesi = r.pag.length + (r.saldo > 0 ? 1 : 0)
            const fogliOk = r.pagConFoglio.length + (r.saldo > 0 && r.precedenti.length ? 1 : 0)
            const isOpen = aperto === r.t.id
            return (
              <div key={r.t.id} style={{ borderTop: `1px solid ${BD}` }}>
                <div onClick={() => setAperto(isOpen ? null : r.t.id)}
                  style={{ display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 1fr 0.9fr 1fr 0.9fr', gap: 8, padding: '10px 14px', fontSize: 13, cursor: 'pointer',
                    alignItems: 'center', background: isOpen ? '#F8FAFC' : 'white' }}>
                  <div style={{ fontWeight: 600 }}>{isOpen ? '▾' : '▸'} {nomeVisto(r.t)}
                    {r.mancano.length === 0 && <span style={{ marginLeft: 6, color: VERDE }}>✓</span>}</div>
                  <div style={{ fontFamily: 'monospace', fontSize: 12, color: r.t.cf ? '#111827' : ROSSO }}>{r.t.cf || 'manca'}</div>
                  <div style={{ fontSize: 12, color: SUB }}>{rapporto(r.t)}</div>
                  <div style={{ textAlign: 'right', fontWeight: 600 }}>{euro(r.totale)}</div>
                  <div style={{ color: fogliOk >= fogliAttesi ? VERDE : ROSSO, fontWeight: 600 }}>{fogliOk}/{fogliAttesi}</div>
                  {isPiva(r.t)
                    ? <div style={{ color: SUB, fontSize: 12 }}>non serve (P.IVA)</div>
                    : <div style={{ color: r.dichiarazione ? VERDE : ROSSO, fontWeight: 600 }}>{r.dichiarazione ? '✓ caricata' : '✗ manca'}</div>}
                </div>
                {isOpen && <Dettaglio r={r} anno={anno} onCarica={setCarica} onElimina={elimina} />}
              </div>
            )
          })}
        </div>
      )}

      <div style={{ fontSize: 11.5, color: SUB, marginTop: 10, lineHeight: 1.5 }}>
        Il totale dell'anno è la somma dei pagamenti segnati come pagati in 💶 Compensi più il "saldo iniziale" (compensi pagati prima del gestionale).
        Nello zip c'è una cartella per persona con i PDF e il file <em>Riepilogo_compensi_{anno}.xlsx</em> con codice fiscale, rapporto e totale.
      </div>

      {carica && <ModaleCarica {...carica} anno={anno} onChiudi={() => setCarica(null)} onSalvato={() => { setCarica(null); ricarica() }} />}
    </div>
  )
}

function RigaDoc({ titolo, sotto, docs, onCarica, onElimina, obbligatorio = true, etichettaCarica = '📎 Carica firmato' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '7px 0', borderBottom: `1px dashed ${BD}` }}>
      <div style={{ width: 18, fontSize: 14, color: docs.length ? VERDE : (obbligatorio ? ROSSO : SUB) }}>{docs.length ? '✓' : (obbligatorio ? '✗' : '•')}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 500 }}>{titolo}</div>
        {sotto && <div style={{ fontSize: 11.5, color: SUB }}>{sotto}</div>}
        {docs.map(d => (
          <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12 }}>
            <button onClick={() => apriDocumentoStorage(supabase, BUCKET, d.percorso)}
              style={{ background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '3px 8px', cursor: 'pointer', fontSize: 11.5 }}>👁️ Apri PDF</button>
            <span style={{ color: SUB }}>{d.descrizione ? `${d.descrizione} · ` : ''}{d.pagine ? `${d.pagine} pag. · ` : ''}caricato il {new Date(d.created_at).toLocaleDateString('it-IT')}</span>
            <button onClick={() => onElimina(d)} title="Elimina" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>🗑️</button>
          </div>
        ))}
      </div>
      <button onClick={onCarica}
        style={{ background: 'white', color: C, border: `1px solid ${C}`, borderRadius: 7, padding: '5px 10px', fontSize: 12, cursor: 'pointer', fontWeight: 600, whiteSpace: 'nowrap' }}>
        {docs.length ? '+ Aggiungi' : etichettaCarica}
      </button>
    </div>
  )
}

function Dettaglio({ r, anno, onCarica, onElimina }) {
  const t = r.t
  const piva = isPiva(t)
  return (
    <div style={{ padding: '4px 14px 14px 36px', background: '#F8FAFC' }}>
      {r.pag.length > 0 && <div style={{ fontSize: 11, fontWeight: 700, color: SUB, textTransform: 'uppercase', margin: '8px 0 2px' }}>Pagamenti registrati nel gestionale</div>}
      {r.pag.map(p => (
        <RigaDoc key={p.id}
          titolo={`${p.periodo_label || `${dataIt(p.data_inizio)} – ${dataIt(p.data_fine)}`} · ${euro(p.importo_totale)}`}
          sotto={p.data_pagamento ? `pagato il ${dataIt(p.data_pagamento)}` : null}
          docs={r.docs.filter(d => d.tipo === 'foglio_pagamento' && d.pagamento_id === p.id)}
          etichettaCarica={piva ? '📎 Carica fattura' : '📎 Carica firmato'}
          onCarica={() => onCarica({ istruttore: t, tipo: 'foglio_pagamento', pagamento: p })} onElimina={onElimina} />
      ))}

      {r.saldo > 0 && <>
        <div style={{ fontSize: 11, fontWeight: 700, color: SUB, textTransform: 'uppercase', margin: '12px 0 2px' }}>Prima del gestionale</div>
        <RigaDoc
          titolo={piva ? `Fatture dei compensi pagati prima del gestionale · ${euro(r.saldo)}` : `Fogli dei compensi pagati prima del gestionale · ${euro(r.saldo)}`}
          sotto={piva ? 'Carica il PDF di ogni fattura (o la foto): una alla volta oppure più fatture nello stesso PDF.' : 'Fotografa i fogli firmati su carta: puoi caricarli uno per mese o tutti insieme (più pagine nello stesso PDF).'}
          docs={r.precedenti}
          etichettaCarica={piva ? '📎 Carica fatture' : '📎 Carica fogli'}
          onCarica={() => onCarica({ istruttore: t, tipo: 'foglio_precedente' })} onElimina={onElimina} />
      </>}

      {!piva && <>
        <div style={{ fontSize: 11, fontWeight: 700, color: SUB, textTransform: 'uppercase', margin: '12px 0 2px' }}>Fine anno</div>
        <RigaDoc titolo={`Dichiarazione di fine anno ${anno} firmata`}
          sotto="Si genera da 💶 Compensi → Autocertificazione annuale; qui carichi la copia firmata."
          docs={r.docs.filter(d => d.tipo === 'dichiarazione_annuale')}
          onCarica={() => onCarica({ istruttore: t, tipo: 'dichiarazione_annuale' })} onElimina={onElimina} />
      </>}
      <RigaDoc titolo="Altri documenti (facoltativo)" obbligatorio={false} etichettaCarica="📎 Carica"
        docs={r.docs.filter(d => d.tipo === 'altro')}
        onCarica={() => onCarica({ istruttore: t, tipo: 'altro' })} onElimina={onElimina} />
    </div>
  )
}

function ModaleCarica({ istruttore, tipo, pagamento, anno, onChiudi, onSalvato }) {
  const [pagine, setPagine] = useState([null])
  const [chiavi, setChiavi] = useState([0])
  const [descrizione, setDescrizione] = useState(pagamento?.periodo_label || '')
  const [salvando, setSalvando] = useState(false)
  const pronte = pagine.filter(Boolean)

  async function salva() {
    if (!pronte.length) { alert('Aggiungi almeno una foto o un PDF.'); return }
    if (tipo === 'foglio_precedente' && !descrizione.trim()) { alert('Scrivi a quali mesi si riferiscono i fogli (es. "Gennaio–Agosto 2026").'); return }
    setSalvando(true)
    try {
      const { bytes, pagine: nPag } = await unisciInPdf(pronte)
      const percorso = `_compensi/${anno}/${istruttore.id}/${tipo}_${Date.now()}.pdf`
      const { error: errUp } = await supabase.storage.from(BUCKET).upload(percorso, new Blob([bytes], { type: 'application/pdf' }), { contentType: 'application/pdf' })
      if (errUp) throw errUp
      const { data: { user } } = await supabase.auth.getUser()
      const { error } = await supabase.from('compensi_documenti').insert({
        istruttore_id: istruttore.id, anno, tipo, pagamento_id: pagamento?.id || null,
        descrizione: descrizione.trim() || null, percorso, pagine: nPag, caricato_da: user?.email || null,
      })
      if (error) { await supabase.storage.from(BUCKET).remove([percorso]); throw error }
      onSalvato()
    } catch (e) {
      alert('Errore nel salvataggio: ' + (e?.message || e))
      setSalvando(false)
    }
  }

  return (
    <div onClick={onChiudi} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 14, padding: 18, width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>{isPiva(istruttore) && tipo === 'foglio_pagamento' ? 'Fattura' : isPiva(istruttore) && tipo === 'foglio_precedente' ? 'Fatture prima del gestionale' : TIPI[tipo]}</div>
        <div style={{ fontSize: 12.5, color: SUB, margin: '2px 0 12px' }}>
          {nomeVisto(istruttore)}{pagamento ? ` · ${pagamento.periodo_label || ''} · ${euro(pagamento.importo_totale)}` : ` · anno ${anno}`}
        </div>

        {pagine.map((p, i) => (
          <div key={chiavi[i]}>
            {pagine.length > 1 && <div style={{ fontSize: 11.5, color: SUB, marginBottom: 4 }}>Pagina {i + 1}</div>}
            <CampoDocumento colore={C} etichettaPulsante={i === 0 ? (isPiva(istruttore) && tipo !== 'altro' ? '📄 Scegli il PDF della fattura (o fotografala)' : '📷 Fotografa o scegli il foglio firmato') : `📷 Pagina ${i + 1}`}
              onChange={(r) => setPagine(prev => prev.map((x, k) => k === i ? r : x))} />
          </div>
        ))}
        {pagine[pagine.length - 1] && (
          <button onClick={() => { setPagine(p => [...p, null]); setChiavi(c => [...c, Date.now()]) }}
            style={{ background: 'white', color: C, border: `1px dashed ${C}`, borderRadius: 8, padding: '7px 10px', fontSize: 12.5, cursor: 'pointer', width: '100%', marginBottom: 10 }}>
            + Aggiungi un'altra pagina allo stesso PDF
          </button>
        )}

        <input value={descrizione} onChange={e => setDescrizione(e.target.value)}
          placeholder={tipo === 'foglio_precedente' ? 'Mesi (es. Gennaio–Agosto 2026) — obbligatorio' : 'Descrizione (facoltativa)'}
          style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' }} />

        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button onClick={salva} disabled={salvando || !pronte.length}
            style={{ flex: 1, background: C, color: 'white', border: 'none', borderRadius: 8, padding: '9px', fontSize: 13.5, fontWeight: 600, cursor: 'pointer', opacity: pronte.length ? 1 : 0.5 }}>
            {salvando ? 'Salvo…' : `Salva PDF${pronte.length > 1 ? ` (${pronte.length} pagine)` : ''}`}
          </button>
          <button onClick={onChiudi} style={{ background: 'white', color: SUB, border: `1px solid ${BD}`, borderRadius: 8, padding: '9px 14px', fontSize: 13.5, cursor: 'pointer' }}>Annulla</button>
        </div>
      </div>
    </div>
  )
}
