import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../supabase.js'

/* =====================================================================
   RECUPERI PRENOTATI (16/12/2026, richiesta di Solomon)
   Quando un iscritto chiede su WhatsApp di recuperare una lezione in un
   altro corso, la segreteria lo registra qui in pochi secondi:
   persona → corso → giorno. Così:
   - se quella lezione viene annullata (Area SEDE → Palestre, "Annullata" con
     avviso), l'email arriva anche a chi era prenotato per recuperare;
   - l'istruttrice lo vede in Area Istruttori nella lista del giorno.
   Caso reale: 15/12/2026, lezioni di Michela annullate, una persona venuta a
   recuperare non è stata avvisata perché la richiesta era solo su WhatsApp.
   Tabella: recuperi_prenotati (socio_cf, corso_id, data, nota).
   ===================================================================== */

const C = '#4A5560'
const BD = '#E5E7EB'
const SUB = '#6B7280'
const VIOLA = '#6B3FA0'

const GIORNI = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato']
const GMAP = { domenica: 0, lunedi: 1, 'lunedì': 1, martedi: 2, 'martedì': 2, mercoledi: 3, 'mercoledì': 3, giovedi: 4, 'giovedì': 4, venerdi: 5, 'venerdì': 5, sabato: 6 }

function oggiIso() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }) }
function isoPiu(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
function giornoDi(iso) { return new Date(iso + 'T12:00:00Z').getUTCDay() }
function dataBreve(iso) {
  const d = new Date(iso + 'T12:00:00Z')
  return `${GIORNI[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`
}
function dataLunga(iso) {
  const d = new Date(iso + 'T12:00:00Z')
  return `${GIORNI[d.getUTCDay()]} ${d.getUTCDate()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
function giorniDelCorso(giorniOrari) {
  const s = new Set()
  for (const g of String(giorniOrari || '').toLowerCase().match(/domenica|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato/g) || []) s.add(GMAP[g])
  return s
}
function orarioDel(giorniOrari, dow) {
  const re = /((?:(?:domenica|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato)\s*[/,e]?\s*)+)\s*(\d{1,2}[:.]\d{2})\s*-\s*(\d{1,2}[:.]\d{2})/gi
  let m
  while ((m = re.exec(giorniOrari || ''))) {
    for (const g of m[1].toLowerCase().match(/domenica|luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato/g) || []) {
      if (GMAP[g] === dow) return `${m[2]}-${m[3]}`
    }
  }
  return ''
}
const titolo = (s) => String(s || '').toLowerCase().replace(/(^|[\s'-])\S/g, (x) => x.toUpperCase())
const nomeCorso = (c) => `${c.nome_visualizzato || c.disciplina} — ${c.sedi?.nome || ''}`

export default function PrenotaRecupero() {
  const [corsi, setCorsi] = useState([])
  const [festivita, setFestivita] = useState([])
  const [prenotati, setPrenotati] = useState([])
  const [cerca, setCerca] = useState('')
  const [risultati, setRisultati] = useState([])
  const [persona, setPersona] = useState(null)
  const [corsoId, setCorsoId] = useState('')
  const [data, setData] = useState('')
  const [nota, setNota] = useState('')
  const [msg, setMsg] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carica = async () => {
    const { data: stag } = await supabase.from('stagioni').select('id').eq('attiva', true).maybeSingle()
    if (!stag) return
    const [{ data: cs }, { data: fe }, { data: pr }] = await Promise.all([
      supabase.from('corsi').select('id, codice_corso, disciplina, nome_visualizzato, giorni_orari, sedi(nome)').eq('stagione_id', stag.id).order('codice_corso'),
      supabase.from('festivita').select('dal, al').eq('sistema', 'palestra'),
      supabase.from('recuperi_prenotati')
        .select('id, data, nota, socio_cf, soci(nome, cognome, telefono, email), corsi(codice_corso, disciplina, nome_visualizzato, giorni_orari, sedi(nome))')
        .gte('data', oggiIso()).order('data'),
    ])
    setCorsi(cs || []); setFestivita(fe || []); setPrenotati(pr || [])
  }
  useEffect(() => { carica() }, [])

  // Ricerca persona (cognome, nome, telefono o CF)
  useEffect(() => {
    const t = cerca.trim()
    if (persona || t.length < 2) { setRisultati([]); return }
    const h = setTimeout(async () => {
      const q = t.replace(/[%,()]/g, ' ').trim()
      const parole = q.split(/\s+/)
      let query = supabase.from('soci').select('cf, nome, cognome, telefono, email').limit(8)
      if (parole.length >= 2) query = query.or(`and(cognome.ilike.%${parole[0]}%,nome.ilike.%${parole[1]}%),and(nome.ilike.%${parole[0]}%,cognome.ilike.%${parole[1]}%)`)
      else query = query.or(`cognome.ilike.%${q}%,nome.ilike.%${q}%,telefono.ilike.%${q.replace(/\s/g, '')}%,cf.ilike.%${q}%`)
      const { data: r } = await query.order('cognome')
      setRisultati(r || [])
    }, 250)
    return () => clearTimeout(h)
  }, [cerca, persona])

  const corso = corsi.find((c) => c.id === corsoId)
  // Prossime date in cui il corso si tiene (salta le chiusure)
  const prossimeDate = useMemo(() => {
    if (!corso) return []
    const gg = giorniDelCorso(corso.giorni_orari)
    const out = []
    let d = oggiIso()
    for (let i = 0; i < 60 && out.length < 6; i++, d = isoPiu(d, 1)) {
      if (!gg.has(giornoDi(d))) continue
      if (festivita.some((f) => d >= f.dal && d <= f.al)) continue
      out.push(d)
    }
    return out
  }, [corso, festivita])

  const corsiPerSede = useMemo(() => {
    const m = {}
    for (const c of corsi) (m[c.sedi?.nome || 'Altro'] ||= []).push(c)
    return Object.entries(m).sort((a, b) => a[0].localeCompare(b[0]))
  }, [corsi])

  const salva = async () => {
    if (!persona || !corsoId || !data) return
    setSalvando(true); setMsg('')
    const { error } = await supabase.from('recuperi_prenotati').insert({ socio_cf: persona.cf, corso_id: corsoId, data, nota: nota.trim() || null })
    setSalvando(false)
    if (error) { setMsg(error.code === '23505' ? 'Questo recupero è già registrato.' : 'Errore: ' + error.message); return }
    setMsg(`✓ Registrato: ${titolo(persona.cognome)} ${titolo(persona.nome)} — ${nomeCorso(corso)} — ${dataLunga(data)}`)
    setPersona(null); setCerca(''); setCorsoId(''); setData(''); setNota('')
    carica()
  }

  const elimina = async (p) => {
    if (!window.confirm(`Togliere il recupero di ${titolo(p.soci?.cognome)} ${titolo(p.soci?.nome)} del ${dataLunga(p.data)}?`)) return
    await supabase.from('recuperi_prenotati').delete().eq('id', p.id)
    carica()
  }

  const box = { background: '#fff', border: `1px solid ${BD}`, borderRadius: 12, padding: 16, marginBottom: 16 }
  const input = { width: '100%', padding: '10px 12px', borderRadius: 8, border: `1px solid #cbd5e1`, fontSize: 15, boxSizing: 'border-box' }
  const pill = (on) => ({ padding: '8px 12px', borderRadius: 8, border: `1px solid ${on ? VIOLA : '#cbd5e1'}`, background: on ? VIOLA : '#fff', color: on ? '#fff' : C, fontSize: 14, cursor: 'pointer', fontWeight: on ? 700 : 400 })
  const etichetta = { fontSize: 13, fontWeight: 700, color: C, margin: '12px 0 6px' }

  return (
    <div style={{ maxWidth: 760 }}>
      <h2 style={{ margin: '0 0 4px', color: C }}>🔁 Recuperi prenotati</h2>
      <p style={{ margin: '0 0 16px', color: SUB, fontSize: 14 }}>
        Chi chiede di recuperare una lezione in un altro corso: registralo qui. Se quella lezione viene annullata riceve anche lui l'email, e l'insegnante lo vede nella sua lista.
      </p>

      <div style={box}>
        <div style={{ ...etichetta, marginTop: 0 }}>1. Chi viene a recuperare</div>
        {persona ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: '#F5F3FF', borderRadius: 8 }}>
            <b style={{ flex: 1 }}>{titolo(persona.cognome)} {titolo(persona.nome)}</b>
            <span style={{ fontSize: 12.5, color: SUB }}>{persona.telefono}</span>
            <button onClick={() => { setPersona(null); setCerca('') }} style={{ ...pill(false), padding: '4px 10px' }}>Cambia</button>
          </div>
        ) : (
          <>
            <input autoFocus value={cerca} onChange={(e) => setCerca(e.target.value)} placeholder="Cognome, nome o telefono…" style={input} />
            {risultati.map((r) => (
              <div key={r.cf} onClick={() => { setPersona(r); setRisultati([]) }}
                style={{ padding: '8px 12px', borderBottom: `1px solid ${BD}`, cursor: 'pointer', display: 'flex', gap: 10 }}>
                <span style={{ flex: 1 }}>{titolo(r.cognome)} {titolo(r.nome)}</span>
                <span style={{ fontSize: 12.5, color: SUB }}>{r.telefono}</span>
              </div>
            ))}
          </>
        )}

        <div style={etichetta}>2. In quale corso</div>
        <select value={corsoId} onChange={(e) => { setCorsoId(e.target.value); setData('') }} style={input}>
          <option value="">— scegli il corso —</option>
          {corsiPerSede.map(([sede, cs]) => (
            <optgroup key={sede} label={sede}>
              {cs.map((c) => <option key={c.id} value={c.id}>{c.nome_visualizzato || c.disciplina} · {c.giorni_orari}</option>)}
            </optgroup>
          ))}
        </select>

        {corso && (
          <>
            <div style={etichetta}>3. Quando</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {prossimeDate.map((d) => (
                <button key={d} onClick={() => setData(d)} style={pill(data === d)}>
                  {dataBreve(d)} <span style={{ fontSize: 12, opacity: 0.8 }}>{orarioDel(corso.giorni_orari, giornoDi(d))}</span>
                </button>
              ))}
              <input type="date" value={prossimeDate.includes(data) ? '' : data} min={oggiIso()} onChange={(e) => setData(e.target.value)}
                style={{ ...input, width: 'auto', fontSize: 14, padding: '7px 10px' }} title="Altra data" />
            </div>
            {data && !giorniDelCorso(corso.giorni_orari).has(giornoDi(data)) && (
              <div style={{ color: '#B45309', fontSize: 13, marginTop: 6 }}>⚠️ Il {GIORNI[giornoDi(data)].toLowerCase()} questo corso non si tiene: controlla la data.</div>
            )}
          </>
        )}

        <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (facoltativa) — es. recupera la lezione del 15/12" style={{ ...input, marginTop: 12, fontSize: 14 }} />

        <button onClick={salva} disabled={!persona || !corsoId || !data || salvando}
          style={{ marginTop: 14, width: '100%', padding: '12px', borderRadius: 10, border: 'none', fontSize: 16, fontWeight: 700,
            background: !persona || !corsoId || !data ? '#cbd5e1' : VIOLA, color: '#fff', cursor: !persona || !corsoId || !data ? 'default' : 'pointer' }}>
          {salvando ? 'Salvo…' : '✓ Registra recupero'}
        </button>
        {msg && <div style={{ marginTop: 10, fontSize: 14, color: msg.startsWith('✓') ? '#15803D' : '#B91C1C' }}>{msg}</div>}
      </div>

      <div style={box}>
        <div style={{ ...etichetta, marginTop: 0 }}>Prossimi recuperi ({prenotati.length})</div>
        {prenotati.length === 0 && <div style={{ color: SUB, fontSize: 14 }}>Nessun recupero in programma.</div>}
        {prenotati.map((p) => (
          <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: `1px solid ${BD}` }}>
            <span style={{ width: 92, fontWeight: 700, color: VIOLA, fontSize: 14 }}>{dataBreve(p.data)}</span>
            <span style={{ flex: 1, fontSize: 14 }}>
              {titolo(p.soci?.cognome)} {titolo(p.soci?.nome)}
              <div style={{ fontSize: 12.5, color: SUB }}>
                {p.corsi ? nomeCorso(p.corsi) : ''} {p.corsi ? orarioDel(p.corsi.giorni_orari, giornoDi(p.data)) : ''}
                {p.nota ? ` · ${p.nota}` : ''}
                {!String(p.soci?.email || '').includes('@') ? ' · ⚠️ senza email' : ''}
              </div>
            </span>
            <button onClick={() => elimina(p)} title="Togli" style={{ ...pill(false), padding: '4px 10px' }}>🗑</button>
          </div>
        ))}
      </div>
    </div>
  )
}
