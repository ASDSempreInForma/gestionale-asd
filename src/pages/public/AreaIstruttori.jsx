import React, { useEffect, useRef, useState } from "react";
import { generaElencoPDF } from "../admin/elencoPersonalizzatoPDF.js";
import jsQR from "jsqr";
import SiteHeader from "../../SiteHeader.jsx";
import SiteFooter from "../../SiteFooter.jsx";
import ChatWidget from "../../ChatWidget.jsx";
import CampoDocumento from "../../CampoDocumento.jsx";
import CampoDataNascita, { erroreScadenzaCertificato } from "../../CampoDataNascita.jsx";
import { campiUpload } from "../../scansioneDocumento.js";
import TesseraAssociativa from "../../TesseraAssociativa.jsx";
import { preparaTesseraPdf, preparaTesseraImmagine, salvaFile } from "../../tesseraAssociativa.js";

// 🪪 Tessera dell'istruttore (10/11/2026, richiesta di Solomon): anche gli
// insegnanti sono tesserati (ASI/Libertas) e la tessera serve per la visita
// medica nei centri convenzionati. Chiusa di base, per non spingere giù i corsi.
function TesseraIstruttore({ tessera }) {
  const [aperta, setAperta] = useState(false);
  const [file, setFile] = useState({ pdf: null, png: null, errore: null });
  useEffect(() => {
    if (!aperta || file.pdf) return;
    let attivo = true;
    (async () => {
      try {
        const pdf = await preparaTesseraPdf(tessera);
        if (attivo) setFile((f) => ({ ...f, pdf }));
        const png = await preparaTesseraImmagine(tessera, pdf);
        if (attivo) setFile((f) => ({ ...f, png }));
      } catch (e) { if (attivo) setFile((f) => ({ ...f, errore: e.message })); }
    })();
    return () => { attivo = false; };
  }, [aperta]);
  const btn = { width: "100%", maxWidth: 380, display: "block", margin: "8px auto 0", padding: "11px 14px", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer" };
  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 14, marginBottom: 14 }}>
      <button onClick={() => setAperta(!aperta)} style={{ width: "100%", background: "none", border: "none", padding: 0, textAlign: "left", cursor: "pointer", fontSize: 15, fontWeight: 700, color: "#1e293b", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>🪪 La mia tessera associativa</span><span style={{ fontSize: 12, color: "#64748b" }}>{aperta ? "▲ chiudi" : "▼ apri"}</span>
      </button>
      {aperta && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 13, color: "#64748b", marginBottom: 12 }}>
            Mostrala dal telefono ai centri medici convenzionati per la visita. Se preferisci averla su carta, scarica la versione da stampare.
          </div>
          <TesseraAssociativa socio={tessera} />
          <button onClick={() => file.png && salvaFile(file.png)} disabled={!file.png}
            style={{ ...btn, marginTop: 16, background: "#2A6F86", color: "#fff", border: "none", opacity: file.png ? 1 : 0.6 }}>
            {file.png ? "📲 Salva la tessera sul telefono (immagine)" : "Preparo la tessera..."}
          </button>
          <button onClick={() => file.pdf && salvaFile(file.pdf)} disabled={!file.pdf}
            style={{ ...btn, background: "#fff", color: "#2A6F86", border: "1px solid #2A6F86", opacity: file.pdf ? 1 : 0.6 }}>
            🖨️ Scarica la versione da stampare (PDF)
          </button>
          {file.errore && <div style={{ fontSize: 12, color: "#991B1B", textAlign: "center", marginTop: 6 }}>Non è stato possibile preparare il file: {file.errore}</div>}
        </div>
      )}
    </div>
  );
}

const SUPABASE_URL = "https://ebsuqdxflygxhuptnnun.supabase.co";
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0";
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/area-istruttori`;

const LS_EMAIL = "areaIstruttori_email";
const LS_TEL = "areaIstruttori_telefono";
const WHATSAPP_NUM = "393278681393";

// Blu petrolio del logo, usato per differenziare quest'area dalle altre
const G = "#2A6F86";

function IntestazioneScura({ sottotitolo }) {
  return (
    <>
      <SiteHeader />
      <div style={{ background: "white", borderBottom: "1px solid #E5E7EB", padding: "14px 20px" }}>
        <div style={{ fontSize: 11, color: G, fontWeight: 700, letterSpacing: "0.02em" }}>{sottotitolo}</div>
      </div>
    </>
  );
}

async function callFn(payload) {
  try {
    const res = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, error: "Problema di connessione. Controlla la rete e riprova.", networkError: true };
  }
}

// La compressione e la "scansione" delle foto ora avvengono in CampoDocumento /
// scansioneDocumento.js, condivisi con area soci, anagrafica e scanner.

function BadgeCertificato({ stato }) {
  const map = {
    valido: { label: "✅ Certificato ok", bg: "#DCFCE7", col: "#166534" },
    dichiarato: { label: "⏳ In verifica", bg: "#FEF3C7", col: "#B45309" },
    mancante: { label: "🔴 Certificato mancante", bg: "#FEE2E2", col: "#991B1B" },
    scaduto: { label: "⚠️ Certificato scaduto", bg: "#FEE2E2", col: "#991B1B" },
    rifiutato: { label: "❌ Certificato rifiutato", bg: "#FEE2E2", col: "#991B1B" },
  };
  const s = map[stato] || map.mancante;
  return <span style={{ background: s.bg, color: s.col, borderRadius: 20, padding: "2px 9px", fontSize: 11.5, fontWeight: 600 }}>{s.label}</span>;
}

function BadgePagamento({ stato }) {
  const map = {
    confermato: { label: "✅ Pagato", bg: "#DCFCE7", col: "#166534" },
    dichiarato: { label: "⏳ Ricevuta da verificare", bg: "#FEF3C7", col: "#B45309" },
    in_attesa: { label: "🔴 Pagamento in attesa", bg: "#FEE2E2", col: "#991B1B" },
  };
  const s = map[stato] || map.in_attesa;
  return <span style={{ background: s.bg, color: s.col, borderRadius: 20, padding: "2px 9px", fontSize: 11.5, fontWeight: 600 }}>{s.label}</span>;
}

const GIORNI_IT = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];

// Uniforma la scrittura di nomi/cognomi che in anagrafica sono stati inseriti
// in modo incoerente (tutto maiuscolo, tutto minuscolo, misto) — restituisce
// sempre "Iniziale maiuscola, resto minuscolo" per ogni parola, gestendo
// anche spazi, apostrofi e trattini (es. "de monte" -> "De Monte",
// "d'oglio" -> "D'Oglio"). Aggiunto il 10/09/2026 su richiesta di Solomon.
function capitalizza(str) {
  if (!str) return "";
  return str
    .toLowerCase()
    .split(/([\s'-])/)
    .map((parte) => (parte && /[a-zàèéìòù]/i.test(parte[0]) ? parte[0].toUpperCase() + parte.slice(1) : parte))
    .join("");
}

// Ordina un elenco di iscritti per cognome e poi nome, ignorando maiuscole/minuscole.
function ordinaPerCognomeNome(a, b) {
  return `${a.cognome} ${a.nome}`.localeCompare(`${b.cognome} ${b.nome}`, "it", { sensitivity: "base" });
}

// "Martedì/Venerdì 18:05-19:00" -> [2, 5]   ·   "Lunedì 17:10-18:00" -> [1]
function giorniSettimanaDelCorso(giorniOrari) {
  if (!giorniOrari) return [];
  const match = giorniOrari.match(/^(.+?)\s\d{1,2}[:.]\d{2}-\d{1,2}[:.]\d{2}$/);
  const parte = match ? match[1] : giorniOrari;
  return parte
    .split("/")
    .map((g) => GIORNI_IT.findIndex((n) => n.toLowerCase() === g.trim().toLowerCase()))
    .filter((n) => n >= 0);
}
function oggiLungo() {
  const d = new Date();
  return `${GIORNI_IT[d.getDay()]} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function fmtData(d) {
  if (!d) return null;
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

// 11/11/2026 (Solomon): certificato medico dell'istruttore — stato + caricamento
// dal telefono (foto/PDF + scadenza). Nessuna verifica e nessun avviso di scadenza:
// la segreteria lo vede nella scheda istruttore. Si sincronizza con scheda socio/SEDE.
function CertificatoMioIstruttore({ certificato, callFnWithAuth, onAggiornato }) {
  const [aperto, setAperto] = useState(false);
  const [documento, setDocumento] = useState(null);
  const [scadenza, setScadenza] = useState("");
  const [caricando, setCaricando] = useState(false);
  const [errore, setErrore] = useState("");
  const [fatto, setFatto] = useState(false);
  const oggiIso = new Date().toISOString().slice(0, 10);
  const presente = certificato?.scadenza;
  const scaduto = presente && certificato.scadenza < oggiIso;

  const invia = async () => {
    if (!documento) { setErrore("Allega una foto o un PDF del certificato."); return; }
    if (erroreScadenzaCertificato(scadenza)) { setErrore(erroreScadenzaCertificato(scadenza)); return; }
    setCaricando(true); setErrore("");
    const r = await callFnWithAuth({ action: "carica_certificato_istruttore", data_scadenza: scadenza, ...(await campiUpload(documento)) });
    setCaricando(false);
    if (!r.ok) { setErrore(r.error || "Errore durante il caricamento."); return; }
    setFatto(true); setAperto(false); setDocumento(null); setScadenza("");
    onAggiornato();
  };

  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 14, marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 15, fontWeight: 700, color: "#1e293b" }}>🩺 Il mio certificato medico</span>
        <span style={{ fontSize: 12, borderRadius: 6, padding: "3px 8px", color: !presente || scaduto ? "#991B1B" : "#1B4332", background: !presente || scaduto ? "#FEE2E2" : "#D8F3DC" }}>
          {!presente ? "Non caricato" : `${scaduto ? "Scaduto il" : "Valido fino al"} ${fmtData(certificato.scadenza)}`}
        </span>
      </div>
      {fatto && <div style={{ fontSize: 13, color: "#1B4332", marginTop: 8 }}>✓ Certificato caricato, grazie!</div>}
      {!aperto ? (
        <button onClick={() => { setAperto(true); setFatto(false); }}
          style={{ width: "100%", marginTop: 10, padding: "10px 14px", borderRadius: 10, border: "1px solid #2A6F86", background: "#fff", color: "#2A6F86", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
          📎 {presente ? "Carica il nuovo certificato" : "Carica il certificato"}
        </button>
      ) : (
        <div style={{ marginTop: 12 }}>
          <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Data di scadenza del certificato</label>
          <CampoDataNascita value={scadenza} onChange={setScadenza} cosa="di scadenza" annoMin={new Date().getFullYear()} annoMax={new Date().getFullYear() + 3} anniCrescenti />
          <p style={{ fontSize: 12, color: "#64748b", margin: "4px 0 10px" }}>⚠️ La data di <b>scadenza</b>, non quella della visita.</p>
          <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Foto o PDF del certificato</label>
          <CampoDocumento onChange={setDocumento} colore="#2A6F86" capture="environment" />
          {errore && <p style={{ color: "#DC2626", fontSize: 12, marginBottom: 6 }}>{errore}</p>}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button onClick={() => { setAperto(false); setErrore(""); }} style={{ flex: 1, padding: 10, borderRadius: 10, border: "1px solid #E8E4DC", background: "white", color: "#64748b", fontSize: 13, cursor: "pointer" }}>Annulla</button>
            <button onClick={invia} disabled={caricando} style={{ flex: 1, padding: 10, borderRadius: 10, border: "none", background: "#2A6F86", color: "white", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: caricando ? 0.6 : 1 }}>
              {caricando ? "Carico…" : "✓ Carica"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

async function inviaNotaEmail({ istruttore, corso, testo }) {
  const res = await fetch("https://ebsuqdxflygxhuptnnun.supabase.co/functions/v1/invia-email-iscrizione", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: ANON_KEY,
      Authorization: `Bearer ${ANON_KEY}`,
    },
    body: JSON.stringify({
      tipo: "comunicazione_libera",
      destinatarioEmail: "info@asdsempreinforma.it",
      destinatarioNome: "Segreteria",
      oggetto: `Nota da ${istruttore.cognome} ${istruttore.nome} — ${corso.disciplina} (${corso.sede})`,
      corpoTesto: `Nota inviata da ${istruttore.cognome} ${istruttore.nome}, istruttore del corso ${corso.disciplina} — ${corso.giorni_orari} (${corso.sede}):\n\n${testo}`,
    }),
  });
  return res.json();
}

function ModaleDocumentoSocio({ iscritto, tipo, corso, callFnWithAuth, onClose, onDone }) {
  const [documento, setDocumento] = useState(null);
  const [tipoPagamento, setTipoPagamento] = useState("annuale");
  const [importo, setImporto] = useState("");
  const [dataPagamento, setDataPagamento] = useState("");
  const [scadenza, setScadenza] = useState("");
  const [caricando, setCaricando] = useState(false);
  const [errore, setErrore] = useState("");

  const invia = async () => {
    if (!documento) { setErrore("Allega una foto o un PDF del documento."); return; }
    if (tipo === "ricevuta" && (!importo || !dataPagamento)) { setErrore("Indica importo e data del pagamento."); return; }
    if (tipo === "certificato" && erroreScadenzaCertificato(scadenza)) { setErrore(erroreScadenzaCertificato(scadenza)); return; }

    setCaricando(true);
    setErrore("");
    const r = await callFnWithAuth({
      action: "carica_documento_socio",
      corso_id: corso.id,
      socio_cf: iscritto.cf,
      tipo,
      dichiarazione: tipo === "ricevuta"
        ? { tipo_pagamento: tipoPagamento, importo: Number(importo), data_pagamento: dataPagamento }
        : { data_scadenza: scadenza },
      ...(await campiUpload(documento)),
    });
    setCaricando(false);
    if (r.ok) onDone();
    else setErrore(r.error || "Errore durante il caricamento.");
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 200, padding: 16 }} onClick={onClose}>
      <div style={{ background: "white", borderRadius: 14, padding: 22, width: "100%", maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{tipo === "ricevuta" ? "📎 Carica ricevuta di pagamento" : "📎 Carica certificato medico"}</h3>
        <p style={{ fontSize: 12.5, color: "#64748b", marginTop: -6, marginBottom: 14 }}>
          Per {capitalizza(iscritto.cognome)} {capitalizza(iscritto.nome)} — {corso.disciplina}
        </p>

        {tipo === "ricevuta" && (
          <>
            <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Tipo pagamento</label>
            <select value={tipoPagamento} onChange={(e) => setTipoPagamento(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #E8E4DC", fontSize: 13, marginBottom: 10 }}>
              <option value="annuale">Annuale</option>
              <option value="quad1">1° quadrimestre</option>
              <option value="quad2">2° quadrimestre</option>
            </select>
            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Importo (€)</label>
                <input type="number" value={importo} onChange={(e) => setImporto(e.target.value)}
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #E8E4DC", fontSize: 13, boxSizing: "border-box" }} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Data pagamento</label>
                <input type="date" value={dataPagamento} onChange={(e) => setDataPagamento(e.target.value)}
                  style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #E8E4DC", fontSize: 13, boxSizing: "border-box" }} />
              </div>
            </div>
          </>
        )}
        {tipo === "certificato" && (
          <>
            <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Data di scadenza del certificato</label>
            <CampoDataNascita value={scadenza} onChange={setScadenza} cosa="di scadenza" annoMin={new Date().getFullYear()} annoMax={new Date().getFullYear() + 3} anniCrescenti />
            <p style={{ fontSize: 12, color: "#64748b", margin: "4px 0 10px" }}>⚠️ La data di <b>scadenza</b>, non quella della visita o di rilascio.</p>
          </>
        )}

        <label style={{ fontSize: 11, color: "#64748b", display: "block", marginBottom: 3 }}>Foto o PDF del documento</label>
        <CampoDocumento onChange={setDocumento} colore={G} capture="environment" />

        {errore && <p style={{ color: "#DC2626", fontSize: 12, marginBottom: 10 }}>{errore}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={onClose} style={{ flex: 1, padding: "10px", borderRadius: 10, border: "1px solid #E8E4DC", background: "white", color: "#64748b", fontSize: 13, cursor: "pointer" }}>
            Annulla
          </button>
          <button onClick={invia} disabled={caricando}
            style={{ flex: 1, padding: "10px", borderRadius: 10, border: "none", background: G, color: "white", fontSize: 13, fontWeight: 600, cursor: "pointer", opacity: caricando ? 0.6 : 1 }}>
            {caricando ? "Carico…" : "✓ Carica"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ScannerQR({ onScansione, onClose }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const attivoRef = useRef(true);
  const inPausaRef = useRef(false);
  const ultimoCfRef = useRef(null);
  const ultimoTsRef = useRef(0);
  const [errore, setErrore] = useState("");
  const [ultimoEsito, setUltimoEsito] = useState(null); // { ok, testo }
  const [conferma, setConferma] = useState(null); // { cf, nome, cognome, corsi }

  useEffect(() => {
    attivoRef.current = true;
    let raf;

    async function avvia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        loop();
      } catch (e) {
        setErrore("Impossibile accedere alla fotocamera. Controlla di aver dato il permesso al browser.");
      }
    }

    function loop() {
      if (!attivoRef.current) return;
      if (inPausaRef.current) { raf = requestAnimationFrame(loop); return; }
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const codice = jsQR(imageData.data, imageData.width, imageData.height);
        if (codice && codice.data) {
          const ora = Date.now();
          if (codice.data !== ultimoCfRef.current || ora - ultimoTsRef.current > 2000) {
            ultimoCfRef.current = codice.data;
            ultimoTsRef.current = ora;
            if (navigator.vibrate) navigator.vibrate(80);
            gestisci(codice.data.trim());
          }
        }
      }
      raf = requestAnimationFrame(loop);
    }

    async function gestisci(cf) {
      const esito = await onScansione(cf);
      if (esito.richiedeConferma) {
        inPausaRef.current = true;
        setConferma(esito);
      } else {
        setUltimoEsito(esito);
      }
    }

    avvia();
    return () => {
      attivoRef.current = false;
      if (raf) cancelAnimationFrame(raf);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, [onScansione]);

  const rispondiConferma = (sì) => {
    if (sì && conferma) {
      const esito = conferma.onConferma();
      setUltimoEsito(esito);
    } else {
      setUltimoEsito({ ok: false, testo: "Recupero non aggiunto." });
    }
    setConferma(null);
    inPausaRef.current = false;
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.92)", zIndex: 300, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ position: "relative", width: "100%", maxWidth: 380 }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", borderRadius: 12, background: "#111" }} />
        <canvas ref={canvasRef} style={{ display: "none" }} />
      </div>
      {errore && <p style={{ color: "#FCA5A5", fontSize: 13, marginTop: 14, textAlign: "center" }}>{errore}</p>}

      {conferma && (
        <div style={{ marginTop: 14, padding: "14px 16px", borderRadius: 12, background: "white", maxWidth: 340, textAlign: "center" }}>
          <p style={{ margin: 0, fontSize: 14, color: "#111" }}>
            <b>{capitalizza(conferma.cognome)} {capitalizza(conferma.nome)}</b> non è iscritto/a a questo corso
            {conferma.corsi?.[0] && <> — risulta iscritto/a a <b>{conferma.corsi[0].disciplina}</b> ({conferma.corsi[0].sede})</>}.
          </p>
          <p style={{ margin: "8px 0 12px", fontSize: 14, color: "#111" }}>
            Vuoi segnare la lezione di recupero di <b>{capitalizza(conferma.cognome)} {capitalizza(conferma.nome)}</b> oggi, in questo corso?
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
            <button onClick={() => rispondiConferma(false)} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #E2E8F0", background: "white", color: "#475569", fontSize: 13, cursor: "pointer" }}>No</button>
            <button onClick={() => rispondiConferma(true)} style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: G, color: "white", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>✓ Sì, segna il recupero</button>
          </div>
        </div>
      )}

      {!conferma && ultimoEsito && (
        <div style={{
          marginTop: 14, padding: "10px 16px", borderRadius: 10, fontSize: 14, fontWeight: 600, textAlign: "center",
          background: ultimoEsito.ok ? "#DCFCE7" : "#FEE2E2", color: ultimoEsito.ok ? "#166534" : "#991B1B",
        }}>
          {ultimoEsito.testo}
        </div>
      )}

      <button onClick={onClose} style={{ marginTop: 18, padding: "10px 24px", borderRadius: 10, border: "none", background: "white", color: "#111", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
        Chiudi scanner
      </button>
    </div>
  );
}

// Lista iscritti da stampare (02/12/2026): solo per gli istruttori autorizzati
// dalla segreteria (istruttori.puo_stampare_elenco). Nome e cognome, telefono
// e, se scelto, una colonna Note vuota da compilare a mano.
function StampaListaCorso({ corso, giorniLezioneNomi }) {
  const [giorno, setGiorno] = useState("tutti");
  const [conNote, setConNote] = useState(true);
  const [preparo, setPreparo] = useState(false);
  async function stampa() {
    const elenco = corso.iscritti
      .filter((i) => giorno === "tutti" || i.frequenza !== "1x" || i.giorno_scelto === giorno)
      .slice()
      .sort((a, b) => `${a.cognome} ${a.nome}`.localeCompare(`${b.cognome} ${b.nome}`, "it", { sensitivity: "base" }));
    if (!elenco.length) { alert("Nessun iscritto da stampare."); return; }
    setPreparo(true);
    try {
      const oggi = new Date();
      const anno = oggi.getMonth() >= 7 ? oggi.getFullYear() : oggi.getFullYear() - 1;
      const sotto = `${corso.disciplina} — ${giorno === "tutti" ? corso.giorni_orari : giorno} — ${corso.sede}     Anno: ${anno}/${anno + 1}`;
      await generaElencoPDF({
        titolo: "ELENCO ISCRITTI",
        sottotitolo: sotto,
        colonne: [
          { id: "numero", label: "N." },
          { id: "nominativo", label: "Nome e Cognome" },
          { id: "telefono", label: "N. Telefono" },
          ...(conNote ? [{ id: "note_manuali", label: "Note" }] : []),
        ],
        righe: elenco.map((i, n) => [String(n + 1), `${String(i.cognome || "").toUpperCase()}   ${String(i.nome || "").toUpperCase()}`, i.telefono || "", ""].slice(0, conNote ? 4 : 3)),
        righeVuoteExtra: 3,
        nomeFile: `Elenco_${String(corso.disciplina).replace(/[^a-zA-Z0-9]+/g, "_")}_${giorno === "tutti" ? "tutti" : giorno}.pdf`,
      });
    } catch (e) { alert("Errore nella stampa: " + (e.message || e)); }
    setPreparo(false);
  }
  return (
    <div style={{ marginTop: 10, padding: "10px 12px", background: "#F8FAFC", borderRadius: 10, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
      <span style={{ fontWeight: 700, color: "#334155" }}>🖨️ Lista iscritti</span>
      {giorniLezioneNomi.length > 1 && (
        <select value={giorno} onChange={(e) => setGiorno(e.target.value)} style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 12.5 }}>
          <option value="tutti">Tutti i giorni</option>
          {giorniLezioneNomi.map((g) => <option key={g} value={g}>Solo {g}</option>)}
        </select>
      )}
      <label style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
        <input type="checkbox" checked={conNote} onChange={(e) => setConNote(e.target.checked)} /> colonna Note
      </label>
      <button onClick={stampa} disabled={preparo} style={{ ...styles.btnSecondary, padding: "6px 12px" }}>{preparo ? "Preparo…" : "Scarica PDF"}</button>
    </div>
  );
}

function CardCorso({ corso, istruttore, callFnWithAuth, onAggiornato, puoStampare }) {
  const oggiNum = new Date().getDay();
  const nomeGiornoOggi = GIORNI_IT[oggiNum];
  const giorniLezione = giorniSettimanaDelCorso(corso.giorni_orari);
  const giorniLezioneNomi = giorniLezione.map((n) => GIORNI_IT[n]);
  const oggiELezione = giorniLezione.length === 0 || giorniLezione.includes(oggiNum); // se non riconosce i giorni, non blocca per sicurezza

  const [aperto, setAperto] = useState(false);
  const [presenti, setPresenti] = useState(new Set());
  const [salvando, setSalvando] = useState(false);
  const [messaggio, setMessaggio] = useState("");
  const [modaleSospesa, setModaleSospesa] = useState(false);
  const [motivoSospesa, setMotivoSospesa] = useState("");
  const [nota, setNota] = useState("");
  const [inviandoNota, setInviandoNota] = useState(false);
  const [esitoNota, setEsitoNota] = useState("");
  const [modaleDoc, setModaleDoc] = useState(null); // { iscritto, tipo }
  const [scannerAperto, setScannerAperto] = useState(false);
  // Giorno di cui si sta consultando l'elenco — per i corsi bisettimanali si
  // può scegliere quale dei due giorni guardare, invece di vedere sempre e
  // solo "chi viene oggi". Di default è oggi (se il corso si tiene oggi),
  // altrimenti il primo giorno di lezione del corso. Aggiunto il 10/09/2026
  // su richiesta di Solomon.
  const [giornoSelezionato, setGiornoSelezionato] = useState(
    oggiELezione ? nomeGiornoOggi : (giorniLezioneNomi[0] || nomeGiornoOggi)
  );

  const toggle = (cf) => {
    setPresenti((prev) => {
      const next = new Set(prev);
      next.has(cf) ? next.delete(cf) : next.add(cf);
      return next;
    });
  };

  const salvaPresenze = async () => {
    setSalvando(true);
    setMessaggio("");
    const r = await callFnWithAuth({ action: "segna_presenze", corso_id: corso.id, presenti: [...presenti] });
    setSalvando(false);
    if (r.ok) {
      setMessaggio("✓ Salvato.");
      onAggiornato();
    } else setMessaggio(r.error || "Errore nel salvataggio.");
  };

  const salvaSospesa = async () => {
    setSalvando(true);
    const r = await callFnWithAuth({ action: "segna_sospesa", corso_id: corso.id, motivo: motivoSospesa });
    setSalvando(false);
    setModaleSospesa(false);
    if (r.ok) onAggiornato();
    else setMessaggio(r.error || "Errore.");
  };

  const inviaNota = async () => {
    if (!nota.trim()) return;
    setInviandoNota(true);
    setEsitoNota("");
    const r = await inviaNotaEmail({ istruttore, corso, testo: nota });
    setInviandoNota(false);
    if (r.success) {
      setEsitoNota("✓ Inviata alla segreteria.");
      setNota("");
    } else setEsitoNota("Errore nell'invio, riprova.");
  };

  const giaSegnata = corso.lezioneOggi?.stato;
  const eCollaboratore = istruttore.tipo === "collaboratore";
  // Chi ci si aspetta oggi (per lo scanner, sempre legato al giorno reale di
  // oggi, indipendentemente da quale giorno si sta guardando nell'elenco):
  // chi frequenta 2 volte a settimana viene sempre (nei giorni di lezione),
  // chi frequenta 1 volta sola solo se ha scelto proprio il giorno di oggi.
  const iscrittiOggi = oggiELezione
    ? corso.iscritti.filter((i) => i.frequenza !== "1x" || i.giorno_scelto === nomeGiornoOggi)
    : [];
  // Elenco per il giorno scelto nel filtro (di default oggi) — stessa logica,
  // ma parametrizzata sul giorno selezionato, e ordinato alfabeticamente.
  const iscrittiGiornoSelezionato = corso.iscritti
    .filter((i) => i.frequenza !== "1x" || i.giorno_scelto === giornoSelezionato)
    .sort(ordinaPerCognomeNome);
  const eOggiSelezionato = giornoSelezionato === nomeGiornoOggi && oggiELezione;

  // Chiamata dallo scanner ad ogni QR letto: cerca la persona tra gli attesi oggi,
  // se la trova la spunta come presente (stesso elenco delle checkbox manuali)
  async function gestisciScansione(cf) {
    const trovato = iscrittiOggi.find((i) => i.cf.toUpperCase() === cf.toUpperCase());
    if (trovato) {
      setPresenti((prev) => new Set(prev).add(trovato.cf));
      return { ok: true, testo: `✓ ${capitalizza(trovato.cognome)} ${capitalizza(trovato.nome)} segnato presente` };
    }
    const iscrittoAltrove = corso.iscritti.find((i) => i.cf.toUpperCase() === cf.toUpperCase());
    if (iscrittoAltrove) {
      return { ok: false, testo: `⚠️ ${capitalizza(iscrittoAltrove.cognome)} ${capitalizza(iscrittoAltrove.nome)} non è tra gli attesi oggi (altro giorno/frequenza) — segna a mano se presente` };
    }

    // Non è iscritto a QUESTO corso: cerchiamo se è iscritto altrove, per offrire un recupero
    const r = await callFnWithAuth({ action: "cerca_iscritto_cf", cf });
    if (r.ok && r.trovato) {
      return {
        richiedeConferma: true,
        cf: r.cf,
        nome: r.nome,
        cognome: r.cognome,
        corsi: r.corsi,
        onConferma: () => {
          setPresenti((prev) => new Set(prev).add(r.cf));
          return { ok: true, testo: `✓ Recupero segnato per ${capitalizza(r.cognome)} ${capitalizza(r.nome)}` };
        },
      };
    }
    return { ok: false, testo: "⚠️ QR non riconosciuto — questa persona non risulta iscritta a nessun corso attivo" };
  }

  return (
    <div style={styles.card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{corso.disciplina}</div>
          <div style={{ color: "#64748b", fontSize: 13 }}>{corso.giorni_orari} · {corso.sede}</div>
          <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 2 }}>
            {corso.iscritti.length} iscritti in totale
            {(corso.prove || []).length > 0 && <> · <span style={{ color: "#7C3AED" }}>{corso.prove.length} in prova</span></>}
            {(corso.recuperi || []).length > 0 && <> · <span style={{ color: "#B45309" }}>{corso.recuperi.length} recuperi</span></>}
          </div>
        </div>
        {!eCollaboratore && giaSegnata === "fatta" && <span style={styles.badgeVerde}>✓ Lezione di oggi segnata come svolta</span>}
        {!eCollaboratore && giaSegnata === "sospesa" && <span style={styles.badgeRosso}>Lezione di oggi segnata come non svolta</span>}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button onClick={() => setAperto((a) => !a)} style={styles.btnSecondary}>
          {aperto ? "Chiudi elenco" : "📋 Check-in / vedi iscritti"}
        </button>
        {!eCollaboratore && oggiELezione && (
          <button onClick={() => setModaleSospesa(true)} style={styles.btnSecondary}>
            Lezione non svolta oggi
          </button>
        )}
        {eOggiSelezionato && (
          <button onClick={() => { setAperto(true); setScannerAperto(true); }}
            style={{ ...styles.btnSecondary, background: "#111827", color: "white", border: "none" }}>
            📷 Scansiona QR
          </button>
        )}
      </div>
      {puoStampare && <StampaListaCorso corso={corso} giorniLezioneNomi={giorniLezioneNomi} />}

      {aperto && (
        <div style={{ marginTop: 14 }}>
          {giorniLezioneNomi.length > 1 && (
            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              {giorniLezioneNomi.map((g) => (
                <button key={g} onClick={() => setGiornoSelezionato(g)}
                  style={{
                    fontSize: 12.5, padding: "6px 12px", borderRadius: 8, cursor: "pointer",
                    border: g === giornoSelezionato ? "1px solid #111827" : "1px solid #e2e8f0",
                    background: g === giornoSelezionato ? "#111827" : "white",
                    color: g === giornoSelezionato ? "white" : "#475569",
                    fontWeight: g === giornoSelezionato ? 700 : 500,
                  }}>
                  {g}{g === nomeGiornoOggi ? " (oggi)" : ""}
                </button>
              ))}
            </div>
          )}

          {!eOggiSelezionato && (
            <div style={{ fontSize: 13, color: "#64748b", background: "#F8FAFC", borderRadius: 10, padding: "12px 14px", marginBottom: 10 }}>
              {giorniLezioneNomi.length > 1
                ? <>Stai consultando l'elenco di <b>{giornoSelezionato}</b> — solo lettura, niente check-in per un giorno diverso da oggi.</>
                : <>Oggi è <b>{nomeGiornoOggi}</b>: questo corso si tiene solo <b>{corso.giorni_orari.replace(/\s\d.*$/, "")}</b>, quindi oggi non c'è lezione — niente check-in, ma puoi comunque consultare l'elenco (es. per un numero di telefono).</>
              }
            </div>
          )}

          {eOggiSelezionato && (
            <div style={{ fontSize: 12.5, color: "#64748b", marginBottom: 8 }}>
              {iscrittiGiornoSelezionato.length} di {corso.iscritti.length} attesi oggi
            </div>
          )}

          {iscrittiGiornoSelezionato.length === 0 && (
            <p style={{ color: "#64748b", fontSize: 13 }}>
              {eOggiSelezionato ? "Nessuno atteso oggi per questo corso." : `Nessuno atteso di ${giornoSelezionato} per questo corso.`}
            </p>
          )}

          {iscrittiGiornoSelezionato.map((i) => {
            const contenuto = (
              <span style={{ flex: 1 }}>
                <div>{capitalizza(i.cognome)} {capitalizza(i.nome)}{i.soprannome && <span style={{ color: "#64748b", fontWeight: 400 }}> ({capitalizza(i.soprannome)})</span>}</div>
                <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                  {i.data_nascita && `nato/a il ${fmtData(i.data_nascita)}`}
                  {i.data_nascita && i.telefono && " · "}
                  {i.telefono}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 5 }}>
                  <BadgeCertificato stato={i.stato_certificato} />
                  <BadgePagamento stato={i.stato_pagamento} />
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setModaleDoc({ iscritto: i, tipo: "ricevuta" }); }}
                    style={{ fontSize: 11, padding: "4px 8px", borderRadius: 7, border: "1px solid #BFDBFE", background: "#EFF6FF", color: "#1D4ED8", cursor: "pointer" }}>
                    📎 Ricevuta
                  </button>
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setModaleDoc({ iscritto: i, tipo: "certificato" }); }}
                    style={{ fontSize: 11, padding: "4px 8px", borderRadius: 7, border: "1px solid #FDE68A", background: "#FFFBEB", color: "#B45309", cursor: "pointer" }}>
                    📎 Certificato
                  </button>
                </div>
              </span>
            );
            return eOggiSelezionato ? (
              <label key={i.cf} style={{ ...styles.rigaIscritto, alignItems: "flex-start" }}>
                <input type="checkbox" checked={presenti.has(i.cf)} onChange={() => toggle(i.cf)} style={{ marginTop: 3 }} />
                {contenuto}
              </label>
            ) : (
              <div key={i.cf} style={styles.rigaIscritto}>
                {contenuto}
              </div>
            );
          })}

          {eOggiSelezionato && iscrittiGiornoSelezionato.length > 0 && (
            <button onClick={salvaPresenze} disabled={salvando} style={{ ...styles.btnPrimary, marginTop: 12 }}>
              {salvando ? "Salvo..." : `✓ Salva presenze (${presenti.size} presenti)`}
            </button>
          )}
          {eOggiSelezionato && messaggio && <p style={{ fontSize: 12.5, color: "#475569", marginTop: 8 }}>{messaggio}</p>}

          {/* Recuperi prenotati dalla segreteria (16/12/2026): SOLO LETTURA.
              Persone di altri corsi che vengono a recuperare una lezione qui. */}
          {(corso.recuperi || []).length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#B45309", marginBottom: 6 }}>
                🔁 Vengono a recuperare ({corso.recuperi.length})
              </div>
              {corso.recuperi.map((r) => {
                const d = new Date(r.data + "T12:00:00");
                const oggiR = r.data === new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
                return (
                  <div key={r.id} style={{ ...styles.rigaIscritto, background: oggiR ? "#FFFBEB" : undefined }}>
                    <span style={{ flex: 1 }}>
                      <div>{capitalizza(r.cognome)} {capitalizza(r.nome)}</div>
                      <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                        {oggiR ? "Oggi" : d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" })}
                        {r.telefono ? ` · ${r.telefono}` : ""}{r.nota ? ` · ${r.nota}` : ""}
                      </div>
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Persone in prova (29/09/2026): SOLO LETTURA, per sapere chi aspettarsi.
              Non entrano nel check-in e l'istruttore non cambia lo stato della prova:
              lo gestisce la segreteria da Gestione prove. */}
          {(corso.prove || []).length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#7C3AED", marginBottom: 6 }}>
                🎯 In prova ({corso.prove.length})
              </div>
              <div style={{ fontSize: 11.5, color: "#94a3b8", marginBottom: 8 }}>
                Persone che hanno chiesto una lezione di prova per questo corso. Solo da consultare: non vanno segnate nel check-in.
              </div>
              {corso.prove.map((p) => {
                const giornoGiusto = p.giorno_preferito && p.giorno_preferito === giornoSelezionato;
                return (
                  <div key={p.id} style={{ ...styles.rigaIscritto, background: giornoGiusto ? "#F5F3FF" : undefined }}>
                    <span style={{ flex: 1 }}>
                      <div>{capitalizza(p.cognome)} {capitalizza(p.nome)}</div>
                      <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                        {p.telefono}
                        {p.frequenza_desiderata && ` · vorrebbe venire ${p.frequenza_desiderata === "1x" ? "1 volta" : "2 volte"} a settimana`}
                        {p.giorno_preferito && ` · preferisce il ${p.giorno_preferito}`}
                      </div>
                      <div style={{ marginTop: 5 }}>
                        <span style={{ fontSize: 11, borderRadius: 6, padding: "2px 7px",
                          background: p.stato === "confermata" ? "#EDE9FE" : "#F1F5F9",
                          color: p.stato === "confermata" ? "#6D28D9" : "#64748b" }}>
                          {p.stato === "confermata" ? "Prova confermata" : "Richiesta in attesa"}
                        </span>
                      </div>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid #f1f5f9" }}>
        <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 6 }}>✉️ Scrivi una nota alla segreteria per questo corso</div>
        <textarea
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          rows={2}
          placeholder="Es. manca il tappetino, oggi eravamo in tanti, ecc."
          style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box", fontFamily: "inherit" }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
          <button onClick={inviaNota} disabled={inviandoNota || !nota.trim()} style={styles.btnSecondary}>
            {inviandoNota ? "Invio..." : "Invia nota"}
          </button>
          {esitoNota && <span style={{ fontSize: 12, color: "#64748b" }}>{esitoNota}</span>}
        </div>
      </div>

      {modaleSospesa && (
        <div style={styles.overlay} onClick={() => setModaleSospesa(false)}>
          <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Lezione di oggi non svolta</h3>
            <label style={styles.label}>Motivo (facoltativo)</label>
            <input value={motivoSospesa} onChange={(e) => setMotivoSospesa(e.target.value)} style={styles.input} placeholder="Es. festività, malattia..." />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 14 }}>
              <button onClick={() => setModaleSospesa(false)} style={styles.btnSecondary}>Annulla</button>
              <button onClick={salvaSospesa} disabled={salvando} style={styles.btnPrimary}>Conferma</button>
            </div>
          </div>
        </div>
      )}

      {scannerAperto && (
        <ScannerQR
          onScansione={gestisciScansione}
          onClose={() => setScannerAperto(false)}
        />
      )}

      {modaleDoc && (
        <ModaleDocumentoSocio
          iscritto={modaleDoc.iscritto}
          tipo={modaleDoc.tipo}
          corso={corso}
          callFnWithAuth={callFnWithAuth}
          onClose={() => setModaleDoc(null)}
          onDone={() => { setModaleDoc(null); onAggiornato(); }}
        />
      )}
    </div>
  );
}

export default function AreaIstruttori() {
  const [email, setEmail] = useState("");
  const [telefono, setTelefono] = useState("");
  const [loginErrore, setLoginErrore] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);

  const [sessione, setSessione] = useState(null);
  const [dati, setDati] = useState(null);
  // Filtri della lista corsi, ricordati sul telefono (13/10/2026)
  const [filtroSede, setFiltroSede] = useState(() => { try { return localStorage.getItem("istr_filtro_sede") || ""; } catch (_) { return ""; } });
  const [soloOggi, setSoloOggi] = useState(() => { try { return localStorage.getItem("istr_solo_oggi") === "1"; } catch (_) { return false; } });
  const cambiaSede = (v) => { setFiltroSede(v); try { localStorage.setItem("istr_filtro_sede", v); } catch (_) { /* ignora */ } };
  const cambiaSoloOggi = (v) => { setSoloOggi(v); try { localStorage.setItem("istr_solo_oggi", v ? "1" : "0"); } catch (_) { /* ignora */ } };
  const [loadingDati, setLoadingDati] = useState(false);
  const [erroreDati, setErroreDati] = useState("");

  useEffect(() => {
    const savedEmail = localStorage.getItem(LS_EMAIL);
    const savedTel = localStorage.getItem(LS_TEL);
    if (savedEmail && savedTel) setSessione({ email: savedEmail, telefono: savedTel });
  }, []);

  useEffect(() => {
    // Dopo il login (o il logout) si riparte dall'inizio: login e area sono la
    // stessa pagina del browser, che altrimenti resterebbe scorsa dov'era.
    window.scrollTo(0, 0);
    if (sessione) caricaDati();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessione]);

  const callFnWithAuth = (payload) => callFn({ ...payload, email: sessione.email, telefono: sessione.telefono });

  // Permesso di stampare la lista iscritti (02/12/2026), deciso dalla segreteria
  const [puoStampare, setPuoStampare] = useState(false);
  useEffect(() => {
    if (!sessione) { setPuoStampare(false); return; }
    fetch(`${SUPABASE_URL}/functions/v1/area-istruttori-elenco`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
      body: JSON.stringify({ email: sessione.email, telefono: sessione.telefono }),
    }).then((r) => r.json()).then((d) => setPuoStampare(!!d?.puo_stampare_elenco)).catch(() => setPuoStampare(false));
  }, [sessione]);

  const caricaDati = async () => {
    setLoadingDati(true);
    const r = await callFn({ action: "get_corsi", email: sessione.email, telefono: sessione.telefono });
    setLoadingDati(false);
    if (r.ok) {
      setDati(r);
      setErroreDati("");
    } else if (r.networkError) {
      setErroreDati(r.error);
    } else if (r.error && r.error.includes("non corrispondenti")) {
      setDati(null);
      setSessione(null);
      localStorage.removeItem(LS_EMAIL);
      localStorage.removeItem(LS_TEL);
      setLoginErrore(r.error);
    } else {
      setErroreDati(r.error || "Si è verificato un problema. Riprova.");
    }
  };

  const login = async () => {
    if (!email.trim() || !telefono.trim()) {
      setLoginErrore("Inserisci email e telefono.");
      return;
    }
    setLoadingLogin(true);
    setLoginErrore("");
    const r = await callFn({ action: "login", email, telefono });
    setLoadingLogin(false);
    if (r.ok) {
      localStorage.setItem(LS_EMAIL, email.trim().toLowerCase());
      localStorage.setItem(LS_TEL, telefono.trim());
      setSessione({ email: email.trim().toLowerCase(), telefono: telefono.trim() });
    } else {
      setLoginErrore(r.error);
    }
  };

  const logout = () => {
    localStorage.removeItem(LS_EMAIL);
    localStorage.removeItem(LS_TEL);
    setSessione(null);
    setDati(null);
    setEmail("");
    setTelefono("");
  };

  if (!sessione) {
    return (
      <>
        <IntestazioneScura sottotitolo="AREA ISTRUTTORI E COLLABORATORI" />
        <div style={styles.page}>
        <div style={styles.loginBox}>
          <h2 style={{ marginTop: 0 }}>Area Istruttori</h2>
          <p style={{ color: "#64748b", fontSize: 14 }}>A.S.D. Sempre In Forma</p>
          <form autoComplete="on" onSubmit={(e) => { e.preventDefault(); login(); }}>
            <label style={styles.label}>Email</label>
            <input style={styles.input} value={email} onChange={(e) => setEmail(e.target.value)} type="email" name="email" autoComplete="email" placeholder="nome.cognome@email.it" />
            <label style={styles.label}>Telefono</label>
            <input style={styles.input} value={telefono} onChange={(e) => setTelefono(e.target.value)} type="tel" name="tel" autoComplete="tel" placeholder="333 1234567" />
            {loginErrore && <p style={styles.errore}>{loginErrore}</p>}
            <button type="submit" disabled={loadingLogin} style={{ ...styles.btnPrimary, width: "100%", marginTop: 12 }}>
              {loadingLogin ? "Verifica in corso..." : "Accedi"}
            </button>
          </form>
          <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 16 }}>
            Usa la stessa email e lo stesso numero di telefono che ha la segreteria.
            Problemi ad accedere? Scrivi su{" "}
            <a href={`https://wa.me/${WHATSAPP_NUM}`} target="_blank" rel="noreferrer">WhatsApp</a>.
          </p>
        </div>
        </div>
        <SiteFooter />
        <ChatWidget />
      </>
    );
  }

  if (loadingDati || (!dati && !erroreDati)) {
    return <div style={styles.page}><p>Caricamento in corso...</p></div>;
  }

  if (!dati && erroreDati) {
    return (
      <div style={styles.page}>
        <div style={styles.loginBox}>
          <p style={{ color: "#991B1B" }}>{erroreDati}</p>
          <button onClick={caricaDati} style={{ ...styles.btnPrimary, width: "100%" }}>Riprova</button>
        </div>
      </div>
    );
  }

  const { istruttore, stagione, corsi } = dati;
  // Filtro palestra / solo oggi (13/10/2026): chi ha molti corsi (es. 12) li trovava tutti in fila
  const palestre = [...new Set(corsi.map((c) => c.sede).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
  const nomeOggi = GIORNI_IT[new Date().getDay()];
  const senzaAccenti = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const siTieneOggi = (c) => senzaAccenti(c.giorni_orari).includes(senzaAccenti(nomeOggi));
  const sedeValida = filtroSede && palestre.includes(filtroSede) ? filtroSede : "";
  const corsiVisibili = corsi.filter((c) => (!sedeValida || c.sede === sedeValida) && (!soloOggi || siTieneOggi(c)));

  return (
    <>
      <IntestazioneScura sottotitolo="AREA ISTRUTTORI E COLLABORATORI" />
      <div style={styles.page}>
      <div style={styles.container}>
        <div style={styles.header}>
          <div>
            <h2 style={{ margin: 0 }}>
              Ciao {istruttore.nome} 👋
              {istruttore.tipo === "collaboratore" && (
                <span style={{ fontSize: 11, fontWeight: 700, color: "#7C3AED", background: "#EDE9FE", padding: "2px 8px", borderRadius: 6, marginLeft: 8, verticalAlign: "middle" }}>
                  COLLABORATORE
                </span>
              )}
            </h2>
            <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>Stagione {stagione}</p>
          </div>
          <button onClick={logout} style={styles.btnSecondary}>Esci</button>
        </div>

        {istruttore.tessera && <TesseraIstruttore tessera={istruttore.tessera} />}
        <CertificatoMioIstruttore certificato={istruttore.certificato} callFnWithAuth={callFnWithAuth} onAggiornato={caricaDati} />

        {corsi.length === 0 && (
          <p style={{ color: "#64748b", fontSize: 14 }}>
            Non risultano ancora corsi assegnati per questa stagione. Se pensi sia un errore, contatta la segreteria.
          </p>
        )}

        {corsi.length > 2 && (
          <div style={{ ...styles.card, padding: 12 }}>
            {palestre.length > 1 && (
              <>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 8 }}>Palestra</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                  {["", ...palestre].map((p) => {
                    const attivo = sedeValida === p;
                    const n = p ? corsi.filter((c) => c.sede === p).length : corsi.length;
                    return (
                      <button key={p || "tutte"} onClick={() => cambiaSede(p)}
                        style={{ padding: "9px 12px", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer",
                          border: `1px solid ${attivo ? "#2A6F86" : "#cbd5e1"}`, background: attivo ? "#2A6F86" : "#fff", color: attivo ? "#fff" : "#334155" }}>
                        {p || "Tutte"} <span style={{ opacity: 0.75, fontWeight: 400 }}>({n})</span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            <button onClick={() => cambiaSoloOggi(!soloOggi)}
              style={{ padding: "9px 12px", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer",
                border: `1px solid ${soloOggi ? "#166534" : "#cbd5e1"}`, background: soloOggi ? "#DCFCE7" : "#fff", color: soloOggi ? "#166534" : "#334155" }}>
              📅 Solo i corsi di oggi ({nomeOggi.toLowerCase()})
            </button>
          </div>
        )}

        {corsi.length > 0 && corsiVisibili.length === 0 && (
          <p style={{ color: "#64748b", fontSize: 14 }}>Nessun corso {soloOggi ? "oggi " : ""}{sedeValida ? `a ${sedeValida}` : ""}.</p>
        )}

        {corsiVisibili.map((c) => (
          <CardCorso key={c.id} corso={c} istruttore={istruttore} callFnWithAuth={callFnWithAuth} onAggiornato={caricaDati} puoStampare={puoStampare} />
        ))}
      </div>
    </div>
    <SiteFooter />
    <ChatWidget />
    </>
  );
}

const styles = {
  page: { minHeight: "100%", background: "#f8fafc", padding: 20, fontFamily: "system-ui, sans-serif" },
  container: { maxWidth: 700, margin: "0 auto" },
  loginBox: { maxWidth: 380, margin: "60px auto", background: "#fff", padding: 28, borderRadius: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.08)" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  label: { display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginTop: 10, marginBottom: 4 },
  input: { width: "100%", padding: "9px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 14, boxSizing: "border-box" },
  errore: { color: "#dc2626", fontSize: 13, marginTop: 8 },
  btnPrimary: { background: "#2A6F86", color: "#fff", border: "none", padding: "10px 16px", borderRadius: 8, fontWeight: 600, cursor: "pointer" },
  btnSecondary: { background: "#E8F1F4", color: "#1D4E5F", border: "1px solid #B7D4DC", padding: "8px 14px", borderRadius: 8, fontWeight: 600, cursor: "pointer", fontSize: 13 },
  card: { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16, marginBottom: 14 },
  badgeVerde: { background: "#DCFCE7", color: "#166534", borderRadius: 20, padding: "3px 10px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" },
  badgeRosso: { background: "#FEE2E2", color: "#991B1B", borderRadius: 20, padding: "3px 10px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" },
  rigaIscritto: { display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: "1px solid #f1f5f9", fontSize: 13.5 },
  overlay: { position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 50 },
  modal: { background: "#fff", borderRadius: 14, padding: 24, width: "100%", maxWidth: 380 },
};
