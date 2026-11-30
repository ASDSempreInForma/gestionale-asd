import { useState, useEffect } from "react";
import { supabase } from "../../supabase.js";
import { generaElencoPDF } from "./elencoPersonalizzatoPDF.js";
import { generaRegistroFirmeGiornoASI, generaRegistroFirmeGiornoLibertas } from "./registroFirme.js";
import { generaFileASI, generaFileLibertas } from "./esportaAssicurazioni.js";

/* =====================================================================
   SOCI DELL'ASSOCIAZIONE (30/11/2026, richiesta di Solomon)
   Elenco dei soci dell'A.S.D. che non sono (solo) iscritti a un corso:
   familiari, non frequentanti, istruttori soci… come il foglio "SOCI"
   del vecchio Excel (Nome e Cognome, N. Telefono, Note).
   Da qui si stampano:
   - la lista "SOCI" in PDF (come il foglio Excel);
   - il registro dei tesseramenti Libertas / ASI, anche senza campo firma;
   - i file per i portali (come per gli istruttori).
   Tabella soci_associazione (RLS solo admin). Nuove persone si possono
   precompilare cercandole tra soci, persone della SEDE e istruttori.
   ===================================================================== */

const QUALIFICHE = [["S", "Socio"], ["A", "Atleta"], ["D", "Dirigente"], ["T", "Tecnico"]];
const CAMPI_VUOTI = {
  cognome: "", nome: "", cf: "", data_nascita: "", comune_nascita: "", provincia_nascita: "", sesso: "",
  comune_residenza: "", provincia_residenza: "", cap: "", indirizzo: "", telefono: "", email: "", note: "",
  numero_tessera: "", ente_tessera: "", scadenza_tessera: "",
};

function stagioneCorrente() {
  const oggi = new Date();
  const anno = oggi.getMonth() >= 7 ? oggi.getFullYear() : oggi.getFullYear() - 1;
  return `${anno}/${anno + 1}`;
}
const oggiIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtIt = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
const tesseraValida = (p) => !!p.numero_tessera && (!p.scadenza_tessera || String(p.scadenza_tessera).slice(0, 10) >= oggiIso());

function datiMancanti(p) {
  const m = [];
  if (!p.cf) m.push("codice fiscale");
  if (!p.data_nascita) m.push("data di nascita");
  if (!p.comune_nascita) m.push("comune di nascita");
  if (!p.comune_residenza || !p.indirizzo) m.push("residenza");
  return m;
}

// Stessa forma { soci: {...} } usata da registroFirme.js ed esportaAssicurazioni.js
function comeIscrizione(p) {
  return {
    soci: {
      cognome: p.cognome, nome: p.nome, cf: p.cf, data_nascita: p.data_nascita,
      comune_nascita: p.comune_nascita, provincia_nascita: p.provincia_nascita,
      comune_residenza: p.comune_residenza, provincia_residenza: p.provincia_residenza,
      cap: p.cap, indirizzo: p.indirizzo, sesso: p.sesso, telefono: p.telefono, email: p.email,
    },
  };
}

// Cerca la persona tra soci delle palestre, SEDE e istruttori per precompilare
async function cercaNelGestionale(testo) {
  const q = testo.trim();
  if (q.length < 2) return [];
  const filtro = `cognome.ilike.%${q}%,nome.ilike.%${q}%,cf.ilike.%${q}%`;
  const [{ data: soci }, { data: sede }, { data: istr }] = await Promise.all([
    supabase.from("soci").select("*").or(filtro).limit(8),
    supabase.from("sede_persone").select("*").or(filtro).limit(8),
    supabase.from("istruttori").select("*").or(filtro).limit(8),
  ]);
  const visti = new Set();
  const out = [];
  const aggiungi = (origine, x, dati) => {
    const chiave = (x.cf || `${x.cognome}|${x.nome}`).toUpperCase();
    if (visti.has(chiave)) return;
    visti.add(chiave);
    out.push({ origine, ...dati });
  };
  for (const s of soci || []) aggiungi("Socio palestre", s, {
    cognome: s.cognome, nome: s.nome, cf: s.cf, data_nascita: s.data_nascita, comune_nascita: s.comune_nascita, provincia_nascita: s.provincia_nascita,
    sesso: s.sesso, comune_residenza: s.comune_residenza, provincia_residenza: s.provincia_residenza, cap: s.cap, indirizzo: s.indirizzo,
    telefono: s.telefono, email: s.email,
    ...(tesseraValida(s) ? { numero_tessera: s.numero_tessera, ente_tessera: s.ente_tessera, scadenza_tessera: s.scadenza_tessera } : {}),
  });
  for (const p of sede || []) {
    const m = String(p.tessera_stagione || "").match(/^(\d{4})\s*\/\s*(\d{4})$/);
    const scad = m ? `${m[2]}-08-31` : null;
    aggiungi("SEDE", p, {
      cognome: p.cognome, nome: p.nome, cf: p.cf, data_nascita: p.data_nascita, comune_nascita: p.comune_nascita, provincia_nascita: p.provincia_nascita,
      sesso: p.sesso, comune_residenza: p.comune_residenza, provincia_residenza: p.provincia_residenza, cap: p.cap, indirizzo: p.indirizzo,
      telefono: p.telefono, email: p.email === "asdsempreinforma@gmail.com" ? "" : p.email,
      ...(p.numero_tessera && scad && scad >= oggiIso() ? { numero_tessera: p.numero_tessera, ente_tessera: p.ente_tessera, scadenza_tessera: scad } : {}),
    });
  }
  for (const i of istr || []) {
    const asi = i.tessera_asi && (!i.scadenza_asi || i.scadenza_asi >= oggiIso());
    const lib = i.tessera_libertas && (!i.scadenza_libertas || i.scadenza_libertas >= oggiIso());
    aggiungi("Istruttore", i, {
      cognome: i.cognome, nome: (i.nome_legale || "").trim() || i.nome, cf: i.cf, data_nascita: i.data_nascita, comune_nascita: i.comune_nascita,
      provincia_nascita: i.provincia_nascita, sesso: i.sesso, comune_residenza: i.comune_residenza, provincia_residenza: i.provincia_residenza,
      cap: i.cap, indirizzo: i.indirizzo_residenza, telefono: i.telefono, email: i.email,
      ...(asi ? { numero_tessera: i.tessera_asi, ente_tessera: "ASI", scadenza_tessera: i.scadenza_asi }
        : lib ? { numero_tessera: i.tessera_libertas, ente_tessera: "Libertas", scadenza_tessera: i.scadenza_libertas } : {}),
    });
  }
  return out;
}

function ModalePersona({ persona, onChiudi, onSalvato }) {
  const [f, setF] = useState(() => {
    const base = { ...CAMPI_VUOTI };
    for (const k of Object.keys(base)) if (persona?.[k] != null) base[k] = String(persona[k]).slice(0, k.includes("data") || k.includes("scadenza") ? 10 : undefined);
    return base;
  });
  const [ricerca, setRicerca] = useState("");
  const [trovati, setTrovati] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const [errore, setErrore] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  async function cerca() { setTrovati(await cercaNelGestionale(ricerca)); }
  function usa(t) {
    setF((x) => {
      const n = { ...x };
      for (const k of Object.keys(CAMPI_VUOTI)) if (t[k] != null && t[k] !== "") n[k] = String(t[k]).slice(0, k.includes("data") || k.includes("scadenza") ? 10 : undefined);
      return n;
    });
    setTrovati([]);
  }

  async function salva() {
    if (!f.cognome.trim() || !f.nome.trim()) { setErrore("Cognome e nome sono obbligatori."); return; }
    setSalvando(true); setErrore("");
    const riga = {};
    for (const [k, v] of Object.entries(f)) riga[k] = String(v).trim() || null;
    if (riga.cf) riga.cf = riga.cf.toUpperCase();
    if (riga.provincia_nascita) riga.provincia_nascita = riga.provincia_nascita.toUpperCase();
    if (riga.provincia_residenza) riga.provincia_residenza = riga.provincia_residenza.toUpperCase();
    const q = persona?.id
      ? supabase.from("soci_associazione").update(riga).eq("id", persona.id)
      : supabase.from("soci_associazione").insert(riga);
    const { error } = await q;
    setSalvando(false);
    if (error) { setErrore(error.message); return; }
    onSalvato();
  }

  const inp = { width: "100%", padding: "6px 8px", border: "1px solid #D1D5DB", borderRadius: 7, fontSize: 13, boxSizing: "border-box" };
  const lab = { fontSize: 11, color: "#6B7280", display: "block", marginBottom: 2 };
  const campo = (k, etichetta, props = {}) => (
    <div style={props.style}>
      <label style={lab}>{etichetta}</label>
      <input value={f[k]} onChange={(e) => set(k, e.target.value)} type={props.type || "text"} style={inp} />
    </div>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.35)", zIndex: 1000, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: 20 }} onClick={onChiudi}>
      <div style={{ background: "white", borderRadius: 13, padding: 18, width: "100%", maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 15, flex: 1 }}>{persona?.id ? "✏️ Modifica socio" : "➕ Nuovo socio dell'associazione"}</div>
          <button onClick={onChiudi} style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer" }}>✕</button>
        </div>

        <div style={{ background: "#F8FAFC", borderRadius: 9, padding: 10, marginBottom: 12 }}>
          <div style={{ fontSize: 12, color: "#374151", marginBottom: 6 }}>Già nel gestionale (socio, SEDE o istruttore)? Cercalo per copiare i dati:</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input value={ricerca} onChange={(e) => setRicerca(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cerca()} placeholder="Cognome, nome o codice fiscale" style={inp} />
            <button onClick={cerca} style={{ padding: "6px 12px", background: "#2D6A4F", color: "white", border: "none", borderRadius: 7, cursor: "pointer", fontSize: 12.5 }}>Cerca</button>
          </div>
          {trovati.map((t, i) => (
            <div key={i} onClick={() => usa(t)} style={{ padding: "6px 8px", marginTop: 4, background: "white", border: "1px solid #E5E7EB", borderRadius: 7, cursor: "pointer", fontSize: 12.5 }}>
              <b>{t.cognome} {t.nome}</b> · {t.cf || "senza CF"} <span style={{ color: "#6B7280" }}>({t.origine}{t.numero_tessera ? `, tessera ${t.ente_tessera || ""} ${t.numero_tessera}` : ""})</span>
            </div>
          ))}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {campo("cognome", "Cognome *")}
          {campo("nome", "Nome *")}
          {campo("cf", "Codice fiscale")}
          {campo("data_nascita", "Data di nascita", { type: "date" })}
          {campo("comune_nascita", "Comune di nascita")}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {campo("provincia_nascita", "Prov. nascita")}
            <div>
              <label style={lab}>Sesso</label>
              <select value={f.sesso} onChange={(e) => set("sesso", e.target.value)} style={inp}><option value="">—</option><option value="F">F</option><option value="M">M</option></select>
            </div>
          </div>
          {campo("indirizzo", "Indirizzo")}
          {campo("comune_residenza", "Comune di residenza")}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {campo("provincia_residenza", "Prov.")}
            {campo("cap", "CAP")}
          </div>
          {campo("telefono", "Telefono")}
          {campo("email", "Email", { style: { gridColumn: "1 / -1" } })}
          {campo("note", "Note (es. NON FREQUENTANTE, PILATES 20.00/21.00)", { style: { gridColumn: "1 / -1" } })}
          {campo("numero_tessera", "N. tessera")}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div>
              <label style={lab}>Ente</label>
              <select value={f.ente_tessera} onChange={(e) => set("ente_tessera", e.target.value)} style={inp}><option value="">—</option><option>Libertas</option><option>ASI</option></select>
            </div>
            {campo("scadenza_tessera", "Scadenza", { type: "date" })}
          </div>
        </div>
        {errore && <div style={{ color: "#991B1B", fontSize: 12.5, marginTop: 8 }}>{errore}</div>}
        <div style={{ display: "flex", gap: 8, marginTop: 14, justifyContent: "flex-end" }}>
          <button onClick={onChiudi} style={{ padding: "8px 14px", background: "#F3F4F6", border: "none", borderRadius: 9, cursor: "pointer" }}>Annulla</button>
          <button disabled={salvando} onClick={salva} style={{ padding: "8px 16px", background: "#2D6A4F", color: "white", border: "none", borderRadius: 9, fontWeight: 600, cursor: "pointer" }}>
            {salvando ? "Salvo…" : "Salva"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SociAssociazione() {
  const [lista, setLista] = useState(null);
  const [errore, setErrore] = useState("");
  const [scelti, setScelti] = useState(new Set());
  const [modale, setModale] = useState(null); // null | {} (nuovo) | persona
  const [stampa, setStampa] = useState("");
  const [senzaFirma, setSenzaFirma] = useState(true);
  const [righeVuote, setRigheVuote] = useState(5);
  const [conNote, setConNote] = useState(true); // 30/11/2026: elenco con o senza la colonna Note
  const [qualLib, setQualLib] = useState("APR");
  const [assLib, setAssLib] = useState(".A1 (EX BASE 1) ASSOCIATI PRATICANTI");

  async function carica() {
    const { data, error } = await supabase.from("soci_associazione").select("*").eq("attivo", true).order("cognome").order("nome");
    if (error) { setErrore(error.message); return; }
    setLista(data || []);
    setScelti((s) => (s.size ? new Set([...s].filter((id) => (data || []).some((p) => p.id === id))) : new Set((data || []).map((p) => p.id))));
  }
  useEffect(() => { carica(); }, []);

  const toggle = (id) => setScelti((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selezionati = () => (lista || []).filter((p) => scelti.has(p.id));

  async function togli(p) {
    if (!window.confirm(`Togliere ${p.cognome} ${p.nome} dall'elenco dei soci?`)) return;
    const { error } = await supabase.from("soci_associazione").update({ attivo: false }).eq("id", p.id);
    if (error) alert(error.message); else carica();
  }

  async function salvaQualifica(ids, q) {
    setLista((l) => l.map((p) => (ids.includes(p.id) ? { ...p, qualifica_asi: q } : p)));
    const { error } = await supabase.from("soci_associazione").update({ qualifica_asi: q }).in("id", ids);
    if (error) alert("Errore nel salvataggio della qualifica: " + error.message);
  }

  async function stampaLista() {
    const persone = selezionati();
    if (!persone.length) { alert("Seleziona almeno una persona."); return; }
    setStampa("lista");
    try {
      await generaElencoPDF({
        titolo: "SOCI",
        sottotitolo: `Anno: ${stagioneCorrente()}`,
        colonne: [
          { id: "numero", label: "N." },
          { id: "nominativo", label: "Nome e Cognome" },
          { id: "telefono", label: "N. Telefono" },
          ...(conNote ? [{ id: "note_manuali", label: "Note" }] : []),
        ],
        righe: persone.map((p, i) => [String(i + 1), `${String(p.cognome).toUpperCase()}   ${String(p.nome).toUpperCase()}`, p.telefono || "", p.note || ""].slice(0, conNote ? 4 : 3)),
        righeVuoteExtra: Number(righeVuote) || 0,
        nomeFile: `Lista_Soci_${stagioneCorrente().replace("/", "-")}.pdf`,
      });
    } catch (e) { alert("Errore nella stampa: " + (e.message || e)); }
    setStampa("");
  }

  async function stampaRegistro(ente) {
    const persone = selezionati();
    if (!persone.length) { alert("Seleziona almeno una persona."); return; }
    setStampa(ente);
    try {
      const sezioni = [{ titolo: "Soci — A.S.D. Sempre in Forma", iscritti: persone.map((p) => {
        const x = comeIscrizione(p);
        x.soci.tipo_tessera_registro = ente === "ASI" ? (p.qualifica_asi || "S") : qualLib.trim();
        // il numero di tessera si stampa solo se è dello stesso ente e ancora valido
        x.soci.numero_tessera = tesseraValida(p) && (p.ente_tessera || "") === ente ? p.numero_tessera : null;
        return x;
      }) }];
      const nomeFile = `Registro_${senzaFirma ? "Tesserati_senza_firma" : "Firme"}_${ente}_Soci.pdf`;
      if (ente === "ASI") await generaRegistroFirmeGiornoASI(sezioni, { nome: stagioneCorrente() }, nomeFile, { senzaFirma });
      else await generaRegistroFirmeGiornoLibertas(sezioni, { nome: stagioneCorrente() }, nomeFile, { senzaFirma });
    } catch (e) { alert("Errore nella stampa: " + (e.message || e)); }
    setStampa("");
  }

  function scaricaFile(ente) {
    const persone = selezionati();
    if (!persone.length) { alert("Seleziona almeno una persona."); return; }
    const iscr = persone.map((p) => { const x = comeIscrizione(p); x.soci.qualifica_asi = p.qualifica_asi || "S"; return x; });
    if (ente === "ASI") generaFileASI(null, iscr, null, { nomeFile: "ASI_Soci.csv" });
    else generaFileLibertas(null, iscr, null, { qualifica: qualLib.trim(), assicurazione: assLib.trim(), nomeFile: "Libertas_Soci.xls" });
  }

  const card = { background: "white", border: "1px solid #E8E4DC", borderRadius: 13, padding: 15, marginBottom: 14 };
  const btn = (bg, col) => ({ padding: "7px 14px", background: bg, color: col, border: "none", borderRadius: 9, fontSize: 12.5, fontWeight: 600, cursor: "pointer" });
  const badge = (bg, col) => ({ background: bg, color: col, borderRadius: 6, padding: "1px 6px", fontSize: 11, fontWeight: 600, whiteSpace: "nowrap" });
  const inp = { width: "100%", padding: "5px 7px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 12.5, boxSizing: "border-box" };

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 4 }}>
        <h2 style={{ margin: 0, flex: 1, fontSize: 20 }}>🤝 Soci dell'associazione</h2>
        <button onClick={() => setModale({})} style={btn("#2D6A4F", "white")}>➕ Aggiungi socio</button>
      </div>
      <div style={{ fontSize: 12.5, color: "#6B7280", marginBottom: 14 }}>
        Soci dell'A.S.D. (anche non frequentanti, familiari, istruttori soci). Da qui stampi la lista "SOCI" e il registro dei tesseramenti, anche senza firma.
      </div>
      {errore && <div style={{ color: "#991B1B" }}>{errore}</div>}
      {!lista && !errore && <div style={{ color: "#6B7280" }}>Caricamento…</div>}

      {lista && (
        <>
          <div style={card}>
            <div style={{ display: "flex", gap: 8, marginBottom: 8, fontSize: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setScelti(new Set(lista.map((p) => p.id)))} style={btn("#F3F4F6", "#374151")}>Seleziona tutti</button>
              <button onClick={() => setScelti(new Set())} style={btn("#F3F4F6", "#374151")}>Nessuno</button>
              <span style={{ color: "#6B7280" }}>{scelti.size} selezionati su {lista.length}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {lista.map((p) => {
                const mancano = datiMancanti(p);
                return (
                  <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, padding: "6px", borderBottom: "1px solid #F3F4F6", flexWrap: "wrap" }}>
                    <input type="checkbox" checked={scelti.has(p.id)} onChange={() => toggle(p.id)} />
                    <span style={{ fontWeight: 600, minWidth: 170 }}>{p.cognome} {p.nome}</span>
                    <span style={{ color: "#374151", minWidth: 95 }}>{p.telefono || "—"}</span>
                    <span style={{ color: "#6B7280", fontSize: 12, flex: 1, minWidth: 120 }}>{p.note || ""}</span>
                    <select title="Qualifica ASI" value={p.qualifica_asi || "S"} onChange={(e) => salvaQualifica([p.id], e.target.value)}
                      style={{ fontSize: 11.5, padding: "1px 3px", border: "1px solid #D1D5DB", borderRadius: 5 }}>
                      {QUALIFICHE.map(([v, l]) => <option key={v} value={v}>{v} — {l}</option>)}
                    </select>
                    {p.numero_tessera
                      ? <span title={p.scadenza_tessera ? `Scadenza ${fmtIt(p.scadenza_tessera)}` : ""} style={tesseraValida(p) ? badge(p.ente_tessera === "ASI" ? "#DBEAFE" : "#D8F3DC", p.ente_tessera === "ASI" ? "#1E3A5F" : "#2D6A4F") : badge("#FEE2E2", "#991B1B")}>
                          🪪 {p.ente_tessera === "ASI" ? "ASI" : "LIB"} {p.numero_tessera}{tesseraValida(p) ? "" : " (scaduta)"}
                        </span>
                      : <span style={badge("#FEF3C7", "#92400E")}>senza tessera</span>}
                    {mancano.length > 0 && <span style={{ color: "#B45309", fontSize: 11.5 }}>⚠️ manca: {mancano.join(", ")}</span>}
                    <button onClick={() => setModale(p)} title="Modifica" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14 }}>✏️</button>
                    <button onClick={() => togli(p)} title="Togli dall'elenco" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14 }}>🗑️</button>
                  </div>
                );
              })}
              {lista.length === 0 && <div style={{ color: "#6B7280", fontSize: 13 }}>Nessun socio in elenco.</div>}
            </div>
          </div>

          <div style={card}>
            <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>🖨️ Lista soci</div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}><input type="checkbox" checked={conNote} onChange={(e) => setConNote(e.target.checked)} /> Stampa le note</label>
              <label>Righe vuote in fondo <input type="number" min="0" max="30" value={righeVuote} onChange={(e) => setRigheVuote(e.target.value)} style={{ width: 55, marginLeft: 4, padding: "3px 5px" }} /></label>
              <button disabled={!!stampa} onClick={stampaLista} style={btn("#2D6A4F", "white")}>{stampa === "lista" ? "Preparo…" : "🖨️ Stampa lista SOCI (PDF)"}</button>
            </div>
          </div>

          <div style={card}>
            <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>🎫 Registro tesseramenti</div>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "#374151", cursor: "pointer", marginBottom: 8 }}>
              <input type="checkbox" checked={senzaFirma} onChange={(e) => setSenzaFirma(e.target.checked)} />
              <span><b>Senza campo firma</b> — tutti i dati, senza lo spazio "Firma" e "Data"</span>
            </label>
            <div style={{ fontSize: 11.5, color: "#6B7280", marginBottom: 8 }}>
              Sul registro ASI va la qualifica scelta accanto a ogni nome; su quello Libertas: <input value={qualLib} onChange={(e) => setQualLib(e.target.value)} style={{ width: 60, padding: "1px 4px", fontSize: 11.5 }} />.
              Il numero di tessera si stampa solo se è dello stesso ente e ancora valido.
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button disabled={!!stampa} onClick={() => stampaRegistro("Libertas")} style={btn("#2D6A4F", "white")}>
                {stampa === "Libertas" ? "Preparo…" : (senzaFirma ? "🖨️ Registro Libertas senza firma" : "🖨️ Registro firme Libertas")}
              </button>
              <button disabled={!!stampa} onClick={() => stampaRegistro("ASI")} style={btn("#1E3A5F", "white")}>
                {stampa === "ASI" ? "Preparo…" : (senzaFirma ? "🖨️ Registro ASI senza firma" : "🖨️ Registro firme ASI")}
              </button>
            </div>
          </div>

          <div style={card}>
            <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 8 }}>📤 File da caricare sui portali</div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <div style={{ background: "#F8FAFC", borderRadius: 9, padding: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#1E3A5F", marginBottom: 6 }}>ASI (.csv)</div>
                <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 8 }}>Qualifica: quella scelta accanto a ogni nome</div>
                <button onClick={() => scaricaFile("ASI")} style={btn("#1E3A5F", "white")}>⬇️ Scarica file ASI</button>
              </div>
              <div style={{ background: "#F0FDF4", borderRadius: 9, padding: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#2D6A4F", marginBottom: 6 }}>Libertas (.xls)</div>
                <label style={{ fontSize: 11, color: "#6B7280" }}>Assicurazione</label>
                <input value={assLib} onChange={(e) => setAssLib(e.target.value)} style={{ ...inp, marginBottom: 8 }} />
                <button onClick={() => scaricaFile("Libertas")} style={btn("#2D6A4F", "white")}>⬇️ Scarica file Libertas</button>
              </div>
            </div>
          </div>
        </>
      )}

      {modale && <ModalePersona persona={modale} onChiudi={() => setModale(null)} onSalvato={() => { setModale(null); carica(); }} />}
    </div>
  );
}
