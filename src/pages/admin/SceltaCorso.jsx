import { useMemo, useState } from 'react'

/* =====================================================================
   SceltaCorso (02/12/2026, richiesta di Solomon: "ci metto sempre troppo a
   trovare il corso"). Sostituisce il lungo menu a tendina con:
   palestra → disciplina (pulsanti) → elenco dei corsi rimasti, più una
   ricerca libera (es. "pilates mer", "badia 20"). Un solo corso rimasto si
   seleziona da sé. Props: corsi (con sedi.nome), value, onChange(id),
   escludiId (facoltativo), placeholder.
   ===================================================================== */

const BD = '#E5E7EB'
const SUB = '#6B7280'

const nomeCorso = (c) => c.nome_visualizzato || c.disciplina
const nomeSede = (c) => c.sedi?.nome || 'Senza sede'
const sedeBreve = (n) => String(n || '').split(' – ')[0].replace('Torricella/', '')
const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export default function SceltaCorso({ corsi, value, onChange, escludiId, placeholder = 'Seleziona il corso' }) {
  const elenco = useMemo(() => (corsi || []).filter((c) => c.id !== escludiId), [corsi, escludiId])
  const selezionato = elenco.find((c) => c.id === value)
  const [sede, setSede] = useState('')
  const [disc, setDisc] = useState('')
  const [testo, setTesto] = useState('')
  const [aperto, setAperto] = useState(!value)

  const sedi = useMemo(() => [...new Set(elenco.map(nomeSede))], [elenco])
  const perSede = elenco.filter((c) => !sede || nomeSede(c) === sede)
  const discipline = [...new Set(perSede.map((c) => c.disciplina))]
  const parole = norm(testo).split(/\s+/).filter(Boolean)
  const filtrati = perSede
    .filter((c) => !disc || c.disciplina === disc)
    .filter((c) => {
      if (!parole.length) return true
      const t = norm(`${nomeCorso(c)} ${c.disciplina} ${nomeSede(c)} ${c.giorni_orari} ${c.codice_corso || ''}`)
      return parole.every((p) => t.includes(p))
    })

  const scegli = (id) => { onChange(id); setAperto(false) }
  const chip = (attivo) => ({
    fontSize: 12, padding: '4px 10px', borderRadius: 14, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${attivo ? '#1B4332' : BD}`, background: attivo ? '#1B4332' : 'white', color: attivo ? 'white' : '#374151', fontWeight: attivo ? 600 : 400,
  })

  if (!aperto && selezionato) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, border: '1px solid #95D5B2', background: '#F0FDF4', marginBottom: 8 }}>
        <div style={{ flex: 1, fontSize: 13 }}>
          <b>{nomeCorso(selezionato)}</b> — {nomeSede(selezionato)}
          <div style={{ fontSize: 12, color: SUB }}>{selezionato.giorni_orari}{selezionato.codice_corso ? ` · ${selezionato.codice_corso}` : ''}</div>
        </div>
        <button type="button" onClick={() => setAperto(true)} style={{ fontSize: 12, padding: '4px 10px', borderRadius: 7, border: `1px solid ${BD}`, background: 'white', cursor: 'pointer' }}>Cambia</button>
      </div>
    )
  }

  return (
    <div style={{ border: `1px solid ${BD}`, borderRadius: 9, padding: 10, marginBottom: 8, background: 'white' }}>
      <div style={{ fontSize: 11.5, color: SUB, marginBottom: 6 }}>{placeholder}</div>
      <input autoFocus value={testo} onChange={(e) => setTesto(e.target.value)} placeholder='Cerca: es. "pilates mer", "badia 20", "BVZ03"'
        style={{ width: '100%', padding: '7px 9px', borderRadius: 7, border: `1px solid ${BD}`, fontSize: 13, marginBottom: 8, boxSizing: 'border-box' }} />
      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 6 }}>
        <button type="button" style={chip(!sede)} onClick={() => { setSede(''); setDisc('') }}>Tutte le palestre</button>
        {sedi.map((s) => <button type="button" key={s} style={chip(sede === s)} onClick={() => { setSede(s); setDisc('') }}>{sedeBreve(s)}</button>)}
      </div>
      {discipline.length > 1 && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
          <button type="button" style={chip(!disc)} onClick={() => setDisc('')}>Tutte le discipline</button>
          {discipline.map((d) => <button type="button" key={d} style={chip(disc === d)} onClick={() => setDisc(d)}>{d}</button>)}
        </div>
      )}
      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
        {filtrati.map((c) => (
          <button type="button" key={c.id} onClick={() => scegli(c.id)}
            style={{ textAlign: 'left', padding: '7px 9px', borderRadius: 7, cursor: 'pointer', fontSize: 12.5,
              border: `1px solid ${c.id === value ? '#1B4332' : '#F3F4F6'}`, background: c.id === value ? '#D8F3DC' : '#FAFAFA' }}>
            <b>{nomeCorso(c)}</b> <span style={{ color: SUB }}>· {sedeBreve(nomeSede(c))}</span>
            <div style={{ fontSize: 12, color: '#374151' }}>{c.giorni_orari}{c.codice_corso ? <span style={{ color: SUB }}> · {c.codice_corso}</span> : null}</div>
          </button>
        ))}
        {filtrati.length === 0 && <div style={{ fontSize: 12.5, color: SUB, padding: 6 }}>Nessun corso trovato.</div>}
      </div>
      {selezionato && (
        <div style={{ textAlign: 'right', marginTop: 6 }}>
          <button type="button" onClick={() => setAperto(false)} style={{ fontSize: 12, background: 'none', border: 'none', color: SUB, cursor: 'pointer' }}>Annulla</button>
        </div>
      )}
    </div>
  )
}
