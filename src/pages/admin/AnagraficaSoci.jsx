import { useState, useEffect, useRef } from 'react'
import SceltaCorso from './SceltaCorso.jsx'
import { supabase } from '../../supabase.js'
import { generaPdfDomandaAdesione, comprimiTesseraPdf, estraiPaginaTesseraPerAI } from '../../pdfModuli.js'
import ComboComune from '../../ComboComune.jsx'
import CampoDocumento from '../../CampoDocumento.jsx'
import { statoTessera, scaricaTesseraPdf, scadenzaPerNuovoNumero, enteIniziale, ENTI_TESSERA } from '../../tesseraAssociativa.js'
import RitaglioDocumento from '../../RitaglioDocumento.jsx'
import { quotaGruppoAlla, CAMPI_CORSO_MOTORE } from '../../quotaAttesa.js'
import { dataIntegrazionePerIntero } from '../../motorePrezzi.js'

// Chiave pubblica (anon) per chiamare l'edge function genera-testo-ai,
// la stessa già usata in AcquisisciModulo.jsx — pubblica per natura.
const SUPABASE_ANON_KEY_AI =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0";
import { percorsoOriginale, caricaSuStorage, eImmagine, senzaScansione, apriDocumentoStorage } from '../../scansioneDocumento.js'

const G = "#2D6A4F", GL = "#D8F3DC"
const BD = "#E8E4DC", TX = "#1A1A1A", SUB = "#6B7280"
const R = "#991B1B", RL = "#FEE2E2"
const BUCKET = 'documenti-soci'

const SUPABASE_URL = 'https://ebsuqdxflygxhuptnnun.supabase.co'
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0'

async function chiamaEmailFn(payload) {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/email-microsoft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
      body: JSON.stringify(payload),
    })
    return await res.json()
  } catch (e) {
    return { ok: false, error: 'Problema di connessione con il server email.' }
  }
}

// Normalizza gli spazi (tolgo spazi doppi/iniziali/finali) prima di dividere
// una ricerca in singole parole, es. "Re  Anna" -> "Re Anna".
function termineSenzaSpaziMultipli(q) {
  return q.trim().replace(/\s+/g, ' ')
}

function fmtData(d) {
  if (!d) return '—'
  const [y, m, day] = d.split('-')
  return `${day}/${m}/${y}`
}

async function apriDocumento(path) {
  // riconosce anche i file caricati senza estensione (07/10/2026)
  await apriDocumentoStorage(supabase, BUCKET, path)
}

// Apre la foto originale (copia di sicurezza) di un documento "scansionato".
// Il percorso si ricava da quello del documento: vedi percorsoOriginale in
// scansioneDocumento.js. I documenti caricati prima del 23/09/2026, i PDF e le
// foto caricate con "Non ritagliare" non hanno una copia originale.
async function apriOriginale(path) {
  if (!path) return
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(percorsoOriginale(path), 120)
  if (error) {
    alert('Per questo documento non c\'è una foto originale separata: è stato caricato prima dell\'attivazione della scansione, oppure era già un PDF o una foto non ritagliata. Il documento che apri normalmente è già il file originale.')
    return
  }
  window.open(data.signedUrl, '_blank')
}

function BadgePagamento({ stato }) {
  const map = {
    confermato: { label: '✅ Confermato', bg: GL, col: G },
    dichiarato: { label: '⏳ In verifica', bg: '#FEF3C7', col: '#B45309' },
    in_attesa: { label: '🔴 In attesa', bg: RL, col: R },
    rifiutato: { label: '❌ Rifiutato', bg: RL, col: R },
    annullata: { label: 'Annullata', bg: '#F1F5F9', col: SUB },
  }
  const s = map[stato] || map.in_attesa
  return <span style={{ background: s.bg, color: s.col, borderRadius: 20, padding: '2px 9px', fontSize: 11.5, fontWeight: 600 }}>{s.label}</span>
}
// Lo stato "valido" salvato nel database non si aggiorna da solo col
// passare dei giorni: va sempre confrontato con la data di scadenza reale,
// altrimenti un certificato scaduto risulta "valido" all'infinito (bug
// segnalato da Solomon il 02/09/2026, caso Codenotti Vittoria).
function certificatoStatoEffettivo(stato, scadenza) {
  if (stato !== 'valido' || !scadenza) return stato
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0)
  return new Date(scadenza) < oggi ? 'scaduto' : stato
}
function BadgeCertificato({ stato, scadenza }) {
  const statoEffettivo = certificatoStatoEffettivo(stato, scadenza)
  const map = {
    valido: { label: '✅ Valido', bg: GL, col: G },
    dichiarato: { label: '⏳ In verifica', bg: '#FEF3C7', col: '#B45309' },
    mancante: { label: '🔴 Mancante', bg: RL, col: R },
    scaduto: { label: '⚠️ Scaduto', bg: RL, col: R },
    rifiutato: { label: '❌ Rifiutato', bg: RL, col: R },
  }
  const s = map[statoEffettivo] || map.mancante
  return <span style={{ background: s.bg, color: s.col, borderRadius: 20, padding: '2px 9px', fontSize: 11.5, fontWeight: 600 }}>{s.label}</span>
}

// "Lunedì/Venerdì 20:10-21:00" -> [{giorno:"Lunedì"},{giorno:"Venerdì"}]
function estraiGiorniSingoli(giorniOrari) {
  if (!giorniOrari) return []
  const match = giorniOrari.match(/^(.+?)\s(\d{1,2}[:.]\d{2}-\d{1,2}[:.]\d{2})$/)
  if (!match) return [{ giorno: giorniOrari }]
  return match[1].split('/').map(g => ({ giorno: g.trim() }))
}

// Come sopra ma con l'orario, per mostrare SOLO il giorno che il socio ha
// scelto (frequenza "1x") invece dell'intera coppia — es. "Martedì 17:10-18:00"
// invece di "Martedì/Venerdì 17:10-18:00", quando ha scelto solo il martedì.
// Bug scoperto il 30/08/2026 (caso reale: Bardelloni Donatella, spostata da
// un'iscrizione a un'altra ma la scheda mostrava comunque l'intera coppia,
// facendo pensare a un errore quando in realtà il dato era corretto).
function estraiGiorniSingoliConOrario(giorniOrari) {
  if (!giorniOrari) return []
  const match = giorniOrari.match(/^(.+?)\s(\d{1,2}[:.]\d{2}-\d{1,2}[:.]\d{2})$/)
  if (!match) return [{ giorno: giorniOrari, orario: '' }]
  const [, giorniParte, orario] = match
  return giorniParte.split('/').map(g => ({ giorno: g.trim(), orario }))
}

function giorniOrariVisualizzati(corso, frequenza, giornoScelto) {
  if (frequenza === '1x' && giornoScelto) {
    const trovato = estraiGiorniSingoliConOrario(corso?.giorni_orari).find(p => p.giorno === giornoScelto)
    if (trovato) return `${trovato.giorno} ${trovato.orario}`
  }
  return corso?.giorni_orari
}

function ModaleNuovaIscrizione({ socio, corsiEsclusi, onClose, onSalvato }) {
  const [corsi, setCorsi] = useState(null)
  const [corsoId, setCorsoId] = useState('')
  const [frequenza, setFrequenza] = useState('2x')
  const [giornoScelto, setGiornoScelto] = useState('')
  const [tipoPagamento, setTipoPagamento] = useState('annuale')
  const [statoPagamento, setStatoPagamento] = useState('confermato')
  const [importo, setImporto] = useState('')
  const [statoCertificato, setStatoCertificato] = useState('mancante')
  const [scadenzaCertificato, setScadenzaCertificato] = useState('')
  const [errore, setErrore] = useState('')
  const [salvando, setSalvando] = useState(false)

  useState(() => {
    supabase.from('stagioni').select('id').eq('attiva', true).maybeSingle().then(({ data: stagione }) => {
      if (!stagione) { setErrore('Nessuna stagione attiva.'); setCorsi([]); return }
      supabase.from('corsi')
        .select('id, codice_corso, disciplina, giorni_orari, ha_variante_frequenza, capienza_max, capienza_giorno1, capienza_giorno2, sedi(nome)')
        .eq('stagione_id', stagione.id)
        .order('codice_corso')
        .then(({ data }) => setCorsi((data || []).filter(c => !corsiEsclusi.includes(c.id))))
    })
  }, [])

  const corso = corsi?.find(c => c.id === corsoId)
  const giorniSingoli = corso ? estraiGiorniSingoli(corso.giorni_orari) : []
  const bisettimanale = giorniSingoli.length === 2 && corso?.ha_variante_frequenza !== false

  const salva = async () => {
    if (!corsoId) { setErrore('Seleziona un corso.'); return }
    setErrore('')
    setSalvando(true)
    const { data: stagione } = await supabase.from('stagioni').select('id').eq('attiva', true).maybeSingle()
    const { error } = await supabase.from('iscrizioni').insert({
      socio_cf: socio.cf,
      corso_id: corsoId,
      stagione_id: stagione?.id,
      frequenza: bisettimanale ? frequenza : '2x', // corretto il 09/09/2026: per i corsi che non offrono la scelta 1x/2x (bisettimanale=false) — sia quelli a giorno singolo sia quelli come Ginnastica Dolce che impongono entrambi i giorni — va sempre '2x', mai '1x'. '1x' qui creava iscrizioni con giorno_scelto vuoto, escluse per errore dal conteggio presenze per giornata in Gestione Corsi (caso reale: 12 iscrizioni Ginnastica Dolce Bovezzo aggiunte a mano dai moduli cartacei). CambiaCorso più sotto già usava correttamente '2x'.
      giorno_scelto: bisettimanale && frequenza === '1x' ? giornoScelto : null,
      tipo_pagamento: tipoPagamento,
      stato_pagamento: statoPagamento,
      importo_dichiarato: importo === '' ? null : Number(importo),
      stato_certificato: statoCertificato,
      data_scadenza_certificato: statoCertificato === 'valido' ? (scadenzaCertificato || null) : null,
      presa_visione_regolamenti: true,
      note: 'Iscrizione aggiunta manualmente dalla segreteria (Anagrafica Soci)',
    })
    setSalvando(false)
    if (error) { setErrore('Errore: ' + error.message); return }
    onSalvato()
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }} onClick={onClose}>
      <div style={{ background: 'white', borderRadius: 14, padding: 22, width: '100%', maxWidth: 420, maxHeight: '88vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Nuova iscrizione per {socio.nome} {socio.cognome}</h3>

        {!corsi && <p style={{ color: SUB, fontSize: 13 }}>Caricamento corsi...</p>}
        {corsi && (
          <>
            <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Corso</label>
            <SceltaCorso corsi={corsi} value={corsoId} onChange={id => { setCorsoId(id); setGiornoScelto('') }} placeholder="Seleziona un corso" />

            {corso && bisettimanale && (
              <>
                <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Frequenza</label>
                <select value={frequenza} onChange={e => setFrequenza(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13, marginBottom: 8 }}>
                  <option value="2x">2 volte/settimana ({giorniSingoli.map(g => g.giorno).join(' + ')})</option>
                  <option value="1x">1 volta/settimana</option>
                </select>
                {frequenza === '1x' && (
                  <select value={giornoScelto} onChange={e => setGiornoScelto(e.target.value)}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13, marginBottom: 8 }}>
                    <option value="">Scegli il giorno…</option>
                    {giorniSingoli.map(g => <option key={g.giorno} value={g.giorno}>{g.giorno}</option>)}
                  </select>
                )}
              </>
            )}

            {corso && (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Tipo pagamento</label>
                    <select value={tipoPagamento} onChange={e => setTipoPagamento(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13 }}>
                      <option value="annuale">Annuale</option>
                      <option value="quad1">1° quadrimestre</option>
                      <option value="quad2">2° quadrimestre</option>
                      <option value="rinnovo_gratuito">Rinnovo (già pagato)</option>
                    </select>
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Stato pagamento</label>
                    <select value={statoPagamento} onChange={e => setStatoPagamento(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13 }}>
                      <option value="confermato">✓ Confermato</option>
                      <option value="in_attesa">In attesa</option>
                    </select>
                  </div>
                </div>
                <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Importo versato (€, facoltativo)</label>
                <input type="number" value={importo} onChange={e => setImporto(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13, marginBottom: 10, boxSizing: 'border-box' }} />

                <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Certificato medico</label>
                    <select value={statoCertificato} onChange={e => setStatoCertificato(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13 }}>
                      <option value="mancante">Mancante</option>
                      <option value="valido">✓ Valido</option>
                    </select>
                  </div>
                  {statoCertificato === 'valido' && (
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Scadenza</label>
                      <input type="date" value={scadenzaCertificato} onChange={e => setScadenzaCertificato(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {errore && <p style={{ color: R, fontSize: 12, marginBottom: 10 }}>{errore}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: '10px', borderRadius: 10, border: `1px solid ${BD}`, background: 'white', color: SUB, fontSize: 13, cursor: 'pointer' }}>Annulla</button>
          <button onClick={salva} disabled={salvando || !corsoId} style={{ flex: 1, padding: '10px', borderRadius: 10, border: 'none', background: G, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: (!corsoId || salvando) ? 0.6 : 1 }}>
            {salvando ? 'Salvo…' : '✓ Iscrivi'}
          </button>
        </div>
      </div>
    </div>
  )
}

// Invii rapidi (22/10/2026, richiesta di Solomon): dalla scheda del socio, con
// un click, le email che si mandano più spesso (stessi testi delle email
// automatiche, inviate da info@ tramite Brevo) oppure lo stesso messaggio su
// WhatsApp (si apre la chat con il testo già scritto: l'invio lo fai tu).
// L'email "tessera pronta" mandata da qui viene segnata come già inviata, così
// l'invio automatico serale non la rimanda.
const URL_AREA_TESSERATI = 'https://app.asdsempreinforma.it/area-tesserati'
const URL_ISCRIVITI = 'https://www.asdsempreinforma.it/iscriviti/'

function numeroWhatsApp(tel) {
  let n = String(tel || '').replace(/\D/g, '')
  if (n.startsWith('0039')) n = n.slice(4)
  if (n.startsWith('39') && n.length > 10) n = n.slice(2)
  return n.length >= 9 ? '39' + n : ''
}

function InviiRapidi({ socio, iscrizioni }) {
  const [inviando, setInviando] = useState('')
  const [esito, setEsito] = useState(null) // { ok, testo }
  const [aperto, setAperto] = useState(false)

  const nome = (socio.soprannome || socio.nome || '').trim()
  const wa = numeroWhatsApp(socio.telefono)
  const tess = statoTessera(socio)

  // situazione certificato nella stagione in corso (il più favorevole tra le iscrizioni attive)
  const attive = (iscrizioni || []).filter(i => i.stagioni?.attiva && i.stato_pagamento !== 'annullata')
  const conCert = attive.filter(i => i.stato_certificato === 'valido' && i.data_scadenza_certificato)
    .sort((a, b) => (a.data_scadenza_certificato < b.data_scadenza_certificato ? 1 : -1))
  const scadCert = conCert[0]?.data_scadenza_certificato || null
  let cert = 'mancante'
  if (scadCert) {
    const oggi = new Date(); oggi.setHours(0, 0, 0, 0)
    const giorni = Math.round((new Date(scadCert) - oggi) / 86400000)
    cert = giorni < 0 ? 'scaduto' : giorni <= 30 ? 'in_scadenza' : 'valido'
  }

  const messaggi = [
    {
      id: 'tessera_pronta', titolo: '🪪 Tessera pronta',
      disponibile: tess === 'valida', motivo: tess === 'mancante' ? 'nessun numero di tessera' : 'tessera scaduta',
      suggerito: tess === 'valida',
      email: { tipo: 'tessera_pronta', numeroTessera: socio.numero_tessera, enteTessera: socio.ente_tessera, scadenzaTessera: socio.scadenza_tessera },
      wa: `Ciao ${nome}, la tua tessera associativa${socio.ente_tessera ? ' ' + socio.ente_tessera : ''} n. ${socio.numero_tessera || ''} è pronta! La trovi nella tua area privata (accedi con email e codice fiscale): ${URL_AREA_TESSERATI}\nCon la tessera puoi prenotare la visita medica nei centri convenzionati dicendo che sei dell'A.S.D. Sempre In Forma.\nA presto!\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'promemoria_certificato', titolo: '🩺 Promemoria certificato',
      disponibile: true, suggerito: cert === 'mancante' && attive.length > 0,
      email: { tipo: 'promemoria_certificato' },
      wa: `Ciao ${nome}, ti ricordiamo che risulta ancora mancante il certificato medico per frequentare i corsi. Puoi caricarlo (foto o PDF, indicando la data di scadenza) nella tua area privata: ${URL_AREA_TESSERATI}\noppure consegnarlo in palestra. Grazie!\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'certificato_in_scadenza', titolo: '⏳ Certificato in scadenza',
      disponibile: !!scadCert, motivo: 'nessuna scadenza registrata', suggerito: cert === 'in_scadenza',
      email: { tipo: 'certificato_in_scadenza', scadenzaCertificato: scadCert },
      wa: `Ciao ${nome}, il tuo certificato medico scade il ${scadCert ? fmtData(scadCert) : ''}. Per continuare a frequentare senza interruzioni prenota per tempo la nuova visita e carica il nuovo certificato nella tua area privata: ${URL_AREA_TESSERATI}\nGrazie!\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'certificato_scaduto', titolo: '⛔ Certificato scaduto',
      disponibile: !!scadCert, motivo: 'nessuna scadenza registrata', suggerito: cert === 'scaduto',
      email: { tipo: 'certificato_scaduto', scadenzaCertificato: scadCert },
      wa: `Ciao ${nome}, il tuo certificato medico risulta scaduto${scadCert ? ' (scadenza ' + fmtData(scadCert) + ')' : ''}. Per continuare a frequentare i corsi carica un certificato valido nella tua area privata: ${URL_AREA_TESSERATI}\nGrazie!\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'conferma_pagamento', titolo: '✅ Pagamento ricevuto',
      disponibile: true, suggerito: false,
      email: { tipo: 'conferma_pagamento' },
      wa: `Ciao ${nome}, confermiamo di aver ricevuto il pagamento: la tua iscrizione è completa. Ti aspettiamo ai corsi!${cert !== 'valido' ? `\nSe non l'hai già fatto, ricordati di caricare il certificato medico nella tua area privata: ${URL_AREA_TESSERATI}` : ''}\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'area_tesserati', titolo: '🔑 Come accedere all\'area privata',
      disponibile: true, suggerito: false, soloWa: true,
      wa: `Ciao ${nome}, puoi accedere alla tua area privata da qui: ${URL_AREA_TESSERATI}\nPer entrare ti servono l'email con cui ti sei iscritto/a${socio.email ? ` (${socio.email})` : ''} e il tuo codice fiscale. Lì trovi la tessera, puoi caricare ricevute di pagamento e certificato medico.\nA.S.D. Sempre In Forma`,
    },
    {
      id: 'modulo_iscrizione', titolo: '📝 Link modulo di iscrizione',
      disponibile: true, suggerito: attive.length === 0, soloWa: true,
      wa: `Ciao ${nome}, per iscriverti ai corsi compila il modulo di adesione online da qui: ${URL_ISCRIVITI}\nAl termine riceverai un'email con la quota e le coordinate per il pagamento.\nA.S.D. Sempre In Forma`,
    },
  ]

  const inviaEmail = async (m) => {
    if (!socio.email) return
    if (!window.confirm(`Inviare l'email "${m.titolo.replace(/^\S+\s/, '')}" a ${socio.email}?`)) return
    setInviando(m.id); setEsito(null)
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/invia-email-iscrizione`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
        body: JSON.stringify({ ...m.email, destinatarioEmail: socio.email, destinatarioNome: socio.nome }),
      })
      const r = await res.json().catch(() => ({}))
      if (!res.ok || !r.success) throw new Error(r.error || r.dettaglio || 'invio non riuscito')
      if (m.id === 'tessera_pronta') {
        await fetch(`${SUPABASE_URL}/functions/v1/avvisa-tessere-pronte`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
          body: JSON.stringify({ segna_cf: [socio.cf] }),
        }).catch(() => {})
      }
      setEsito({ ok: true, testo: `✓ Email "${m.titolo.replace(/^\S+\s/, '')}" inviata a ${socio.email}` })
    } catch (e) {
      setEsito({ ok: false, testo: 'Errore: ' + e.message })
    }
    setInviando('')
  }

  const apriWhatsApp = (m) => {
    window.open(`https://wa.me/${wa}?text=${encodeURIComponent(m.wa)}`, '_blank')
  }

  const btn = (attivo, colore, sfondo) => ({
    fontSize: 11.5, fontWeight: 600, border: 'none', borderRadius: 6, padding: '5px 9px',
    cursor: attivo ? 'pointer' : 'not-allowed', background: attivo ? sfondo : '#F1F5F9', color: attivo ? colore : '#94A3B8',
  })

  const visibili = messaggi.filter(m => m.disponibile)
  const suggeriti = visibili.filter(m => m.suggerito)

  return (
    <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
      <button onClick={() => setAperto(a => !a)} style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 600, color: TX, cursor: 'pointer' }}>
        ⚡ Invii rapidi {aperto ? '▲' : '▼'}
        {!aperto && suggeriti.length > 0 && (
          <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 500, color: G }}>suggerito: {suggeriti.map(m => m.titolo.replace(/^\S+\s/, '')).join(', ')}</span>
        )}
      </button>
      {aperto && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: SUB, marginBottom: 6 }}>
            📧 parte subito da info@ · 💬 apre WhatsApp con il testo già scritto (lo invii tu).
            {!socio.email && ' Nessuna email registrata.'}{!wa && ' Nessun cellulare valido per WhatsApp.'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 4 }}>
            {visibili.map(m => (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: m.suggerito ? '#F0FDF4' : 'white', border: `1px solid ${m.suggerito ? '#86EFAC' : BD}`, borderRadius: 7, padding: '4px 6px 4px 9px' }}>
                <span style={{ fontSize: 12, color: TX, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={m.titolo}>{m.titolo}</span>
                <span style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  {!m.soloWa && (
                    <button onClick={() => inviaEmail(m)} disabled={!socio.email || !!inviando} title="Invia email" style={btn(!!socio.email && !inviando, '#1D4ED8', '#DBEAFE')}>
                      {inviando === m.id ? '…' : '📧'}
                    </button>
                  )}
                  <button onClick={() => apriWhatsApp(m)} disabled={!wa} title="Apri WhatsApp" style={btn(!!wa, '#166534', '#DCFCE7')}>💬</button>
                </span>
              </div>
            ))}
            {wa && (
              <button onClick={() => window.open(`https://wa.me/${wa}`, '_blank')} style={{ ...btn(true, '#166534', '#DCFCE7'), textAlign: 'left', padding: '6px 9px' }}>
                💬 Chat WhatsApp (messaggio libero)
              </button>
            )}
          </div>
        </div>
      )}
      {esito && <p style={{ fontSize: 12, color: esito.ok ? G : R, margin: '8px 0 0' }}>{esito.testo}</p>}
    </div>
  )
}

// Segnalazione "codice fiscale errato / da verificare" (22/10/2026, richiesta
// di Solomon, caso Barbieri Paola): una nota della segreteria salvata in
// soci.cf_segnalazione. Finché c'è, la persona mostra il badge "⚠️ CF" in
// Anagrafica soci ed Elenco personalizzato.
function SegnalazioneCF({ socio, onAggiornato }) {
  const [nota, setNota] = useState(socio.cf_segnalazione || null)
  const [apri, setApri] = useState(false)
  const [testo, setTesto] = useState('')
  const [salvando, setSalvando] = useState(false)

  const salva = async (valore) => {
    setSalvando(true)
    const { error } = await supabase.from('soci').update({ cf_segnalazione: valore }).eq('cf', socio.cf)
    setSalvando(false)
    if (error) { alert('Errore: ' + error.message); return }
    setNota(valore); setApri(false); setTesto('')
    onAggiornato && onAggiornato()
  }

  if (nota) {
    return (
      <div style={{ background: RL, color: R, borderRadius: 8, padding: '6px 10px', fontSize: 12.5, marginTop: 6, display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>⚠️ <b>Codice fiscale da verificare:</b> {nota}</span>
        <button disabled={salvando} onClick={() => { if (window.confirm('Il codice fiscale è stato verificato/corretto? Tolgo la segnalazione.')) salva(null) }}
          style={{ background: 'white', color: G, border: `1px solid ${BD}`, borderRadius: 6, padding: '3px 9px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}>
          ✓ Risolto
        </button>
      </div>
    )
  }
  if (!apri) {
    return (
      <button onClick={() => setApri(true)} style={{ background: 'none', border: 'none', padding: 0, marginTop: 4, color: SUB, fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline' }}>
        ⚠️ Segnala codice fiscale errato
      </button>
    )
  }
  return (
    <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
      <input autoFocus value={testo} onChange={e => setTesto(e.target.value)} placeholder="Es. rifiutato dal portale ASI, chiedere tessera sanitaria"
        style={{ flex: 1, minWidth: 220, padding: '6px 9px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5 }} />
      <button disabled={salvando} onClick={() => salva(testo.trim() || 'codice fiscale errato')}
        style={{ background: R, color: 'white', border: 'none', borderRadius: 6, padding: '6px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
        {salvando ? '…' : 'Segnala'}
      </button>
      <button onClick={() => setApri(false)} style={{ background: 'none', border: `1px solid ${BD}`, borderRadius: 6, padding: '6px 10px', fontSize: 12, cursor: 'pointer' }}>Annulla</button>
    </div>
  )
}

function SezioneEmail({ socio }) {
  const [aperto, setAperto] = useState(false)
  const [caricando, setCaricando] = useState(false)
  const [messaggi, setMessaggi] = useState(null)
  const [errore, setErrore] = useState('')
  const [selezionato, setSelezionato] = useState(null) // messaggio completo aperto
  const [selezionatoId, setSelezionatoId] = useState(null) // id del messaggio espanso in elenco
  const [caricandoMsg, setCaricandoMsg] = useState(false)
  const [risposta, setRisposta] = useState('')
  const [inviando, setInviando] = useState(false)
  const [esito, setEsito] = useState('')
  const [nuovaEmail, setNuovaEmail] = useState(false)
  const [nuovoOggetto, setNuovoOggetto] = useState('')
  const [nuovoTesto, setNuovoTesto] = useState('')

  const caricaEmail = async () => {
    setCaricando(true)
    setErrore('')
    const [rOutlook, rBrevo] = await Promise.all([
      chiamaEmailFn({ action: 'cerca_email', email: socio.email }),
      fetch(`${SUPABASE_URL}/functions/v1/email-brevo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
        body: JSON.stringify({ action: 'cerca_email_brevo', email: socio.email }),
      }).then(r => r.json()).catch(() => ({ ok: false, messaggi: [] })),
    ])
    setCaricando(false)
    if (rOutlook.ok || rBrevo.ok) {
      const brevoMsgs = rBrevo.messaggi || []
      // Per ogni email automatica, chiedo a Brevo l'esito di consegna (recapitata,
      // rimbalzata, bloccata...) — così mostriamo subito nell'elenco un avviso se
      // non è mai arrivata a destinazione, senza dover aprire ogni messaggio uno
      // per uno per scoprirlo (aggiunto il 30/08/2026, caso reale: Poiatti Mara,
      // email sbagliata scoperta solo dopo giorni).
      const conStato = await Promise.all(brevoMsgs.map(async (m) => {
        const r = await fetch(`${SUPABASE_URL}/functions/v1/email-brevo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
          body: JSON.stringify({ action: 'leggi_email_brevo', uuid: m.uuid }),
        }).then(r => r.json()).catch(() => null)
        return { ...m, stato: r?.ok ? r.messaggio.stato : null }
      }))
      const uniti = [...(rOutlook.messaggi || []), ...conStato]
        .sort((a, b) => (a.data < b.data ? 1 : -1))
      setMessaggi(uniti)
    } else {
      setErrore(rOutlook.error || 'Errore nel caricamento delle email.')
    }
  }

  const apri = async () => {
    setAperto(a => !a)
    if (!messaggi && !aperto) await caricaEmail()
  }

  // Stati Brevo che indicano che l'email NON è mai arrivata a destinazione.
  const STATI_NON_CONSEGNATA = ['hardBounces', 'blocked', 'invalid', 'error']
  const nonConsegnata = (stato) => STATI_NON_CONSEGNATA.includes(stato)

  const apriMessaggio = async (m) => {
    if (selezionatoId === m.id) { setSelezionatoId(null); setSelezionato(null); return } // riclicco = chiudo
    setSelezionatoId(m.id)
    if (m.id.startsWith('brevo_')) {
      setCaricandoMsg(true)
      setSelezionato(null)
      const r = await fetch(`${SUPABASE_URL}/functions/v1/email-brevo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
        body: JSON.stringify({ action: 'leggi_email_brevo', uuid: m.uuid }),
      }).then(r => r.json()).catch(() => ({ ok: false }))
      setCaricandoMsg(false)
      if (r.ok) setSelezionato({ brevo: true, oggetto: r.messaggio.oggetto, corpo: r.messaggio.corpo, stato: m.stato })
      else setSelezionato({ brevo: true, oggetto: m.oggetto, corpo: null, stato: m.stato })
      return
    }
    setCaricandoMsg(true)
    setSelezionato(null)
    setRisposta('')
    setEsito('')
    const r = await chiamaEmailFn({ action: 'leggi_email', id: m.id })
    setCaricandoMsg(false)
    if (r.ok) setSelezionato(r.messaggio)
    else setErrore(r.error || 'Errore nel leggere il messaggio.')
  }

  const invia = async () => {
    if (!risposta.trim()) return
    setInviando(true)
    setEsito('')
    const r = await chiamaEmailFn({ action: 'rispondi_email', id: selezionato.id, testo: risposta })
    setInviando(false)
    if (r.ok) { setEsito('✓ Risposta inviata.'); setRisposta('') }
    else setEsito('Errore: ' + (r.error || 'invio non riuscito'))
  }

  const inviaNuova = async () => {
    if (!nuovoOggetto.trim() || !nuovoTesto.trim()) return
    setInviando(true)
    setEsito('')
    const r = await chiamaEmailFn({
      action: 'invia_nuova_email',
      destinatarioEmail: socio.email,
      destinatarioNome: `${socio.nome} ${socio.cognome}`,
      oggetto: nuovoOggetto,
      testo: nuovoTesto,
    })
    setInviando(false)
    if (r.ok) { setEsito('✓ Email inviata.'); setNuovoOggetto(''); setNuovoTesto(''); setNuovaEmail(false) }
    else setEsito('Errore: ' + (r.error || 'invio non riuscito'))
  }

  if (!socio.email) {
    return (
      <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16, fontSize: 12.5, color: SUB }}>
        📧 Nessun indirizzo email registrato per questa persona.
      </div>
    )
  }

  return (
    <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <button onClick={apri} style={{ background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 600, color: TX, cursor: 'pointer' }}>
          📧 Email {aperto ? '▲' : '▼'}
        </button>
        {aperto && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={caricaEmail} disabled={caricando} title="Ricarica l'elenco email"
              style={{ fontSize: 11.5, background: '#F1F5F9', color: '#475569', border: 'none', borderRadius: 6, padding: '4px 9px', cursor: 'pointer', fontWeight: 600, opacity: caricando ? 0.6 : 1 }}>
              {caricando ? '…' : '🔄 Aggiorna'}
            </button>
            <button onClick={() => setNuovaEmail(v => !v)} style={{ fontSize: 11.5, background: GL, color: G, border: 'none', borderRadius: 6, padding: '4px 9px', cursor: 'pointer', fontWeight: 600 }}>
              ✎ Nuova email
            </button>
          </div>
        )}
      </div>

      {aperto && (
        <div style={{ marginTop: 10 }}>
          {nuovaEmail && (
            <div style={{ background: 'white', borderRadius: 8, padding: 10, marginBottom: 10, border: `1px solid ${BD}` }}>
              <input placeholder="Oggetto" value={nuovoOggetto} onChange={e => setNuovoOggetto(e.target.value)}
                style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5, marginBottom: 6, boxSizing: 'border-box' }} />
              <textarea placeholder="Testo del messaggio..." value={nuovoTesto} onChange={e => setNuovoTesto(e.target.value)} rows={4}
                style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5, boxSizing: 'border-box', fontFamily: 'inherit' }} />
              <button onClick={inviaNuova} disabled={inviando} style={{ marginTop: 6, background: G, color: 'white', border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                {inviando ? 'Invio...' : 'Invia'}
              </button>
            </div>
          )}

          {caricando && <p style={{ fontSize: 12.5, color: SUB }}>Carico le email...</p>}
          {errore && <p style={{ fontSize: 12.5, color: R }}>{errore}</p>}

          {messaggi && messaggi.length === 0 && (
            <p style={{ fontSize: 12.5, color: SUB }}>Nessuna email trovata con questo indirizzo.</p>
          )}

          {messaggi && messaggi.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {messaggi.map(m => (
                <div key={m.id}>
                  <div onClick={() => apriMessaggio(m)}
                    style={{ background: 'white', borderRadius: 7, padding: '8px 10px', cursor: 'pointer', border: `1px solid ${BD}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: m.letta === false ? 700 : 400 }}>
                      <span>
                        {m.id.startsWith('brevo_') && (
                          <span style={{ fontSize: 9.5, fontWeight: 700, color: '#0E7C7B', background: '#E6FAF8', padding: '1px 6px', borderRadius: 5, marginRight: 6 }}>AUTOMATICA</span>
                        )}
                        {nonConsegnata(m.stato) && (
                          <span style={{ fontSize: 9.5, fontWeight: 700, color: R, background: RL, padding: '1px 6px', borderRadius: 5, marginRight: 6 }}>⚠️ NON RECAPITATA</span>
                        )}
                        {m.oggetto || '(nessun oggetto)'}
                      </span>
                      <span style={{ color: SUB, fontWeight: 400 }}>{fmtData(m.data?.slice(0, 10))}</span>
                    </div>
                    {m.anteprima && <div style={{ fontSize: 11.5, color: SUB, marginTop: 2 }}>{m.anteprima}</div>}
                  </div>

                  {selezionatoId === m.id && caricandoMsg && (
                    <p style={{ fontSize: 12.5, color: SUB, margin: '6px 0 0' }}>Apro il messaggio...</p>
                  )}

                  {selezionatoId === m.id && selezionato && selezionato.brevo && (
                    <div style={{ background: '#FAFAF8', borderRadius: 8, padding: 12, marginTop: 4, border: `1px solid ${BD}` }}>
                      <div style={{ fontSize: 11.5, color: SUB, marginBottom: 8 }}>
                        Stato: {selezionato.stato || 'sconosciuto'}
                      </div>
                      {selezionato.corpo ? (
                        <div style={{ fontSize: 12.5, maxHeight: 260, overflowY: 'auto', border: `1px solid ${BD}`, borderRadius: 6, padding: 8, background: 'white' }}
                          dangerouslySetInnerHTML={{ __html: selezionato.corpo }} />
                      ) : (
                        <div style={{ fontSize: 11.5, color: SUB, fontStyle: 'italic' }}>
                          Non è stato possibile recuperare il contenuto completo da Brevo. Puoi controllarlo su app.brevo.com.
                        </div>
                      )}
                      <div style={{ fontSize: 11, color: SUB, marginTop: 8, fontStyle: 'italic' }}>
                        Email automatica — non è possibile rispondere direttamente da qui.
                      </div>
                    </div>
                  )}

                  {selezionatoId === m.id && selezionato && !selezionato.brevo && (
                    <div style={{ background: '#FAFAF8', borderRadius: 8, padding: 12, marginTop: 4, border: `1px solid ${BD}` }}>
                      <div style={{ fontSize: 11.5, color: SUB, marginBottom: 8 }}>
                        Da: {selezionato.daNome} ({selezionato.da})
                      </div>
                      <div style={{ fontSize: 12.5, maxHeight: 220, overflowY: 'auto', border: `1px solid ${BD}`, borderRadius: 6, padding: 8, background: 'white' }}
                        dangerouslySetInnerHTML={{ __html: selezionato.corpoTipo === 'html' ? selezionato.corpo : `<pre style="white-space:pre-wrap;font-family:inherit">${selezionato.corpo}</pre>` }} />

                      <label style={{ fontSize: 11, color: SUB, display: 'block', marginTop: 10, marginBottom: 3 }}>Rispondi</label>
                      <textarea value={risposta} onChange={e => setRisposta(e.target.value)} rows={3} placeholder="Scrivi la risposta..."
                        style={{ width: '100%', padding: '7px 9px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5, boxSizing: 'border-box', fontFamily: 'inherit' }} />
                      <button onClick={invia} disabled={inviando || !risposta.trim()} style={{ marginTop: 6, background: G, color: 'white', border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                        {inviando ? 'Invio...' : '↩ Invia risposta'}
                      </button>
                      {esito && <p style={{ fontSize: 11.5, color: esito.startsWith('✓') ? G : R, marginTop: 6 }}>{esito}</p>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Nota libera legata a UNA specifica iscrizione, VISIBILE al socio nella sua
// Area Tesserati — diversa da iscrizioni.note (tecnica/interna, mai mostrata al
// socio). Usata per documentare accordi/eccezioni legate a quel corso specifico
// (es. "frequenti anche il giovedì a settembre, come da accordo").
function NotaVisibileSocio({ iscrizione }) {
  const [nota, setNota] = useState(iscrizione.nota_socio || '')
  const [salvando, setSalvando] = useState(false)
  const [salvata, setSalvata] = useState(false)

  const salva = async () => {
    setSalvando(true)
    setSalvata(false)
    const { error } = await supabase.from('iscrizioni').update({ nota_socio: nota || null }).eq('id', iscrizione.id)
    setSalvando(false)
    if (error) alert('Errore: ' + error.message)
    else setSalvata(true)
  }

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px dashed ${BD}` }}>
      <div style={{ fontSize: 11, color: SUB, marginBottom: 4 }}>📣 Nota visibile al socio (compare nella sua area privata, su questa iscrizione):</div>
      <textarea
        value={nota}
        onChange={e => { setNota(e.target.value); setSalvata(false) }}
        placeholder='Es. "Frequenti anche il giovedì a settembre, come da accordo"'
        rows={2}
        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5, boxSizing: 'border-box', fontFamily: 'inherit', resize: 'vertical' }}
      />
      <button onClick={salva} disabled={salvando}
        style={{ marginTop: 6, background: G, color: 'white', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 11.5, cursor: 'pointer', fontWeight: 600 }}>
        {salvando ? 'Salvo...' : 'Salva nota'}
      </button>
      {salvata && <span style={{ marginLeft: 8, fontSize: 11, color: G }}>✓ Salvata, visibile al socio</span>}
    </div>
  )
}

// Permette di allegare (o vedere) la foto di un modulo di adesione CARTACEO
// firmato a mano, collegato a una specifica iscrizione — utile quando la
// firma digitale non è disponibile o è andata persa (es. problema tecnico),
// e si preferisce far firmare la persona su carta invece che rifare il
// modulo online da capo.
function AllegaModuloCartaceo({ iscrizione, socioCf, onAggiornato }) {
  const [caricando, setCaricando] = useState(false)
  const [erroreUpload, setErroreUpload] = useState('')
  const [daRitagliare, setDaRitagliare] = useState(null)
  const fileRef = useRef(null)

  // Le foto passano prima dal ritaglio/scansione, i PDF vanno diretti
  const scelto = async (file, input) => {
    if (input) input.value = ''
    if (!file) return
    if (eImmagine(file)) setDaRitagliare(file)
    else carica(await senzaScansione(file))
  }

  const carica = async (risultato) => {
    setDaRitagliare(null)
    if (!risultato) return
    setCaricando(true)
    setErroreUpload('')
    try {
      const up = await caricaSuStorage(supabase, `${socioCf}/modulo_cartaceo_${Date.now()}`, risultato)
      if (up.errore) throw new Error(up.errore)
      const percorso = up.percorso
      const { error: errUpdate } = await supabase.from('iscrizioni').update({ modulo_cartaceo_url: percorso }).eq('id', iscrizione.id)
      if (errUpdate) throw errUpdate
      onAggiornato && onAggiornato()
    } catch (err) {
      setErroreUpload('Errore nel caricamento: ' + err.message)
    }
    setCaricando(false)
  }

  if (iscrizione.modulo_cartaceo_url) {
    return (
      <button onClick={() => apriDocumento(iscrizione.modulo_cartaceo_url)}
        style={{ fontSize: 12, background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        📎 Vedi modulo cartaceo
      </button>
    )
  }

  return (
    <>
      <input ref={fileRef} type="file" accept="image/*,.pdf,.heic,.heif" style={{ display: 'none' }}
        onChange={e => scelto(e.target.files[0], e.target)} />
      {daRitagliare && (
        <RitaglioDocumento file={daRitagliare} colore={G} onConferma={carica} onAnnulla={() => setDaRitagliare(null)} />
      )}
      <button onClick={() => fileRef.current?.click()} disabled={caricando}
        style={{ fontSize: 12, background: '#F1F5F9', color: SUB, border: `1px dashed ${BD}`, borderRadius: 6, padding: '5px 10px', cursor: caricando ? 'default' : 'pointer' }}>
        {caricando ? 'Carico...' : '📎 Allega modulo cartaceo'}
      </button>
      {erroreUpload && <div style={{ fontSize: 11, color: R, marginTop: 4 }}>{erroreUpload}</div>}
    </>
  )
}

// Permette alla segreteria di caricare direttamente una ricevuta o un certificato
// che la persona ha consegnato a mano (di persona in palestra), invece che tramite
// l'area privata. Al salvataggio segna il documento come confermato/valido e invia
// la STESSA email ("documento_confermato") che parte quando è il socio a caricarlo
// e la segreteria lo conferma da "Verifica Documenti" — così il socio riceve
// comunque conferma, anche se non ha mai usato l'area privata per questo documento.
// `altre` (02/10/2026): le altre iscrizioni della stessa stagione dove questo
// documento manca ancora. Di solito ricevuta e certificato sono UNICI per tutti
// i corsi della persona: si possono applicare anche a quelle con una spunta,
// come succede quando e' il socio a caricarli dall'area privata.
// 20/11/2026: correzione della data di scadenza di un certificato già caricato
// (es. approvato con la data sbagliata). Aggiorna tutte le iscrizioni della stessa
// stagione che usano lo stesso file; lo stato torna "valido" se la nuova data non
// è passata, altrimenti "scaduto".
function ModificaScadenzaCertificato({ iscrizione, iscrizioni, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [data, setData] = useState(iscrizione.data_scadenza_certificato || '')
  const [salvando, setSalvando] = useState(false)
  const [errore, setErrore] = useState('')

  const salva = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { setErrore('Indica una data valida.'); return }
    setSalvando(true); setErrore('')
    const oggi = new Date(); oggi.setHours(0, 0, 0, 0)
    const stato = new Date(data) < oggi ? 'scaduto' : 'valido'
    const ids = (iscrizioni || [])
      .filter(x => x.stagione_id === iscrizione.stagione_id && x.certificato_url === iscrizione.certificato_url && x.stato_pagamento !== 'annullata')
      .map(x => x.id)
    if (!ids.includes(iscrizione.id)) ids.push(iscrizione.id)
    const vecchia = iscrizione.data_scadenza_certificato ? iscrizione.data_scadenza_certificato.split('-').reverse().join('/') : '—'
    const nota = `Scadenza certificato corretta dalla segreteria il ${new Date().toLocaleDateString('it-IT')} (era ${vecchia}).`
    for (const id of ids) {
      const isc = (iscrizioni || []).find(x => x.id === id) || iscrizione
      const { error } = await supabase.from('iscrizioni').update({
        data_scadenza_certificato: data,
        stato_certificato: stato,
        note: isc.note ? `${isc.note} | ${nota}` : nota,
      }).eq('id', id)
      if (error) { setErrore('Errore: ' + error.message); setSalvando(false); return }
    }
    setSalvando(false); setAperto(false)
    onAggiornato && onAggiornato()
  }

  if (!aperto) {
    return (
      <button onClick={() => { setData(iscrizione.data_scadenza_certificato || ''); setAperto(true) }}
        title="Correggi la data di scadenza del certificato"
        style={{ fontSize: 12, background: '#F5F3FF', color: '#6D28D9', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        ✏️ Scadenza{iscrizione.data_scadenza_certificato ? ` ${iscrizione.data_scadenza_certificato.split('-').reverse().join('/')}` : ''}
      </button>
    )
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#F5F3FF', borderRadius: 6, padding: '4px 8px', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 12, color: '#6D28D9' }}>Scadenza certificato:</span>
      <input type="date" value={data} onChange={e => setData(e.target.value)}
        style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #C4B5FD', fontSize: 12.5 }} />
      <button onClick={salva} disabled={salvando}
        style={{ fontSize: 12, background: '#6D28D9', color: 'white', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontWeight: 600 }}>
        {salvando ? 'Salvo...' : 'Salva'}
      </button>
      <button onClick={() => setAperto(false)} style={{ fontSize: 12, background: 'none', border: 'none', color: '#64748B', cursor: 'pointer' }}>Annulla</button>
      {errore && <span style={{ fontSize: 11, color: '#B91C1C' }}>{errore}</span>}
    </span>
  )
}

// Certificato valido che scade entro 30 giorni (oggi compreso)
function certificatoInScadenzaAdmin(i) {
  if (i.stato_certificato !== 'valido' || !i.data_scadenza_certificato) return false
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0)
  const giorni = (new Date(i.data_scadenza_certificato) - oggi) / 86400000
  return giorni >= 0 && giorni <= 30
}

function CaricaDocumentoManuale({ iscrizione, socio, tipo, onAggiornato, altre = [] }) {
  const [altreScelte, setAltreScelte] = useState(() => new Set(altre.map(a => a.id)))
  const [aperto, setAperto] = useState(false)
  const [caricando, setCaricando] = useState(false)
  const [errore, setErrore] = useState('')
  const [documento, setDocumento] = useState(null) // risultato di scansioneDocumento
  const [tipoPagamento, setTipoPagamento] = useState(iscrizione.tipo_pagamento || 'annuale')
  const [importo, setImporto] = useState('')
  const [dataPagamento, setDataPagamento] = useState(new Date().toISOString().slice(0, 10))
  const [scadenzaCertificato, setScadenzaCertificato] = useState('')
  // Pagamento manuale senza ricevuta (es. "prezzo amico" pagato in contanti): la
  // segreteria conferma il pagamento senza allegare alcun documento, ma deve
  // lasciare una nota interna obbligatoria salvata su soci.note (visibile SOLO
  // allo staff, mai al socio — vedi learnings.md sui due campi nota distinti).
  const [senzaRicevuta, setSenzaRicevuta] = useState(false)
  const [notaManuale, setNotaManuale] = useState('')

  const etichetta = tipo === 'ricevuta' ? 'ricevuta di pagamento' : 'certificato medico'

  const salva = async () => {
    const pagamentoSenzaDocumento = tipo === 'ricevuta' && senzaRicevuta
    if (!pagamentoSenzaDocumento && !documento) { setErrore('Seleziona prima un file (foto o PDF).'); return }
    if (pagamentoSenzaDocumento && !notaManuale.trim()) { setErrore('Inserisci una nota (obbligatoria) per registrare il pagamento senza ricevuta.'); return }
    if (tipo === 'certificato' && !scadenzaCertificato) { setErrore('Inserisci la data di scadenza del certificato.'); return }
    setCaricando(true)
    setErrore('')
    try {
      let percorso = null
      if (!pagamentoSenzaDocumento) {
        const up = await caricaSuStorage(supabase, `${socio.cf}/${tipo}_manuale_${Date.now()}`, documento)
        if (up.errore) throw new Error(up.errore)
        percorso = up.percorso
      }

      const notaAggiunta = pagamentoSenzaDocumento
        ? `Pagamento registrato manualmente dalla segreteria SENZA ricevuta il ${new Date().toLocaleDateString('it-IT')} (dettagli sulla scheda del socio).`
        : `${tipo === 'ricevuta' ? 'Ricevuta' : 'Certificato'} consegnat${tipo === 'ricevuta' ? 'a' : 'o'} a mano, caricat${tipo === 'ricevuta' ? 'a' : 'o'} dalla segreteria il ${new Date().toLocaleDateString('it-IT')}.`

      const payload = tipo === 'ricevuta'
        ? {
            ...(pagamentoSenzaDocumento ? {} : { ricevuta_url: percorso }),
            stato_pagamento: 'confermato',
            tipo_pagamento: tipoPagamento,
            importo_dichiarato: importo === '' ? null : Number(importo),
            data_pagamento: dataPagamento || null,
          }
        : {
            certificato_url: percorso,
            stato_certificato: 'valido',
            data_scadenza_certificato: scadenzaCertificato,
          }

      const verificatoDa = (await supabase.auth.getUser()).data.user?.email
      const daAggiornare = [iscrizione, ...altre.filter(a => altreScelte.has(a.id))]
      for (const isc of daAggiornare) {
        const { error: errUpdate } = await supabase.from('iscrizioni').update({
          ...payload,
          verificato_da: verificatoDa,
          verificato_il: new Date().toISOString(),
          note: isc.note ? `${isc.note} | ${notaAggiunta}` : notaAggiunta,
        }).eq('id', isc.id)
        if (errUpdate) throw errUpdate
      }

      if (pagamentoSenzaDocumento) {
        // Nota interna sulla scheda del socio — SOLO staff, mai visibile al socio.
        const notaSocioAggiunta = `[${new Date().toLocaleDateString('it-IT')}] Pagamento senza ricevuta: ${notaManuale.trim()}`
        const { error: errNotaSocio } = await supabase.from('soci').update({
          note: socio.note ? `${socio.note} | ${notaSocioAggiunta}` : notaSocioAggiunta,
        }).eq('cf', socio.cf)
        if (errNotaSocio) throw errNotaSocio
      } else if (socio.email) {
        fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo: 'documento_confermato',
            destinatarioEmail: socio.email,
            destinatarioNome: socio.nome,
            tipoDocumento: tipo,
          }),
        }).catch(() => {})
      }

      setAperto(false)
      setDocumento(null)
      setSenzaRicevuta(false)
      setNotaManuale('')
      onAggiornato && onAggiornato()
    } catch (err) {
      setErrore('Errore: ' + err.message)
    }
    setCaricando(false)
  }

  if (!aperto) {
    // 20/11/2026: per un certificato scaduto (o in scadenza) il pulsante diventa
    // "Carica nuovo certificato" e ben visibile — prima era grigio e passava inosservato.
    const statoCert = tipo === 'certificato' ? certificatoStatoEffettivo(iscrizione.stato_certificato, iscrizione.data_scadenza_certificato) : null
    const rinnovoCert = tipo === 'certificato' && iscrizione.certificato_url && (statoCert === 'scaduto' || certificatoInScadenzaAdmin(iscrizione))
    if (rinnovoCert) {
      return (
        <button onClick={() => setAperto(true)}
          style={{ fontSize: 12, background: '#FFF7ED', color: '#C2410C', border: '1px solid #FDBA74', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontWeight: 600 }}>
          🩺 Carica nuovo certificato
        </button>
      )
    }
    return (
      <button onClick={() => setAperto(true)}
        style={{ fontSize: 12, background: '#F1F5F9', color: SUB, border: `1px dashed ${BD}`, borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        📎 Carica {etichetta} (consegnata a mano)
      </button>
    )
  }

  return (
    <div style={{ background: '#F8FAFC', border: `1px solid ${BD}`, borderRadius: 8, padding: 10, width: '100%' }}>
      <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>Carica {etichetta} consegnata a mano</div>

      {tipo === 'ricevuta' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#92400E', marginBottom: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={senzaRicevuta} onChange={e => setSenzaRicevuta(e.target.checked)} />
          Pagamento senza ricevuta (es. prezzo amico, contanti) — richiede una nota
        </label>
      )}

      {!senzaRicevuta && (
        <CampoDocumento onChange={setDocumento} colore={G} />
      )}

      {tipo === 'ricevuta' && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <select value={tipoPagamento} onChange={e => setTipoPagamento(e.target.value)}
            style={{ padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5 }}>
            <option value="annuale">Annuale</option>
            <option value="quad1">1° quadrimestre</option>
            <option value="quad2">2° quadrimestre</option>
            <option value="rinnovo_gratuito">Rinnovo (già pagato)</option>
          </select>
          <input type="number" placeholder="Importo €" value={importo} onChange={e => setImporto(e.target.value)}
            style={{ width: 90, padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5 }} />
          <input type="date" value={dataPagamento} onChange={e => setDataPagamento(e.target.value)}
            style={{ padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5 }} />
        </div>
      )}

      {senzaRicevuta && (
        <div style={{ marginBottom: 8 }}>
          <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Nota (obbligatoria — visibile solo allo staff, mai al socio)</label>
          <textarea value={notaManuale} onChange={e => setNotaManuale(e.target.value)}
            placeholder="Es. Pagato 40€ in contanti in palestra, prezzo amico concordato con Solomon."
            rows={2}
            style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5, resize: 'vertical', boxSizing: 'border-box' }} />
        </div>
      )}

      {tipo === 'certificato' && (
        <div style={{ marginBottom: 8 }}>
          <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>Data di scadenza del certificato</label>
          <input type="date" value={scadenzaCertificato} onChange={e => setScadenzaCertificato(e.target.value)}
            style={{ padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 12.5 }} />
        </div>
      )}

      <div style={{ fontSize: 11, color: '#92400E', marginBottom: 8 }}>
        {senzaRicevuta
          ? 'Al salvataggio il pagamento risulterà confermato senza alcun documento allegato. Non parte nessuna email al socio: la nota resta interna, visibile solo sulla scheda del socio.'
          : socio.email
            ? `Al salvataggio il documento risulterà confermato e partirà subito l'email di conferma a ${socio.email} (la stessa che parte quando è il socio a caricarlo).`
            : 'Attenzione: questo socio non ha un indirizzo email in anagrafica, quindi il documento verrà confermato ma nessuna email potrà partire.'}
      </div>

      {altre.length > 0 && (
        <div style={{ background: 'white', border: `1px solid ${BD}`, borderRadius: 6, padding: '8px 10px', marginBottom: 8 }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: TX, marginBottom: 4 }}>
            Vale anche per gli altri corsi di questa stagione:
          </div>
          {altre.map(a => (
            <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TX, cursor: 'pointer', padding: '2px 0' }}>
              <input type="checkbox" checked={altreScelte.has(a.id)}
                onChange={() => setAltreScelte(prev => { const n = new Set(prev); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })} />
              {a.corsi?.disciplina || 'Corso'}{a.corsi?.giorni_orari ? ` — ${a.corsi.giorni_orari}` : ''}{a.corsi?.sedi?.nome ? ` (${a.corsi.sedi.nome})` : ''}
            </label>
          ))}
        </div>
      )}

      {errore && <div style={{ fontSize: 11, color: R, marginBottom: 8 }}>{errore}</div>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={salva} disabled={caricando}
          style={{ background: G, color: 'white', border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12.5, fontWeight: 600, cursor: caricando ? 'default' : 'pointer' }}>
          {caricando ? 'Carico...' : senzaRicevuta ? 'Conferma pagamento' : 'Conferma e invia email'}
        </button>
        <button onClick={() => { setAperto(false); setErrore('') }}
          style={{ background: '#F1F5F9', color: SUB, border: 'none', borderRadius: 6, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer' }}>
          Annulla
        </button>
      </div>
    </div>
  )
}
// Reinvia l'email di conferma iscrizione, ricostruendola dai dati già salvati
// sulla riga (corso, importo, tipo pagamento) — utile quando il socio aveva
// scritto un indirizzo email sbagliato in fase di iscrizione: lo si corregge
// nell'anagrafica e poi si rimanda la STESSA conferma al posto giusto, senza
// fargli ricompilare nulla. Aggiunta il 30/08/2026 (caso reale: Poiatti Mara).
function componiCodiceCompleto(corso, frequenza, tipoPagamento) {
  if (!corso) return ''
  let codice = frequenza === '1x' && corso.ha_variante_frequenza ? corso.codice_corso + '/1' : corso.codice_corso
  if (tipoPagamento === 'quad1') codice += '-1'
  if (tipoPagamento === 'quad2') codice += '-2'
  return codice
}

function ReinviaEmailConferma({ iscrizione, socio, altreIscrizioniStessaStagione = [] }) {
  const [inviando, setInviando] = useState(false)
  const [esito, setEsito] = useState(null) // null | 'ok' | 'errore'

  const invia = async () => {
    const corso = iscrizione.corsi
    if (!socio.email) { setEsito('errore'); return }

    // Se la persona ha altre iscrizioni attive nella stessa stagione (es. due
    // corsi diversi con un unico pagamento cumulativo), le includiamo tutte
    // nell'email — altrimenti risulterebbe un solo corso elencato ma
    // l'importo totale di tutti insieme, un'email fuorviante (bug scoperto
    // il 02/09/2026, caso Re Anna: due iscrizioni Pilates, importo 280€
    // condiviso su entrambe le righe).
    const tutteLeIscrizioni = [iscrizione, ...altreIscrizioniStessaStagione]
    const elencoCorsi = tutteLeIscrizioni
      .map((r) => r.corsi?.disciplina || r.corsi?.nome_visualizzato)
      .filter(Boolean)
      .join(', ')
    const messaggioConferma = tutteLeIscrizioni.length > 1
      ? `Reinviare l'email di conferma per "${elencoCorsi}" (${tutteLeIscrizioni.length} corsi insieme, stesso pagamento) all'indirizzo ${socio.email}?\n\nControlla che l'indirizzo sopra sia corretto prima di confermare.`
      : `Reinviare l'email di conferma per "${corso?.disciplina} — ${corso?.giorni_orari}" all'indirizzo ${socio.email}?\n\nControlla che l'indirizzo sopra sia corretto prima di confermare.`
    if (!window.confirm(messaggioConferma)) return

    setInviando(true)
    setEsito(null)

    const codiceCompletoPrincipale = componiCodiceCompleto(corso, iscrizione.frequenza, iscrizione.tipo_pagamento)
    const causale = tutteLeIscrizioni.length > 1
      ? `${(socio.nome || '').toUpperCase()} ${(socio.cognome || '').toUpperCase()} ${tutteLeIscrizioni.map((r) => componiCodiceCompleto(r.corsi, r.frequenza, r.tipo_pagamento)).join(' + ')}`
      : `${(socio.nome || '').toUpperCase()} ${(socio.cognome || '').toUpperCase()} ${codiceCompletoPrincipale}`
    const labelPagamento = iscrizione.tipo_pagamento === 'quad2' ? '2ª rata quadrimestrale'
      : iscrizione.tipo_pagamento === 'quad1' ? '1ª rata quadrimestrale' : 'quota annuale'

    try {
      const res = await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: 'conferma_iscrizione',
          destinatarioEmail: socio.email,
          destinatarioNome: `${socio.nome} ${socio.cognome}`,
          corsi: tutteLeIscrizioni.map((r) => ({
            nome: r.corsi?.nome_visualizzato || r.corsi?.disciplina,
            sede: r.corsi?.sedi?.nome,
            giorniOrari: giorniOrariVisualizzati(r.corsi, r.frequenza, r.giorno_scelto),
            codiceCompleto: componiCodiceCompleto(r.corsi, r.frequenza, r.tipo_pagamento),
          })),
          quotaTotale: iscrizione.importo_dichiarato,
          causale,
          tipoPagamentoLabel: labelPagamento,
          richiedeIscrizione: true,
          inizioFrequenza: iscrizione.inizio_frequenza || undefined,
        }),
      })
      const data = await res.json()
      setEsito(data.success || data.messageId ? 'ok' : 'errore')
    } catch {
      setEsito('errore')
    }
    setInviando(false)
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button onClick={invia} disabled={inviando}
        style={{ fontSize: 12, background: '#EFF6FF', color: '#1E40AF', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        {inviando ? 'Invio…' : altreIscrizioniStessaStagione.length > 0 ? '📧 Reinvia email di conferma (tutti i corsi)' : '📧 Reinvia email di conferma'}
      </button>
      {esito === 'ok' && <span style={{ fontSize: 11, color: G }}>✓ Inviata a {socio.email}</span>}
      {esito === 'errore' && <span style={{ fontSize: 11, color: R }}>✕ Errore invio</span>}
    </span>
  )
}

// ─── "Fai partire dal mese prossimo" (26/10/2026, caso Francesca Turri) ─────
// A fine mese c'è chi chiede di iscriversi dal mese successivo per non pagare il
// mese in corso. Si sceglie il mese di inizio: la quota viene ricalcolata con lo
// stesso motore prezzi come se l'iscrizione fosse fatta il 1° di quel mese (vale
// per tutti i corsi compilati nello stesso modulo, non ancora pagati), si salva
// in iscrizioni.inizio_frequenza e si rimanda l'email di conferma col nuovo conto.
const MESI_IT = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre']
function isoPrimoDelMese(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
function etichettaMese(iso) { const [y, m] = iso.split('-'); return `1° ${MESI_IT[Number(m) - 1]} ${y}` }
function euroIt(n) { return Number(n).toLocaleString('it-IT', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 }) + ' €' }

function PartenzaMeseProssimo({ iscrizione, socio, tutte, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [righe, setRighe] = useState(null)
  const [mese, setMese] = useState('')
  const [inviaEmail, setInviaEmail] = useState(true)
  const [lavoro, setLavoro] = useState('')
  const [errore, setErrore] = useState('')

  // stesso modulo = stessa persona, stessa stagione, stesso giorno di iscrizione, non annullate né pagate
  const giorno = String(iscrizione.data_iscrizione || '').slice(0, 10)
  const gruppoIds = (tutte || []).filter(x => x.stagione_id === iscrizione.stagione_id && x.stato_pagamento !== 'annullata'
    && x.stato_pagamento !== 'confermato' && String(x.data_iscrizione || '').slice(0, 10) === giorno).map(x => x.id)

  const opzioni = (() => {
    const out = []
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1)
    for (let k = 0; k < 7; k++) {
      if (d.getMonth() + 1 >= 6 && d.getMonth() + 1 <= 8) break // la stagione finisce a maggio
      out.push(isoPrimoDelMese(d)); d.setMonth(d.getMonth() + 1)
    }
    return out
  })()

  async function apri() {
    setAperto(true); setErrore(''); setMese(iscrizione.inizio_frequenza || opzioni[0] || '')
    const { data, error } = await supabase.from('iscrizioni')
      .select(`id, tipo_pagamento, frequenza, giorno_scelto, inizio_personalizzato, inizio_frequenza, importo_dichiarato, note, data_iscrizione, stato_pagamento,
        corsi!iscrizioni_corso_id_fkey ( ${CAMPI_CORSO_MOTORE}, sedi ( nome ) ), stagioni ( data_inizio )`)
      .in('id', gruppoIds.length ? gruppoIds : [iscrizione.id])
    if (error) { setErrore(error.message); return }
    setRighe(data || [])
  }

  const anno = righe && righe[0] ? Number(String(righe[0].stagioni?.data_inizio || '').slice(0, 4)) : null
  const prima = righe && righe[0] ? Number(righe[0].importo_dichiarato) : null
  const dopo = righe && mese && anno ? quotaGruppoAlla(righe, socio, anno, new Date(mese + 'T12:00:00')) : null

  async function conferma() {
    if (dopo == null) return
    setErrore(''); setLavoro('Salvataggio…')
    const nota = `Inizio frequenza dal ${etichettaMese(mese)} su richiesta (quota ricalcolata: ${euroIt(dopo)} invece di ${euroIt(prima)})`
    for (const r of righe) {
      const { error } = await supabase.from('iscrizioni').update({
        inizio_frequenza: mese, importo_dichiarato: dopo,
        note: r.note ? `${r.note} | ${nota}` : nota,
      }).eq('id', r.id)
      if (error) { setErrore('Salvataggio non riuscito: ' + error.message); setLavoro(''); return }
    }
    if (inviaEmail && socio.email) {
      setLavoro('Invio email…')
      const nomeMaiusc = `${(socio.nome || '').toUpperCase()} ${(socio.cognome || '').toUpperCase()}`
      const causale = `${nomeMaiusc} ${righe.map(r => componiCodiceCompleto(r.corsi, r.frequenza, r.tipo_pagamento)).join(' + ')}`
      const tp = righe[0].tipo_pagamento
      try {
        const res = await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo: 'conferma_iscrizione', destinatarioEmail: socio.email, destinatarioNome: `${socio.nome} ${socio.cognome}`,
            corsi: righe.map(r => ({ nome: r.corsi?.nome_visualizzato || r.corsi?.disciplina, sede: r.corsi?.sedi?.nome,
              giorniOrari: giorniOrariVisualizzati(r.corsi, r.frequenza, r.giorno_scelto), codiceCompleto: componiCodiceCompleto(r.corsi, r.frequenza, r.tipo_pagamento) })),
            quotaTotale: dopo, causale, richiedeIscrizione: true, inizioFrequenza: mese,
            tipoPagamentoLabel: tp === 'quad2' ? '2ª rata quadrimestrale' : tp === 'quad1' ? '1ª rata quadrimestrale' : 'quota annuale',
          }),
        })
        const d = await res.json().catch(() => ({}))
        if (!(d.success || d.messageId)) setErrore('Salvato, ma l\'email non è partita: ' + (d.error || res.status))
      } catch (e) { setErrore('Salvato, ma l\'email non è partita: ' + e.message) }
    }
    setLavoro('')
    setAperto(false)
    onAggiornato && onAggiornato()
  }

  if (!opzioni.length) return null
  return (
    <>
      <button onClick={apri}
        style={{ fontSize: 12, background: '#FEF3C7', color: '#92400E', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', marginLeft: 6 }}>
        📅 {iscrizione.inizio_frequenza ? 'Cambia mese di inizio' : 'Fai partire dal mese prossimo'}
      </button>
      {aperto && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }}>
          <div style={{ background: '#fff', borderRadius: 12, padding: 20, width: '100%', maxWidth: 460 }}>
            <h3 style={{ margin: '0 0 4px' }}>📅 Inizio dal mese prossimo</h3>
            <div style={{ fontSize: 13, color: SUB, marginBottom: 14 }}>{socio.cognome} {socio.nome}</div>
            {!righe ? <div style={{ color: SUB }}>Caricamento…</div> : (
              <>
                <div style={{ fontSize: 13, marginBottom: 10 }}>
                  {righe.map(r => <div key={r.id}>• {r.corsi?.nome_visualizzato || r.corsi?.disciplina} — {r.corsi?.sedi?.nome} ({r.tipo_pagamento === 'annuale' ? 'annuale' : r.tipo_pagamento === 'quad1' ? '1° quadrimestre' : 'da gennaio'})</div>)}
                  {righe.length > 1 && <div style={{ color: SUB, fontSize: 12, marginTop: 4 }}>Corsi compilati nello stesso modulo: si ricalcolano insieme.</div>}
                </div>
                <label style={{ fontSize: 13, fontWeight: 600 }}>Inizia dal</label>
                <select value={mese} onChange={e => setMese(e.target.value)} style={{ display: 'block', width: '100%', padding: 8, borderRadius: 8, border: '1px solid ' + BD, fontSize: 14, margin: '4px 0 14px' }}>
                  {opzioni.map(o => <option key={o} value={o}>{etichettaMese(o)}</option>)}
                </select>
                <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
                  <div style={{ flex: 1, background: '#F3F4F6', borderRadius: 8, padding: 10, textAlign: 'center' }}>
                    <div style={{ fontSize: 11.5, color: SUB }}>Quota attuale</div>
                    <div style={{ fontSize: 18, fontWeight: 700, textDecoration: 'line-through', color: SUB }}>{prima != null ? euroIt(prima) : '—'}</div>
                  </div>
                  <div style={{ flex: 1, background: GL, borderRadius: 8, padding: 10, textAlign: 'center' }}>
                    <div style={{ fontSize: 11.5, color: G }}>Nuova quota</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: G }}>{dopo != null ? euroIt(dopo) : 'non calcolabile'}</div>
                  </div>
                </div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
                  <input type="checkbox" checked={inviaEmail} onChange={e => setInviaEmail(e.target.checked)} disabled={!socio.email} />
                  Rimanda l'email di conferma con il nuovo importo {socio.email ? `a ${socio.email}` : '(manca l\'email)'}
                </label>
              </>
            )}
            {errore && <div style={{ background: RL, color: R, padding: '8px 10px', borderRadius: 8, fontSize: 13, marginTop: 10 }}>{errore}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
              <button onClick={() => setAperto(false)} disabled={!!lavoro} style={{ background: '#F3F4F6', border: 'none', borderRadius: 8, padding: '9px 14px', cursor: 'pointer' }}>Annulla</button>
              <button onClick={conferma} disabled={!!lavoro || dopo == null}
                style={{ background: G, color: '#fff', border: 'none', borderRadius: 8, padding: '9px 16px', fontWeight: 600, cursor: 'pointer', opacity: dopo == null ? 0.5 : 1 }}>
                {lavoro || 'Conferma'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ─── "Aggiungi l'altro giorno" (03/11/2026, caso Giacomantonio Corinne) ──────
// Chi frequenta 1 volta un corso "a coppia" ed è già pagato passa a 2 volte dalla
// segreteria, anche se l'altro giorno è pieno (con avviso). Come dall'area privata
// si crea la richiesta di integrazione (calcolata per intero, regola del 03/11)
// che la persona carica nella sua area; qui però il secondo giorno è attivo subito.
function AggiungiAltroGiorno({ iscrizione, socio, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [importo, setImporto] = useState('')
  const [info, setInfo] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [errore, setErrore] = useState('')
  const giorni = estraiGiorniSingoli(iscrizione.corsi?.giorni_orari).map(g => g.giorno)
  const altro = giorni.find(g => g !== iscrizione.giorno_scelto)

  const apri = async () => {
    setAperto(true); setErrore(''); setInfo(null)
    const [{ data: righe }, { data: corso }, { data: occ }] = await Promise.all([
      supabase.from('iscrizioni')
        .select(`id, frequenza, giorno_scelto, tipo_pagamento, stato_pagamento, inizio_personalizzato, inizio_frequenza, data_iscrizione, note,
          corsi!iscrizioni_corso_id_fkey ( ${CAMPI_CORSO_MOTORE}, sedi ( nome ) ), stagioni ( data_inizio )`)
        .eq('socio_cf', iscrizione.socio_cf || socio.cf).eq('stagione_id', iscrizione.stagione_id)
        .in('stato_pagamento', ['confermato', 'dichiarato']),
      supabase.from('corsi').select('capienza_giorno1, capienza_giorno2, capienza_max').eq('id', iscrizione.corso_id).maybeSingle(),
      supabase.from('iscrizioni').select('frequenza, giorno_scelto, posto_non_conteggiato')
        .eq('corso_id', iscrizione.corso_id).neq('stato_pagamento', 'annullata').neq('id', iscrizione.id),
    ])
    const tutte = (righe || []).some(r => r.id === iscrizione.id) ? righe : [...(righe || []), { ...iscrizione }]
    const anno = Number(String(tutte.find(r => r.stagioni)?.stagioni?.data_inizio || '').slice(0, 4)) || new Date().getFullYear()
    const alla = dataIntegrazionePerIntero(anno)
    const prima = quotaGruppoAlla(tutte, socio, anno, alla)
    const dopo = quotaGruppoAlla(tutte.map(r => r.id === iscrizione.id ? { ...r, frequenza: '2x', giorno_scelto: null } : r), socio, anno, alla)
    const diff = prima != null && dopo != null ? Math.max(0, Math.round((dopo - prima) * 100) / 100) : null
    setImporto(diff != null ? String(diff) : '')
    const idx = giorni.indexOf(altro)
    const cap = idx === 0 ? corso?.capienza_giorno1 : idx === 1 ? corso?.capienza_giorno2 : corso?.capienza_max
    const occupati = (occ || []).filter(r => !r.posto_non_conteggiato && (r.frequenza === '2x' || r.giorno_scelto === altro)).length
    setInfo({ calcolato: diff, cap, occupati })
  }

  const conferma = async () => {
    const imp = Math.round((Number(String(importo).replace(',', '.')) || 0) * 100) / 100
    if (imp < 0) { setErrore('Importo non valido.'); return }
    const pieno = info?.cap != null && info.occupati >= info.cap
    if (!window.confirm(`${socio.nome} ${socio.cognome} frequenterà ${iscrizione.corsi?.disciplina} anche il ${altro} (2 volte a settimana), da subito.${pieno ? `\n\nAttenzione: il ${altro} è già al completo (${info.occupati}/${info.cap}): si va oltre il limite.` : ''}${imp > 0 ? `\n\nLe arriva l'email con l'integrazione di ${imp.toFixed(2).replace('.', ',')} € da caricare nell'area privata.` : '\n\nNessuna integrazione da pagare.'}\n\nProcedo?`)) return
    setSalvando(true); setErrore('')
    const oggi = new Date().toLocaleDateString('it-IT')
    const nota = `${oggi}: aggiunto il ${altro} dalla segreteria${pieno ? ' (oltre la capienza)' : ''}${imp > 0 ? `; integrazione ${imp.toFixed(2).replace('.', ',')}€ da caricare nell'area privata` : ''}`
    const payload = {
      frequenza: '2x', giorno_scelto: null, integrazione_giorno_precedente: iscrizione.giorno_scelto,
      note: iscrizione.note ? `${iscrizione.note} | ${nota}` : nota,
    }
    if (imp > 0) Object.assign(payload, {
      integrazione_importo: imp, integrazione_stato: 'in_attesa', integrazione_richiesta_il: new Date().toISOString(),
      integrazione_ricevuta_url: null, integrazione_data_pagamento: null, integrazione_verificata_il: null, integrazione_nota: null,
    })
    const { error } = await supabase.from('iscrizioni').update(payload).eq('id', iscrizione.id)
    if (error) { setErrore('Errore: ' + error.message); setSalvando(false); return }
    if (imp > 0 && socio.email) {
      const codice = componiCodiceCompleto(iscrizione.corsi, '2x', iscrizione.tipo_pagamento)
      try {
        await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tipo: 'richiesta_integrazione', destinatarioEmail: socio.email, destinatarioNome: `${socio.nome} ${socio.cognome}`,
            corsi: [{ nome: `${iscrizione.corsi?.nome_visualizzato || iscrizione.corsi?.disciplina} — seconda lezione (${altro})`,
              sede: iscrizione.corsi?.sedi?.nome, giorniOrari: iscrizione.corsi?.giorni_orari, codiceCompleto: codice }],
            quotaTotale: imp,
            causale: `${(socio.nome || '').trim().toUpperCase()} ${(socio.cognome || '').trim().toUpperCase()} ${codice} INTEGRAZIONE`,
          }),
        })
      } catch { /* l'iscrizione è aggiornata; l'email si può rimandare con "Invia richiesta integrazione" */ }
    }
    setSalvando(false); setAperto(false); onAggiornato()
  }

  if (!altro) return null
  if (!aperto) {
    return (
      <button onClick={apri} title={`Passa a 2 volte a settimana aggiungendo il ${altro}`}
        style={{ fontSize: 12, background: '#DCFCE7', color: '#166534', border: 'none', borderRadius: 8, padding: '6px 10px', fontWeight: 600, cursor: 'pointer' }}>
        ➕ Aggiungi il {altro}
      </button>
    )
  }
  const pieno = info?.cap != null && info.occupati >= info.cap
  return (
    <div style={{ width: '100%', background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 10, padding: 12, marginTop: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>➕ Aggiungi il {altro} (2 volte a settimana)</div>
      {!info ? <div style={{ fontSize: 12, color: SUB }}>Calcolo…</div> : (
        <>
          <div style={{ fontSize: 12.5, color: pieno ? R : SUB, marginBottom: 8 }}>
            {info.cap != null ? `${altro}: ${info.occupati} iscritti su ${info.cap}${pieno ? ' — AL COMPLETO, si andrà oltre il limite' : ''}` : `${altro}: nessun limite impostato`}
          </div>
          <label style={{ fontSize: 12, color: SUB }}>Integrazione da pagare (€){info.calcolato != null ? ` — calcolata: ${info.calcolato.toFixed(2).replace('.', ',')}` : ' — non calcolabile, inseriscila tu'}<br />
            <input value={importo} onChange={e => setImporto(e.target.value)} style={{ padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 13, width: 100 }} />
          </label>
          <div style={{ fontSize: 11.5, color: SUB, margin: '6px 0 8px' }}>
            Il {altro} è attivo subito. {socio.email ? <>Con un importo maggiore di 0, a <b>{socio.email}</b> arriva l'email con importo e causale; la ricevuta la carica nella sua area privata e la confermi in Verifica documenti.</> : 'Questo socio non ha email: l\'integrazione chiedila tu.'}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button onClick={conferma} disabled={salvando}
              style={{ background: G, color: 'white', border: 'none', borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              {salvando ? 'Salvo…' : 'Conferma'}
            </button>
            <button onClick={() => setAperto(false)} style={{ background: 'none', border: 'none', color: SUB, textDecoration: 'underline', cursor: 'pointer', fontSize: 12 }}>annulla</button>
            {errore && <span style={{ fontSize: 12, color: R }}>{errore}</span>}
          </div>
        </>
      )}
    </div>
  )
}

// Email di richiesta INTEGRAZIONE (aggiunto il 25/09/2026, caso Bersi Valeria):
// chi aggiunge un corso o una seconda frequenza dopo aver già pagato versa solo
// la differenza. Sulla nuova iscrizione l'importo è già la differenza; qui si
// invia al socio, dal sistema (Brevo), l'email con importo, coordinate e
// causale. Compare solo se la riga non è pagata e il socio ha altre iscrizioni
// già confermate nella stessa stagione.
function RichiestaIntegrazione({ iscrizione, socio, altreConfermate = [] }) {
  const giaVersatoIniziale = Math.max(0, ...altreConfermate.map(r => Number(r.importo_dichiarato) || 0))
  const [aperto, setAperto] = useState(false)
  const [importo, setImporto] = useState(String(iscrizione.importo_dichiarato ?? ''))
  const [giaVersato, setGiaVersato] = useState(String(giaVersatoIniziale || ''))
  const codice = componiCodiceCompleto(iscrizione.corsi, iscrizione.frequenza, iscrizione.tipo_pagamento)
  const [causale, setCausale] = useState(`${(socio.nome || '').toUpperCase()} ${(socio.cognome || '').toUpperCase()} ${codice} INTEGRAZIONE`)
  const [inviando, setInviando] = useState(false)
  const [esito, setEsito] = useState(null)

  const invia = async () => {
    const imp = Number(String(importo).replace(',', '.'))
    const versato = Number(String(giaVersato).replace(',', '.')) || 0
    if (!socio.email) { alert('Questo socio non ha un indirizzo email in anagrafica.'); return }
    if (!imp || imp <= 0) { alert('Indica l\'importo da integrare.'); return }
    if (!window.confirm(`Inviare a ${socio.email} la richiesta di integrazione di ${imp.toFixed(2).replace('.', ',')} € per "${iscrizione.corsi?.disciplina} — ${giorniOrariVisualizzati(iscrizione.corsi, iscrizione.frequenza, iscrizione.giorno_scelto)}"?`)) return
    setInviando(true); setEsito(null)
    try {
      const res = await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: 'richiesta_integrazione',
          destinatarioEmail: socio.email,
          destinatarioNome: `${socio.nome} ${socio.cognome}`,
          corsi: [{
            nome: iscrizione.corsi?.nome_visualizzato || iscrizione.corsi?.disciplina,
            sede: iscrizione.corsi?.sedi?.nome,
            giorniOrari: giorniOrariVisualizzati(iscrizione.corsi, iscrizione.frequenza, iscrizione.giorno_scelto),
            codiceCompleto: codice,
          }],
          corsiGiaAttivi: altreConfermate.map(r => ({
            nome: r.corsi?.nome_visualizzato || r.corsi?.disciplina,
            sede: r.corsi?.sedi?.nome,
            giorniOrari: giorniOrariVisualizzati(r.corsi, r.frequenza, r.giorno_scelto),
            codiceCompleto: componiCodiceCompleto(r.corsi, r.frequenza, r.tipo_pagamento),
          })),
          quotaTotale: imp,
          giaVersato: versato || undefined,
          causale: causale.trim(),
        }),
      })
      const data = await res.json()
      if (data.success || data.messageId) {
        setEsito('ok')
        const nota = `Email richiesta integrazione ${imp.toFixed(2).replace('.', ',')} € inviata il ${new Date().toLocaleDateString('it-IT')}.`
        await supabase.from('iscrizioni').update({ note: iscrizione.note ? `${iscrizione.note} | ${nota}` : nota }).eq('id', iscrizione.id)
      } else setEsito('errore')
    } catch { setEsito('errore') }
    setInviando(false)
  }

  if (!aperto) {
    return (
      <button onClick={() => setAperto(true)}
        style={{ fontSize: 12, background: '#FEF3C7', color: '#92400E', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', marginLeft: 6 }}>
        📧 Invia richiesta integrazione
      </button>
    )
  }
  const campo = { padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 13 }
  return (
    <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: 12, marginTop: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>📧 Richiesta di integrazione via email</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ fontSize: 12, color: SUB }}>Importo da integrare (€)<br />
          <input value={importo} onChange={e => setImporto(e.target.value)} style={{ ...campo, width: 90 }} /></label>
        <label style={{ fontSize: 12, color: SUB }}>Già versato (€)<br />
          <input value={giaVersato} onChange={e => setGiaVersato(e.target.value)} style={{ ...campo, width: 90 }} /></label>
        <label style={{ fontSize: 12, color: SUB, flex: 1, minWidth: 220 }}>Causale<br />
          <input value={causale} onChange={e => setCausale(e.target.value)} style={{ ...campo, width: '100%', boxSizing: 'border-box', fontFamily: 'monospace' }} /></label>
      </div>
      <div style={{ fontSize: 11.5, color: SUB, marginBottom: 8 }}>
        L'email elenca il corso aggiunto e quelli già attivi, indica l'importo da integrare con bonifico/bollettino e la causale, e chiede di caricare la ricevuta nell'area privata. Viene inviata a <b>{socio.email || '— nessuna email in anagrafica'}</b>.
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button onClick={invia} disabled={inviando}
          style={{ background: G, color: 'white', border: 'none', borderRadius: 8, padding: '7px 14px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
          {inviando ? 'Invio…' : 'Invia email'}
        </button>
        <button onClick={() => setAperto(false)} style={{ background: 'none', border: 'none', color: SUB, textDecoration: 'underline', cursor: 'pointer', fontSize: 12 }}>chiudi</button>
        {esito === 'ok' && <span style={{ fontSize: 12, color: G }}>✓ Inviata a {socio.email}</span>}
        {esito === 'errore' && <span style={{ fontSize: 12, color: R }}>✕ Errore invio</span>}
      </div>
    </div>
  )
}

// Cambia il TIPO DI PAGAMENTO e l'importo di un'iscrizione esistente, restando
// sullo stesso corso — caso diverso da "Cambia corso" (che sposta su un altro
// corso). Usato ad esempio quando la persona decide di passare da
// quadrimestrale ad annuale (o viceversa) dopo essersi già iscritta.
// Stesso tariffario fisso usato in ModuloIscrizione.jsx per l'extra settembre
// (vedi quel file per i dettagli): dipende solo dalla durata del corso
// principale (annuale/quadrimestrale) e da quante volte a settimana la
// persona vuole il corso extra di settembre.
const SOVRAPPREZZO_SETTEMBRE = {
  annuale: { '1x': 25, '2x': 30 },
  quadrimestrale: { '1x': 30, '2x': 35 },
}

// Aggiunge l'extra settembre a un'iscrizione GIÀ ESISTENTE — utile quando una
// persona già iscritta (corso di ottobre) decide in un secondo momento di
// aggiungere anche un corso di settembre, es. pagando la differenza in
// contanti direttamente in palestra. Fino ad ora questo era possibile solo
// durante la compilazione del modulo pubblico, non su un'iscrizione già
// esistente (richiesto da Solomon il 04/09/2026).
function AggiungiExtraSettembre({ iscrizione, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [corsi, setCorsi] = useState(null)
  const [corsoId, setCorsoId] = useState('')
  const [frequenza, setFrequenza] = useState('2x')
  const [importo, setImporto] = useState('')
  const [pagatoContanti, setPagatoContanti] = useState(true)
  const [errore, setErrore] = useState('')
  const [salvando, setSalvando] = useState(false)

  const bucket = iscrizione.tipo_pagamento === 'annuale' ? 'annuale'
    : ['quad1', 'quad2'].includes(iscrizione.tipo_pagamento) ? 'quadrimestrale' : null
  const sovrapprezzoSuggerito = bucket ? SOVRAPPREZZO_SETTEMBRE[bucket][frequenza] : null

  const apri = () => {
    setAperto(true)
    setCorsoId('')
    setFrequenza('2x')
    setImporto(bucket ? String(SOVRAPPREZZO_SETTEMBRE[bucket]['2x']) : '')
    setErrore('')
    if (!corsi) {
      supabase.from('stagioni').select('id').eq('attiva', true).maybeSingle().then(({ data: stagione }) => {
        if (!stagione) { setErrore('Nessuna stagione attiva.'); setCorsi([]); return }
        supabase.from('corsi')
          .select('id, disciplina, nome_visualizzato, giorni_orari, sedi(nome)')
          .eq('stagione_id', stagione.id)
          .eq('mese_inizio', 'settembre')
          .order('codice_corso')
          .then(({ data }) => setCorsi(data || []))
      })
    }
  }

  const cambiaFrequenza = (f) => {
    setFrequenza(f)
    if (bucket) setImporto(String(SOVRAPPREZZO_SETTEMBRE[bucket][f]))
  }

  const corso = corsi?.find(c => c.id === corsoId)

  const salva = async () => {
    if (!corsoId) { setErrore('Seleziona il corso di settembre.'); return }
    if (importo === '' || isNaN(Number(importo))) { setErrore('Inserisci un importo valido.'); return }
    setSalvando(true)
    const importoNum = Number(importo)
    const nuovoTotale = (Number(iscrizione.importo_dichiarato) || 0) + importoNum
    const etichettaCorso = `${corso.nome_visualizzato || corso.disciplina} (${corso.sedi?.nome})`
    const notaBadge = `🎯 Include anche ${etichettaCorso}, ${frequenza === '2x' ? '2 volte' : '1 volta'} a settimana, a partire da settembre.`
    const notaInterna = `${iscrizione.note ? iscrizione.note + ' | ' : ''}Aggiunto extra settembre (${etichettaCorso}, ${frequenza === '2x' ? '2x' : '1x'}) il ${new Date().toLocaleDateString('it-IT')}: +${importoNum}€${pagatoContanti ? ' pagati in contanti in palestra' : ''}.`

    const { error } = await supabase.from('iscrizioni').update({
      corso_extra_settembre_id: corsoId,
      frequenza_extra_settembre: frequenza,
      sovrapprezzo_extra_settembre: importoNum,
      importo_dichiarato: nuovoTotale,
      nota_socio: iscrizione.nota_socio ? `${iscrizione.nota_socio} ${notaBadge}` : notaBadge,
      note: notaInterna,
    }).eq('id', iscrizione.id)

    setSalvando(false)
    if (error) { setErrore('Errore: ' + error.message); return }
    setAperto(false)
    onAggiornato()
  }

  // Se questa iscrizione ha già un extra settembre collegato, mostriamo solo
  // un richiamo informativo invece del pulsante per aggiungerne un altro.
  if (iscrizione.corso_extra_settembre_id) {
    return (
      <span style={{ fontSize: 11.5, color: '#92400E', background: '#FEF3C7', borderRadius: 6, padding: '4px 9px' }}>
        🎯 Extra settembre già collegato (+{iscrizione.sovrapprezzo_extra_settembre}€, {iscrizione.frequenza_extra_settembre === '2x' ? '2x' : '1x'}/sett.)
      </span>
    )
  }

  if (!aperto) {
    return (
      <button onClick={apri} style={{ fontSize: 12, background: '#FEF3C7', color: '#92400E', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        🎯 Aggiungi extra settembre
      </button>
    )
  }

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px dashed ${BD}`, background: '#FFFBEB', borderRadius: 8, padding: 10 }}>
      <div style={{ fontSize: 11.5, color: '#92400E', marginBottom: 6, fontWeight: 600 }}>
        Aggiungi un corso di settembre a questa iscrizione
      </div>

      {corsi === null ? (
        <div style={{ fontSize: 12, color: SUB }}>Caricamento corsi di settembre…</div>
      ) : corsi.length === 0 ? (
        <div style={{ fontSize: 12, color: SUB }}>Nessun corso di settembre trovato in questa stagione.</div>
      ) : (
        <>
          <SceltaCorso corsi={corsi} value={corsoId} onChange={setCorsoId} placeholder="Seleziona il corso di settembre" />

          <div style={{ fontSize: 11, color: SUB, marginBottom: 4 }}>Quante volte a settimana</div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            {['2x', '1x'].map(f => (
              <button key={f} onClick={() => cambiaFrequenza(f)}
                style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${frequenza === f ? '#92400E' : BD}`, background: frequenza === f ? '#FEF3C7' : 'white', color: frequenza === f ? '#92400E' : TX, fontSize: 12, cursor: 'pointer', fontWeight: frequenza === f ? 600 : 400 }}>
                {f === '2x' ? '2 volte/sett.' : '1 volta/sett.'}
              </button>
            ))}
          </div>

          <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 4 }}>
            Sovrapprezzo (€){bucket && <span> — suggerito {sovrapprezzoSuggerito}€ in base al suo tipo di pagamento</span>}
          </label>
          <input type="number" value={importo} onChange={e => setImporto(e.target.value)}
            style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 12.5, marginBottom: 8, boxSizing: 'border-box' }} />

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: TX, marginBottom: 10, cursor: 'pointer' }}>
            <input type="checkbox" checked={pagatoContanti} onChange={e => setPagatoContanti(e.target.checked)} />
            Pagato in contanti in palestra
          </label>

          <p style={{ fontSize: 11, color: '#92400E', marginBottom: 8 }}>
            L'importo verrà sommato alla quota già dichiarata (attualmente {iscrizione.importo_dichiarato ?? 0}€ → diventerà {(Number(iscrizione.importo_dichiarato) || 0) + (Number(importo) || 0)}€), e comparirà il badge nella sua area privata. Ricordati di aggiungerla a mano al gruppo del corso di settembre.
          </p>

          {errore && <p style={{ fontSize: 11.5, color: R, margin: '0 0 8px' }}>{errore}</p>}

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setAperto(false)} style={{ flex: 1, padding: '7px', border: `1px solid ${BD}`, borderRadius: 7, background: 'white', color: SUB, fontSize: 12, cursor: 'pointer' }}>
              Annulla
            </button>
            <button onClick={salva} disabled={salvando}
              style={{ flex: 1, padding: '7px', border: 'none', borderRadius: 7, background: '#92400E', color: 'white', fontSize: 12, fontWeight: 600, cursor: salvando ? 'default' : 'pointer' }}>
              {salvando ? 'Salvo…' : 'Conferma'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function ModificaPagamento({ iscrizione, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [tipoPagamento, setTipoPagamento] = useState(iscrizione.tipo_pagamento || 'annuale')
  const [importo, setImporto] = useState(iscrizione.importo_dichiarato ?? '')
  const [salvando, setSalvando] = useState(false)
  const [errore, setErrore] = useState('')

  const apri = () => {
    setAperto(true)
    setTipoPagamento(iscrizione.tipo_pagamento || 'annuale')
    setImporto(iscrizione.importo_dichiarato ?? '')
    setErrore('')
  }

  const etichettaTipo = (t) => t === 'quad1' ? '1° quadrimestre' : t === 'quad2' ? '2° quadrimestre' : 'Annuale'

  const conferma = async () => {
    if (importo === '' || isNaN(Number(importo))) { setErrore('Inserisci un importo valido.'); return }
    const eraConfermato = iscrizione.stato_pagamento === 'confermato'
    const messaggioConferma = eraConfermato
      ? `Cambiare il pagamento in "${etichettaTipo(tipoPagamento)}" con importo ${importo}€?\n\nQuesta iscrizione risultava già confermata: dato che l'importo cambia, verrà rimessa "in attesa" finché non arriva la nuova ricevuta. Ricevuta, certificato e firma già inviati restano comunque collegati.`
      : `Cambiare il pagamento in "${etichettaTipo(tipoPagamento)}" con importo ${importo}€?\n\nRicevuta, certificato e firma già inviati restano collegati e non vengono toccati.`
    if (!window.confirm(messaggioConferma)) return

    setSalvando(true)
    const nuovaNota = `${iscrizione.note ? iscrizione.note + ' | ' : ''}Pagamento cambiato da "${etichettaTipo(iscrizione.tipo_pagamento)} (${iscrizione.importo_dichiarato ?? '?'}€)" a "${etichettaTipo(tipoPagamento)} (${importo}€)" il ${new Date().toLocaleDateString('it-IT')}.`
    const payload = {
      tipo_pagamento: tipoPagamento,
      importo_dichiarato: Number(importo),
      note: nuovaNota,
    }
    if (eraConfermato) payload.stato_pagamento = 'in_attesa'

    const { error } = await supabase.from('iscrizioni').update(payload).eq('id', iscrizione.id)
    setSalvando(false)
    if (error) { setErrore('Errore: ' + error.message); return }
    setAperto(false)
    onAggiornato()
  }

  if (!aperto) {
    return (
      <button onClick={apri} style={{ fontSize: 12, background: '#EDE9FE', color: '#5B21B6', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        ✏️ Modifica pagamento
      </button>
    )
  }

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px dashed ${BD}`, background: '#F5F3FF', borderRadius: 8, padding: 10 }}>
      <div style={{ fontSize: 11.5, color: '#5B21B6', marginBottom: 6, fontWeight: 600 }}>Cambia tipo di pagamento e importo (stesso corso)</div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {['annuale', 'quad1', 'quad2'].map((t) => (
          <button key={t} onClick={() => setTipoPagamento(t)}
            style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${tipoPagamento === t ? '#5B21B6' : BD}`, background: tipoPagamento === t ? '#EDE9FE' : 'white', color: tipoPagamento === t ? '#5B21B6' : TX, fontSize: 12, cursor: 'pointer', fontWeight: tipoPagamento === t ? 600 : 400 }}>
            {etichettaTipo(t)}
          </button>
        ))}
      </div>

      <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 4 }}>Nuovo importo dovuto (€)</label>
      <input type="number" value={importo} onChange={(e) => setImporto(e.target.value)}
        style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 12.5, marginBottom: 8, boxSizing: 'border-box' }} />

      <p style={{ fontSize: 11, color: '#92400E', marginBottom: 8 }}>
        Usa il Calcolatore Prezzi se non sei sicuro dell'importo corretto per il nuovo tipo di pagamento.
      </p>

      {errore && <p style={{ fontSize: 11.5, color: R, margin: '0 0 8px' }}>{errore}</p>}

      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={() => setAperto(false)} style={{ flex: 1, padding: '7px', border: `1px solid ${BD}`, borderRadius: 7, background: 'white', color: SUB, fontSize: 12, cursor: 'pointer' }}>
          Annulla
        </button>
        <button onClick={conferma} disabled={salvando}
          style={{ flex: 1, padding: '7px', border: 'none', borderRadius: 7, background: '#5B21B6', color: 'white', fontSize: 12, fontWeight: 600, cursor: salvando ? 'default' : 'pointer' }}>
          {salvando ? 'Salvo…' : 'Conferma'}
        </button>
      </div>
    </div>
  )
}

// Permette di spostare un'iscrizione GIA' ESISTENTE su un altro corso (stessa
// stagione), senza toccare ricevuta/certificato/firma/note già inviate — utile
// per richieste tipo "vorrei cambiare giorno" quando il socio ha già mandato
// tutto. Cambia solo corso_id/frequenza/giorno_scelto; tutto il resto della
// riga (documenti, stato pagamento/certificato, importo dichiarato) resta
// invariato. Aggiunta il 30/08/2026 dopo un caso reale (Bardelloni Donatella).
// Email alla persona dopo un cambio di corso (02/12/2026, richiesta di Solomon)
async function inviaEmailVariazioneCorso({ email, nome, prima, dopo, extra }) {
  if (!email) return false
  const righe = [
    `Buongiorno ${nome || ''},`.trim(),
    '',
    'ti confermiamo la variazione della tua iscrizione:',
    '',
    `• prima: ${prima}`,
    `• ora: ${dopo}`,
    ...(extra ? [`• ${extra}`] : []),
    '',
    'Pagamento, certificato medico e documenti già consegnati restano validi: non devi fare nulla.',
    '',
    'Per qualsiasi dubbio puoi scriverci su WhatsApp al 327 868 1393.',
    '',
    'Distinti saluti,',
    'La segreteria',
  ]
  try {
    const res = await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tipo: 'comunicazione_libera', destinatarioEmail: email.trim(), destinatarioNome: nome || '',
        oggetto: 'A.S.D. Sempre In Forma - Variazione della tua iscrizione', corpoTesto: righe.join('\n') }),
    })
    const d = await res.json().catch(() => ({}))
    return !!(d.success || d.messageId)
  } catch { return false }
}

function CambiaCorso({ iscrizione, socioCf, socioEmail, socioNome, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [corsi, setCorsi] = useState(null)
  const [corsoId, setCorsoId] = useState('')
  const [frequenza, setFrequenza] = useState('2x')
  const [giornoScelto, setGiornoScelto] = useState('')
  // Secondo corso: serve quando la persona si sposta su due giorni che in
  // realtà appartengono a DUE corsi diversi (es. Mercoledì di un corso +
  // Venerdì di un altro corso indipendente) — "Cambia corso" da solo può
  // spostare l'iscrizione su un unico corso, quindi qui creiamo una SECONDA
  // iscrizione apposita per il secondo giorno (richiesto da Solomon il
  // 02/09/2026, caso Bonetti Fausta: Mompiano MOM01 Mercoledì + MOM03 Venerdì).
  const [aggiungiSecondo, setAggiungiSecondo] = useState(false)
  const [corsoId2, setCorsoId2] = useState('')
  const [frequenza2, setFrequenza2] = useState('2x')
  const [giornoScelto2, setGiornoScelto2] = useState('')
  // true = è lo stesso identico pagamento già fatto (es. solo un cambio di
  // giorno/orario, come Bonetti Laura Mercoledì+Venerdì 19:00 -> Mercoledì
  // 19:00 + Venerdì 18:00): copiamo stato/importo/ricevuta sulla seconda
  // iscrizione. false = è davvero un corso in più, da far pagare a parte
  // (bug corretto il 02/09/2026: prima si assumeva SEMPRE il caso "nuovo
  // pagamento", lasciando la seconda iscrizione "in attesa" anche quando la
  // persona aveva già pagato tutto e stava solo cambiando orario).
  const [secondoStessoPagamento, setSecondoStessoPagamento] = useState(true)
  const [avvisaEmail, setAvvisaEmail] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [errore, setErrore] = useState('')

  const apri = () => {
    setAperto(true)
    setCorsoId('')
    setFrequenza('2x')
    setGiornoScelto('')
    setAggiungiSecondo(false)
    setCorsoId2('')
    setFrequenza2('2x')
    setGiornoScelto2('')
    setSecondoStessoPagamento(true)
    setErrore('')
    if (!corsi) {
      supabase.from('stagioni').select('id').eq('attiva', true).maybeSingle().then(({ data: stagione }) => {
        if (!stagione) { setErrore('Nessuna stagione attiva.'); setCorsi([]); return }
        supabase.from('corsi')
          .select('id, codice_corso, disciplina, nome_visualizzato, giorni_orari, ha_variante_frequenza, sedi(nome), stagione_id')
          .eq('stagione_id', stagione.id)
          .order('codice_corso')
          .then(({ data }) => setCorsi(data || []))
      })
    }
  }

  const corso = corsi?.find(c => c.id === corsoId)
  const giorniSingoli = corso ? estraiGiorniSingoli(corso.giorni_orari) : []
  const bisettimanale = giorniSingoli.length === 2 && corso?.ha_variante_frequenza !== false

  const corso2 = corsi?.find(c => c.id === corsoId2)
  const giorniSingoli2 = corso2 ? estraiGiorniSingoli(corso2.giorni_orari) : []
  const bisettimanale2 = giorniSingoli2.length === 2 && corso2?.ha_variante_frequenza !== false

  const descrivi = (c, freq, giorno) => c ? `${c.nome_visualizzato || c.disciplina} — ${giorno ? giorno + ' ' + String(c.giorni_orari || '').replace(/^[^\d]*/, '') : c.giorni_orari}${c.sedi?.nome ? ` — ${c.sedi.nome}` : ''}` : ''
  const avvisa = async (prima, dopo, extra) => {
    if (!avvisaEmail || !socioEmail) return
    const ok = await inviaEmailVariazioneCorso({ email: socioEmail, nome: socioNome, prima, dopo, extra })
    if (!ok) alert("Variazione salvata, ma l'email alla persona non è partita: avvisala tu.")
  }
  const corsoPrima = () => descrivi(iscrizione.corsi, iscrizione.frequenza, iscrizione.frequenza === '1x' ? iscrizione.giorno_scelto : null)

  const conferma = async () => {
    if (!corsoId) { setErrore('Seleziona il nuovo corso.'); return }
    if (bisettimanale && frequenza === '1x' && !giornoScelto) { setErrore('Seleziona quale giorno.'); return }
    if (aggiungiSecondo) {
      if (!corsoId2) { setErrore('Seleziona il secondo corso, oppure disattiva "Aggiungi un secondo corso".'); return }
      if (bisettimanale2 && frequenza2 === '1x' && !giornoScelto2) { setErrore('Seleziona il giorno per il secondo corso.'); return }
    }

    // 02/11/2026 (caso Cristini Adriana): "secondo corso" uguale al primo = stesso corso
    // nell'altro giorno. Non si può fare una seconda iscrizione allo stesso corso: si passa
    // la prima a "2 volte/sett." (entrambi i giorni).
    if (aggiungiSecondo && corsoId2 === corsoId) {
      if (!bisettimanale) { setErrore('Il secondo corso è lo stesso del primo: scegli un corso diverso.'); return }
      const msg = `Il secondo corso è lo stesso del primo: l'iscrizione diventa "${corso.disciplina} — ${corso.giorni_orari}" 2 volte a settimana (tutti e due i giorni).${secondoStessoPagamento ? '' : "\n\nRicordati di chiedere l'integrazione con \"Invia richiesta integrazione\" o \"Modifica pagamento\"."}\n\nProcedo?`
      if (!window.confirm(msg)) return
      setSalvando(true)
      const nota = `${iscrizione.note ? iscrizione.note + ' | ' : ''}Passata a 2 volte/settimana su "${corso.disciplina} — ${corso.giorni_orari}" il ${new Date().toLocaleDateString('it-IT')}${secondoStessoPagamento ? ' (stesso pagamento)' : ' — INTEGRAZIONE DA CHIEDERE'}.`
      const { error } = await supabase.from('iscrizioni').update({ corso_id: corsoId, frequenza: '2x', giorno_scelto: null, note: nota }).eq('id', iscrizione.id)
      setSalvando(false)
      if (error) { setErrore('Errore: ' + error.message); return }
      await avvisa(corsoPrima(), `${descrivi(corso)} — 2 volte a settimana`)
      setAperto(false); onAggiornato(); return
    }

    // 10/11/2026 (caso Contenti Marzia): la persona ha GIÀ un'iscrizione al corso di
    // destinazione (es. CrossTraining solo martedì) e questa (es. Step giovedì) va
    // spostata sull'altro giorno dello stesso corso. Non si può avere due righe sullo
    // stesso corso (vincolo unico): l'iscrizione esistente passa a 2 volte/sett. e
    // questa viene annullata.
    if (!aggiungiSecondo && corsoId !== iscrizione.corso_id) {
      const { data: esistente } = await supabase.from('iscrizioni')
        .select('id, frequenza, giorno_scelto, stato_pagamento, note')
        .eq('socio_cf', socioCf).eq('corso_id', corsoId).eq('stagione_id', corso.stagione_id)
        .neq('id', iscrizione.id).maybeSingle()
      if (esistente && esistente.stato_pagamento !== 'annullata') {
        if (!bisettimanale || esistente.frequenza !== '1x' || (frequenza === '1x' && giornoScelto === esistente.giorno_scelto)) {
          setErrore(`Questa persona è già iscritta a "${corso.disciplina} — ${corso.giorni_orari}"${esistente.giorno_scelto ? ` (${esistente.giorno_scelto})` : ''}: scegli un altro corso o modifica quell'iscrizione.`)
          return
        }
        const oggiIt = new Date().toLocaleDateString('it-IT')
        if (!window.confirm(`È già iscritta a "${corso.disciplina} — ${corso.giorni_orari}" il ${esistente.giorno_scelto}.\n\nQuell'iscrizione passa a 2 volte a settimana (tutti e due i giorni) e questa iscrizione viene ANNULLATA.\nPagamento e documenti dell'iscrizione esistente restano com'erano: se serve un'integrazione o un rimborso, gestiscilo tu.\n\nProcedo?`)) return
        setSalvando(true)
        const { error: e1 } = await supabase.from('iscrizioni').update({
          frequenza: '2x', giorno_scelto: null,
          note: `${esistente.note ? esistente.note + ' | ' : ''}Passata a 2 volte/settimana il ${oggiIt}: aggiunto il giorno che prima era su "${iscrizione.corsi?.disciplina} — ${iscrizione.corsi?.giorni_orari}" (annullata).`,
        }).eq('id', esistente.id)
        if (e1) { setErrore('Errore: ' + e1.message); setSalvando(false); return }
        const { error: e2 } = await supabase.from('iscrizioni').update({
          stato_pagamento: 'annullata', stato_pagamento_prima_annullamento: iscrizione.stato_pagamento,
          data_annullamento: new Date().toISOString(), motivo_annullamento: `Spostata sull'altro giorno di ${corso.disciplina}`,
          note: `${iscrizione.note ? iscrizione.note + ' | ' : ''}Annullata il ${oggiIt}: spostata sull'altro giorno di "${corso.disciplina} — ${corso.giorni_orari}" (iscrizione esistente passata a 2x).`,
        }).eq('id', iscrizione.id)
        setSalvando(false)
        if (e2) { setErrore('Errore: ' + e2.message); return }
        await avvisa(corsoPrima(), `${descrivi(corso)} — 2 volte a settimana`)
        setAperto(false); onAggiornato(); return
      }
    }

    const vecchio = iscrizione.corsi
    const nuovaEtichetta = `${corso.disciplina} — ${corso.giorni_orari}${bisettimanale && frequenza === '1x' ? ` (${giornoScelto})` : ''}`
    const vecchiaEtichetta = `${vecchio?.disciplina} — ${vecchio?.giorni_orari}`
    const etichetta2 = aggiungiSecondo
      ? `${corso2.disciplina} — ${corso2.giorni_orari}${bisettimanale2 && frequenza2 === '1x' ? ` (${giornoScelto2})` : ''}`
      : ''

    const messaggioConferma = aggiungiSecondo
      ? secondoStessoPagamento
        ? `Spostare l'iscrizione da "${vecchiaEtichetta}" a "${nuovaEtichetta}", e aggiungere una SECONDA iscrizione per "${etichetta2}" con LO STESSO pagamento già confermato su questa (nessun importo aggiuntivo dovuto)?\n\nRicevuta, certificato e firma già inviati restano collegati alla prima e vengono copiati anche sulla seconda.`
        : `Spostare l'iscrizione da "${vecchiaEtichetta}" a "${nuovaEtichetta}", e aggiungere una SECONDA iscrizione per "${etichetta2}"?\n\nRicevuta, certificato e firma già inviati restano collegati alla prima. La seconda sarà una nuova iscrizione "in attesa": dovrai impostarne tu pagamento e importo con "Modifica pagamento".`
      : `Spostare l'iscrizione da "${vecchiaEtichetta}" a "${nuovaEtichetta}"?\n\nRicevuta, certificato e firma già inviati restano collegati e non vengono toccati. L'importo dichiarato NON viene ricalcolato automaticamente — verificalo tu se il prezzo del nuovo corso è diverso.`
    if (!window.confirm(messaggioConferma)) return

    setSalvando(true)
    const nuovaNota = `${iscrizione.note ? iscrizione.note + ' | ' : ''}Spostata da "${vecchiaEtichetta}" a "${nuovaEtichetta}"${aggiungiSecondo ? ` (+ nuova iscrizione separata per "${etichetta2}"${secondoStessoPagamento ? ', stesso pagamento' : ''})` : ''} il ${new Date().toLocaleDateString('it-IT')} — nessuna modifica a ricevuta/certificato/firma/importo.`

    const { error } = await supabase.from('iscrizioni').update({
      corso_id: corsoId,
      frequenza: bisettimanale ? frequenza : '2x',
      giorno_scelto: bisettimanale && frequenza === '1x' ? giornoScelto : null,
      note: nuovaNota,
    }).eq('id', iscrizione.id)

    if (error) { setErrore('Errore: ' + error.message); setSalvando(false); return }

    if (aggiungiSecondo) {
      const campiPagamento = secondoStessoPagamento
        ? {
            stato_pagamento: iscrizione.stato_pagamento,
            tipo_pagamento: iscrizione.tipo_pagamento,
            importo_dichiarato: iscrizione.importo_dichiarato,
            ricevuta_url: iscrizione.ricevuta_url,
            data_pagamento: iscrizione.data_pagamento,
          }
        : { stato_pagamento: 'in_attesa' }

      const { error: errore2 } = await supabase.from('iscrizioni').insert({
        socio_cf: socioCf,
        corso_id: corsoId2,
        stagione_id: corso2.stagione_id,
        frequenza: bisettimanale2 ? frequenza2 : '2x',
        giorno_scelto: bisettimanale2 && frequenza2 === '1x' ? giornoScelto2 : null,
        ...campiPagamento,
        stato_certificato: iscrizione.stato_certificato === 'valido' ? 'valido' : 'mancante',
        data_scadenza_certificato: iscrizione.stato_certificato === 'valido' ? iscrizione.data_scadenza_certificato : null,
        note: secondoStessoPagamento
          ? `Iscrizione aggiuntiva creata spostando "${vecchiaEtichetta}" il ${new Date().toLocaleDateString('it-IT')} — stesso pagamento già confermato sull'altra iscrizione (nessun importo aggiuntivo dovuto).`
          : `Iscrizione aggiuntiva creata spostando "${vecchiaEtichetta}" il ${new Date().toLocaleDateString('it-IT')} — imposta tu pagamento e importo con "Modifica pagamento".`,
      })
      if (errore2) { setErrore('Il primo spostamento è andato a buon fine, ma la seconda iscrizione ha dato errore: ' + errore2.message); setSalvando(false); return }
    }

    await avvisa(corsoPrima(), descrivi(corso, frequenza, bisettimanale && frequenza === '1x' ? giornoScelto : null),
      aggiungiSecondo ? `in più: ${descrivi(corso2, frequenza2, bisettimanale2 && frequenza2 === '1x' ? giornoScelto2 : null)}` : null)
    setSalvando(false)
    setAperto(false)
    onAggiornato()
  }

  if (!aperto) {
    return (
      <button onClick={apri} style={{ fontSize: 12, background: '#FEF3C7', color: '#92400E', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>
        🔄 Cambia corso
      </button>
    )
  }

  const selettoreCorso = (etichetta, valCorsoId, setValCorsoId, valFreq, setValFreq, valGiorno, setValGiorno, corsoSelezionato, giorniSing, biset, escludiId) => (
    <>
      <SceltaCorso corsi={corsi} value={valCorsoId} escludiId={escludiId} placeholder={etichetta}
        onChange={id => { setValCorsoId(id); setValFreq('2x'); setValGiorno('') }} />

      {biset && (
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 11, color: SUB, marginBottom: 4 }}>Frequenza</div>
          <div style={{ display: 'flex', gap: 6, marginBottom: giorniSing.length === 2 && valFreq === '1x' ? 8 : 0 }}>
            {['2x', '1x'].map(f => (
              <button key={f} onClick={() => { setValFreq(f); setValGiorno('') }}
                style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${valFreq === f ? '#92400E' : BD}`, background: valFreq === f ? '#FEF3C7' : 'white', color: valFreq === f ? '#92400E' : TX, fontSize: 12, cursor: 'pointer', fontWeight: valFreq === f ? 600 : 400 }}>
                {f === '2x' ? '2 volte/sett.' : '1 volta/sett.'}
              </button>
            ))}
          </div>
          {valFreq === '1x' && (
            <div style={{ display: 'flex', gap: 6 }}>
              {giorniSing.map(g => (
                <button key={g.giorno} onClick={() => setValGiorno(g.giorno)}
                  style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${valGiorno === g.giorno ? '#92400E' : BD}`, background: valGiorno === g.giorno ? '#FEF3C7' : 'white', color: valGiorno === g.giorno ? '#92400E' : TX, fontSize: 12, cursor: 'pointer', fontWeight: valGiorno === g.giorno ? 600 : 400 }}>
                  {g.giorno}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px dashed ${BD}`, background: '#FFFBEB', borderRadius: 8, padding: 10 }}>
      <div style={{ fontSize: 11.5, color: '#92400E', marginBottom: 6, fontWeight: 600 }}>Sposta su un altro corso (ricevuta/certificato/firma restano collegati)</div>
      {corsi === null ? (
        <div style={{ fontSize: 12, color: SUB }}>Caricamento corsi…</div>
      ) : (
        <>
          {selettoreCorso('Seleziona il nuovo corso', corsoId, setCorsoId, frequenza, setFrequenza, giornoScelto, setGiornoScelto, corso, giorniSingoli, bisettimanale, null)}

          {!aggiungiSecondo ? (
            <button onClick={() => setAggiungiSecondo(true)}
              style={{ fontSize: 11.5, background: 'none', border: 'none', color: '#92400E', textDecoration: 'underline', cursor: 'pointer', padding: 0, marginBottom: 10, display: 'block' }}>
              + Aggiungi un secondo corso (es. un altro giorno da un corso diverso)
            </button>
          ) : (
            <div style={{ marginTop: 4, marginBottom: 10, paddingTop: 8, borderTop: `1px dashed ${BD}` }}>
              <div style={{ fontSize: 11, color: '#92400E', marginBottom: 6 }}>
                Secondo corso — verrà creata una NUOVA iscrizione separata, da mettere a posto con "Modifica pagamento"
              </div>
              {selettoreCorso('Seleziona il secondo corso', corsoId2, setCorsoId2, frequenza2, setFrequenza2, giornoScelto2, setGiornoScelto2, corso2, giorniSingoli2, bisettimanale2, corsoId)}

              <div style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 11, color: SUB, marginBottom: 4 }}>Il pagamento di questa persona:</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => setSecondoStessoPagamento(true)}
                    style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${secondoStessoPagamento ? '#92400E' : BD}`, background: secondoStessoPagamento ? '#FEF3C7' : 'white', color: secondoStessoPagamento ? '#92400E' : TX, fontSize: 11.5, cursor: 'pointer', fontWeight: secondoStessoPagamento ? 600 : 400 }}>
                    È lo stesso già fatto (solo cambio orario)
                  </button>
                  <button onClick={() => setSecondoStessoPagamento(false)}
                    style={{ flex: 1, padding: '6px', borderRadius: 6, border: `1px solid ${!secondoStessoPagamento ? '#92400E' : BD}`, background: !secondoStessoPagamento ? '#FEF3C7' : 'white', color: !secondoStessoPagamento ? '#92400E' : TX, fontSize: 11.5, cursor: 'pointer', fontWeight: !secondoStessoPagamento ? 600 : 400 }}>
                    È un corso in più da far pagare
                  </button>
                </div>
              </div>

              <button onClick={() => { setAggiungiSecondo(false); setCorsoId2(''); setGiornoScelto2('') }}
                style={{ fontSize: 11.5, background: 'none', border: 'none', color: SUB, textDecoration: 'underline', cursor: 'pointer', padding: 0, marginBottom: 4, display: 'block' }}>
                Annulla secondo corso
              </button>
            </div>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: socioEmail ? '#374151' : SUB, margin: '0 0 8px', cursor: socioEmail ? 'pointer' : 'default' }}>
            <input type="checkbox" checked={avvisaEmail && !!socioEmail} disabled={!socioEmail} onChange={e => setAvvisaEmail(e.target.checked)} />
            {socioEmail ? <>📧 Avvisa la persona via email della variazione ({socioEmail})</> : <>📧 Nessuna email in anagrafica: la persona non verrà avvisata</>}
          </label>

          {errore && <p style={{ fontSize: 11.5, color: R, margin: '0 0 8px' }}>{errore}</p>}

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={() => setAperto(false)} style={{ flex: 1, padding: '7px', border: `1px solid ${BD}`, borderRadius: 7, background: 'white', color: SUB, fontSize: 12, cursor: 'pointer' }}>
              Annulla
            </button>
            <button onClick={conferma} disabled={salvando}
              style={{ flex: 1, padding: '7px', border: 'none', borderRadius: 7, background: '#92400E', color: 'white', fontSize: 12, fontWeight: 600, cursor: salvando ? 'default' : 'pointer' }}>
              {salvando ? 'Salvo…' : 'Conferma spostamento'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// Corregge la data di scadenza di un certificato già confermato — utile
// quando ci si accorge dopo l'accettazione che la data inserita dalla
// persona era sbagliata (es. scambiando giorno/mese, o addirittura una data
// nel passato). Caso reale: Codenotti Vittoria, scadenza inserita prima
// della data del certificato stesso (richiesto da Solomon il 02/09/2026).
function CorreggiScadenzaCertificato({ iscrizione, onAggiornato }) {
  const [aperto, setAperto] = useState(false)
  const [data, setData] = useState(iscrizione.data_scadenza_certificato || '')
  const [salvando, setSalvando] = useState(false)

  const salva = async () => {
    if (!data) return
    setSalvando(true)
    const { error } = await supabase.from('iscrizioni').update({ data_scadenza_certificato: data }).eq('id', iscrizione.id)
    setSalvando(false)
    if (error) { alert('Errore: ' + error.message); return }
    setAperto(false)
    onAggiornato()
  }

  if (!aperto) {
    return (
      <span style={{ fontSize: 11.5, color: SUB }}>
        Scad. certificato: <b>{fmtData(iscrizione.data_scadenza_certificato)}</b>{' '}
        <button onClick={() => setAperto(true)} style={{ background: 'none', border: 'none', color: '#4338CA', fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>
          ✏️ correggi
        </button>
      </span>
    )
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <input type="date" value={data} onChange={(e) => setData(e.target.value)}
        style={{ padding: '4px 6px', border: `1px solid ${BD}`, borderRadius: 6, fontSize: 11.5 }} />
      <button onClick={salva} disabled={salvando}
        style={{ background: G, color: 'white', border: 'none', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
        {salvando ? 'Salvo…' : 'Salva'}
      </button>
      <button onClick={() => { setAperto(false); setData(iscrizione.data_scadenza_certificato || '') }}
        style={{ background: 'none', border: 'none', color: SUB, fontSize: 11, cursor: 'pointer' }}>
        Annulla
      </button>
    </span>
  )
}

function ProfiloSocio({ socio, onChiudi, onAggiornato, onEliminato }) {
  const [iscrizioni, setIscrizioni] = useState(null)
  const [mostraStagionePassate, setMostraStagionePassate] = useState(false)
  const [blocco, setBlocco] = useState(socio.is_admin_blocked)
  // 02/12/2026 (caso Sabaudo): niente email automatiche sul certificato
  const [noAvvisiCert, setNoAvvisiCert] = useState(!!socio.no_avvisi_certificato)
  const salvaNoAvvisiCert = async (v) => {
    setNoAvvisiCert(v)
    const { error } = await supabase.from('soci').update({ no_avvisi_certificato: v }).eq('cf', socio.cf)
    if (error) { alert('Errore: ' + error.message); setNoAvvisiCert(!v) }
  }
  const [motivoBlocco, setMotivoBlocco] = useState(socio.blocco_motivo || '')
  const [salvandoBlocco, setSalvandoBlocco] = useState(false)
  const [nota, setNota] = useState(socio.note || '')
  const [salvandoNota, setSalvandoNota] = useState(false)
  const [notaSalvata, setNotaSalvata] = useState(false)
  const [tessera, setTessera] = useState(socio.numero_tessera || '')
  const [enteTessera, setEnteTessera] = useState(enteIniziale(socio))
  const [salvandoTessera, setSalvandoTessera] = useState(false)
  const [caricandoPdf, setCaricandoPdf] = useState(false)
  const [erroreePdf, setErrorePdf] = useState('')
  const [esitoRiconoscimento, setEsitoRiconoscimento] = useState(null) // { tipo: 'ok'|'avviso'|'errore', testo }
  const [modificaAnagrafica, setModificaAnagrafica] = useState(false)
  const [anagrafica, setAnagrafica] = useState({
    nome: socio.nome || '',
    cognome: socio.cognome || '',
    cf: socio.cf || '',
    data_nascita: socio.data_nascita || '',
    comune_nascita: socio.comune_nascita || '',
    provincia_nascita: socio.provincia_nascita || '',
    telefono: socio.telefono || '',
    email: socio.email || '',
    indirizzo: socio.indirizzo || '',
    comune_residenza: socio.comune_residenza || '',
    provincia_residenza: socio.provincia_residenza || '',
    cap: socio.cap || '',
    soprannome: socio.soprannome || '',
  })
  const [salvandoAnagrafica, setSalvandoAnagrafica] = useState(false)
  const [modaleNuovaIscrizione, setModaleNuovaIscrizione] = useState(false)
  const [eliminando, setEliminando] = useState(false)
  const [noteRapide, setNoteRapide] = useState(null) // note prese al volo da Vista Corso (tabella note_rapide)
  const [completandoNota, setCompletandoNota] = useState({})

  const caricaNoteRapide = () => {
    supabase
      .from('note_rapide')
      .select('id, testo, creata_il, completata, corsi(disciplina, sedi(nome))')
      .eq('socio_cf', socio.cf)
      .eq('completata', false)
      .order('creata_il', { ascending: false })
      .then(({ data }) => setNoteRapide(data || []))
  }

  const completaNotaRapida = async (id) => {
    setCompletandoNota(s => ({ ...s, [id]: true }))
    setNoteRapide(prev => prev.filter(n => n.id !== id))
    const { error } = await supabase.from('note_rapide').update({ completata: true, completata_il: new Date().toISOString() }).eq('id', id)
    if (error) { alert('Errore: ' + error.message); caricaNoteRapide() }
  }

  useEffect(() => {
    caricaNoteRapide()
  }, [])

  const caricaIscrizioni = () => {
    supabase
      .from('iscrizioni')
      .select(`
        id, corso_id, stagione_id, tipo_pagamento, stato_pagamento, importo_dichiarato, ricevuta_url,
        stato_certificato, data_scadenza_certificato, certificato_url, certificato_ereditato,
        data_iscrizione, note, nota_socio, firma_url, firma_genitore_url, modulo_cartaceo_url,
        frequenza, giorno_scelto, data_pagamento, verificato_il, stato_pagamento_prima_annullamento, inizio_frequenza, posto_non_conteggiato, integrazione_stato, integrazione_importo, integrazione_ricevuta_url, integrazione_data_pagamento,
        stato_pagamento_rata2, importo_rata2, ricevuta_rata2_url, data_pagamento_rata2,
        incasso_verificato_il, incasso_importo, incasso_verificato_da, incasso_metodo,
        corso_extra_settembre_id, frequenza_extra_settembre, sovrapprezzo_extra_settembre,
        corsi!iscrizioni_corso_id_fkey ( codice_corso, disciplina, nome_visualizzato, giorni_orari, ha_variante_frequenza, sedi ( nome ) ),
        stagioni ( nome, attiva )
      `)
      .eq('socio_cf', socio.cf)
      .order('data_iscrizione', { ascending: false })
      .then(({ data }) => setIscrizioni(data || []))
  }

  // Era "useState(() => {...}, [])" — un refuso preesistente: useState non
  // accetta un secondo argomento "dipendenze", quindi il secondo parametro
  // veniva silenziosamente ignorato da React. Funzionava per coincidenza
  // (la funzione veniva comunque eseguita una volta al render iniziale), ma
  // non era corretto — corretto con un vero useEffect il 29/08/2026, utile
  // ora anche per poter ricaricare le iscrizioni dopo un caricamento manuale.
  useEffect(() => {
    caricaIscrizioni()
  }, [])

  // Annulla una singola iscrizione (rimuove il socio da quel corso) senza
  // eliminarla dallo storico — la segna come "annullata", stesso stato già
  // usato in tutto il resto del sistema (capienza, limiti prove, calcolo
  // combinazioni prezzo la ignorano automaticamente). Aggiunto il 09/09/2026
  // su richiesta di Solomon: prima non esisteva un modo per togliere un socio
  // da un singolo corso senza eliminare l'intero socio (bloccato comunque se
  // ha altre iscrizioni collegate, per non perdere lo storico).
  const annullaIscrizione = async (iscrizioneId, descrizioneCorso) => {
    if (!window.confirm(`Annullare l'iscrizione a "${descrizioneCorso}"?\n\nNon viene eliminata dallo storico — resta consultabile — ma libera subito il posto nel corso e non conta più nei limiti o nel calcolo prezzi.`)) return
    // Dal 23/09/2026 si salva anche lo stato di pagamento precedente, così il
    // pulsante "↩ Ripristina" può rimettere esattamente com'era.
    const precedente = (iscrizioni || []).find(x => x.id === iscrizioneId)?.stato_pagamento || null
    const { error } = await supabase.from('iscrizioni').update({
      stato_pagamento: 'annullata',
      stato_pagamento_prima_annullamento: precedente,
      data_annullamento: new Date().toISOString(),
    }).eq('id', iscrizioneId)
    if (error) alert('Errore: ' + error.message)
    else caricaIscrizioni()
  }

  // Ripristina un'iscrizione annullata per errore (aggiunto il 23/09/2026, caso
  // reale: iscrizione annullata invece che corretta nei giorni). Firma, dati,
  // importo e documenti non vengono mai toccati dall'annullamento, quindi basta
  // riportare lo stato di pagamento a quello di prima.
  // Stato da ripristinare: quello salvato al momento dell'annullamento; per le
  // iscrizioni annullate prima di questa funzione (nessuno stato salvato) lo si
  // ricava dai dati presenti (ricevuta verificata → confermato, ricevuta caricata
  // → dichiarato, altrimenti in attesa).
  // Come tutti gli strumenti admin NON applica il limite di capienza.
  // 03/11/2026 (caso Sabaudo): l'iscrizione resta valida ma il posto non conta
  // per la capienza (iscrizioni.posto_non_conteggiato), così si può iscrivere
  // qualcun altro. Si annulla con "Riconta il posto".
  const cambiaPostoConteggiato = async (isc) => {
    const nuovo = !isc.posto_non_conteggiato
    const descrizione = `${isc.corsi?.disciplina} — ${isc.corsi?.giorni_orari || ''}`
    if (!window.confirm(nuovo
      ? `${descrizione}\n\nL'iscrizione resta valida, ma il posto non verrà più conteggiato nella capienza del corso (si libera un posto per altri). Confermi?`
      : `${descrizione}\n\nIl posto tornerà a essere conteggiato nella capienza del corso. Confermi?`)) return
    const oggi = new Date().toLocaleDateString('it-IT')
    const nota = nuovo ? `${oggi}: posto non conteggiato nella capienza` : `${oggi}: posto di nuovo conteggiato`
    const { error } = await supabase.from('iscrizioni')
      .update({ posto_non_conteggiato: nuovo, note: isc.note ? `${isc.note} | ${nota}` : nota }).eq('id', isc.id)
    if (error) { alert('Errore: ' + error.message); return }
    caricaIscrizioni()
  }

  const ripristinaIscrizione = async (isc) => {
    const descrizione = `${isc.corsi?.disciplina} — ${isc.corsi?.giorni_orari || ''} (${isc.corsi?.sedi?.nome || ''})`
    const doppione = (iscrizioni || []).find(x => x.id !== isc.id && x.corso_id === isc.corso_id &&
      x.stagione_id === isc.stagione_id && x.stato_pagamento !== 'annullata')
    if (doppione) {
      alert(`Non posso ripristinare: ${socio.nome} risulta già iscritto/a a "${descrizione}" in questa stagione con un'altra iscrizione attiva.`)
      return
    }
    let stato = isc.stato_pagamento_prima_annullamento
    if (!stato || stato === 'annullata') {
      if (isc.verificato_il && (isc.ricevuta_url || isc.data_pagamento)) stato = 'confermato'
      else if (isc.ricevuta_url) stato = 'dichiarato'
      else stato = 'in_attesa'
    }
    const etichette = { in_attesa: 'in attesa di pagamento', dichiarato: 'ricevuta da verificare', confermato: 'pagamento confermato' }
    if (!window.confirm(`Ripristinare l'iscrizione a "${descrizione}"?\n\nTorna attiva con lo stato "${etichette[stato] || stato}". Firma, dati, importo e documenti restano quelli di prima.\n\nAttenzione: il ripristino non controlla la capienza del corso.`)) return
    const notaAggiunta = `Ripristinata dalla segreteria il ${new Date().toLocaleDateString('it-IT')}.`
    const { error } = await supabase.from('iscrizioni').update({
      stato_pagamento: stato,
      stato_pagamento_prima_annullamento: null,
      data_annullamento: null,
      note: isc.note ? `${isc.note} | ${notaAggiunta}` : notaAggiunta,
    }).eq('id', isc.id)
    if (error) alert('Errore: ' + error.message)
    else caricaIscrizioni()
  }

  const salvaBlocco = async () => {
    setSalvandoBlocco(true)
    const { error } = await supabase.from('soci').update({
      is_admin_blocked: blocco,
      blocco_motivo: blocco ? motivoBlocco : null,
    }).eq('cf', socio.cf)
    setSalvandoBlocco(false)
    if (error) alert('Errore: ' + error.message)
    else onAggiornato()
  }

  // Note interne libere — mai visibili al socio, solo in segreteria. Utili per
  // documentare accordi/eccezioni verbali (es. frequenza extra non registrata
  // come iscrizione formale, per non farla rientrare nei conteggi capienza).
  const salvaNota = async () => {
    setSalvandoNota(true)
    setNotaSalvata(false)
    const { error } = await supabase.from('soci').update({ note: nota || null }).eq('cf', socio.cf)
    setSalvandoNota(false)
    if (error) alert('Errore: ' + error.message)
    else {
      setNotaSalvata(true)
      onAggiornato()
    }
  }

  const salvaTessera = async () => {
    if (tessera && !enteTessera) { alert("Scegli l'ente della tessera (Libertas o ASI) prima di salvare."); return }
    setSalvandoTessera(true)
    const { error } = await supabase.from('soci').update({ numero_tessera: tessera || null, ...scadenzaPerNuovoNumero(socio, tessera), ...(tessera ? { ente_tessera: enteTessera || null } : {}) }).eq('cf', socio.cf)
    setSalvandoTessera(false)
    if (error) alert('Errore: ' + error.message)
    else onAggiornato()
  }

  // Rimuove la tessera a chi ci ha ripensato e non si iscrive più (aggiunto il
  // 25/09/2026, caso reale). Svuota numero, ente, scadenza e PDF ufficiale, e
  // lascia una traccia nelle note interne. NON annulla la tessera sul portale
  // ASI/Libertas: quello va fatto a mano sul portale dell'ente.
  const [rimuovendoTessera, setRimuovendoTessera] = useState(false)
  const rimuoviTessera = async () => {
    const descr = [socio.numero_tessera && `n. ${socio.numero_tessera}`, socio.ente_tessera, socio.tessera_ufficiale_url && 'PDF caricato'].filter(Boolean).join(', ')
    if (!window.confirm(`Rimuovere la tessera di ${socio.nome} ${socio.cognome}${descr ? ` (${descr})` : ''}?\n\nVengono cancellati numero, ente, scadenza e il PDF della tessera: dall'area privata del socio sparisce.\n\nRicorda: se la tessera è già stata registrata sul portale ASI/Libertas, va annullata anche lì.`)) return
    setRimuovendoTessera(true)
    if (socio.tessera_ufficiale_url) {
      await supabase.storage.from(BUCKET).remove([socio.tessera_ufficiale_url]) // se il file non c'è più, pazienza
    }
    const traccia = `Tessera rimossa dalla segreteria il ${new Date().toLocaleDateString('it-IT')}${descr ? ` (era: ${descr}${socio.scadenza_tessera ? `, scad. ${fmtData(socio.scadenza_tessera)}` : ''})` : ''}.`
    const notaAggiornata = socio.note ? `${socio.note} | ${traccia}` : traccia
    const { error } = await supabase.from('soci').update({
      numero_tessera: null,
      ente_tessera: null,
      scadenza_tessera: null,
      tessera_ufficiale_url: null,
      note: notaAggiornata,
    }).eq('cf', socio.cf)
    setRimuovendoTessera(false)
    if (error) { alert('Errore: ' + error.message); return }
    setTessera('')
    setNota(notaAggiornata) // tiene allineato il riquadro "Note interne", così un "Salva nota" successivo non cancella la traccia
    onAggiornato()
  }

  // Toglie una ricevuta caricata per sbaglio (13/10/2026, caso Squassina). Se il
  // pagamento era solo "in verifica" torna "in attesa"; se era già confermato
  // (es. pagato in contanti) resta confermato. Il file si cancella solo se
  // nessun'altra iscrizione lo usa ancora. Traccia nelle note interne.
  const rimuoviRicevuta = async (i) => {
    if (!window.confirm(`Togliere la ricevuta da "${i.corsi?.disciplina || 'questa iscrizione'}"?\n\n${i.stato_pagamento === 'dichiarato' ? 'Il pagamento tornerà "in attesa" e il socio potrà caricare la ricevuta giusta dalla sua area.' : 'Lo stato del pagamento non cambia.'}\n\nIl file della ricevuta viene cancellato.`)) return
    const path = i.ricevuta_url
    const { data: altre } = await supabase.from('iscrizioni').select('id').eq('ricevuta_url', path).neq('id', i.id)
    const campi = { ricevuta_url: null }
    if (i.stato_pagamento === 'dichiarato') campi.stato_pagamento = 'in_attesa'
    const { error } = await supabase.from('iscrizioni').update(campi).eq('id', i.id)
    if (error) { alert('Errore: ' + error.message); return }
    if (!altre || altre.length === 0) {
      await supabase.storage.from(BUCKET).remove([path, percorsoOriginale(path)]) // se un file non c'è, pazienza
    }
    const traccia = `[${new Date().toLocaleDateString('it-IT')}] Ricevuta rimossa dalla segreteria (${i.corsi?.disciplina || 'iscrizione'}).`
    const notaAggiornata = socio.note ? `${socio.note} | ${traccia}` : traccia
    await supabase.from('soci').update({ note: notaAggiornata }).eq('cf', socio.cf)
    setNota(notaAggiornata)
    caricaIscrizioni()
    onAggiornato()
  }

  const salvaAnagrafica = async () => {
    const nuovoCf = anagrafica.cf.trim().toUpperCase()
    if (nuovoCf.length !== 16) { alert('Il codice fiscale deve avere 16 caratteri.'); return }
    setSalvandoAnagrafica(true)

    // Se il CF è cambiato, lo aggiorno per primo con la funzione dedicata
    // (sposta anche le iscrizioni collegate, così non si spezza nulla).
    if (nuovoCf !== socio.cf) {
      const { error: errCf } = await supabase.rpc('modifica_cf_socio', { vecchio_cf: socio.cf, nuovo_cf: nuovoCf })
      if (errCf) {
        setSalvandoAnagrafica(false)
        alert('Errore nel cambio codice fiscale: ' + errCf.message)
        return
      }
    }

    const { error } = await supabase.from('soci').update({
      nome: anagrafica.nome.trim(),
      cognome: anagrafica.cognome.trim(),
      data_nascita: anagrafica.data_nascita || null,
      comune_nascita: anagrafica.comune_nascita.trim() || null,
      provincia_nascita: anagrafica.provincia_nascita.trim() || null,
      telefono: anagrafica.telefono.trim() || null,
      email: anagrafica.email.trim().toLowerCase() || null,
      indirizzo: anagrafica.indirizzo.trim() || null,
      comune_residenza: anagrafica.comune_residenza.trim() || null,
      provincia_residenza: anagrafica.provincia_residenza.trim() || null,
      cap: anagrafica.cap.trim() || null,
      soprannome: (anagrafica.soprannome || '').trim() || null,
    }).eq('cf', nuovoCf)
    setSalvandoAnagrafica(false)
    if (error) { alert('Errore: ' + error.message); return }
    setModificaAnagrafica(false)
    onAggiornato(nuovoCf !== socio.cf ? nuovoCf : undefined)
  }

  const eliminaSocio = async () => {
    if (iscrizioni && iscrizioni.length > 0) {
      alert(`Questo socio ha ${iscrizioni.length} iscrizion${iscrizioni.length === 1 ? 'e' : 'i'} collegat${iscrizioni.length === 1 ? 'a' : 'e'}: non può essere eliminato per non perdere lo storico. Puoi eventualmente bloccarlo dalle nuove iscrizioni qui sopra.`)
      return
    }
    if (!window.confirm(`Eliminare definitivamente ${socio.nome} ${socio.cognome} (${socio.cf})?\n\nQuesta azione non può essere annullata.`)) return
    setEliminando(true)
    const { error } = await supabase.rpc('elimina_socio_senza_storico', { cf_da_eliminare: socio.cf })
    setEliminando(false)
    if (error) { alert('Errore: ' + error.message); return }
    onChiudi()
    onEliminato?.()
  }

  const caricaPdfUfficiale = async (file) => {
    if (!file) return
    setCaricandoPdf(true)
    setErrorePdf('')
    const fileCompresso = await comprimiTesseraPdf(file)
    const path = `${socio.cf}/tessera_ufficiale.pdf`
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, fileCompresso, {
      contentType: 'application/pdf',
      upsert: true,
    })
    if (upErr) {
      setErrorePdf('Errore caricamento: ' + upErr.message)
      setCaricandoPdf(false)
      return
    }
    const { error: dbErr } = await supabase.from('soci').update({ tessera_ufficiale_url: path }).eq('cf', socio.cf)
    if (dbErr) { setCaricandoPdf(false); setErrorePdf('File caricato ma errore nel salvataggio: ' + dbErr.message); return }
    await riconosciNumeroTessera(file)
    setCaricandoPdf(false)
    onAggiornato()
  }

  // ── Riconoscimento automatico del numero di tessera (05/10/2026) ──────────
  // Dopo il caricamento del PDF l'AI legge la tessera (testo + immagine) e
  // ricava numero, ente e scadenza. Si salva da solo SOLO se la tessera è
  // davvero di questo socio (stesso codice fiscale, o stesso cognome se il CF
  // non si legge) e se il campo era vuoto o uguale; se c'era già un numero
  // diverso si chiede conferma. Se l'AI non ci riesce, il PDF resta caricato
  // comunque e il numero si inserisce a mano come prima.
  const riconosciNumeroTessera = async (file) => {
    setEsitoRiconoscimento({ tipo: 'info', testo: '🔎 Leggo il numero di tessera dal PDF…' })
    try {
      const { testo, base64, tipo } = await estraiPaginaTesseraPerAI(file)
      const prompt = `Questa è la tessera associativa di un ente di promozione sportiva italiano (ASI oppure Libertas).
${testo ? `Testo estratto dal PDF (può essere disordinato): """${testo.slice(0, 3000)}"""\n` : ''}Rispondi SOLO con un oggetto JSON, senza altro testo:
{"numero_tessera": "solo il numero/codice della tessera del socio, senza prefissi come 'N.' o 'Tessera'", "ente": "ASI" oppure "Libertas" oppure null, "cognome": "...", "nome": "...", "codice_fiscale": "... o null", "scadenza": "YYYY-MM-DD o null"}
Per l'ente: se compare \"Libertas\" o il codice societa' BS481 e' \"Libertas\"; se compare \"ASI\" o il codice BS0905 e' \"ASI\". Attenzione: NON confondere il numero di tessera con il codice di affiliazione della società (es. BS0905, BS481, 98087620179) né con il codice fiscale. Se un dato non si legge con certezza usa null.`
      const res = await fetch('https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/genera-testo-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY_AI, Authorization: `Bearer ${SUPABASE_ANON_KEY_AI}` },
        body: JSON.stringify({ immagineBase64: base64, immagineTipo: tipo, userPrompt: prompt }),
      })
      const dati = await res.json()
      if (!dati.ok) throw new Error(dati.error || 'risposta AI non valida')
      const grezzo = (dati.testo || '').replace(/```json|```/g, '')
      const estratti = JSON.parse(grezzo.slice(grezzo.indexOf('{'), grezzo.lastIndexOf('}') + 1))

      const numero = String(estratti.numero_tessera || '').replace(/^(n\.?|nr\.?|tessera)\s*/i, '').trim()
      if (!numero || numero.toLowerCase() === 'null') {
        setEsitoRiconoscimento({ tipo: 'avviso', testo: 'Non sono riuscito a leggere il numero di tessera dal PDF: inseriscilo a mano.' })
        return
      }

      // È davvero la tessera di questo socio?
      const norm = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
      const cfLetto = norm(estratti.codice_fiscale)
      const cognomeLetto = norm(estratti.cognome)
      const corrisponde = cfLetto.length === 16
        ? cfLetto === norm(socio.cf)
        : (cognomeLetto && (cognomeLetto.includes(norm(socio.cognome)) || norm(socio.cognome).includes(cognomeLetto)))
      if (!corrisponde) {
        setEsitoRiconoscimento({ tipo: 'errore', testo: `⚠️ Attenzione: il PDF sembra la tessera di ${[estratti.cognome, estratti.nome].filter(Boolean).join(' ') || 'un\'altra persona'}${cfLetto ? ` (CF ${cfLetto})` : ''}, non di ${socio.cognome} ${socio.nome}. Numero letto: ${numero}. Non l'ho salvato: controlla di aver caricato il file giusto.` })
        return
      }

      const attuale = String(socio.numero_tessera || '').trim()
      if (attuale && attuale !== numero) {
        if (!window.confirm(`Dal PDF leggo il numero di tessera ${numero}${estratti.ente ? ` (${estratti.ente})` : ''}, ma nel gestionale c'è ${attuale}.\n\nVuoi sostituirlo con ${numero}?`)) {
          setEsitoRiconoscimento({ tipo: 'avviso', testo: `Numero letto dal PDF: ${numero} — lasciato invariato ${attuale} come hai scelto.` })
          return
        }
      }

      // prima le regole del numero nuovo (ente vecchio azzerato, scadenza di
      // stagione), poi l'ente letto dal PDF, che ha la precedenza
      const aggiornamento = { numero_tessera: numero, ...scadenzaPerNuovoNumero(socio, numero) }
      const enteLetto = /asi/i.test(estratti.ente || '') ? 'ASI' : /libertas/i.test(estratti.ente || '') ? 'Libertas' : null
      if (enteLetto) aggiornamento.ente_tessera = enteLetto
      const ente = aggiornamento.ente_tessera ?? socio.ente_tessera ?? null
      if (/^\d{4}-\d{2}-\d{2}$/.test(estratti.scadenza || '')) aggiornamento.scadenza_tessera = estratti.scadenza
      const { error } = await supabase.from('soci').update(aggiornamento).eq('cf', socio.cf)
      if (error) throw new Error(error.message)
      setTessera(numero)
      setEnteTessera(aggiornamento.ente_tessera || '')
      setEsitoRiconoscimento({ tipo: 'ok', testo: `✓ Numero di tessera riconosciuto e salvato: ${numero}${ente ? ` (${ente}${aggiornamento.scadenza_tessera ? `, scade ${fmtData(aggiornamento.scadenza_tessera)}` : ''})` : ''}. Controlla che sia giusto.` })
    } catch (e) {
      setEsitoRiconoscimento({ tipo: 'avviso', testo: 'Non sono riuscito a leggere il numero di tessera dal PDF (' + e.message + '): inseriscilo a mano.' })
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 100, padding: '4vh 16px', overflowY: 'auto' }} onClick={onChiudi}>
      <div style={{ background: 'white', borderRadius: 14, padding: 24, width: '100%', maxWidth: 640 }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4 }}>
          <div>
            <h2 style={{ margin: 0 }}>{socio.cognome} {socio.nome}{socio.soprannome && <span style={{ fontWeight: 400, color: SUB, fontSize: '0.8em' }}> ({socio.soprannome})</span>}</h2>
            <div style={{ fontSize: 12.5, color: SUB, fontFamily: 'monospace' }}>{socio.cf}</div>
            <SegnalazioneCF socio={socio} onAggiornato={onAggiornato} />
          </div>
          <button onClick={onChiudi} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: SUB }}>✕</button>
        </div>

        <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, margin: '14px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: modificaAnagrafica ? 10 : 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: SUB, textTransform: 'uppercase', letterSpacing: '.04em' }}>
              📅 Nato il {fmtData(socio.data_nascita)}{socio.comune_nascita ? ` a ${socio.comune_nascita}${socio.provincia_nascita ? ' (' + socio.provincia_nascita + ')' : ''}` : ''}
            </div>
            {!modificaAnagrafica && (
              <button onClick={() => setModificaAnagrafica(true)} style={{ background: 'none', border: 'none', color: G, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                ✎ Modifica
              </button>
            )}
          </div>

          {!modificaAnagrafica ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 13, color: SUB, marginTop: 8 }}>
              <div>📍 {socio.indirizzo || '—'}{socio.comune_residenza ? `, ${socio.comune_residenza}` : ''}{socio.provincia_residenza ? ` (${socio.provincia_residenza})` : ''} {socio.cap || ''}</div>
              <div>📞 {socio.telefono || '—'}
                {numeroWhatsApp(socio.telefono) && (
                  <a href={`https://wa.me/${numeroWhatsApp(socio.telefono)}`} target="_blank" rel="noreferrer" title="Apri la chat WhatsApp"
                    style={{ marginLeft: 8, fontSize: 12, background: '#DCFCE7', color: '#166534', borderRadius: 6, padding: '2px 8px', textDecoration: 'none', fontWeight: 600, whiteSpace: 'nowrap' }}>💬 WhatsApp</a>
                )}
              </div>
              <div style={{ gridColumn: 'span 2' }}>📧 {socio.email || <span style={{ color: R }}>nessuna email</span>}</div>
            </div>
          ) : (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                <input placeholder="Nome" value={anagrafica.nome} onChange={e => setAnagrafica(a => ({ ...a, nome: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
                <input placeholder="Cognome" value={anagrafica.cognome} onChange={e => setAnagrafica(a => ({ ...a, cognome: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              {/* Soprannome (12/10/2026): nome con cui la persona si fa chiamare.
                  Compare tra parentesi nelle liste e nel saluto delle email;
                  tessere, registri Libertas/ASI e documenti usano sempre il nome vero. */}
              <div style={{ marginBottom: 8 }}>
                <input placeholder="Soprannome (come si fa chiamare, es. Alba) — facoltativo" value={anagrafica.soprannome} onChange={e => setAnagrafica(a => ({ ...a, soprannome: e.target.value }))}
                  style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 4 }}>
                <input placeholder="Codice Fiscale" value={anagrafica.cf} maxLength={16}
                  onChange={e => setAnagrafica(a => ({ ...a, cf: e.target.value.toUpperCase() }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', textTransform: 'uppercase' }} />
                <input type="date" value={anagrafica.data_nascita} onChange={e => setAnagrafica(a => ({ ...a, data_nascita: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              {anagrafica.cf !== socio.cf && (
                <p style={{ fontSize: 11, color: '#B45309', marginTop: 0, marginBottom: 8 }}>
                  ⚠️ Stai cambiando il codice fiscale — verranno spostate anche tutte le sue iscrizioni collegate.
                </p>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 8 }}>
                <ComboComune value={anagrafica.comune_nascita} onChange={v => setAnagrafica(a => ({ ...a, comune_nascita: v }))}
                  onSiglaProvincia={sigla => setAnagrafica(a => ({ ...a, provincia_nascita: sigla }))} placeholder="Comune di nascita" />
                <input placeholder="Prov. nascita" value={anagrafica.provincia_nascita} maxLength={2}
                  onChange={e => setAnagrafica(a => ({ ...a, provincia_nascita: e.target.value.toUpperCase() }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', textTransform: 'uppercase' }} />
              </div>
              <div style={{ marginBottom: 8 }}>
                <input placeholder="Indirizzo" value={anagrafica.indirizzo} onChange={e => setAnagrafica(a => ({ ...a, indirizzo: e.target.value }))}
                  style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
                <ComboComune value={anagrafica.comune_residenza} onChange={v => setAnagrafica(a => ({ ...a, comune_residenza: v }))}
                  onSiglaProvincia={sigla => setAnagrafica(a => ({ ...a, provincia_residenza: sigla }))} placeholder="Comune di residenza" />
                {/* Campo provincia SEMPRE visibile e modificabile a mano — prima
                    veniva compilato solo in automatico quando si sceglieva un
                    comune dal menu di ComboComune, ma digitando un comune a
                    testo libero (es. correggendo un dato sporco) la provincia
                    restava vuota senza che ce ne si accorgesse. Caso reale:
                    Shqepa Besjana, corretta a mano il 15/09/2026 senza che la
                    provincia venisse compilata di conseguenza. */}
                <input placeholder="Prov." value={anagrafica.provincia_residenza} maxLength={2}
                  onChange={e => setAnagrafica(a => ({ ...a, provincia_residenza: e.target.value.toUpperCase() }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', textTransform: 'uppercase' }} />
                <input placeholder="CAP" value={anagrafica.cap} onChange={e => setAnagrafica(a => ({ ...a, cap: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
                <input placeholder="Telefono" value={anagrafica.telefono} onChange={e => setAnagrafica(a => ({ ...a, telefono: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
                <input placeholder="Email" type="email" value={anagrafica.email} onChange={e => setAnagrafica(a => ({ ...a, email: e.target.value }))}
                  style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => {
                  setModificaAnagrafica(false)
                  setAnagrafica({ nome: socio.nome || '', cognome: socio.cognome || '', cf: socio.cf || '', data_nascita: socio.data_nascita || '', comune_nascita: socio.comune_nascita || '', provincia_nascita: socio.provincia_nascita || '', telefono: socio.telefono || '', email: socio.email || '', indirizzo: socio.indirizzo || '', comune_residenza: socio.comune_residenza || '', provincia_residenza: socio.provincia_residenza || '', cap: socio.cap || '', soprannome: socio.soprannome || '' })
                }}
                  style={{ background: 'white', border: `1px solid ${BD}`, borderRadius: 7, padding: '7px 12px', fontSize: 12.5, cursor: 'pointer', color: SUB }}>
                  Annulla
                </button>
                <button onClick={salvaAnagrafica} disabled={salvandoAnagrafica}
                  style={{ background: G, color: 'white', border: 'none', borderRadius: 7, padding: '7px 14px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
                  {salvandoAnagrafica ? 'Salvo...' : 'Salva'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <label style={{ fontSize: 11, color: SUB, display: 'block', marginBottom: 3 }}>N. tessera</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input value={tessera} onChange={e => setTessera(e.target.value)}
                style={{ width: 110, padding: '6px 8px', borderRadius: 6, border: `1px solid ${BD}`, fontSize: 13 }} />
              <select value={enteTessera} onChange={e => setEnteTessera(e.target.value)} aria-label="Ente della tessera"
                style={{ padding: '6px 8px', borderRadius: 6, border: `1px solid ${enteTessera ? BD : '#F59E0B'}`, fontSize: 13, background: 'white' }}>
                <option value="">Ente…</option>
                {ENTI_TESSERA.map(e => <option key={e} value={e}>{e}</option>)}
              </select>
              <button onClick={salvaTessera} disabled={salvandoTessera} style={{ background: GL, border: 'none', borderRadius: 6, padding: '6px 10px', fontSize: 12, cursor: 'pointer' }}>
                {salvandoTessera ? '...' : 'Salva'}
              </button>
            </div>
          </div>
          {socio.ente_tessera && (
            <div style={{ fontSize: 12.5, color: SUB }}>
              {socio.ente_tessera} · scade {fmtData(socio.scadenza_tessera)}
            </div>
          )}
          <button onClick={async () => {
              const stato = statoTessera(socio)
              if (stato !== 'valida' && !window.confirm(stato === 'mancante'
                ? 'Questa persona non ha ancora un numero di tessera: la tessera uscirà senza numero. Stampare comunque?'
                : `Il numero di tessera registrato è della stagione passata (scaduto il ${fmtData(socio.scadenza_tessera)}). Stampare comunque?`)) return
              try { await scaricaTesseraPdf(socio) } catch (e) { alert('Non è stato possibile preparare la tessera: ' + e.message) }
            }}
            style={{ background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 8, padding: '7px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
            🪪 Stampa tessera associativa
          </button>
          {(socio.numero_tessera || socio.ente_tessera || socio.scadenza_tessera || socio.tessera_ufficiale_url) && (
            <button onClick={rimuoviTessera} disabled={rimuovendoTessera}
              title="Per chi ci ha ripensato e non si iscrive più"
              style={{ background: '#FEE2E2', color: '#B91C1C', border: 'none', borderRadius: 8, padding: '7px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
              {rimuovendoTessera ? 'Rimuovo…' : '🗑️ Rimuovi tessera'}
            </button>
          )}
        </div>

        <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>📄 Tessera (PDF da ASI/Libertas)</div>
          {socio.tessera_ufficiale_url ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: G }}>✓ Caricata — visibile nell'area privata del socio</span>
              <button onClick={() => apriDocumento(socio.tessera_ufficiale_url)} style={{ background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, cursor: 'pointer' }}>👁️ Apri</button>
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: SUB, marginBottom: 8 }}>Non ancora caricata.</div>
          )}
          <div style={{ marginTop: 8 }}>
            <input type="file" accept="application/pdf" onChange={e => caricaPdfUfficiale(e.target.files[0])} style={{ fontSize: 12.5 }} />
            {caricandoPdf && <span style={{ fontSize: 12, color: SUB, marginLeft: 8 }}>Carico...</span>}
          </div>
          {erroreePdf && <div style={{ color: R, fontSize: 12, marginTop: 6 }}>{erroreePdf}</div>}
          {esitoRiconoscimento && (
            <div style={{ fontSize: 12, marginTop: 6, fontWeight: 600,
              color: esitoRiconoscimento.tipo === 'ok' ? G : esitoRiconoscimento.tipo === 'errore' ? R : esitoRiconoscimento.tipo === 'avviso' ? '#B45309' : SUB }}>
              {esitoRiconoscimento.testo}
            </div>
          )}
          <div style={{ fontSize: 11, color: SUB, marginTop: 6 }}>Caricare il nuovo PDF sovrascrive quello dell'anno precedente. Il numero di tessera viene letto e salvato in automatico.</div>
        </div>

        <div style={{ background: noAvvisiCert ? '#FFF7ED' : '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" checked={noAvvisiCert} onChange={e => salvaNoAvvisiCert(e.target.checked)} />
            🔕 Sospendi le email automatiche sul certificato medico
          </label>
          <div style={{ fontSize: 11.5, color: SUB, marginTop: 4 }}>
            Niente promemoria "certificato mancante", "in scadenza" o "scaduto". Si salva subito. Le iscrizioni con "Non contare il posto" sono già escluse in automatico.
          </div>
        </div>

        <div style={{ background: blocco ? RL : '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, marginBottom: blocco ? 8 : 0 }}>
            <input type="checkbox" checked={blocco} onChange={e => setBlocco(e.target.checked)} />
            Blocca nuove iscrizioni per questo socio
          </label>
          {blocco && (
            <>
              <input
                value={motivoBlocco}
                onChange={e => setMotivoBlocco(e.target.value)}
                placeholder="Motivo (es. certificato medico scaduto)"
                style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, marginTop: 6, boxSizing: 'border-box' }}
              />
            </>
          )}
          <button onClick={salvaBlocco} disabled={salvandoBlocco} style={{ marginTop: 8, background: blocco ? R : G, color: 'white', border: 'none', borderRadius: 7, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer', fontWeight: 600 }}>
            {salvandoBlocco ? 'Salvo...' : 'Salva'}
          </button>
        </div>

        {noteRapide && noteRapide.length > 0 && (
          <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10, padding: 12, marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#92400E' }}>📝 Note da Vista Corso</div>
            <div style={{ fontSize: 11.5, color: '#92400E', marginBottom: 8 }}>
              Prese al volo in palestra col tablet. Segnale fatte per farle sparire da qui e dalla pagina "Note".
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {noteRapide.map(n => (
                <div key={n.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: 'white', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 10px', opacity: completandoNota[n.id] ? 0.5 : 1 }}>
                  <button
                    onClick={() => completaNotaRapida(n.id)}
                    title="Segna come fatta"
                    style={{ width: 18, height: 18, borderRadius: 5, border: '1.5px solid #FBBF24', background: '#FFFBEB', cursor: 'pointer', flexShrink: 0, marginTop: 1 }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, color: TX }}>{n.testo}</div>
                    {n.corsi?.disciplina && (
                      <div style={{ fontSize: 11, color: SUB, marginTop: 2 }}>
                        {n.corsi.disciplina}{n.corsi?.sedi?.nome ? ` (${n.corsi.sedi.nome})` : ''}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>📝 Note interne</div>
          <div style={{ fontSize: 11.5, color: SUB, marginBottom: 8 }}>Visibili solo in segreteria, il socio non le vede mai. Utili per accordi o eccezioni non formalizzate come iscrizione (es. "frequenta anche il giovedì a settembre, accordo verbale — non conteggiato").</div>
          <textarea
            value={nota}
            onChange={e => { setNota(e.target.value); setNotaSalvata(false) }}
            placeholder="Scrivi qui una nota..."
            rows={3}
            style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit', resize: 'vertical' }}
          />
          <button onClick={salvaNota} disabled={salvandoNota} style={{ marginTop: 8, background: G, color: 'white', border: 'none', borderRadius: 7, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer', fontWeight: 600 }}>
            {salvandoNota ? 'Salvo...' : 'Salva nota'}
          </button>
          {notaSalvata && <span style={{ marginLeft: 8, fontSize: 12, color: G }}>✓ Salvata</span>}
        </div>

        <DocumentiInterni socio={socio} />

        <InviiRapidi socio={socio} iscrizioni={iscrizioni} />

        <SezioneEmail socio={socio} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontSize: 14, margin: 0 }}>Iscrizioni</h3>
          <button onClick={() => setModaleNuovaIscrizione(true)}
            style={{ background: GL, color: G, border: 'none', borderRadius: 8, padding: '6px 12px', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' }}>
            + Nuova iscrizione
          </button>
        </div>
        {!iscrizioni && <p style={{ color: SUB, fontSize: 13 }}>Caricamento...</p>}
        {iscrizioni && iscrizioni.length === 0 && <p style={{ color: SUB, fontSize: 13 }}>Nessuna iscrizione trovata.</p>}
        {iscrizioni && iscrizioni.length > 0 && (() => {
          const passate = iscrizioni.filter((i) => !i.stagioni?.attiva)
          const iscrizioniDaMostrare = mostraStagionePassate ? iscrizioni : iscrizioni.filter((i) => i.stagioni?.attiva)
          return (
            <>
              {passate.length > 0 && (
                <button
                  onClick={() => setMostraStagionePassate((v) => !v)}
                  style={{ fontSize: 12, background: 'none', border: 'none', color: SUB, textDecoration: 'underline', cursor: 'pointer', padding: 0, marginBottom: 10, display: 'block' }}
                >
                  {mostraStagionePassate
                    ? '▲ Nascondi le stagioni passate'
                    : `▼ Mostra anche le stagioni passate (${passate.length})`}
                </button>
              )}
              {iscrizioniDaMostrare.length === 0 && (
                <p style={{ color: SUB, fontSize: 13 }}>Nessuna iscrizione nella stagione attiva.</p>
              )}
              {iscrizioniDaMostrare.map(i => (
          <div key={i.id} style={{ border: `1px solid ${BD}`, borderRadius: 10, padding: 12, marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{i.corsi?.disciplina} — {giorniOrariVisualizzati(i.corsi, i.frequenza, i.giorno_scelto)}</div>
                <div style={{ fontSize: 12, color: SUB }}>{i.corsi?.sedi?.nome} · Stagione {i.stagioni?.nome}{i.stagioni?.attiva ? ' (attiva)' : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <BadgePagamento stato={i.stato_pagamento} />
                {/* Tipo di quota (17/12/2026, richiesta di Solomon): annuale o quadrimestrale a colpo d'occhio */}
                {i.tipo_pagamento && (
                  <span title={i.importo_dichiarato ? `Importo dichiarato: ${Number(i.importo_dichiarato).toFixed(2).replace('.', ',')} €` : undefined}
                    style={{ background: i.tipo_pagamento === 'annuale' ? '#EDE9FE' : '#FFEDD5', color: i.tipo_pagamento === 'annuale' ? '#5B21B6' : '#9A3412',
                      borderRadius: 20, padding: '2px 9px', fontSize: 11.5, fontWeight: 600 }}>
                    {i.tipo_pagamento === 'annuale' ? '📅 Annuale' : i.tipo_pagamento === 'quad1' ? '½ 1° quadrimestre' : i.tipo_pagamento === 'quad2' ? '½ Da gennaio' : i.tipo_pagamento}
                    {i.importo_dichiarato ? ` · ${Number(i.importo_dichiarato).toLocaleString('it-IT')} €` : ''}
                    {i.tipo_pagamento === 'quad1' && (i.stato_pagamento_rata2 === 'confermato' ? ' · 2ª rata ✓' : i.stato_pagamento_rata2 === 'dichiarato' ? ' · 2ª rata in verifica' : '')}
                  </span>
                )}
                {/* Controllo interno dall'estratto conto (pagina Controllo pagamenti):
                    NON cambia lo stato del pagamento, dice solo che i soldi sono arrivati */}
                {i.incasso_verificato_il && (
                  <span title={`${i.incasso_metodo && i.incasso_metodo !== 'bonifico' ? 'Incasso segnato a mano dalla segreteria' : 'Bonifico trovato sull\'estratto conto'}${i.incasso_importo ? `: ${Number(i.incasso_importo).toFixed(2).replace('.', ',')} €` : ''}${i.incasso_verificato_da ? ` — verificato da ${i.incasso_verificato_da}` : ''}`}
                    style={{ background: '#DBEAFE', color: '#1D4ED8', borderRadius: 20, padding: '2px 9px', fontSize: 11.5, fontWeight: 600 }}>
                    {({ contanti: '💵 Pagato in contanti', carta: '💳 Pagato con carta', bollettino: '📮 Pagato con bollettino' })[i.incasso_metodo] || '🏦 Incasso verificato'} {i.incasso_verificato_il.split('-').reverse().join('/')}
                  </span>
                )}
                <BadgeCertificato stato={i.stato_certificato} scadenza={i.data_scadenza_certificato} />
              </div>
            </div>
            {i.certificato_ereditato && (
              <button
                onClick={async () => {
                  await supabase.from('iscrizioni').update({ certificato_ereditato: false }).eq('id', i.id)
                  caricaIscrizioni()
                }}
                title="Clicca dopo averlo controllato: il certificato mostrato qui è stato caricato in una stagione precedente ed è stato riportato avanti in automatico perché ancora valido oltre l'inizio di questo corso."
                style={{ marginTop: 6, fontSize: 11.5, padding: '4px 9px', borderRadius: 7, border: '1px solid #FDE68A',
                  background: '#FEF3C7', color: '#92400E', cursor: 'pointer', display: 'inline-block' }}>
                🔁 Certificato ereditato dalla stagione precedente — verificalo tu la prima volta
              </button>
            )}
            {i.stato_certificato === 'valido' && (
              <div style={{ marginTop: 6 }}>
                <CorreggiScadenzaCertificato iscrizione={i} onAggiornato={caricaIscrizioni} />
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
              {i.ricevuta_url && <button onClick={() => apriDocumento(i.ricevuta_url)} style={{ fontSize: 12, background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>👁️ Ricevuta</button>}
              {i.ricevuta_url && <button onClick={() => apriOriginale(i.ricevuta_url)} title="Foto originale, prima del ritaglio" style={{ fontSize: 11.5, background: 'none', color: SUB, border: 'none', padding: '5px 2px', cursor: 'pointer', textDecoration: 'underline' }}>originale</button>}
              {i.ricevuta_rata2_url && <button onClick={() => apriDocumento(i.ricevuta_rata2_url)} title={`2ª rata${i.importo_rata2 ? ' — ' + Number(i.importo_rata2).toFixed(2).replace('.', ',') + ' €' : ''}${i.stato_pagamento_rata2 ? ' (' + i.stato_pagamento_rata2 + ')' : ''}`} style={{ fontSize: 12, background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>👁️ Ricevuta 2ª rata</button>}
              {i.integrazione_ricevuta_url && <button onClick={() => apriDocumento(i.integrazione_ricevuta_url)} title={`Integrazione${i.integrazione_importo ? ' — ' + Number(i.integrazione_importo).toFixed(2).replace('.', ',') + ' €' : ''}${i.integrazione_data_pagamento ? ', pagata il ' + i.integrazione_data_pagamento.split('-').reverse().join('/') : ''}`} style={{ fontSize: 12, background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>👁️ Ricevuta integrazione{i.integrazione_importo ? ` (${Number(i.integrazione_importo).toFixed(2).replace('.', ',')} €${i.integrazione_stato === 'confermato' ? ' ✓' : ''})` : ''}</button>}
              {i.ricevuta_url && <button onClick={() => rimuoviRicevuta(i)} title="Togli la ricevuta (caricata per sbaglio)" style={{ fontSize: 12, background: '#FEF2F2', color: '#B91C1C', border: 'none', borderRadius: 6, padding: '5px 9px', cursor: 'pointer' }}>🗑️ Togli ricevuta</button>}
              {/* 16/10/2026: anche un pagamento già confermato SENZA ricevuta (es. iscrizioni
                  da modulo cartaceo inserite come "Confermato") può ricevere la ricevuta cartacea
                  fotografata dopo — prima il pulsante spariva appena l'iscrizione era confermata. */}
              {(i.stato_pagamento !== 'confermato' || !i.ricevuta_url) && (
                <CaricaDocumentoManuale iscrizione={i} socio={socio} tipo="ricevuta" onAggiornato={caricaIscrizioni}
                  altre={(iscrizioni || []).filter(x => x.id !== i.id && x.stagione_id === i.stagione_id
                    && x.stato_pagamento !== 'annullata' && (x.stato_pagamento !== 'confermato' || !x.ricevuta_url))} />
              )}
              {i.certificato_url && <button onClick={() => apriDocumento(i.certificato_url)} style={{ fontSize: 12, background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer' }}>👁️ Certificato</button>}
              {i.certificato_url && <button onClick={() => apriOriginale(i.certificato_url)} title="Foto originale, prima del ritaglio" style={{ fontSize: 11.5, background: 'none', color: SUB, border: 'none', padding: '5px 2px', cursor: 'pointer', textDecoration: 'underline' }}>originale</button>}
              {i.certificato_url && <ModificaScadenzaCertificato iscrizione={i} iscrizioni={iscrizioni} onAggiornato={caricaIscrizioni} />}
              {/* 09/11/2026 (caso Braga): come per la ricevuta, anche un certificato già
                  segnato valido ma SENZA file (es. consegnato a mano e registrato prima della
                  foto) deve poter ricevere la foto — prima il pulsante non compariva. */}
              {(certificatoStatoEffettivo(i.stato_certificato, i.data_scadenza_certificato) !== 'valido' || !i.certificato_url || certificatoInScadenzaAdmin(i)) && (
                <CaricaDocumentoManuale iscrizione={i} socio={socio} tipo="certificato" onAggiornato={caricaIscrizioni}
                  altre={(iscrizioni || []).filter(x => x.id !== i.id && x.stagione_id === i.stagione_id
                    && x.stato_pagamento !== 'annullata'
                    && (certificatoStatoEffettivo(x.stato_certificato, x.data_scadenza_certificato) !== 'valido' || !x.certificato_url))} />
              )}
              {(i.firma_url || i.firma_genitore_url) ? (
                <button onClick={() => generaPdfDomandaAdesione({ socio, iscrizione: i, corso: i.corsi }).catch(err => alert("Impossibile generare il PDF: " + err.message))}
                  style={{ fontSize: 12, background: GL, color: G, border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontWeight: 600 }}>
                  📄 Scarica modulo firmato
                </button>
              ) : (
                <AllegaModuloCartaceo iscrizione={i} socioCf={socio.cf} onAggiornato={caricaIscrizioni} />
              )}
            </div>
            <div style={{ marginTop: 8 }}>
              <ReinviaEmailConferma
                iscrizione={i}
                socio={socio}
                altreIscrizioniStessaStagione={iscrizioni.filter(
                  (altra) => altra.id !== i.id && altra.stagione_id === i.stagione_id && altra.stato_pagamento !== 'annullata'
                )}
              />
              {['in_attesa', 'rifiutato', 'dichiarato'].includes(i.stato_pagamento) && (() => {
                // 07/10/2026: vale anche se il corso già attivo ha la ricevuta ancora "in verifica"
                const confermate = iscrizioni.filter(a => a.id !== i.id && a.stagione_id === i.stagione_id && ['confermato', 'dichiarato'].includes(a.stato_pagamento))
                return confermate.length > 0 ? <RichiestaIntegrazione iscrizione={i} socio={socio} altreConfermate={confermate} /> : null
              })()}
              {['in_attesa', 'rifiutato', 'dichiarato'].includes(i.stato_pagamento) && i.tipo_pagamento !== 'quad2' && (
                <PartenzaMeseProssimo iscrizione={i} socio={socio} tutte={iscrizioni} onAggiornato={caricaIscrizioni} />
              )}
            </div>
            {i.inizio_frequenza && (
              <div style={{ fontSize: 12, color: '#92400E', background: '#FEF3C7', borderRadius: 6, padding: '3px 8px', marginTop: 6, display: 'inline-block', fontWeight: 600 }}>
                📅 Frequenza dal {i.inizio_frequenza.split('-').reverse().join('/')}
              </div>
            )}
            {i.posto_non_conteggiato && i.stato_pagamento !== 'annullata' && (
              <div style={{ fontSize: 12, color: '#475569', background: '#E2E8F0', borderRadius: 6, padding: '3px 8px', marginTop: 6, display: 'inline-block', fontWeight: 600 }}>
                ⏸ Posto non conteggiato nella capienza
              </div>
            )}
            {i.note && <div style={{ fontSize: 11.5, color: SUB, marginTop: 6, fontStyle: 'italic' }}>{i.note}</div>}
            <NotaVisibileSocio iscrizione={i} />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <CambiaCorso iscrizione={i} socioCf={socio.cf} socioEmail={socio.email} socioNome={socio.soprannome || socio.nome} onAggiornato={caricaIscrizioni} />
              <ModificaPagamento iscrizione={i} onAggiornato={caricaIscrizioni} />
              <AggiungiExtraSettembre iscrizione={i} onAggiornato={caricaIscrizioni} />
              {['confermato', 'dichiarato'].includes(i.stato_pagamento) && i.frequenza === '1x' && i.giorno_scelto && i.corsi?.ha_variante_frequenza
                && !['in_attesa', 'dichiarato'].includes(i.integrazione_stato) && (
                <AggiungiAltroGiorno iscrizione={i} socio={socio} onAggiornato={caricaIscrizioni} />
              )}
              {i.stato_pagamento !== 'annullata' && (
                <button
                  onClick={() => cambiaPostoConteggiato(i)}
                  title="L'iscrizione resta valida, ma il suo posto non conta per i limiti di capienza (es. assenza temporanea)"
                  style={{ fontSize: 12, background: '#F1F5F9', color: '#334155', border: 'none', borderRadius: 8, padding: '6px 10px', fontWeight: 600, cursor: 'pointer' }}>
                  {i.posto_non_conteggiato ? '▶ Riconta il posto' : '⏸ Non contare il posto'}
                </button>
              )}
              {i.stato_pagamento === 'annullata' ? (
                <button
                  onClick={() => ripristinaIscrizione(i)}
                  title="Riporta attiva questa iscrizione annullata per errore"
                  style={{ fontSize: 12, background: GL, color: G, border: 'none', borderRadius: 8, padding: '6px 10px', fontWeight: 600, cursor: 'pointer' }}>
                  ↩ Ripristina iscrizione
                </button>
              ) : (
                <button
                  onClick={() => annullaIscrizione(i.id, `${i.corsi?.disciplina} — ${i.corsi?.sedi?.nome || ''}`)}
                  style={{ fontSize: 12, background: RL, color: R, border: 'none', borderRadius: 8, padding: '6px 10px', fontWeight: 600, cursor: 'pointer' }}>
                  🚫 Annulla iscrizione
                </button>
              )}
            </div>
          </div>
        ))}
            </>
          )
        })()}

        <button onClick={eliminaSocio} disabled={eliminando}
          style={{ width: '100%', marginTop: 18, padding: '9px', background: RL, border: `1px solid ${R}44`, borderRadius: 9, fontSize: 12.5, fontWeight: 600, color: R, cursor: 'pointer' }}>
          {eliminando ? 'Elimino…' : '🗑 Elimina socio'}
        </button>
        {iscrizioni && iscrizioni.length > 0 && (
          <p style={{ fontSize: 11, color: SUB, marginTop: 4, textAlign: 'center' }}>
            Non eliminabile: ha {iscrizioni.length} iscrizion{iscrizioni.length === 1 ? 'e' : 'i'} collegat{iscrizioni.length === 1 ? 'a' : 'e'}. Puoi bloccarlo dalle nuove iscrizioni qui sopra.
          </p>
        )}
      </div>

      {modaleNuovaIscrizione && (
        <ModaleNuovaIscrizione
          socio={socio}
          corsiEsclusi={(iscrizioni || [])
            .filter(i => i.stagioni?.attiva && i.stato_pagamento !== 'annullata')
            .map(i => i.corso_id)}
          onClose={() => setModaleNuovaIscrizione(false)}
          onSalvato={() => { setModaleNuovaIscrizione(false); onAggiornato() }}
        />
      )}
    </div>
  )
}

// ─── Documenti interni (13/10/2026) ─────────────────────────────────────────
// Foto o PDF caricati dalla segreteria su un socio (annotazioni su un foglio,
// accordi, documenti vari) visibili SOLO qui: tabella soci_documenti_interni
// (RLS solo admin), file in documenti-soci/CF/interni/. L'Area Tesserati non
// li legge mai.
function DocumentiInterni({ socio }) {
  const [docs, setDocs] = useState(null)
  const [aperto, setAperto] = useState(false)
  const [documento, setDocumento] = useState(null)
  const [descrizione, setDescrizione] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [chiaveCampo, setChiaveCampo] = useState(0)

  const carica = async () => {
    const { data, error } = await supabase.from('soci_documenti_interni').select('*').eq('socio_cf', socio.cf).order('created_at', { ascending: false })
    if (error) { console.error(error.message); setDocs([]); return }
    setDocs(data || [])
  }
  useEffect(() => { carica() }, [socio.cf])

  const salva = async () => {
    if (!documento) { alert('Scegli prima una foto o un PDF.'); return }
    setSalvando(true)
    const up = await caricaSuStorage(supabase, `${socio.cf}/interni/documento_${Date.now()}`, documento)
    if (up.errore) { setSalvando(false); alert('Errore caricamento: ' + up.errore); return }
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('soci_documenti_interni').insert({
      socio_cf: socio.cf, percorso: up.percorso, descrizione: descrizione.trim() || null, caricato_da: user?.email || null,
    })
    setSalvando(false)
    if (error) { alert('Errore: ' + error.message); return }
    setDocumento(null); setDescrizione(''); setChiaveCampo(k => k + 1); setAperto(false)
    carica()
  }

  const elimina = async (d) => {
    if (!window.confirm(`Eliminare questo documento interno${d.descrizione ? ` ("${d.descrizione}")` : ''}?`)) return
    const { error } = await supabase.from('soci_documenti_interni').delete().eq('id', d.id)
    if (error) { alert('Errore: ' + error.message); return }
    await supabase.storage.from(BUCKET).remove([d.percorso, percorsoOriginale(d.percorso)])
    carica()
  }

  return (
    <div style={{ background: '#F8FAFC', borderRadius: 10, padding: 12, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>📎 Documenti interni {docs && docs.length > 0 && <span style={{ color: SUB, fontWeight: 400 }}>({docs.length})</span>}</div>
        {!aperto && <button onClick={() => setAperto(true)} style={{ background: 'white', color: G, border: `1px solid ${G}`, borderRadius: 7, padding: '5px 10px', fontSize: 12, cursor: 'pointer', fontWeight: 600 }}>+ Aggiungi documento</button>}
      </div>
      <div style={{ fontSize: 11.5, color: SUB, margin: '4px 0 8px' }}>Foto o PDF visibili solo in segreteria (es. un'annotazione su un foglio): il socio non li vede.</div>

      {aperto && (
        <div style={{ background: 'white', border: `1px solid ${BD}`, borderRadius: 8, padding: 10, marginBottom: 8 }}>
          <CampoDocumento key={chiaveCampo} onChange={setDocumento} colore={G} />
          <input value={descrizione} onChange={e => setDescrizione(e.target.value)} placeholder="Descrizione (es. accordo pagamento scritto a mano)"
            style={{ width: '100%', marginTop: 8, padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button onClick={salva} disabled={salvando || !documento} style={{ background: G, color: 'white', border: 'none', borderRadius: 7, padding: '6px 12px', fontSize: 12.5, cursor: documento ? 'pointer' : 'not-allowed', fontWeight: 600, opacity: documento ? 1 : 0.5 }}>
              {salvando ? 'Carico…' : 'Salva documento'}
            </button>
            <button onClick={() => { setAperto(false); setDocumento(null); setDescrizione(''); setChiaveCampo(k => k + 1) }} style={{ background: 'white', color: SUB, border: `1px solid ${BD}`, borderRadius: 7, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer' }}>Annulla</button>
          </div>
        </div>
      )}

      {docs && docs.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {docs.map(d => (
            <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: `1px solid ${BD}`, borderRadius: 7, padding: '6px 9px', fontSize: 12.5 }}>
              <button onClick={() => apriDocumento(d.percorso)} style={{ background: '#EEF2FF', color: '#4338CA', border: 'none', borderRadius: 6, padding: '4px 9px', cursor: 'pointer', fontSize: 12 }}>👁️ Apri</button>
              <div style={{ flex: 1 }}>
                {d.descrizione || <span style={{ color: SUB }}>Senza descrizione</span>}
                <div style={{ fontSize: 11, color: SUB }}>{new Date(d.created_at).toLocaleDateString('it-IT')}{d.caricato_da ? ` · ${d.caricato_da}` : ''}</div>
              </div>
              <button onClick={() => elimina(d)} title="Elimina" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 14 }}>🗑️</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ModaleNuovoSocio({ onClose, onCreato }) {
  const [dati, setDati] = useState({
    cf: '', nome: '', cognome: '', data_nascita: '', sesso: 'F',
    comune_nascita: '', provincia_nascita: '', indirizzo: '', comune_residenza: '',
    provincia_residenza: '', cap: '', telefono: '', email: '',
    minorenne: false, nome_genitore: '', cognome_genitore: '', cf_genitore: '',
  })
  const [errore, setErrore] = useState('')
  const [salvando, setSalvando] = useState(false)

  const set = (campo) => (e) => setDati(d => ({ ...d, [campo]: e.target.value }))

  const salva = async () => {
    setErrore('')
    const cf = dati.cf.trim().toUpperCase()
    if (cf.length !== 16) { setErrore('Il codice fiscale deve avere 16 caratteri.'); return }
    if (!dati.nome.trim() || !dati.cognome.trim()) { setErrore('Nome e cognome sono obbligatori.'); return }
    if (dati.minorenne && (!dati.nome_genitore.trim() || !dati.cognome_genitore.trim())) {
      setErrore('Per un minorenne servono nome e cognome del genitore/tutore.'); return
    }

    setSalvando(true)
    const { data: esistente } = await supabase.from('soci').select('cf').eq('cf', cf).maybeSingle()
    if (esistente) {
      setSalvando(false)
      setErrore('Esiste già un socio con questo codice fiscale — cercalo invece di crearne uno nuovo.')
      return
    }

    const { data: nuovo, error } = await supabase.from('soci').insert({
      cf,
      nome: dati.nome.trim(),
      cognome: dati.cognome.trim(),
      data_nascita: dati.data_nascita || null,
      sesso: dati.sesso || null,
      comune_nascita: dati.comune_nascita || null,
      provincia_nascita: dati.provincia_nascita || null,
      indirizzo: dati.indirizzo || null,
      comune_residenza: dati.comune_residenza || null,
      provincia_residenza: dati.provincia_residenza || null,
      cap: dati.cap || null,
      telefono: dati.telefono || null,
      email: dati.email.trim().toLowerCase() || null,
      nome_genitore: dati.minorenne ? dati.nome_genitore.trim() : null,
      cognome_genitore: dati.minorenne ? dati.cognome_genitore.trim() : null,
      cf_genitore: dati.minorenne ? (dati.cf_genitore.trim().toUpperCase() || null) : null,
    }).select().single()
    setSalvando(false)
    if (error) { setErrore('Errore: ' + error.message); return }
    onCreato(nuovo)
  }

  const campo = (placeholder, chiave, extra = {}) => (
    <input placeholder={placeholder} value={dati[chiave]} onChange={set(chiave)}
      style={{ padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, boxSizing: 'border-box', width: '100%' }} {...extra} />
  )

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 200, padding: '4vh 16px', overflowY: 'auto' }} onClick={onClose}>
      <div style={{ background: 'white', borderRadius: 14, padding: 24, width: '100%', maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Nuovo socio</h3>
        <p style={{ fontSize: 12.5, color: SUB, marginTop: -6, marginBottom: 14 }}>
          Crea la scheda anagrafica — per iscriverlo subito a un corso puoi farlo dopo, dal suo profilo.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
          {campo('Nome *', 'nome')}
          {campo('Cognome *', 'cognome')}
        </div>
        <div style={{ marginBottom: 8 }}>
          {campo('Codice Fiscale *', 'cf', { maxLength: 16, style: { textTransform: 'uppercase' } })}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 8 }}>
          <div>
            <label style={{ fontSize: 11, color: SUB }}>Data di nascita</label>
            {campo('', 'data_nascita', { type: 'date' })}
          </div>
          <div>
            <label style={{ fontSize: 11, color: SUB }}>Sesso</label>
            <select value={dati.sesso} onChange={set('sesso')} style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13 }}>
              <option value="F">F</option>
              <option value="M">M</option>
            </select>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 8 }}>
          <ComboComune value={dati.comune_nascita} onChange={v => setDati(d => ({ ...d, comune_nascita: v }))}
            onSiglaProvincia={sigla => setDati(d => ({ ...d, provincia_nascita: sigla }))} placeholder="Comune di nascita" />
          {campo('Prov.', 'provincia_nascita', { maxLength: 2, style: { textTransform: 'uppercase' } })}
        </div>
        <div style={{ marginBottom: 8 }}>{campo('Indirizzo di residenza', 'indirizzo')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8, marginBottom: 8 }}>
          <ComboComune value={dati.comune_residenza} onChange={v => setDati(d => ({ ...d, comune_residenza: v }))}
            onSiglaProvincia={sigla => setDati(d => ({ ...d, provincia_residenza: sigla }))} placeholder="Comune di residenza" />
          {campo('Prov.', 'provincia_residenza', { maxLength: 2, style: { textTransform: 'uppercase' } })}
          {campo('CAP', 'cap')}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
          {campo('Telefono', 'telefono')}
          {campo('Email', 'email', { type: 'email' })}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 12.5 }}>
          <input type="checkbox" checked={dati.minorenne} onChange={e => setDati(d => ({ ...d, minorenne: e.target.checked }))} />
          È minorenne (serve un genitore/tutore)
        </label>
        {dati.minorenne && (
          <div style={{ background: '#FEF3C7', borderRadius: 8, padding: 10, marginBottom: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
              {campo('Nome genitore', 'nome_genitore')}
              {campo('Cognome genitore', 'cognome_genitore')}
            </div>
            {campo('CF genitore (facoltativo)', 'cf_genitore', { maxLength: 16, style: { textTransform: 'uppercase' } })}
          </div>
        )}

        {errore && <p style={{ color: R, fontSize: 12, marginBottom: 10 }}>{errore}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: '10px', borderRadius: 10, border: `1px solid ${BD}`, background: 'white', color: SUB, fontSize: 13, cursor: 'pointer' }}>Annulla</button>
          <button onClick={salva} disabled={salvando} style={{ flex: 1, padding: '10px', borderRadius: 10, border: 'none', background: G, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: salvando ? 0.6 : 1 }}>
            {salvando ? 'Salvo…' : '✓ Crea socio'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function AnagraficaSoci() {
  const [query, setQuery] = useState('')
  const [risultati, setRisultati] = useState([])
  const [cercando, setCercando] = useState(false)
  const [selezionato, setSelezionato] = useState(null)
  const [modaleNuovoSocio, setModaleNuovoSocio] = useState(false)

  const cerca = async (q) => {
    setQuery(q)
    if (q.trim().length < 2) { setRisultati([]); return }
    setCercando(true)
    // Ricerca per singola parola: se scrivi "Re Anna" o "Anna Re", nessuno dei
    // due campi (nome="Anna", cognome="Re") contiene l'intera stringa insieme,
    // quindi va cercata parola per parola — ogni parola deve corrispondere ad
    // ALMENO uno tra nome/cognome/CF, ma parole diverse possono corrispondere
    // a campi diversi (bug scoperto il 02/09/2026 con "Re Anna" non trovata).
    // Numero di telefono (29/10/2026): "+39 339 287 1679", "339 2871679",
    // "3392871679"... si tolgono spazi, trattini e prefisso +39 e si cercano le
    // cifre in sequenza, qualunque sia il formato con cui il numero è salvato.
    const cifre = q.replace(/\D/g, '')
    // 03/11/2026: il numero copiato dal telefono può contenere caratteri invisibili
    // (es. quelli che l'iPhone aggiunge attorno ai numeri): basta che non ci siano lettere
    const sembraTelefono = cifre.length >= 6 && !/\p{L}/u.test(q)
    const nazionale = cifre.replace(/^(0039|39)(?=\d{9,10}$)/, '')
    const parole = sembraTelefono ? [] : termineSenzaSpaziMultipli(q).split(' ').filter(Boolean)
    let query = supabase
      .from('soci')
      .select('cf, nome, cognome, soprannome, email, telefono, numero_tessera, ente_tessera, scadenza_tessera, is_admin_blocked, blocco_motivo, data_nascita, comune_nascita, provincia_nascita, indirizzo, comune_residenza, provincia_residenza, cap, note, cf_segnalazione')
    parole.forEach(parola => {
      query = query.or(`nome.ilike.%${parola}%,cognome.ilike.%${parola}%,soprannome.ilike.%${parola}%,cf.ilike.%${parola}%,telefono.ilike.%${parola}%`)
    })
    if (sembraTelefono) query = query.ilike('telefono', `%${nazionale.split('').join('%')}%`)
    const { data, error } = await query.order('cognome').limit(30)
    setCercando(false)
    if (!error) setRisultati(data || [])
  }

  const ricaricaSelezionato = async (cfOverride) => {
    const cf = cfOverride || selezionato?.cf
    if (!cf) return
    const { data } = await supabase.from('soci').select('*').eq('cf', cf).single()
    if (data) setSelezionato(data)
  }

  return (
    <div style={{ padding: '20px 24px', fontFamily: 'system-ui, sans-serif', maxWidth: 800 }}>
      <h2 style={{ marginBottom: 4 }}>👤 Anagrafica soci</h2>
      <p style={{ color: SUB, fontSize: 14, marginBottom: 16 }}>
        Cerca un socio per nome, cognome, codice fiscale o numero di telefono per vedere tessera, dati e storico iscrizioni.
      </p>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          value={query}
          onChange={e => cerca(e.target.value)}
          placeholder="🔍 Cerca per nome, cognome, CF o telefono..."
          style={{ flex: 1, padding: '10px 12px', borderRadius: 8, border: `1px solid ${BD}`, fontSize: 14, boxSizing: 'border-box' }}
        />
        <button onClick={() => setModaleNuovoSocio(true)}
          style={{ background: G, color: 'white', border: 'none', borderRadius: 8, padding: '0 16px', fontSize: 13.5, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
          + Nuovo socio
        </button>
      </div>

      {cercando && <p style={{ color: SUB, fontSize: 13 }}>Cerco...</p>}

      {risultati.map(s => (
        <div
          key={s.cf}
          onClick={() => ricaricaSelezionato(s.cf)}
          style={{ background: 'white', border: `1px solid ${BD}`, borderRadius: 10, padding: '10px 14px', marginBottom: 8, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{s.cognome} {s.nome}{s.soprannome && <span style={{ fontWeight: 400, color: SUB }}> ({s.soprannome})</span>}</div>
            <div style={{ fontSize: 12, color: SUB, fontFamily: 'monospace' }}>{s.cf}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {s.is_admin_blocked && <span style={{ background: RL, color: R, borderRadius: 20, padding: '2px 9px', fontSize: 11, fontWeight: 600 }}>🔒 Bloccato</span>}
            {s.note && <span style={{ background: '#F1F5F9', color: SUB, borderRadius: 20, padding: '2px 9px', fontSize: 11, fontWeight: 600 }}>📝 Nota</span>}
            {s.cf_segnalazione && <span title={'Codice fiscale da verificare: ' + s.cf_segnalazione} style={{ background: RL, color: R, borderRadius: 20, padding: '2px 9px', fontSize: 11, fontWeight: 600 }}>⚠️ CF</span>}
            {s.numero_tessera && <span style={{ fontSize: 12, color: SUB }}>Tessera {s.numero_tessera}</span>}
            <span style={{ color: SUB }}>›</span>
          </div>
        </div>
      ))}

      {query.trim().length >= 2 && !cercando && risultati.length === 0 && (
        <p style={{ color: SUB, fontSize: 13 }}>Nessun socio trovato.</p>
      )}

      {selezionato && (
        <ProfiloSocio
          socio={selezionato}
          onChiudi={() => setSelezionato(null)}
          onAggiornato={ricaricaSelezionato}
          onEliminato={() => { setSelezionato(null); setRisultati(r => r.filter(s => s.cf !== selezionato.cf)) }}
        />
      )}

      {modaleNuovoSocio && (
        <ModaleNuovoSocio
          onClose={() => setModaleNuovoSocio(false)}
          onCreato={(nuovo) => { setModaleNuovoSocio(false); setSelezionato(nuovo) }}
        />
      )}
    </div>
  )
}
