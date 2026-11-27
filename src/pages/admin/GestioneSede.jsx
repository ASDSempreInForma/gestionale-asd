import { useState, useEffect, useCallback } from "react";
import * as XLSX from "xlsx";
import Papa from "papaparse";
import { createClient } from "@supabase/supabase-js";
import { generaFileASI, generaFileLibertas } from "./esportaAssicurazioni.js";
import { generaRegistroFirmeASI, generaRegistroFirmeLibertas, generaRegistroFirmeMistoASI, generaRegistroFirmeMistoLibertas, generaRegistroFirmeGiornoASI, generaRegistroFirmeGiornoLibertas } from "./registroFirme.js";
import { generaFoglioPresenzeSede } from "./foglioPresenzeSede.js";
import { generaFoglioPresenzeExcelSede } from "./foglioPresenzeExcel.js";
import CampoDocumento from "../../CampoDocumento.jsx";
import { caricaSuStorage } from "../../scansioneDocumento.js";
import ComboComune from "../../ComboComune.jsx";
import { caricaComuni, capUnicoDelComune } from "../../comuniItaliani.js";
import { pulisciCF, datiDaCF, problemiCF } from "../../codiceFiscale.js";
import { scaricaTesseraPdf, ENTI_TESSERA } from "../../tesseraAssociativa.js";
import { caricaFestivitaSede, lezioniInFestivita } from "../../festivitaSede.js";
import { generaDomandeAdesionePresenza } from "../../pdfModuli.js";

const SUPABASE_URL = "https://ebsuqdxflygxhuptnnun.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const C = "#4A5560"; // stesso grafite usato per l'Area SEDE
const CL = "#EEF0F1";
const GIORNI_LABEL = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];
const MESI = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
// Stessi stati/colori usati in AreaSede.jsx — tenerli identici perché la
// stessa lezione può essere vista da qui (sola lettura) o da lì (Sabina/istruttori).
const STATI = [
  { value: 'svolta', label: 'Svolta', badge: '#1f8a52' },
  { value: 'sospesa', label: 'Sospesa (festività/ponte)', badge: '#9a9a9a' },
  { value: 'assente_senza_sostituto', label: 'Assente, nessun sostituto', badge: '#c0392b' },
  // 27/11/2026: allieve tutte assenti senza preavviso — la lezione conta nel pacchetto
  // (non slitta, non si recupera) e l'insegnante non viene pagata.
  { value: 'persa', label: 'Persa (allieve assenti senza preavviso)', badge: '#8e44ad' },
];
function euro(n) { return n == null ? '—' : `€ ${Number(n).toFixed(2)}`; }

// Stagione sportiva corrente in formato esteso (es. "2026/2027"), da agosto
// in poi è la nuova stagione — usata per l'intestazione dei registri firme.
function stagioneCorrente() {
  const oggi = new Date();
  const anno = oggi.getMonth() >= 7 ? oggi.getFullYear() : oggi.getFullYear() - 1;
  return `${anno}/${anno + 1}`;
}

// Estrae il numero totale di lezioni previste dal testo della nota del turno
// (es. "N.Lezioni:8" o "N.Lezioni:8 (da verificare)").
function nLezioniDaNota(note) {
  const m = String(note || "").match(/N\.Lezioni:(\d+)/);
  return m ? Number(m[1]) : null;
}

// Sostituisce (o aggiunge, se assente) il numero N.Lezioni dentro la nota,
// preservando eventuale altro testo presente — usato per "rinnovare" un
// turno aggiungendo altre lezioni quando ha esaurito quelle previste.
function sostituisciNLezioni(note, nuovoTotale) {
  const testo = String(note || "");
  if (/N\.Lezioni:\d+/.test(testo)) return testo.replace(/N\.Lezioni:\d+/, `N.Lezioni:${nuovoTotale}`);
  return testo ? `${testo} N.Lezioni:${nuovoTotale}` : `N.Lezioni:${nuovoTotale}`;
}

async function chiamaAreaSede(action, payload) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/area-sede`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, payload }),
  });
  const dati = await res.json();
  if (!res.ok) throw new Error(dati.error || "Errore nella richiesta");
  return dati;
}

// Converte un iscritto di sede_turno_iscritti nella forma { soci: {...} } che
// si aspettano registroFirme.js / esportaAssicurazioni.js (già usati per il
// resto del gestionale) — così riusiamo quel codice invece di duplicarlo.
function comeIscrizione(i) {
  return {
    // Dal 28/09/2026 le persone SEDE caricano il certificato dall'Area Tesserati:
    // se c'e', la scadenza compare anche nei registri firme come per le palestre.
    data_scadenza_certificato: i.data_scadenza_certificato || null,
    soci: {
      cognome: i.cognome, nome: i.nome, cf: i.cf, data_nascita: i.data_nascita,
      comune_nascita: i.comune_nascita, provincia_nascita: i.provincia_nascita,
      comune_residenza: i.comune_residenza, provincia_residenza: i.provincia_residenza,
      cap: i.cap, indirizzo: i.indirizzo, sesso: i.sesso, telefono: i.telefono,
      email: i.email, numero_tessera: i.numero_tessera,
    },
  };
}

// ─── Certificato medico caricato dalla persona (Area Tesserati, 28/09/2026) ──
// Per ora nessuna verifica: si mostra solo lo stato e si puo' aprire il file.
function oggiLocale() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtDataIt(iso) {
  if (!iso) return "";
  const [y, m, g] = iso.split("-");
  return `${g}/${m}/${y}`;
}
function BadgeCertificatoSede({ persona }) {
  const scad = persona.data_scadenza_certificato;
  if (!persona.certificato_url || !scad) {
    return <span style={{ fontSize: 11, color: "#c0392b", background: "#fdecea", borderRadius: 6, padding: "1px 6px", marginLeft: 6 }}>🩺 Certificato mancante</span>;
  }
  const scaduto = scad < oggiLocale();
  return (
    <span style={{ fontSize: 11, color: scaduto ? "#c0392b" : "#1f8a52", background: scaduto ? "#fdecea" : "#e8f6ee", borderRadius: 6, padding: "1px 6px", marginLeft: 6 }}>
      🩺 {scaduto ? "Scaduto il" : "Valido fino al"} {fmtDataIt(scad)}
    </span>
  );
}
async function apriCertificatoSede(path) {
  // Finestra aperta subito al click: dopo una chiamata asincrona il browser la bloccherebbe
  const w = window.open("", "_blank");
  const { data, error } = await supabase.storage.from("documenti-soci").createSignedUrl(path, 120);
  if (error || !data?.signedUrl) {
    if (w) w.close();
    alert("Impossibile aprire il certificato: " + (error?.message || "file non trovato"));
    return;
  }
  if (w) w.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}

export default function GestioneSede() {
  const [tab, setTab] = useState("turni");
  const [conteggio, setConteggio] = useState(null);
  const [caricandoConteggio, setCaricandoConteggio] = useState(true);
  // 18/10/2026: il riquadro "N persone senza tesseramento" si apre con l'elenco
  const [mostraSenzaTessera, setMostraSenzaTessera] = useState(false);
  const [vai, setVai] = useState(null); // { cf, ts } -> apre la persona nel suo turno

  const caricaConteggio = useCallback(async () => {
    setCaricandoConteggio(true);
    // 04/11/2026 (Solomon, caso Rocca Annamaria): chi non è in nessun turno attivo
    // non frequenta (per ora) e non va tesserato, quindi non conta nel riquadro.
    try {
      const base = await chiamaAreaSede("conteggio_tesseramento", {});
      const [{ data: persone }, { data: join }] = await Promise.all([
        supabase.from("sede_persone").select("id, tessera_stagione, numero_tessera"),
        supabase.from("sede_turno_iscritti").select("persona_id, turno:sede_turni(attivo)"),
      ]);
      if (persone && join) {
        const inTurno = new Set(join.filter((j) => j.turno && j.turno.attivo !== false).map((j) => j.persona_id));
        const attive = persone.filter((p) => inTurno.has(p.id));
        const aggiornati = attive.filter((p) => p.tessera_stagione === base.stagione).length;
        setConteggio({ ...base, totale: attive.length, aggiornati, non_aggiornati: attive.length - aggiornati });
      } else setConteggio(base);
    }
    catch { /* silenzioso: non è critico per l'uso della pagina */ }
    finally { setCaricandoConteggio(false); }
  }, []);

  useEffect(() => { caricaConteggio(); }, [caricaConteggio, tab]);

  return (
    <div style={{ padding: 20 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 20, color: "#222" }}>Gestione SEDE</h2>
      <p style={{ margin: "0 0 18px", fontSize: 13, color: "#777" }}>
        Turni, gruppi, elenchi da stampare ed export assicurazioni per la SEDE (Via del Brolo). Le presenze si registrano dall'Area SEDE dedicata a Sabina/istruttori; i compensi sono consultabili anche qui, in sola lettura.
      </p>

      {!caricandoConteggio && conteggio && (
        <div onClick={() => conteggio.non_aggiornati > 0 && setMostraSenzaTessera((v) => !v)}
          title={conteggio.non_aggiornati > 0 ? "Clicca per vedere chi sono" : ""}
          style={{
          cursor: conteggio.non_aggiornati > 0 ? "pointer" : "default",
          display: "inline-flex", alignItems: "center", gap: 10, marginBottom: 16,
          background: conteggio.non_aggiornati > 0 ? "#fdecea" : "#eafaf0",
          color: conteggio.non_aggiornati > 0 ? "#c0392b" : "#1f8a52",
          borderRadius: 10, padding: "8px 14px", fontSize: 13, fontWeight: 600,
        }}>
          🎫 {conteggio.non_aggiornati > 0
            ? `${conteggio.non_aggiornati} persone senza tesseramento ${conteggio.stagione} aggiornato ${mostraSenzaTessera ? "▲" : "▼ vedi chi sono"}`
            : `Tutte le ${conteggio.totale} persone hanno il tesseramento ${conteggio.stagione} aggiornato`}
        </div>
      )}

      {mostraSenzaTessera && conteggio && (
        <ElencoSenzaTessera
          stagione={conteggio.stagione}
          onApri={(cf) => { setTab("turni"); setVai({ cf, ts: Date.now() }); }}
          onChiudi={() => setMostraSenzaTessera(false)}
        />
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 18, borderBottom: "1px solid #eee" }}>
        {[
          ["turni", "📅 Turni & Gruppi"],
          ["import", "📥 Import elenco iscritti"],
          ["tessere", "🎫 Import tessere"],
          ["export", "📄 Export assicurazioni"],
          ["compensi", "💶 Compensi"],
        ].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            style={{
              background: "none", border: "none", borderBottom: tab === id ? `3px solid ${C}` : "3px solid transparent",
              padding: "10px 14px", fontSize: 13, fontWeight: tab === id ? 700 : 500, color: tab === id ? C : "#777", cursor: "pointer",
            }}>
            {label}
          </button>
        ))}
      </div>

      {tab === "turni" && <TurniEGruppi vai={vai} />}
      {tab === "import" && <ImportaIscritti />}
      {tab === "tessere" && <ImportaTessereSede />}
      {tab === "export" && <EsportaAssicurazioniSede />}
      {tab === "compensi" && <CompensiSede />}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// TAB 1 — Turni & Gruppi: vista per giorno, creazione/modifica turni,
// gestione persone (aggiungi/modifica/rimuovi/sposta), stampa registro
// firme Libertas/ASI per singolo turno.
// ─────────────────────────────────────────────────────────────────
// Tessera SEDE (13/10/2026): numero_tessera + tessera_stagione ("2026/2027") + ente_tessera.
// Vale fino al 31/08 di fine stagione; è "di questa stagione" se la stagione non è finita.
function scadenzaTesseraSede(p) {
  const m = String(p?.tessera_stagione || "").match(/^(\d{4})\s*\/\s*(\d{4})$/);
  return m ? `${m[2]}-08-31` : null;
}
function tesseraSedeValida(p) {
  const sc = scadenzaTesseraSede(p);
  if (!p?.numero_tessera || !sc) return false;
  const d = new Date();
  const oggi = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return sc >= oggi;
}
// Domanda di adesione già compilata, da firmare in presenza (10/11/2026,
// richiesta di Solomon): così in SEDE la persona deve solo firmare e pagare.
function corsoSedePerModulo(turno) {
  return {
    disciplina: "Corso in SEDE",
    sedi: { nome: "SEDE – Via del Brolo" },
    giorni_orari: turno ? `${GIORNI_LABEL[turno.giorno_settimana]} ${String(turno.orario || "").slice(0, 5)}` : "",
  };
}
async function scaricaSchedeAdesione(persone, turno, nomeFile) {
  try {
    await generaDomandeAdesionePresenza(persone.map((p) => ({ socio: p, corso: corsoSedePerModulo(turno) })), nomeFile);
  } catch (err) { alert("Non è stato possibile creare il modulo: " + err.message); }
}

async function stampaTesseraSede(p) {
  try {
    await scaricaTesseraPdf({ ...p, scadenza_tessera: scadenzaTesseraSede(p), ente_tessera: p.ente_tessera || null });
  } catch (err) { alert("Non è stato possibile creare la tessera: " + err.message); }
}

const CAMPI_ANAGRAFICA_VUOTI = {
  nome: "", cognome: "", cf: "", data_nascita: "", comune_nascita: "", provincia_nascita: "",
  comune_residenza: "", provincia_residenza: "", cap: "", indirizzo: "", sesso: "", telefono: "", email: "", numero_tessera: "",
  soprannome: "", ente_tessera: "",
};

// ─── Caricamento certificato da parte della segreteria (29/09/2026) ─────────
// Stesso risultato del caricamento dall'Area Tesserati: file nel bucket
// documenti-soci + scadenza su sede_persone. Nessuna verifica (scelta di
// Solomon). Scrive direttamente con l'utente admin loggato (RLS is_admin()).
function ModaleCertificatoSede({ persona, onClose, onSalvato }) {
  const [documento, setDocumento] = useState(null);
  const [scadenza, setScadenza] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [errore, setErrore] = useState("");

  const salva = async () => {
    if (!documento || !scadenza) { setErrore("Carica il documento e indica la data di scadenza."); return; }
    setSalvando(true); setErrore("");
    const cf = (persona.cf || "").trim().toUpperCase();
    const cartella = cf || `SEDE_${persona.persona_id}`;
    const r = await caricaSuStorage(supabase, `${cartella}/certificato_sede_${Date.now()}`, documento);
    if (r.errore) { setErrore("Caricamento non riuscito: " + r.errore); setSalvando(false); return; }
    const valori = { certificato_url: r.percorso, data_scadenza_certificato: scadenza, certificato_caricato_il: new Date().toISOString() };
    // Con il CF si aggiornano tutte le eventuali schede della stessa persona
    const q = supabase.from("sede_persone").update(valori);
    const { error } = cf ? await q.eq("cf", cf) : await q.eq("id", persona.persona_id);
    if (error) { setErrore("Salvataggio non riuscito: " + error.message); setSalvando(false); return; }
    onSalvato();
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 12, padding: 20, width: "100%", maxWidth: 440, maxHeight: "90vh", overflowY: "auto" }}>
        <h3 style={{ margin: "0 0 4px" }}>Carica certificato medico</h3>
        <div style={{ fontSize: 13, color: "#666", marginBottom: 14 }}>{persona.cognome} {persona.nome}</div>
        <CampoDocumento onChange={setDocumento} colore={C} etichettaPulsante="📷 Fotografa o scegli il certificato" />
        <label style={{ display: "block", fontSize: 12, color: "#888", marginTop: 14 }}>Data di scadenza</label>
        <input type="date" value={scadenza} onChange={(e) => setScadenza(e.target.value)}
          style={{ width: "100%", padding: 8, borderRadius: 6, border: "1px solid #ddd", boxSizing: "border-box" }} />
        {errore && <p style={{ color: "#c0392b", fontSize: 13 }}>{errore}</p>}
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button onClick={onClose} disabled={salvando} style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #ddd", background: "#fff", cursor: "pointer" }}>Annulla</button>
          <button onClick={salva} disabled={salvando} style={{ flex: 2, padding: 10, borderRadius: 8, border: "none", background: C, color: "#fff", fontWeight: 600, cursor: "pointer", opacity: salvando ? 0.6 : 1 }}>
            {salvando ? "Salvataggio..." : "Salva certificato"}
          </button>
        </div>
      </div>
    </div>
  );
}

// 18/10/2026 — Elenco di chi frequenta la SEDE senza tessera della stagione in
// corso (stessa regola del conteggio: tessera_stagione diversa o numero vuoto).
// Per ognuno: turni, eventuale tessera/iscrizione in palestra (si tessera UNA
// volta sola) e il pulsante per aprire la sua scheda nel turno.
function ElencoSenzaTessera({ stagione, onApri, onChiudi }) {
  const [righe, setRighe] = useState(null);
  const [errore, setErrore] = useState("");
  useEffect(() => {
    (async () => {
      try {
        const { data: persone, error } = await supabase.from("sede_persone")
          .select("id, cf, cognome, nome, soprannome, numero_tessera, tessera_stagione, telefono")
          .or(`tessera_stagione.is.null,tessera_stagione.neq.${stagione},numero_tessera.is.null`)
          .order("cognome");
        if (error) throw error;
        const ids = (persone || []).map((p) => p.id);
        const cfs = [...new Set((persone || []).map((p) => (p.cf || "").toUpperCase()).filter(Boolean))];
        const [{ data: join }, { data: soci }, { data: stag }] = await Promise.all([
          ids.length ? supabase.from("sede_turno_iscritti").select("persona_id, turno:sede_turni(giorno_settimana, orario, attivo)").in("persona_id", ids) : { data: [] },
          cfs.length ? supabase.from("soci").select("cf, numero_tessera, scadenza_tessera, ente_tessera").in("cf", cfs) : { data: [] },
          supabase.from("stagioni").select("id").eq("attiva", true).maybeSingle(),
        ]);
        const { data: isc } = cfs.length && stag
          ? await supabase.from("iscrizioni").select("socio_cf, stato_pagamento, corsi!iscrizioni_corso_id_fkey(codice_corso)").in("socio_cf", cfs).eq("stagione_id", stag.id).neq("stato_pagamento", "annullata")
          : { data: [] };
        const oggi = new Date().toISOString().slice(0, 10);
        setRighe((persone || []).map((p) => {
          const cf = (p.cf || "").toUpperCase();
          const turni = (join || []).filter((j) => j.persona_id === p.id && j.turno && j.turno.attivo !== false)
            .map((j) => `${GIORNI_LABEL[j.turno.giorno_settimana]?.slice(0, 3)} ${String(j.turno.orario || "").slice(0, 5)}`);
          const socio = (soci || []).find((x) => x.cf === cf);
          const tesseraPalestra = socio?.numero_tessera && (!socio.scadenza_tessera || String(socio.scadenza_tessera).slice(0, 10) >= oggi)
            ? `${socio.ente_tessera || ""} ${socio.numero_tessera}`.trim() : null;
          const corsi = (isc || []).filter((i) => i.socio_cf === cf)
            .map((i) => `${i.corsi?.codice_corso || "?"}${i.stato_pagamento === "confermato" ? " (pagato)" : i.stato_pagamento === "dichiarato" ? " (ricevuta in verifica)" : " (da pagare)"}`);
          return { ...p, cf, turni, tesseraPalestra, corsi };
        }).filter((r) => r.turni.length > 0)); // 04/11/2026: chi non è in nessun turno non va tesserato
      } catch (e) { setErrore(e.message || String(e)); }
    })();
  }, [stagione]);

  return (
    <div style={{ background: "#fff", border: "1px solid #f5c6cb", borderRadius: 10, padding: "12px 14px", marginBottom: 18 }}>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
        <b style={{ fontSize: 14, color: "#c0392b", flex: 1 }}>🎫 Senza tesseramento {stagione}</b>
        <button onClick={onChiudi} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16 }}>✕</button>
      </div>
      {errore && <div style={{ color: "#c0392b", fontSize: 13 }}>{errore}</div>}
      {!righe && !errore && <div style={{ color: "#999", fontSize: 13 }}>Caricamento…</div>}
      {righe && righe.map((r) => (
        <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 0", borderTop: "1px solid #f5f5f5", fontSize: 13, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600, minWidth: 190 }}>{r.cognome} {r.nome}{r.soprannome ? ` (${r.soprannome})` : ""}</span>
          <span style={{ color: r.turni.length ? "#555" : "#c0392b", minWidth: 150 }}>{r.turni.length ? r.turni.join(", ") : "⚠️ in nessun turno"}</span>
          <span style={{ color: "#777", flex: 1 }}>
            {r.tesseraPalestra && <>🪪 già tesserato in palestra ({r.tesseraPalestra}) · </>}
            {r.corsi.length > 0 && <>anche in palestra: {r.corsi.join(", ")}</>}
          </span>
          {r.turni.length > 0 && r.cf && (
            <button onClick={() => onApri(r.cf)} style={{ background: C, color: "#fff", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}>
              ✏️ Apri scheda
            </button>
          )}
        </div>
      ))}
      {righe && (
        <div style={{ fontSize: 12, color: "#777", marginTop: 8 }}>
          Chi frequenta anche le palestre si tessera <b>una volta sola</b>. Chi non è in nessun turno (es. vecchi iscritti che torneranno) non compare qui: va tesserato quando lo aggiungi a un turno.
        </div>
      )}
    </div>
  );
}

function TurniEGruppi({ vai }) {
  const [turni, setTurni] = useState([]);
  const [istruttori, setIstruttori] = useState([]);
  const [sospensioni, setSospensioni] = useState([]);
  const [festivitaSede, setFestivitaSede] = useState([]);
  const [caricando, setCaricando] = useState(true);
  const [errore, setErrore] = useState("");
  const [giornoAttivo, setGiornoAttivo] = useState(1);
  const [espansi, setEspansi] = useState(new Set());
  const [modaleTurno, setModaleTurno] = useState(null); // null | { turno: obj|null }
  const [modalePersona, setModalePersona] = useState(null); // null | { turnoId, persona: obj|null }
  const [modaleFoglio, setModaleFoglio] = useState(null); // null | turno
  const [modaleCertificato, setModaleCertificato] = useState(null); // null | persona
  const [modaleSelezione, setModaleSelezione] = useState(null); // null | { titolo, persone, onConferma }

  const carica = useCallback(async () => {
    setCaricando(true);
    try {
      const [dati, datiIstr] = await Promise.all([
        chiamaAreaSede("lista_turni_con_iscritti", {}),
        chiamaAreaSede("lista_istruttori_sede", {}),
      ]);
      const turniCaricati = dati.turni || [];
      setTurni(turniCaricati);
      setIstruttori(datiIstr.istruttori || []);
      // Ogni lezione è considerata svolta di default dal titolare (17/09/2026):
      // per sapere quante ne sono state fatte finora basta contare le settimane
      // trascorse da "Data di inizio" e sottrarre le eventuali sospensioni
      // registrate in Area SEDE — niente più bisogno di conferme esplicite.
      const minDataInizio = turniCaricati.reduce((min, t) => (t.data_inizio && (!min || t.data_inizio < min)) ? t.data_inizio : min, null);
      if (minDataInizio) {
        const oggiIso = new Date().toISOString().slice(0, 10);
        const datiLezioni = await chiamaAreaSede("lista_lezioni_intervallo", { data_inizio: minDataInizio, data_fine: oggiIso });
        setSospensioni((datiLezioni.lezioni || []).filter((l) => l.stato === "sospesa"));
        setFestivitaSede(await caricaFestivitaSede(supabase));
      } else {
        setSospensioni([]);
      }
    } catch (err) { setErrore(err.message); }
    finally { setCaricando(false); }

  }, []);

  useEffect(() => { carica(); }, [carica]);

  // Quante lezioni risultano svolte finora per un turno, contando le
  // settimane trascorse dalla sua "Data di inizio" e sottraendo le
  // sospensioni registrate — stessa logica della vista settimanale in
  // Area SEDE, dove ogni lezione è considerata svolta di default.
  function svolteAttuali(turno) {
    if (!turno.data_inizio) return 0;
    const inizio = new Date(turno.data_inizio + "T00:00:00");
    const oggi = new Date();
    const settimane = Math.floor((oggi - inizio) / (7 * 24 * 3600 * 1000)) + 1;
    if (settimane <= 0) return 0;
    const sosp = sospensioni.filter((s) => s.istruttore_id === turno.istruttore_id && (s.orario || "") === (turno.orario || ""));
    // 04/11/2026: anche le chiusure della SEDE (Natale, Pasqua, festività) non contano
    const domani = new Date(oggi); domani.setDate(domani.getDate() + 1);
    const nFeste = lezioniInFestivita(turno, domani, festivitaSede, new Set(sosp.map((x) => x.data)));
    return Math.max(0, settimane - sosp.length - nFeste);
  }

  function toggleEspanso(id) {
    setEspansi((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const turniGiorno = turni.filter((t) => t.giorno_settimana === giornoAttivo);
  const giorniConTurni = [1, 2, 3, 4, 5, 6].filter((g) => turni.some((t) => t.giorno_settimana === g));

  // Elenco di tutte le persone di tutti i turni, per la ricerca globale
  // ("in che corso è questa persona?") e per riusarne i dati altrove.
  const tuttePersone = turni.flatMap((t) => (t.iscritti || []).map((i) => ({ ...i, turno: t })));

  const [ricercaPersona, setRicercaPersona] = useState("");
  const risultatiRicerca = ricercaPersona.trim().length >= 2
    ? tuttePersone.filter((p) => `${p.cognome} ${p.nome}`.toLowerCase().includes(ricercaPersona.trim().toLowerCase()))
    : [];

  function vaiAlTurno(p) {
    setGiornoAttivo(p.turno.giorno_settimana);
    setEspansi((prev) => new Set(prev).add(p.turno.id));
    setRicercaPersona("");
  }

  // 18/10/2026: dall'elenco "senza tesseramento" — apre il turno e la scheda della persona
  useEffect(() => {
    if (!vai?.cf || !turni.length) return;
    const p = tuttePersone.find((x) => (x.cf || "").toUpperCase() === vai.cf);
    if (!p) return;
    vaiAlTurno(p);
    const { turno, ...persona } = p;
    setModalePersona({ turnoId: turno.id, persona });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vai, turni]);

  // Prima di ogni stampa/export apre il modale di selezione persone, così si
  // può escludere al volo chi non è ancora iscritto davvero o ha dati
  // incompleti (es. Becchetti) — richiesto da Solomon il 16/09/2026.
  function apriSelezione(titolo, persone, onConferma) {
    if (persone.length === 0) { alert("Nessun iscritto disponibile."); return; }
    setModaleSelezione({ titolo, persone, onConferma });
  }

  function stampa(turno, ente) {
    apriSelezione(`Registro ${ente} — ${GIORNI_LABEL[turno.giorno_settimana]} ${turno.orario?.slice(0, 5)}`, turno.iscritti || [], async (selezionati) => {
      const iscrizioni = selezionati.map(comeIscrizione);
      const corsoFinto = { codice_corso: `SEDE_${GIORNI_LABEL[turno.giorno_settimana].slice(0, 3)}_${turno.orario.replace(":", "")}` };
      if (ente === "ASI") await generaRegistroFirmeASI(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
      else await generaRegistroFirmeLibertas(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
    });
  }

  function esportaDati(turno, ente) {
    apriSelezione(`Export ${ente} — ${GIORNI_LABEL[turno.giorno_settimana]} ${turno.orario?.slice(0, 5)}`, turno.iscritti || [], (selezionati) => {
      const iscrizioni = selezionati.map(comeIscrizione);
      const corsoFinto = { codice_corso: `SEDE_${GIORNI_LABEL[turno.giorno_settimana].slice(0, 3)}_${turno.orario.replace(":", "")}` };
      if (ente === "ASI") generaFileASI(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
      else generaFileLibertas(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
    });
  }

  // Registro firme PDF con TUTTI i turni del giorno in un unico file: una
  // pagina dedicata a ciascun turno (non mescolati), la stessa persona non
  // viene esclusa se compare in più turni — ogni turno ha le sue pagine
  // (richiesto da Solomon il 16/09/2026).
  async function stampaRegistriGiorno(ente) {
    const sezioni = turniGiorno
      .filter((t) => (t.iscritti || []).length > 0)
      .map((t) => ({
        titolo: `${t.istruttore?.nome} ${t.istruttore?.cognome} — ${GIORNI_LABEL[t.giorno_settimana]} ${t.orario?.slice(0, 5)}`,
        iscritti: (t.iscritti || []).map(comeIscrizione),
      }));
    if (sezioni.length === 0) { alert("Nessun iscritto nei turni di questo giorno."); return; }
    const nomeFile = `Registro_Firme_${ente}_${GIORNI_LABEL[giornoAttivo]}.pdf`;
    if (ente === "ASI") await generaRegistroFirmeGiornoASI(sezioni, { nome: stagioneCorrente() }, nomeFile);
    else await generaRegistroFirmeGiornoLibertas(sezioni, { nome: stagioneCorrente() }, nomeFile);
  }

  // File dati (.xls/.csv) da caricare sui portali Libertas/ASI con TUTTE le
  // persone del giorno selezionato (deduplicate per CF se iscritte a più
  // turni dello stesso giorno). Il registro firme PDF resta invece solo
  // per singolo turno (pulsanti dentro ogni riga) — non ha senso combinato
  // per giornata (chiarito da Solomon il 16/09/2026).
  function scaricaRegistriGiorno(ente) {
    const visti = new Set();
    const persone = [];
    for (const t of turniGiorno) {
      for (const i of t.iscritti || []) {
        const chiave = (i.cf || `${i.cognome}|${i.nome}`).toUpperCase();
        if (visti.has(chiave)) continue;
        visti.add(chiave);
        persone.push(i);
      }
    }
    apriSelezione(`${ente} del giorno — ${GIORNI_LABEL[giornoAttivo]}`, persone, (selezionati) => {
      const iscrizioni = selezionati.map(comeIscrizione);
      const corsoFinto = { codice_corso: `SEDE_${GIORNI_LABEL[giornoAttivo].slice(0, 3)}` };
      if (ente === "ASI") generaFileASI(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
      else generaFileLibertas(corsoFinto, iscrizioni, { nome: stagioneCorrente() });
    });
  }

  async function eliminaTurno(turno) {
    if (!window.confirm(`Eliminare il turno delle ${turno.orario?.slice(0, 5)} (${turno.istruttore?.nome} ${turno.istruttore?.cognome})? Le persone iscritte a questo turno verranno rimosse.`)) return;
    try { await chiamaAreaSede("elimina_turno", { id: turno.id }); carica(); } catch (err) { alert(err.message); }
  }

  // "Rinnova" un turno che ha esaurito le lezioni previste: chiede quante
  // lezioni aggiungere e aggiorna il totale nella nota (N.Lezioni) — le
  // lezioni già segnate come svolte in Area SEDE non vengono toccate,
  // continuano semplicemente a contare verso il nuovo totale.
  async function rinnovaTurno(turno) {
    const attuale = nLezioniDaNota(turno.note) || 0;
    const risposta = window.prompt(`Quante lezioni aggiungere a questo turno? (attualmente previste: ${attuale})`, String(attuale || 8));
    if (!risposta) return;
    const daAggiungere = Number(risposta);
    if (!daAggiungere || daAggiungere <= 0) { alert("Inserisci un numero valido."); return; }
    const nuovoTotale = attuale + daAggiungere;
    try {
      await chiamaAreaSede("salva_turno", { ...turno, id: turno.id, note: sostituisciNLezioni(turno.note, nuovoTotale) });
      carica();
    } catch (err) { alert(err.message); }
  }

  async function rimuoviPersona(persona) {
    if (!window.confirm(`Rimuovere ${persona.cognome} ${persona.nome} da questo turno?`)) return;
    try { await chiamaAreaSede("elimina_iscritto_turno", { id: persona.id }); carica(); } catch (err) { alert(err.message); }
  }

  return (
    <div>
      {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginBottom: 14 }}>{errore}</div>}
      {caricando ? <div style={{ color: "#999" }}>Caricamento…</div> : (
        <>
          <div style={{ position: "relative", marginBottom: 16, maxWidth: 420 }}>
            <input type="text" placeholder="🔎 Cerca una persona per sapere in che corso è…" value={ricercaPersona}
              onChange={(e) => setRicercaPersona(e.target.value)}
              style={{ width: "100%", padding: "9px 12px", border: `1px solid ${C}`, borderRadius: 8, fontSize: 13 }} />
            {risultatiRicerca.length > 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "#fff", border: "1px solid #eee", borderRadius: 8, marginTop: 4, maxHeight: 280, overflowY: "auto", zIndex: 20, boxShadow: "0 4px 14px rgba(0,0,0,0.08)" }}>
                {risultatiRicerca.map((p) => (
                  <div key={p.id} onClick={() => vaiAlTurno(p)}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f5f5f5" }}>
                    <span style={{ flex: 1 }}>{p.cognome} {p.nome}</span>
                    <span style={{ color: "#777" }}>{GIORNI_LABEL[p.turno.giorno_settimana]} {p.turno.orario?.slice(0, 5)}</span>
                    <span style={{ color: "#999" }}>{p.turno.istruttore?.nome} {p.turno.istruttore?.cognome}</span>
                  </div>
                ))}
              </div>
            )}
            {ricercaPersona.trim().length >= 2 && risultatiRicerca.length === 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "#fff", border: "1px solid #eee", borderRadius: 8, marginTop: 4, padding: "8px 12px", fontSize: 13, color: "#999" }}>
                Nessuna persona trovata con questo nome.
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {giorniConTurni.map((g) => (
                <button key={g} onClick={() => setGiornoAttivo(g)}
                  style={{
                    background: giornoAttivo === g ? C : "#fff", color: giornoAttivo === g ? "#fff" : "#444",
                    border: `1px solid ${C}`, borderRadius: 8, padding: "6px 14px", fontSize: 13, cursor: "pointer",
                  }}>
                  {GIORNI_LABEL[g]} ({turni.filter((t) => t.giorno_settimana === g).length})
                </button>
              ))}
              {![1, 2, 3, 4, 5, 6].every((g) => giorniConTurni.includes(g)) && (
                <select value={giornoAttivo} onChange={(e) => setGiornoAttivo(Number(e.target.value))} style={{ border: `1px solid ${C}`, borderRadius: 8, padding: "6px 10px", fontSize: 13, color: "#444" }}>
                  {[1, 2, 3, 4, 5, 6].filter((g) => !giorniConTurni.includes(g)).map((g) => <option key={g} value={g}>{GIORNI_LABEL[g]} (0)</option>)}
                </select>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => stampaRegistriGiorno("Libertas")}
                style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>
                🖨️ Registri Libertas del giorno
              </button>
              <button onClick={() => stampaRegistriGiorno("ASI")}
                style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>
                🖨️ Registri ASI del giorno
              </button>
              <button onClick={() => scaricaRegistriGiorno("Libertas")}
                style={{ background: "#fff", color: "#1f8a52", border: "1px solid #1f8a52", borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>
                ⬇️ Libertas (.xls) del giorno
              </button>
              <button onClick={() => scaricaRegistriGiorno("ASI")}
                style={{ background: "#fff", color: "#1f8a52", border: "1px solid #1f8a52", borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>
                ⬇️ ASI (.csv) del giorno
              </button>
              <button onClick={() => setModaleTurno({ turno: null, giornoDefault: giornoAttivo })}
                style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                + Nuovo turno
              </button>
            </div>
          </div>

          {turniGiorno.length === 0 && <div style={{ color: "#999", fontSize: 13 }}>Nessun turno per questo giorno.</div>}

          <div style={{ display: "grid", gap: 10 }}>
            {turniGiorno.map((t) => {
              const aperto = espansi.has(t.id);
              return (
                <div key={t.id} style={{ background: "#fff", border: "1px solid #eee", borderRadius: 10, overflow: "hidden" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "12px 16px", background: aperto ? CL : "#fff" }}>
                    <div onClick={() => toggleEspanso(t.id)} style={{ display: "flex", alignItems: "center", gap: 14, flex: 1, cursor: "pointer" }}>
                      <div style={{ fontWeight: 700, width: 60 }}>{t.orario?.slice(0, 5)}</div>
                      <div style={{ flex: 1 }}>{t.istruttore?.nome} {t.istruttore?.cognome}</div>
                      <div style={{ color: "#777", fontSize: 12 }}>{t.iscritti?.length || 0} iscritti</div>
                      {t.note && <div style={{ color: "#aaa", fontSize: 11 }}>{t.note}</div>}
                      {(() => {
                        const nTot = nLezioniDaNota(t.note);
                        const svolte = svolteAttuali(t);
                        if (!nTot) return null;
                        const completato = svolte >= nTot;
                        // 04/11/2026 (Solomon): si può rinnovare in qualsiasi momento; dalla
                        // penultima lezione in poi il pulsante "Rinnova" si vede in arancione.
                        const quasiFinito = !completato && svolte >= nTot - 2;
                        return (
                          <span onClick={(e) => { e.stopPropagation(); rinnovaTurno(t); }}
                            style={{ background: completato ? "#fdecea" : quasiFinito ? "#FEF3C7" : "#f0f0f0", color: completato ? "#c0392b" : quasiFinito ? "#92400E" : "#777", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}
                            title="Clicca per rinnovare (aggiungere altre lezioni)">
                            {completato ? `🔁 ${svolte}/${nTot} — Rinnova` : quasiFinito ? `${svolte}/${nTot} — 🔁 Rinnova` : `${svolte}/${nTot} svolte · 🔁`}
                          </span>
                        );
                      })()}
                      {t.data_inizio && new Date(t.data_inizio + "T00:00:00") <= new Date()
                        ? <span style={{ background: "#eafaf0", color: "#1f8a52", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600 }}>✅ Iniziato {t.data_inizio.split("-").reverse().join("/")}</span>
                        : <span style={{ background: "#fdecea", color: "#c0392b", borderRadius: 6, padding: "2px 8px", fontSize: 11, fontWeight: 600 }}>⏳ {t.data_inizio ? `Da iniziare (${t.data_inizio.split("-").reverse().join("/")})` : "Non iniziato"}</span>}
                    </div>
                    <button onClick={() => setModaleTurno({ turno: t })} title="Modifica turno" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14 }}>✏️</button>
                    <button onClick={() => eliminaTurno(t)} title="Elimina turno" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14 }}>🗑️</button>
                    <div onClick={() => toggleEspanso(t.id)} style={{ fontSize: 12, cursor: "pointer" }}>{aperto ? "▲" : "▼"}</div>
                  </div>
                  {aperto && (
                    <div style={{ padding: "10px 16px 16px", borderTop: "1px solid #f0f0f0" }}>
                      {(t.iscritti || []).length === 0 ? (
                        <div style={{ color: "#999", fontSize: 13, marginBottom: 10 }}>Nessun iscritto in questo turno.</div>
                      ) : (
                        <div style={{ marginBottom: 12 }}>
                          {t.iscritti.map((i) => (
                            <div key={i.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", borderBottom: "1px solid #f7f7f7", fontSize: 13 }}>
                              <div style={{ flex: 1 }}>
                                {i.cognome} {i.nome}{i.soprannome && <span style={{ color: "#888" }}> ({i.soprannome})</span>}
                                {!i.cf && <span style={{ color: "#c0392b", fontSize: 11 }}> (dati anagrafici incompleti)</span>}
                                <BadgeCertificatoSede persona={i} />
                                {!i.email && <span style={{ fontSize: 11, color: "#b7791f", marginLeft: 6 }}>✉️ senza email</span>}
                                {tesseraSedeValida(i) && <span style={{ fontSize: 11, color: "#1E3A5F", marginLeft: 6 }}>🪪 {i.ente_tessera ? `${i.ente_tessera} ` : ""}{i.numero_tessera}</span>}
                              </div>
                              {tesseraSedeValida(i) && (
                                <button onClick={() => stampaTesseraSede(i)} title="Stampa tessera associativa (PDF)" style={{ background: "none", border: "none", cursor: "pointer" }}>🪪</button>
                              )}
                              <button onClick={() => scaricaSchedeAdesione([i], t, `Domanda_Adesione_${i.cognome}_${i.nome}.pdf`)} title="Domanda di adesione compilata, da firmare in presenza (PDF)" style={{ background: "none", border: "none", cursor: "pointer" }}>📝</button>
                              {i.certificato_url && (
                                <button onClick={() => apriCertificatoSede(i.certificato_url)} title="Apri certificato" style={{ background: "none", border: "none", cursor: "pointer" }}>📄</button>
                              )}
                              <button onClick={() => setModaleCertificato(i)} title={i.certificato_url ? "Carica un nuovo certificato" : "Carica certificato"} style={{ background: "none", border: "none", cursor: "pointer" }}>📎</button>
                              <select value="" onChange={(e) => { if (e.target.value) chiamaAreaSede("salva_iscritto_turno", { ...i, id: i.id, turno_id: e.target.value }).then(carica).catch((err) => alert(err.message)); }}
                                style={{ fontSize: 11, border: "1px solid #ddd", borderRadius: 6, padding: "2px 4px", color: "#777" }}>
                                <option value="">↔ Sposta a…</option>
                                {turni.filter((t2) => t2.id !== t.id).map((t2) => (
                                  <option key={t2.id} value={t2.id}>{GIORNI_LABEL[t2.giorno_settimana].slice(0, 3)} {t2.orario?.slice(0, 5)} — {t2.istruttore?.nome}</option>
                                ))}
                              </select>
                              <button onClick={() => setModalePersona({ turnoId: t.id, persona: i })} title="Modifica" style={{ background: "none", border: "none", cursor: "pointer" }}>✏️</button>
                              <button onClick={() => rimuoviPersona(i)} title="Rimuovi" style={{ background: "none", border: "none", cursor: "pointer" }}>🗑️</button>
                            </div>
                          ))}
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button onClick={() => setModalePersona({ turnoId: t.id, persona: null })} style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>+ Aggiungi persona</button>
                        <button onClick={() => setModaleFoglio(t)} style={{ background: "#fff", color: "#8e44ad", border: "1px solid #8e44ad", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>🗓️ Foglio presenze (PDF)</button>
                        <button onClick={() => apriSelezione(`Domande di adesione — ${GIORNI_LABEL[t.giorno_settimana]} ${t.orario?.slice(0, 5)}`, t.iscritti || [], (sel) => scaricaSchedeAdesione(sel, t, `Domande_Adesione_SEDE_${GIORNI_LABEL[t.giorno_settimana]}_${String(t.orario || "").slice(0, 5).replace(":", "")}.pdf`))}
                          title="Moduli già compilati, senza firma: la persona firma in presenza" style={{ background: "#fff", color: "#B45309", border: "1px solid #B45309", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>📝 Domande di adesione (PDF)</button>
                        <button onClick={() => stampa(t, "Libertas")} style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>📄 Registro Libertas</button>
                        <button onClick={() => stampa(t, "ASI")} style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>📄 Registro ASI</button>
                        <button onClick={() => esportaDati(t, "Libertas")} style={{ background: "#fff", color: "#1f8a52", border: "1px solid #1f8a52", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>⬇️ Libertas (.xls)</button>
                        <button onClick={() => esportaDati(t, "ASI")} style={{ background: "#fff", color: "#1f8a52", border: "1px solid #1f8a52", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>⬇️ ASI (.csv)</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {modaleTurno && (
        <ModaleTurno turno={modaleTurno.turno} giornoDefault={modaleTurno.giornoDefault} istruttori={istruttori}
          onChiudi={() => setModaleTurno(null)} onSalvato={() => { setModaleTurno(null); carica(); }} />
      )}
      {modalePersona && (
        <ModalePersona turnoId={modalePersona.turnoId} persona={modalePersona.persona} personeEsistenti={tuttePersone}
          onChiudi={() => setModalePersona(null)} onSalvato={() => { setModalePersona(null); carica(); }} />
      )}
      {modaleCertificato && (
        <ModaleCertificatoSede persona={modaleCertificato} onClose={() => setModaleCertificato(null)}
          onSalvato={() => { setModaleCertificato(null); carica(); }} />
      )}
      {modaleFoglio && (
        <ModaleFoglioPresenze turno={modaleFoglio} prossimaLezione={svolteAttuali(modaleFoglio) + 1} festivitaSede={festivitaSede} onChiudi={() => setModaleFoglio(null)} />
      )}
      {modaleSelezione && (
        <ModaleSelezionaPersone titolo={modaleSelezione.titolo} persone={modaleSelezione.persone}
          onChiudi={() => setModaleSelezione(null)}
          onConferma={(selezionati) => { modaleSelezione.onConferma(selezionati); setModaleSelezione(null); }} />
      )}
    </div>
  );
}

function ModaleSelezionaPersone({ titolo, persone, onChiudi, onConferma }) {
  const [selezionati, setSelezionati] = useState(new Set(persone.map((p) => p.id)));

  function toggle(id) {
    setSelezionati((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function deselezionaIncompleti() {
    setSelezionati((prev) => {
      const next = new Set(prev);
      persone.filter((p) => !p.cf).forEach((p) => next.delete(p.id));
      return next;
    });
  }

  const nIncompleti = persone.filter((p) => !p.cf).length;

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 70, padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 12, padding: 24, width: 480, maxWidth: "95vw", maxHeight: "90vh", overflowY: "auto" }}>
        <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>{titolo}</h3>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: "#777" }}>Togli la spunta a chi vuoi escludere (es. non ancora iscritto davvero, o dati incompleti).</p>

        {nIncompleti > 0 && (
          <button onClick={deselezionaIncompleti} style={{ background: "none", border: "1px dashed #c0392b", color: "#c0392b", borderRadius: 8, padding: "6px 10px", fontSize: 12, cursor: "pointer", marginBottom: 12 }}>
            Deseleziona {nIncompleti} con dati incompleti
          </button>
        )}

        <div style={{ maxHeight: 320, overflowY: "auto", border: "1px solid #eee", borderRadius: 8, padding: 8, marginBottom: 14 }}>
          {persone.map((p) => (
            <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 4px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f7f7f7" }}>
              <input type="checkbox" checked={selezionati.has(p.id)} onChange={() => toggle(p.id)} />
              <span style={{ flex: 1 }}>{p.cognome} {p.nome}</span>
              {!p.cf && <span style={{ color: "#c0392b", fontSize: 11 }}>dati incompleti</span>}
            </label>
          ))}
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onChiudi} style={{ flex: 1, background: "#f0f0f0", border: "none", borderRadius: 8, padding: "10px 0", cursor: "pointer" }}>Annulla</button>
          <button onClick={() => onConferma(persone.filter((p) => selezionati.has(p.id)))} disabled={selezionati.size === 0}
            style={{ flex: 1, background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontWeight: 600, cursor: "pointer", opacity: selezionati.size === 0 ? 0.5 : 1 }}>
            Conferma ({selezionati.size})
          </button>
        </div>
      </div>
    </div>
  );
}

function ModaleFoglioPresenze({ turno, prossimaLezione = 1, festivitaSede = [], onChiudi }) {
  // 04/11/2026: il foglio parte dalla prossima lezione del turno (es. la 9ª dopo un
  // rinnovo), con le chiusure della SEDE già inserite tra i periodi da saltare.
  const nTotTurno = nLezioniDaNota(turno.note) || 8;
  const [primoNumero, setPrimoNumero] = useState(Math.max(1, prossimaLezione));
  const [quante, setQuante] = useState(() => { const r = nTotTurno - Math.max(1, prossimaLezione) + 1; return r > 0 ? r : 8; });
  const [dataInizio, setDataInizio] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() + ((turno.giorno_settimana - d.getDay() + 7) % 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const oggiIso = new Date().toLocaleDateString("sv-SE");
  const [esclusioni, setEsclusioni] = useState(() => festivitaSede.filter((f) => f.al >= oggiIso).map((f) => ({ dal: f.dal, al: f.al })));
  // Colonna vuota in fondo per un futuro iscritto da aggiungere a penna
  // (30/09/2026). Proposta attiva se il gruppo non e' ancora pieno (max 5).
  const [colonneVuote, setColonneVuote] = useState((turno.iscritti || []).length < 5 ? 1 : 0);
  const personeFoglio = [...(turno.iscritti || []), ...Array.from({ length: colonneVuote }, () => ({ cognome: "", nome: "" }))];
  const [generando, setGenerando] = useState(false);
  const [generandoExcel, setGenerandoExcel] = useState(false);
  const [errore, setErrore] = useState("");

  function aggiungiEsclusione() { setEsclusioni((prev) => [...prev, { dal: "", al: "" }]); }
  function aggiornaEsclusione(i, campo, val) { setEsclusioni((prev) => prev.map((e, idx) => (idx === i ? { ...e, [campo]: val } : e))); }
  function rimuoviEsclusione(i) { setEsclusioni((prev) => prev.filter((_, idx) => idx !== i)); }

  async function genera() {
    setErrore(""); setGenerando(true);
    try {
      await generaFoglioPresenzeSede(turno, personeFoglio, dataInizio, esclusioni.filter((e) => e.dal && e.al), { primoNumero, quante });
      onChiudi();
    } catch (err) { setErrore(err.message); }
    finally { setGenerando(false); }
  }

  function generaExcel() {
    setErrore(""); setGenerandoExcel(true);
    try {
      generaFoglioPresenzeExcelSede(turno, personeFoglio, dataInizio, esclusioni.filter((e) => e.dal && e.al), { primoNumero, quante });
    } catch (err) { setErrore(err.message); }
    finally { setGenerandoExcel(false); }
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 12, padding: 24, width: 460, maxWidth: "95vw" }}>
        <h3 style={{ margin: "0 0 4px", fontSize: 16 }}>Foglio presenze — {GIORNI_LABEL[turno.giorno_settimana]} {turno.orario?.slice(0, 5)}</h3>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: "#777" }}>Genera un PDF con una riga per ogni lezione (una a settimana da qui in poi) e una colonna per ogni iscritto, da stampare per la firma.</p>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Data della prima lezione</label>
        <input type="date" value={dataInizio} onChange={(e) => setDataInizio(e.target.value)} style={{ width: "100%", padding: 8, marginBottom: 14, border: "1px solid #ddd", borderRadius: 8 }} />

        <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
          <label style={{ flex: 1, fontSize: 12, color: "#555" }}>Parte dalla lezione n°
            <input type="number" min="1" value={primoNumero} onChange={(e) => setPrimoNumero(Number(e.target.value) || 1)} style={{ width: "100%", padding: 8, marginTop: 4, border: "1px solid #ddd", borderRadius: 8 }} />
          </label>
          <label style={{ flex: 1, fontSize: 12, color: "#555" }}>Quante lezioni stampare
            <input type="number" min="1" value={quante} onChange={(e) => setQuante(Number(e.target.value) || 1)} style={{ width: "100%", padding: 8, marginTop: 4, border: "1px solid #ddd", borderRadius: 8 }} />
          </label>
        </div>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Colonne vuote per nuovi iscritti (da scrivere a mano)</label>
        <select value={colonneVuote} onChange={(e) => setColonneVuote(Number(e.target.value))} style={{ width: "100%", padding: 8, marginBottom: 14, border: "1px solid #ddd", borderRadius: 8 }}>
          <option value={0}>Nessuna</option>
          <option value={1}>1 colonna vuota</option>
          <option value={2}>2 colonne vuote</option>
        </select>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 6 }}>Periodi di sospensione da saltare (es. vacanze di Natale)</label>
        {esclusioni.map((e, i) => (
          <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
            <input type="date" value={e.dal} onChange={(ev) => aggiornaEsclusione(i, "dal", ev.target.value)} style={{ flex: 1, padding: 6, border: "1px solid #ddd", borderRadius: 8, fontSize: 12 }} />
            <span style={{ fontSize: 12, color: "#999" }}>→</span>
            <input type="date" value={e.al} onChange={(ev) => aggiornaEsclusione(i, "al", ev.target.value)} style={{ flex: 1, padding: 6, border: "1px solid #ddd", borderRadius: 8, fontSize: 12 }} />
            <button onClick={() => rimuoviEsclusione(i)} style={{ background: "none", border: "none", cursor: "pointer" }}>🗑️</button>
          </div>
        ))}
        <button onClick={aggiungiEsclusione} style={{ background: "none", border: "1px dashed #ccc", borderRadius: 8, padding: "6px 10px", fontSize: 12, color: "#777", cursor: "pointer", marginBottom: 14 }}>+ Aggiungi periodo di sospensione</button>

        {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{errore}</div>}
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onChiudi} style={{ flex: 1, background: "#f0f0f0", border: "none", borderRadius: 8, padding: "10px 0", cursor: "pointer" }}>Annulla</button>
          <button onClick={generaExcel} disabled={generandoExcel} style={{ flex: 1, background: "#fff", color: "#1f8a52", border: "1px solid #1f8a52", borderRadius: 8, padding: "10px 0", fontWeight: 600, cursor: "pointer", opacity: generandoExcel ? 0.6 : 1 }}>{generandoExcel ? "Genero…" : "Excel (backup)"}</button>
          <button onClick={genera} disabled={generando} style={{ flex: 1, background: "#8e44ad", color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontWeight: 600, cursor: "pointer", opacity: generando ? 0.6 : 1 }}>{generando ? "Genero…" : "Genera PDF"}</button>
        </div>
      </div>
    </div>
  );
}

function ModaleTurno({ turno, giornoDefault, istruttori, onChiudi, onSalvato }) {
  const [form, setForm] = useState(turno ? {
    istruttore_id: turno.istruttore_id, giorno_settimana: turno.giorno_settimana, orario: turno.orario?.slice(0, 5), ore: turno.ore, note: turno.note || "", data_inizio: turno.data_inizio || "",
  } : { istruttore_id: istruttori[0]?.id || "", giorno_settimana: giornoDefault || 1, orario: "09:00", ore: 1, note: "", data_inizio: "" });
  const [errore, setErrore] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salva() {
    if (!form.istruttore_id || !form.orario) { setErrore("Istruttore e orario sono obbligatori."); return; }
    // 01/11/2026: un anno sbagliato nella data di inizio (2027 invece di 2026) teneva il
    // turno "non iniziato" e le sue ore sparivano dai compensi. Si chiede conferma.
    if (form.data_inizio) {
      const giorni = (new Date(form.data_inizio + "T00:00:00") - new Date()) / 86400000;
      if (giorni > 60 && !window.confirm(`La data di inizio è il ${form.data_inizio.split("-").reverse().join("/")}, tra più di due mesi: finché non arriva, le lezioni di questo turno non vengono contate nei compensi. Confermi questa data?`)) return;
    }
    setSalvando(true); setErrore("");
    try {
      await chiamaAreaSede("salva_turno", { id: turno?.id, ...form, numero_persone_default: turno?.numero_persone_default });
      onSalvato();
    } catch (err) { setErrore(err.message); }
    finally { setSalvando(false); }
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 12, padding: 24, width: 420, maxWidth: "95vw" }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 16 }}>{turno ? "Modifica turno" : "Nuovo turno"}</h3>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Giorno</label>
        <select value={form.giorno_settimana} onChange={(e) => setForm({ ...form, giorno_settimana: Number(e.target.value) })} style={{ width: "100%", padding: 8, marginBottom: 12, border: "1px solid #ddd", borderRadius: 8 }}>
          {[1, 2, 3, 4, 5, 6].map((g) => <option key={g} value={g}>{GIORNI_LABEL[g]}</option>)}
        </select>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Orario</label>
        <input type="time" value={form.orario} onChange={(e) => setForm({ ...form, orario: e.target.value })} style={{ width: "100%", padding: 8, marginBottom: 12, border: "1px solid #ddd", borderRadius: 8 }} />

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Istruttore</label>
        <select value={form.istruttore_id} onChange={(e) => setForm({ ...form, istruttore_id: e.target.value })} style={{ width: "100%", padding: 8, marginBottom: 12, border: "1px solid #ddd", borderRadius: 8 }}>
          {istruttori.map((i) => <option key={i.id} value={i.id}>{i.nome} {i.cognome}</option>)}
        </select>

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Ore (durata)</label>
        <input type="number" min="0.5" step="0.5" value={form.ore} onChange={(e) => setForm({ ...form, ore: Number(e.target.value) })} style={{ width: "100%", padding: 8, marginBottom: 12, border: "1px solid #ddd", borderRadius: 8 }} />

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Note (opzionale)</label>
        <input type="text" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} style={{ width: "100%", padding: 8, marginBottom: 12, border: "1px solid #ddd", borderRadius: 8 }} />

        <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Data di inizio (lascia vuoto se non ancora nota)</label>
        <input type="date" value={form.data_inizio} onChange={(e) => setForm({ ...form, data_inizio: e.target.value })} style={{ width: "100%", padding: 8, marginBottom: 14, border: "1px solid #ddd", borderRadius: 8 }} />
        <p style={{ fontSize: 11, color: "#999", margin: "-10px 0 14px" }}>Senza data, o con una data futura, il turno risulta "non iniziato" nell'elenco.</p>

        {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{errore}</div>}
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onChiudi} style={{ flex: 1, background: "#f0f0f0", border: "none", borderRadius: 8, padding: "10px 0", cursor: "pointer" }}>Annulla</button>
          <button onClick={salva} disabled={salvando} style={{ flex: 1, background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontWeight: 600, cursor: "pointer", opacity: salvando ? 0.6 : 1 }}>{salvando ? "Salvo…" : "Salva"}</button>
        </div>
      </div>
    </div>
  );
}

function ModalePersona({ turnoId, persona, personeEsistenti, onChiudi, onSalvato }) {
  const [form, setForm] = useState(persona ? {
    nome: persona.nome || "", cognome: persona.cognome || "", cf: persona.cf || "", data_nascita: persona.data_nascita || "",
    comune_nascita: persona.comune_nascita || "", provincia_nascita: persona.provincia_nascita || "",
    comune_residenza: persona.comune_residenza || "", provincia_residenza: persona.provincia_residenza || "",
    cap: persona.cap || "", indirizzo: persona.indirizzo || "", sesso: persona.sesso || "",
    telefono: persona.telefono || "", email: persona.email || "", numero_tessera: persona.numero_tessera || "",
    soprannome: persona.soprannome || "", ente_tessera: persona.ente_tessera || "",
  } : CAMPI_ANAGRAFICA_VUOTI);
  const [errore, setErrore] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [ricercaEsistente, setRicercaEsistente] = useState("");
  const [sociPalestre, setSociPalestre] = useState([]);
  const [sedeSenzaTurno, setSedeSenzaTurno] = useState([]); // 04/11/2026: persone SEDE in nessun turno (es. Rocca)
  const [comuni, setComuni] = useState([]);
  const [confermaComunque, setConfermaComunque] = useState(false);

  useEffect(() => { caricaComuni().then(setComuni); }, []);

  function campo(k, v) { setForm((prev) => ({ ...prev, [k]: v })); setConfermaComunque(false); }

  // 10/10/2026: dal codice fiscale si compilano da soli data di nascita,
  // sesso e comune/provincia di nascita (solo se ancora vuoti).
  useEffect(() => {
    const dati = datiDaCF(form.cf);
    if (!dati) return;
    const comune = comuni.find((c) => c.codice === dati.codiceComune);
    setForm((prev) => ({
      ...prev,
      data_nascita: prev.data_nascita || dati.dataNascita,
      sesso: prev.sesso || dati.sesso,
      comune_nascita: prev.comune_nascita || (comune ? comune.nome : ""),
      provincia_nascita: prev.provincia_nascita || (comune ? comune.sigla : (dati.codiceComune.startsWith("Z") ? "EE" : "")),
    }));
  }, [form.cf, comuni]);

  // CAP compilato da solo se il comune di residenza ne ha uno solo
  useEffect(() => {
    if (form.cap) return;
    const cap = capUnicoDelComune(comuni, form.comune_residenza);
    if (cap) setForm((prev) => ({ ...prev, cap }));
  }, [form.comune_residenza, comuni]);

  // 10/10/2026: la ricerca guarda anche gli iscritti delle PALESTRE (tabella
  // soci), così chi frequenta già un corso non va riscritto a mano.
  useEffect(() => {
    if (persona) return;
    const parole = ricercaEsistente.trim().toLowerCase().replace(/[%,()*]/g, " ").split(/\s+/).filter(Boolean);
    if (parole.length === 0 || parole.join("").length < 2) { setSociPalestre([]); return; }
    let annullato = false;
    const t = setTimeout(async () => {
      const { data } = await supabase.from("soci")
        .select("cf, nome, cognome, soprannome, data_nascita, comune_nascita, provincia_nascita, comune_residenza, provincia_residenza, cap, indirizzo, sesso, telefono, email")
        .or(`cognome.ilike.%${parole[0]}%,nome.ilike.%${parole[0]}%`)
        .limit(40);
      // 04/11/2026: anche le persone SEDE che non sono in nessun turno (vecchi iscritti che tornano)
      const { data: sede } = await supabase.from("sede_persone")
        .select("id, cf, nome, cognome, soprannome, data_nascita, comune_nascita, provincia_nascita, comune_residenza, provincia_residenza, cap, indirizzo, sesso, telefono, email, numero_tessera, ente_tessera")
        .or(`cognome.ilike.%${parole[0]}%,nome.ilike.%${parole[0]}%`)
        .limit(40);
      if (annullato) return;
      const filtrati = (data || []).filter((p) => parole.every((w) => `${p.cognome} ${p.nome}`.toLowerCase().includes(w)));
      setSociPalestre(filtrati.slice(0, 8));
      setSedeSenzaTurno((sede || []).filter((p) => parole.every((w) => `${p.cognome} ${p.nome}`.toLowerCase().includes(w))).slice(0, 8));
    }, 250);
    return () => { annullato = true; clearTimeout(t); };
  }, [ricercaEsistente, persona]);

  const problemiCodice = problemiCF({ cf: form.cf, cognome: form.cognome, nome: form.nome, dataNascita: form.data_nascita, sesso: form.sesso });

  // Ricerca tra le persone già presenti nel gestionale (dedup per CF/nome),
  // per riusarne i dati invece di ricompilarli da zero — richiesto da
  // Solomon il 14/09/2026.
  const risultatiEsistenti = (() => {
    if (persona || ricercaEsistente.trim().length < 2 || !personeEsistenti) return [];
    const parole = ricercaEsistente.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const viste = new Set();
    const risultato = [];
    for (const p of personeEsistenti) {
      const nomeCompleto = `${p.cognome} ${p.nome}`.toLowerCase();
      if (!parole.every((w) => nomeCompleto.includes(w))) continue;
      const chiave = (p.cf || `${p.cognome}|${p.nome}`).toUpperCase();
      if (viste.has(chiave)) continue;
      viste.add(chiave);
      risultato.push(p);
      if (risultato.length >= 8) break;
    }
    // Persone SEDE non presenti in nessun turno
    for (const p of sedeSenzaTurno) {
      const chiave = (p.cf || `${p.cognome}|${p.nome}`).toUpperCase();
      if (viste.has(chiave)) continue;
      viste.add(chiave);
      risultato.push({ ...p, id: `sede-${p.id}` });
    }
    // Iscritti delle palestre non ancora presenti nella SEDE
    for (const p of sociPalestre) {
      const chiave = (p.cf || `${p.cognome}|${p.nome}`).toUpperCase();
      if (viste.has(chiave)) continue;
      viste.add(chiave);
      risultato.push({ ...p, id: `soci-${p.cf}`, daPalestre: true });
      if (risultato.length >= 12) break;
    }
    return risultato;
  })();

  function usaPersonaEsistente(p) {
    setForm({
      nome: p.nome || "", cognome: p.cognome || "", cf: p.cf || "", data_nascita: p.data_nascita || "",
      comune_nascita: p.comune_nascita || "", provincia_nascita: p.provincia_nascita || "",
      comune_residenza: p.comune_residenza || "", provincia_residenza: p.provincia_residenza || "",
      cap: p.cap || "", indirizzo: p.indirizzo || "", sesso: p.sesso || "",
      // 04/11/2026 (caso Ramos): per chi è già nella SEDE la tessera va riportata, altrimenti
      // aggiungendola a un secondo turno il salvataggio la cancellava.
      telefono: p.telefono || "", email: p.email || "", numero_tessera: p.daPalestre ? "" : (p.numero_tessera || ""),
      ente_tessera: p.daPalestre ? "" : (p.ente_tessera || ""),
      soprannome: p.soprannome || "",
    });
    setRicercaEsistente("");
    setConfermaComunque(false);
  }

  async function salva() {
    if (!form.nome || !form.cognome) { setErrore("Nome e cognome sono obbligatori."); return; }
    if (problemiCodice.length > 0 && !confermaComunque) {
      setErrore(`Controlla il codice fiscale: ${problemiCodice.join(", ")}. Correggi i dati oppure premi di nuovo "Salva comunque".`);
      setConfermaComunque(true);
      return;
    }
    setSalvando(true); setErrore("");
    try {
      // Il backend trova/crea la persona per CF: modificare i dati qui li
      // aggiorna automaticamente ovunque quella persona sia iscritta,
      // senza bisogno di conferme (archivio persone unico, come soci/
      // iscrizioni nel resto del gestionale — 18/09/2026).
      const { soprannome, ente_tessera, ...datiForm } = form;
      // 04/11/2026 (caso Ramos): aggiungendo una persona già esistente senza scrivere la tessera,
      // non si manda il campo — il backend altrimenti cancellava la tessera già salvata.
      const tesseraScritta = !!(form.numero_tessera || "").trim();
      if (!persona && !tesseraScritta) delete datiForm.numero_tessera;
      const esito = await chiamaAreaSede("salva_iscritto_turno", {
        id: persona?.id, turno_id: turnoId, ...datiForm,
        cf: pulisciCF(form.cf),
        provincia_nascita: (form.provincia_nascita || "").trim().toUpperCase(),
        provincia_residenza: (form.provincia_residenza || "").trim().toUpperCase(),
      });
      // Soprannome (12/10/2026): salvato direttamente sulla scheda della persona
      const personaId = esito?.persona_id || persona?.persona_id;
      if (personaId) {
        // Ente della tessera (13/10/2026): salvato insieme al soprannome; senza numero non ha senso
        const agg = {};
        if (persona || (soprannome || "").trim()) agg.soprannome = (soprannome || "").trim() || null;
        if (persona || tesseraScritta) agg.ente_tessera = tesseraScritta ? (ente_tessera || null) : null;
        const { error: errSop } = Object.keys(agg).length
          ? await supabase.from("sede_persone").update(agg).eq("id", personaId)
          : { error: null };
        if (errSop) console.error("Soprannome non salvato:", errSop.message);
      }
      onSalvato();
    } catch (err) { setErrore(err.message); }
    finally { setSalvando(false); }
  }

  const campiTesto = [
    ["cognome", "Cognome *"], ["nome", "Nome *"], ["cf", "Codice Fiscale"],
    ["comune_nascita", "Comune di nascita"], ["provincia_nascita", "Provincia nascita (sigla)"],
    ["comune_residenza", "Comune di residenza"], ["provincia_residenza", "Provincia residenza (sigla)"],
    ["cap", "CAP"], ["indirizzo", "Indirizzo residenza"],
    ["telefono", "Telefono"], ["email", "Email"], ["numero_tessera", "Numero tessera (se già assegnato)"],
    ["soprannome", "Soprannome (come si fa chiamare, facoltativo)"],
  ];

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60, padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 12, padding: 24, width: 520, maxWidth: "95vw", maxHeight: "90vh", overflowY: "auto" }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 16 }}>{persona ? "Modifica persona" : "Aggiungi persona al turno"}</h3>

        {!persona && (
          <div style={{ position: "relative", marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 12, color: "#555", marginBottom: 4 }}>Cerca tra le persone già nel gestionale — SEDE e palestre (facoltativo)</label>
            <input type="text" placeholder="Scrivi un nome per riusare i suoi dati…" value={ricercaEsistente} onChange={(e) => setRicercaEsistente(e.target.value)}
              style={{ width: "100%", padding: 8, border: "1px solid #ddd", borderRadius: 8, fontSize: 13 }} />
            {risultatiEsistenti.length > 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: "#fff", border: "1px solid #eee", borderRadius: 8, marginTop: 4, maxHeight: 220, overflowY: "auto", zIndex: 20, boxShadow: "0 4px 14px rgba(0,0,0,0.08)" }}>
                {risultatiEsistenti.map((p) => (
                  <div key={p.id} onClick={() => usaPersonaEsistente(p)}
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f5f5f5" }}>
                    <span style={{ flex: 1 }}>{p.cognome} {p.nome}</span>
                    {p.daPalestre ? (
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#065F46", background: "#D1FAE5", padding: "1px 6px", borderRadius: 5 }}>PALESTRE</span>
                    ) : (
                      <span style={{ color: "#999" }}>{p.turno ? `${GIORNI_LABEL[p.turno.giorno_settimana].slice(0, 3)} ${p.turno.orario?.slice(0, 5) || ""}` : "SEDE · nessun turno"}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}


        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 4 }}>
          {campiTesto.map(([k, label]) => (
            <div key={k}>
              <label style={{ display: "block", fontSize: 11, color: "#555", marginBottom: 3 }}>{label}</label>
              {k === "comune_nascita" || k === "comune_residenza" ? (
                <ComboComune
                  value={form[k]}
                  onChange={(v) => campo(k, v)}
                  onSiglaProvincia={(sigla) => campo(k === "comune_nascita" ? "provincia_nascita" : "provincia_residenza", sigla)}
                  placeholder="Scrivi e scegli dall'elenco"
                />
              ) : (
                <input type="text" value={form[k]}
                  onChange={(e) => campo(k, k === "cf" || k.startsWith("provincia") ? e.target.value.toUpperCase() : e.target.value)}
                  maxLength={k === "cf" ? 16 : k.startsWith("provincia") ? 2 : undefined}
                  style={{ width: "100%", padding: 7, borderRadius: 8, fontSize: 13,
                    border: k === "cf" && form.cf && problemiCodice.length > 0 ? "1.5px solid #e67e22" : "1px solid #ddd" }} />
              )}
              {k === "numero_tessera" && form.numero_tessera && (
                <select value={form.ente_tessera || ""} onChange={(e) => campo("ente_tessera", e.target.value)}
                  style={{ width: "100%", padding: 6, borderRadius: 8, fontSize: 12, marginTop: 4, border: form.ente_tessera ? "1px solid #ddd" : "1.5px solid #e67e22" }}>
                  <option value="">Ente della tessera…</option>
                  {ENTI_TESSERA.map((e) => <option key={e} value={e}>{e}</option>)}
                </select>
              )}
              {k === "cf" && form.cf && (
                problemiCodice.length > 0
                  ? <div style={{ fontSize: 11, color: "#b45309", marginTop: 3 }}>⚠️ {problemiCodice.join(", ")}</div>
                  : pulisciCF(form.cf).length === 16 && <div style={{ fontSize: 11, color: "#1f8a52", marginTop: 3 }}>✓ Codice fiscale coerente</div>
              )}
            </div>
          ))}
          <div>
            <label style={{ display: "block", fontSize: 11, color: "#555", marginBottom: 3 }}>Data di nascita</label>
            <input type="date" value={form.data_nascita} onChange={(e) => campo("data_nascita", e.target.value)} style={{ width: "100%", padding: 7, border: "1px solid #ddd", borderRadius: 8, fontSize: 13 }} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: 11, color: "#555", marginBottom: 3 }}>Sesso</label>
            <select value={form.sesso} onChange={(e) => campo("sesso", e.target.value)} style={{ width: "100%", padding: 7, border: "1px solid #ddd", borderRadius: 8, fontSize: 13 }}>
              <option value="">—</option>
              <option value="M">M</option>
              <option value="F">F</option>
            </select>
          </div>
        </div>

        {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, margin: "12px 0" }}>{errore}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
          <button onClick={onChiudi} style={{ flex: 1, background: "#f0f0f0", border: "none", borderRadius: 8, padding: "10px 0", cursor: "pointer" }}>Annulla</button>
          <button onClick={salva} disabled={salvando} style={{ flex: 1, background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontWeight: 600, cursor: "pointer", opacity: salvando ? 0.6 : 1 }}>{salvando ? "Salvo…" : confermaComunque ? "Salva comunque" : "Salva"}</button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// TAB 2 — Import elenco iscritti dai file "SEDE - turno ... .xlsx"
// (fogli "Elenco Corso" per orario/N.Lezioni + "Dati tesserato" per
// l'anagrafica completa, allineati per posizione).
// ─────────────────────────────────────────────────────────────────
const GIORNO_NOME_A_NUMERO_SEDE = { lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6, domenica: 0 };

function normalizzaGiornoTesto(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

function parseOrarioTurnoTesto(testo) {
  const m = String(testo || "").trim().match(/^(\S+)\s+(\d{1,2})[.:](\d{2})/);
  if (!m) return null;
  const giorno = GIORNO_NOME_A_NUMERO_SEDE[normalizzaGiornoTesto(m[1])];
  if (giorno === undefined) return null;
  return { giorno_settimana: giorno, orario: `${m[2].padStart(2, "0")}:${m[3]}` };
}

function excelDataToISO(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return null;
  // Usa i componenti LOCALI (non toISOString, che converte in UTC e in Italia
  // fa scivolare la data indietro di un giorno — bug scoperto da Solomon il
  // 14/09/2026 confrontando le date di nascita nel registro Libertas).
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ImportaIscritti() {
  const [righe, setRighe] = useState(null);
  const [errore, setErrore] = useState("");
  const [importando, setImportando] = useState(false);
  const [risultato, setRisultato] = useState(null);

  async function handleFile(e) {
    const files = Array.from(e.target.files || []);
    setErrore(""); setRighe(null); setRisultato(null);
    try {
      const tutte = [];
      for (const file of files) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: "array", cellDates: true });
        const nomeFoglioCorso = wb.SheetNames.find((n) => n.toLowerCase().includes("elenco corso"));
        const nomeFoglioTesserato = wb.SheetNames.find((n) => n.toLowerCase().includes("dati tesserato") && !n.toLowerCase().includes("variazione"));
        if (!nomeFoglioCorso) { tutte.push({ file: file.name, errore: `Non trovo un foglio "Elenco Corso" (fogli: ${wb.SheetNames.join(", ")})` }); continue; }

        const grezze = XLSX.utils.sheet_to_json(wb.Sheets[nomeFoglioCorso], { header: 1, defval: null });

        let orarioInfo = null, nLezioni = null, idxHeaderIscritti = -1;
        for (let r = 0; r < grezze.length; r++) {
          const row = grezze[r];
          const idxOrario = row.findIndex((c) => String(c || "").trim() === "Orario:");
          if (idxOrario >= 0 && !orarioInfo) {
            orarioInfo = parseOrarioTurnoTesto(row[idxOrario + 1]);
            const idxLez = row.findIndex((c) => String(c || "").trim().startsWith("N. Lezioni"));
            if (idxLez >= 0) nLezioni = row[idxLez + 1];
          }
          if (idxHeaderIscritti < 0 && row.some((c) => String(c || "").trim().toUpperCase() === "ISCRITTI")) idxHeaderIscritti = r;
          if (orarioInfo && idxHeaderIscritti >= 0) break;
        }
        if (!orarioInfo) { tutte.push({ file: file.name, errore: 'Non trovo la riga "Orario:" nel foglio Elenco Corso' }); continue; }

        // Conta quante persone risultano ATTUALMENTE iscritte dalla riga ISCRITTI
        // (autorevole per il "chi è iscritto adesso" — un foglio Dati tesserato
        // può contenere righe residue di persone non più in questo turno).
        let numeroAttuale = 0;
        if (idxHeaderIscritti >= 0 && grezze[idxHeaderIscritti + 1]) {
          for (const cella of grezze[idxHeaderIscritti + 1]) {
            const val = String(cella || "").trim();
            if (!val || /^\d+[.\/]?$/.test(val) || val.toUpperCase() === "N° LEZIONE") continue;
            if (val.split(/\s+/).length >= 2) numeroAttuale++;
          }
        }

        const iscritti = [];
        if (nomeFoglioTesserato) {
          const righeTesserato = XLSX.utils.sheet_to_json(wb.Sheets[nomeFoglioTesserato], { header: 1, defval: null });
          const datiRighe = righeTesserato.slice(1, 1 + (numeroAttuale || righeTesserato.length - 1));
          // Trim di sicurezza su ogni campo testuale: i file Excel portano spesso
          // spazi finali (specialmente sul CF) che rompono il confronto esatto
          // usato più avanti per l'import dei numeri tessera (bug scoperto da
          // Solomon il 14/09/2026).
          const t = (v) => { const s = String(v ?? "").trim(); return s || null; };
          for (const rt of datiRighe) {
            if (!rt || !rt[5]) continue; // colonna Cognome vuota → riga vuota, salta
            iscritti.push({
              cognome: t(rt[5]), nome: t(rt[6]),
              data_nascita: excelDataToISO(rt[7]), provincia_nascita: t(rt[8]), comune_nascita: t(rt[9]),
              sesso: t(rt[10]), provincia_residenza: t(rt[11]), comune_residenza: t(rt[12]),
              cap: t(rt[13]), indirizzo: t(rt[14]),
              email: t(rt[22]), telefono: t(rt[23]) || t(rt[24]), cf: t(rt[25])?.toUpperCase() || null,
            });
          }
        }
        // Fallback: se manca il foglio "Dati tesserato" o non ha dato nulla, usa
        // solo i nomi dalla riga ISCRITTI (niente anagrafica, servirà completarla a mano).
        if (iscritti.length === 0 && idxHeaderIscritti >= 0 && grezze[idxHeaderIscritti + 1]) {
          for (const cella of grezze[idxHeaderIscritti + 1]) {
            const val = String(cella || "").trim();
            if (!val || /^\d+[.\/]?$/.test(val) || val.toUpperCase() === "N° LEZIONE") continue;
            const parti = val.split(/\s+/);
            if (parti.length < 2) continue;
            iscritti.push({ cognome: parti[0], nome: parti.slice(1).join(" ") });
          }
        }

        tutte.push({ file: file.name, giorno_settimana: orarioInfo.giorno_settimana, orario: orarioInfo.orario, n_lezioni: nLezioni, iscritti });
      }
      if (tutte.length === 0) { setErrore("Nessun file valido selezionato."); return; }
      setRighe(tutte);
    } catch (err) {
      setErrore("Errore nella lettura dei file: " + err.message);
    }
  }

  const valide = righe ? righe.filter((r) => !r.errore) : [];
  const conErrore = righe ? righe.filter((r) => r.errore) : [];

  async function conferma() {
    setErrore(""); setImportando(true);
    try {
      const dati = await chiamaAreaSede("importa_iscritti_turno", {
        righe: valide.map((r) => ({ giorno_settimana: r.giorno_settimana, orario: r.orario, n_lezioni: r.n_lezioni, iscritti: r.iscritti })),
      });
      setRisultato(dati);
    } catch (err) { setErrore(err.message); }
    finally { setImportando(false); }
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <p style={{ fontSize: 13, color: "#777", marginBottom: 14 }}>
        Carica i file "SEDE - turno ... .xlsx" (anche tutti insieme, tranne quelli nelle cartelle "VECCHIO" o con anni passati). Per ognuno leggo orario/N.Lezioni dal foglio "Elenco Corso" e i dati anagrafici completi dal foglio "Dati tesserato", e li abbino al turno fisso già esistente con lo stesso giorno e orario — sostituendo il suo elenco iscritti attuale.
      </p>

      {risultato ? (
        <div>
          <div style={{ background: "#eafaf0", color: "#1f8a52", padding: "12px 14px", borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
            ✅ Aggiornati {risultato.inserite} turni.{risultato.saltate > 0 && <> ⚠️ {risultato.saltate} non abbinati.</>}
          </div>
          {risultato.dettagli?.filter((d) => !d.ok).length > 0 && (
            <div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid #eee", borderRadius: 8, padding: 8, marginBottom: 14, fontSize: 12, color: "#c0392b" }}>
              {risultato.dettagli.filter((d) => !d.ok).map((d, i) => <div key={i}>{d.motivo}</div>)}
            </div>
          )}
          <button onClick={() => { setRighe(null); setRisultato(null); }} style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>Importa altri file</button>
        </div>
      ) : !righe ? (
        <div>
          <input type="file" accept=".xlsx,.xls,.xlsm" multiple onChange={handleFile}
            style={{ width: "100%", padding: 10, border: `1px dashed ${C}`, borderRadius: 8, fontSize: 13, marginBottom: 14 }} />
          {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13 }}>{errore}</div>}
        </div>
      ) : (
        <div>
          <div style={{ fontSize: 12, color: "#555", marginBottom: 8 }}>
            {valide.length} file riconosciuti. {conErrore.length > 0 && <span style={{ color: "#c0392b" }}>{conErrore.length} scartati (vedi sotto).</span>}
          </div>
          <div style={{ maxHeight: 360, overflowY: "auto", border: "1px solid #eee", borderRadius: 8, padding: 8, marginBottom: 14 }}>
            {valide.map((r, i) => (
              <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", borderBottom: "1px solid #f5f5f5", fontSize: 12 }}>
                <div style={{ width: 70, fontWeight: 600 }}>{GIORNI_LABEL[r.giorno_settimana].slice(0, 3)}</div>
                <div style={{ width: 50 }}>{r.orario}</div>
                <div style={{ flex: 1, color: "#777" }}>{r.file}</div>
                <div style={{ width: 100 }}>{r.iscritti.length} iscritti</div>
              </div>
            ))}
            {conErrore.map((r, i) => <div key={`e${i}`} style={{ padding: "4px 0", fontSize: 12, color: "#c0392b" }}>{r.file}: {r.errore}</div>)}
          </div>
          {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginBottom: 14 }}>{errore}</div>}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" onClick={() => setRighe(null)} style={{ flex: 1, background: "#f0f0f0", border: "none", borderRadius: 8, padding: "10px 0", fontSize: 14, cursor: "pointer" }}>Annulla</button>
            <button type="button" onClick={conferma} disabled={importando || valide.length === 0}
              style={{ flex: 1, background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 0", fontSize: 14, fontWeight: 600, cursor: "pointer", opacity: (importando || valide.length === 0) ? 0.5 : 1 }}>
              {importando ? "Importazione…" : `Importa ${valide.length} turni`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// TAB "Import tessere" — CSV rilasciati da Libertas/ASI dopo un
// tesseramento (contengono TUTTI i tesserati del club). Riconosce solo
// i CF già presenti nei turni SEDE e aggiorna il loro numero_tessera.
// ─────────────────────────────────────────────────────────────────
function BloccoImportTessere({ etichetta, onRigheProcessate }) {
  const [nomeFile, setNomeFile] = useState("");
  const [processando, setProcessando] = useState(false);
  const [errore, setErrore] = useState("");

  function gestisciFile(file) {
    if (!file) return;
    setNomeFile(file.name); setProcessando(true); setErrore("");
    Papa.parse(file, {
      header: true, delimiter: ";", skipEmptyLines: true,
      complete: (res) => {
        try {
          const righe = (res.data || [])
            .filter((r) => r["Codice fiscale"] || r["CF"])
            .map((r) => ({ cf: (r["Codice fiscale"] || r["CF"] || "").trim().toUpperCase(), numero_tessera: (r["Codice tessera"] || "").trim() }))
            .filter((r) => r.cf && r.numero_tessera);
          onRigheProcessate(etichetta, righe);
        } catch (err) { setErrore("Errore: " + err.message); }
        finally { setProcessando(false); }
      },
      error: (err) => { setErrore("Errore lettura file: " + err.message); setProcessando(false); },
    });
  }

  return (
    <div style={{ background: "#fff", border: "1px solid #eee", borderRadius: 10, padding: 16, marginBottom: 14 }}>
      <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 13 }}>{etichetta}</div>
      <input type="file" accept=".csv" onChange={(e) => gestisciFile(e.target.files[0])} style={{ fontSize: 13 }} />
      {processando && <p style={{ fontSize: 12, color: "#999" }}>Elaborazione {nomeFile}…</p>}
      {errore && <p style={{ fontSize: 12, color: "#c0392b" }}>{errore}</p>}
    </div>
  );
}

function ImportaTessereSede() {
  const [datiPerBlocco, setDatiPerBlocco] = useState({});
  const [aggiornando, setAggiornando] = useState(false);
  const [esito, setEsito] = useState(null);
  const [errore, setErrore] = useState("");

  function onRigheProcessate(etichetta, righe) {
    setDatiPerBlocco((prev) => ({ ...prev, [etichetta]: righe }));
    setEsito(null);
  }

  const totale = Object.values(datiPerBlocco).reduce((tot, arr) => tot + arr.length, 0);

  async function conferma() {
    setErrore(""); setAggiornando(true);
    try {
      const righe = Object.values(datiPerBlocco).flat();
      const dati = await chiamaAreaSede("importa_tessere_sede", { righe });
      // Ente della tessera (13/10/2026): dal blocco in cui è stato caricato il file
      for (const [etichetta, arr] of Object.entries(datiPerBlocco)) {
        const ente = /asi/i.test(etichetta) ? "ASI" : /libertas/i.test(etichetta) ? "Libertas" : null;
        const cfs = [...new Set(arr.map((r) => r.cf))];
        if (!ente || cfs.length === 0) continue;
        for (let k = 0; k < cfs.length; k += 100) {
          const { error } = await supabase.from("sede_persone").update({ ente_tessera: ente }).in("cf", cfs.slice(k, k + 100));
          if (error) console.error("Ente tessera non salvato:", error.message);
        }
      }
      setEsito(dati);
    } catch (err) { setErrore(err.message); }
    finally { setAggiornando(false); }
  }

  return (
    <div style={{ maxWidth: 640 }}>
      <p style={{ fontSize: 13, color: "#777", marginBottom: 14 }}>
        Carica qui i CSV scaricati da Libertas o ASI dopo un tesseramento — contengono tutti i tesserati del club fino a quel momento. Il sistema riconosce e aggiorna solo i codici fiscali già presenti nei turni SEDE (una persona iscritta a più turni viene aggiornata ovunque).
      </p>

      <BloccoImportTessere etichetta="File Libertas" onRigheProcessate={onRigheProcessate} />
      <BloccoImportTessere etichetta="File ASI" onRigheProcessate={onRigheProcessate} />

      {totale > 0 && !esito && (
        <div style={{ background: "#f8fafc", border: "1px solid #eee", borderRadius: 10, padding: 16, marginTop: 10 }}>
          <div style={{ fontSize: 13, marginBottom: 10 }}>Pronto ad aggiornare fino a <b>{totale}</b> numeri tessera.</div>
          <button onClick={conferma} disabled={aggiornando}
            style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: aggiornando ? 0.6 : 1 }}>
            {aggiornando ? "Aggiorno…" : `Conferma aggiornamento di ${totale} tessere`}
          </button>
        </div>
      )}

      {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginTop: 14 }}>{errore}</div>}
      {esito && (
        <div style={{ background: "#eafaf0", color: "#1f8a52", borderRadius: 10, padding: 14, marginTop: 14, fontSize: 13, fontWeight: 600 }}>
          ✅ {esito.aggiornati} tessere aggiornate nei turni SEDE.
          {esito.non_trovati > 0 && <div style={{ fontWeight: 400, marginTop: 6, color: "#777" }}>{esito.non_trovati} codici fiscali del file non appartengono a nessun turno SEDE (persone di altri corsi) — ignorati, come previsto.</div>}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// TAB 3 — Export Libertas/ASI aggregato su tutti i turni SEDE (o un
// sottoinsieme scelto), riusando generaFileASI/generaFileLibertas.
// ─────────────────────────────────────────────────────────────────
function EsportaAssicurazioniSede() {
  const [turni, setTurni] = useState([]);
  const [caricando, setCaricando] = useState(true);
  const [errore, setErrore] = useState("");
  const [selezionati, setSelezionati] = useState(new Set()); // Set di id di sede_turno_iscritti
  const [ricerca, setRicerca] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const dati = await chiamaAreaSede("lista_turni_con_iscritti", {});
        setTurni(dati.turni || []);
        // Nessuno selezionato di default: qui si sceglie a mano chi includere
        // (richiesto da Solomon il 14/09/2026 — es. una sola persona subentrata,
        // o poche persone da corsi diversi in un'unica stampa).
      } catch (err) { setErrore(err.message); }
      finally { setCaricando(false); }
    })();
  }, []);

  // Elenco piatto: una riga per ogni persona in ogni turno, con il contesto
  // (giorno/orario/istruttore) e un id univoco della riga in sede_turno_iscritti.
  const righePersone = turni.flatMap((t) =>
    (t.iscritti || []).map((i) => ({ ...i, turno: t }))
  ).sort((a, b) => (a.cognome || "").localeCompare(b.cognome || ""));

  const righeFiltrate = ricerca.trim()
    ? righePersone.filter((r) => `${r.cognome} ${r.nome}`.toLowerCase().includes(ricerca.trim().toLowerCase()))
    : righePersone;

  function toggle(id) {
    setSelezionati((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function selezionaTutteFiltrate() { setSelezionati((prev) => new Set([...prev, ...righeFiltrate.map((r) => r.id)])); }
  function deselezionaTutteFiltrate() { setSelezionati((prev) => { const next = new Set(prev); righeFiltrate.forEach((r) => next.delete(r.id)); return next; }); }

  // Un CF (o, in mancanza, nome+cognome) compare una sola volta nell'export,
  // anche se selezionato più volte (iscritto a più turni SEDE).
  function raccogliSelezionatiUnici() {
    const visti = new Set();
    const risultato = [];
    for (const r of righePersone) {
      if (!selezionati.has(r.id)) continue;
      const chiave = (r.cf || `${r.cognome}|${r.nome}`).toUpperCase();
      if (visti.has(chiave)) continue;
      visti.add(chiave);
      risultato.push(r);
    }
    return risultato;
  }

  function esporta(ente) {
    const persone = raccogliSelezionatiUnici().map(comeIscrizione);
    if (persone.length === 0) { alert("Nessuna persona selezionata."); return; }
    const corsoFinto = { codice_corso: "SEDE" };
    if (ente === "ASI") generaFileASI(corsoFinto, persone, { nome: stagioneCorrente() });
    else generaFileLibertas(corsoFinto, persone, { nome: stagioneCorrente() });
  }

  function stampaRegistroMisto(ente) {
    const conCorso = raccogliSelezionatiUnici().map((r) => ({
      ...comeIscrizione(r),
      corso: { disciplina: "SEDE", giorni_orari: `${GIORNI_LABEL[r.turno.giorno_settimana]} ${r.turno.orario?.slice(0, 5)}`, sedi: { nome: "Via del Brolo" } },
    }));
    if (conCorso.length === 0) { alert("Nessuna persona selezionata."); return; }
    if (ente === "ASI") generaRegistroFirmeMistoASI(conCorso, { nome: stagioneCorrente() });
    else generaRegistroFirmeMistoLibertas(conCorso, { nome: stagioneCorrente() });
  }

  const numeroUnici = raccogliSelezionatiUnici().length;

  if (caricando) return <div style={{ color: "#999" }}>Caricamento…</div>;

  return (
    <div>
      {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "8px 10px", borderRadius: 8, fontSize: 13, marginBottom: 14 }}>{errore}</div>}
      <p style={{ fontSize: 13, color: "#777", marginBottom: 14 }}>
        Cerca e spunta le persone da includere — anche di turni diversi, per fare un'unica stampa (es. una persona subentrata a un corso). Ogni persona compare una sola volta anche se iscritta a più turni. Il certificato medico non è incluso nei file per i portali — resta solo tracciato internamente.
      </p>

      <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        <button onClick={() => esporta("Libertas")} disabled={numeroUnici === 0} style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: numeroUnici === 0 ? 0.5 : 1 }}>📄 Esporta Libertas (.xls) — {numeroUnici} persone</button>
        <button onClick={() => esporta("ASI")} disabled={numeroUnici === 0} style={{ background: C, color: "#fff", border: "none", borderRadius: 8, padding: "10px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: numeroUnici === 0 ? 0.5 : 1 }}>📄 Esporta ASI (.csv) — {numeroUnici} persone</button>
      </div>
      <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
        <button onClick={() => stampaRegistroMisto("Libertas")} disabled={numeroUnici === 0} style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer", opacity: numeroUnici === 0 ? 0.5 : 1 }}>🖨️ Registro firme Libertas (selezionati)</button>
        <button onClick={() => stampaRegistroMisto("ASI")} disabled={numeroUnici === 0} style={{ background: "#fff", color: C, border: `1px solid ${C}`, borderRadius: 8, padding: "8px 14px", fontSize: 13, cursor: "pointer", opacity: numeroUnici === 0 ? 0.5 : 1 }}>🖨️ Registro firme ASI (selezionati)</button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
        <input type="text" placeholder="Cerca per nome o cognome…" value={ricerca} onChange={(e) => setRicerca(e.target.value)}
          style={{ flex: 1, padding: 8, border: "1px solid #ddd", borderRadius: 8, fontSize: 13 }} />
        <button onClick={selezionaTutteFiltrate} style={{ background: "#fff", border: "1px solid #ccc", borderRadius: 8, padding: "7px 10px", fontSize: 12, cursor: "pointer" }}>Seleziona {ricerca ? "risultati" : "tutti"}</button>
        <button onClick={deselezionaTutteFiltrate} style={{ background: "#fff", border: "1px solid #ccc", borderRadius: 8, padding: "7px 10px", fontSize: 12, cursor: "pointer" }}>Deseleziona {ricerca ? "risultati" : "tutti"}</button>
      </div>

      <div style={{ maxHeight: 420, overflowY: "auto", border: "1px solid #eee", borderRadius: 8, padding: 8 }}>
        {righeFiltrate.length === 0 && <div style={{ color: "#999", fontSize: 13, padding: 8 }}>Nessuna persona trovata.</div>}
        {righeFiltrate.map((r) => (
          <label key={r.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "5px 4px", fontSize: 13, cursor: "pointer", borderBottom: "1px solid #f7f7f7" }}>
            <input type="checkbox" checked={selezionati.has(r.id)} onChange={() => toggle(r.id)} />
            <span style={{ flex: 1 }}>{r.cognome} {r.nome}{!r.cf && <span style={{ color: "#c0392b", fontSize: 11 }}> (dati incompleti)</span>}</span>
            <span style={{ width: 55, color: "#777" }}>{GIORNI_LABEL[r.turno.giorno_settimana].slice(0, 3)}</span>
            <span style={{ width: 45, color: "#777" }}>{r.turno.orario?.slice(0, 5)}</span>
            <span style={{ width: 120, color: "#999" }}>{r.turno.istruttore?.nome} {r.turno.istruttore?.cognome}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// TAB 5 — Compensi: sola consultazione, stesso calcolo usato in
// AreaSede.jsx (riepilogo_compensi + lista_lezioni). Le modifiche alle
// singole lezioni (assenze, sostituzioni, lezioni extra) restano
// esclusivamente nell'Area SEDE di Sabina/istruttori — qui si guarda e
// basta, niente pulsanti di modifica/eliminazione.
// ─────────────────────────────────────────────────────────────────
function CompensiSede() {
  const oggi = new Date();
  const [anno, setAnno] = useState(oggi.getFullYear());
  const [mese, setMese] = useState(oggi.getMonth() + 1);
  const [riepilogo, setRiepilogo] = useState([]);
  const [lezioni, setLezioni] = useState([]);
  const [caricando, setCaricando] = useState(true);
  const [errore, setErrore] = useState("");
  const [soloModifiche, setSoloModifiche] = useState(false);

  useEffect(() => {
    (async () => {
      setCaricando(true); setErrore("");
      try {
        const [datiRiepilogo, datiLezioni] = await Promise.all([
          chiamaAreaSede("riepilogo_compensi", { anno, mese }),
          chiamaAreaSede("lista_lezioni", { anno, mese }),
        ]);
        setRiepilogo(datiRiepilogo.riepilogo || []);
        setLezioni(datiLezioni.lezioni || []);
      } catch (err) { setErrore(err.message); }
      finally { setCaricando(false); }
    })();
  }, [anno, mese]);

  const lezioniFiltrate = soloModifiche ? lezioni.filter((l) => !l.di_default) : lezioni;
  const totaleMese = riepilogo.reduce((s, r) => s + (r.compenso_totale || 0), 0);

  return (
    <div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 20, flexWrap: "wrap" }}>
        <select value={mese} onChange={(e) => setMese(Number(e.target.value))}
          style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #ddd", fontSize: 14 }}>
          {MESI.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
        </select>
        <select value={anno} onChange={(e) => setAnno(Number(e.target.value))}
          style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #ddd", fontSize: 14 }}>
          {[oggi.getFullYear() - 1, oggi.getFullYear(), oggi.getFullYear() + 1].map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        {!caricando && (
          <div style={{ fontSize: 13, color: "#777" }}>Totale mese: <strong style={{ color: C, fontSize: 15 }}>{euro(totaleMese)}</strong></div>
        )}
      </div>

      {errore && <div style={{ background: "#fdecea", color: "#c0392b", padding: "10px 14px", borderRadius: 8, marginBottom: 16 }}>{errore}</div>}

      <div style={{ background: "#fff", borderRadius: 12, padding: 18, marginBottom: 20, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <h3 style={{ margin: "0 0 12px", fontSize: 15, color: "#333" }}>Riepilogo compensi — {MESI[mese - 1]} {anno}</h3>
        {caricando ? (
          <div style={{ color: "#999", fontSize: 13 }}>Caricamento…</div>
        ) : riepilogo.length === 0 ? (
          <div style={{ color: "#999", fontSize: 13 }}>Nessuna lezione registrata per questo mese.</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#888", borderBottom: "1px solid #eee" }}>
                <th style={{ padding: "6px 8px" }}>Istruttore</th>
                <th style={{ padding: "6px 8px" }}>Lezioni</th>
                <th style={{ padding: "6px 8px" }}>Ore totali</th>
                <th style={{ padding: "6px 8px" }}>Compenso</th>
              </tr>
            </thead>
            <tbody>
              {riepilogo.map((r) => (
                <tr key={r.istruttore_id} style={{ borderBottom: "1px solid #f2f2f2" }}>
                  <td style={{ padding: "8px" }}>{r.nome} {r.cognome}</td>
                  <td style={{ padding: "8px" }}>{r.lezioni_totali}</td>
                  <td style={{ padding: "8px" }}>{r.ore_totali}</td>
                  <td style={{ padding: "8px", fontWeight: 600 }}>
                    {euro(r.compenso_totale)}
                    {r.tariffa_mancante && <span title="Tariffa non impostata per almeno uno scaglione" style={{ color: "#c0392b", marginLeft: 6, fontSize: 12 }}>⚠️ tariffa mancante</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div style={{ background: "#fff", borderRadius: 12, padding: 18, boxShadow: "0 1px 3px rgba(0,0,0,0.06)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15, color: "#333" }}>Lezioni registrate</h3>
          <button onClick={() => setSoloModifiche((v) => !v)}
            style={{ background: soloModifiche ? C : "#fff", color: soloModifiche ? "#fff" : C, border: `1px solid ${C}`, borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            {soloModifiche ? "✓ Solo modifiche/eccezioni" : "Mostra solo modifiche/eccezioni"}
          </button>
        </div>
        {caricando ? (
          <div style={{ color: "#999", fontSize: 13 }}>Caricamento…</div>
        ) : lezioniFiltrate.length === 0 ? (
          <div style={{ color: "#999", fontSize: 13 }}>{soloModifiche ? "Nessuna modifica/eccezione registrata per questo mese." : "Nessuna lezione registrata per questo mese."}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {lezioniFiltrate.map((l) => {
              const stato = STATI.find((s) => s.value === l.stato);
              const chiave = l.id || `${l.istruttore_id}-${l.orario}-${l.data}`;
              return (
                <div key={chiave} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: CL, borderRadius: 8, fontSize: 13 }}>
                  <div style={{ width: 90, color: "#555" }}>{new Date(l.data).toLocaleDateString("it-IT")}{l.orario ? ` · ${l.orario.slice(0, 5)}` : ""}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{l.titolare?.nome} {l.titolare?.cognome}
                      {l.sostituto && <span style={{ color: "#777", fontWeight: 400 }}> → sostituito da {l.sostituto.nome} {l.sostituto.cognome}</span>}
                      {l.extra && <span style={{ color: "#1f8a52", fontWeight: 400 }}> (lezione extra)</span>}
                      {l.di_default && <span style={{ color: "#aaa", fontWeight: 400 }}> (automatica, come da programma)</span>}
                    </div>
                    <div style={{ color: "#777" }}>{l.ore} ore · {l.numero_persone} {l.numero_persone === 1 ? "persona" : "persone"}{l.note ? ` · ${l.note}` : ""}{l.inserito_da ? ` · inserita da ${l.inserito_da}` : ""}</div>
                  </div>
                  <div style={{ padding: "3px 8px", borderRadius: 6, fontSize: 12, color: "#fff", background: stato?.badge || "#999" }}>{stato?.label || l.stato}</div>
                  <div style={{ fontWeight: 700, width: 80, textAlign: "right" }}>{l.compenso !== null && l.compenso !== undefined ? euro(l.compenso) : "—"}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
