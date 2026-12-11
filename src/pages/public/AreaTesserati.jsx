import React, { useEffect, useRef, useState } from "react";
import SiteHeader from "../../SiteHeader.jsx";
import SiteFooter from "../../SiteFooter.jsx";
import ChatWidget from "../../ChatWidget.jsx";
import CampoDocumento from "../../CampoDocumento.jsx";
import CampoDataNascita, { erroreScadenzaCertificato } from "../../CampoDataNascita.jsx";
import { campiUpload, tipoDaBytes } from "../../scansioneDocumento.js";
import TesseraAssociativa from "../../TesseraAssociativa.jsx";
import { statoTessera, preparaTesseraPdf, preparaTesseraImmagine, salvaFile } from "../../tesseraAssociativa.js";
import { componiCodice, importoSecondaRata, calcolaPrezzoTotale, dataIntegrazionePerIntero } from "../../motorePrezzi.js";

// ─── Giorno/orario effettivo mostrato all'utente ────────────────────────────
// Se l'iscrizione e' a 1 sola volta a settimana (frequenza "1x" con giorno_scelto
// valorizzato), mostriamo solo quel giorno con il suo orario invece dell'intera
// coppia bisettimanale del corso (es. "Martedi 20:20-21:15" invece di
// "Martedi/Giovedi 20:20-21:15").
function estraiGiorniSingoli(giorniOrari) {
  if (!giorniOrari) return [];
  const match = giorniOrari.match(/^(.+?)\s(\d{1,2}[:.]\d{2}-\d{1,2}[:.]\d{2})$/);
  if (!match) return [{ giorno: giorniOrari, orario: "" }];
  const [, giorniParte, orario] = match;
  return giorniParte.split("/").map((g) => ({ giorno: g.trim(), orario }));
}

function giorniOrariVisualizzati(corso, frequenza, giornoScelto) {
  if (frequenza === "1x" && giornoScelto) {
    const trovato = estraiGiorniSingoli(corso?.giorni_orari).find((p) => p.giorno === giornoScelto);
    if (trovato) return `${trovato.giorno} ${trovato.orario}`;
  }
  return corso?.giorni_orari;
}

// ─── Configurazione Supabase ────────────────────────────────────────────────
// Chiave pubblica (anon/publishable): è normale e sicuro tenerla nel codice frontend,
// è pensata per questo. La sicurezza vera è nella edge function + RLS lato server.
const SUPABASE_URL = "https://ebsuqdxflygxhuptnnun.supabase.co";
const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0";
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/area-tesserati`;

// Colore ambra del logo, usato per differenziare quest'area dalle altre
const G = "#F5A623";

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

const LS_CF = "areaTesserati_cf";
const LS_EMAIL = "areaTesserati_email";

const WHATSAPP_NUM = "393278681393";

async function callFn(payload) {
  try {
    const res = await fetch(FUNCTION_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: ANON_KEY,
        Authorization: `Bearer ${ANON_KEY}`,
      },
      body: JSON.stringify(payload),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, error: "Problema di connessione. Controlla la rete e riprova.", networkError: true };
  }
}

// La compressione e la "scansione" delle foto (ritaglio, raddrizzamento, effetto
// fotocopia) ora avvengono in CampoDocumento / scansioneDocumento.js, condivisi
// con area istruttori, anagrafica e scanner.

function fmtData(d) {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

// La stagione va da settembre a fine agosto (data_fine), ma:
// - chi paga solo il 1° quadrimestre deve rinnovare/pagare la 2ª rata entro il 31 gennaio
// - chi ha pagato l'annuale, il 2° quadrimestre o un rinnovo copre fino a fine corso (31 maggio)
function fineCorso(dataFineStagione, tipoPagamento) {
  if (!dataFineStagione) return null;
  const anno = dataFineStagione.slice(0, 4);
  const soloPrimoQuadrimestre = tipoPagamento === "quad1" || tipoPagamento === "quadrimestrale";
  return soloPrimoQuadrimestre ? `${anno}-01-31` : `${anno}-05-31`;
}

// ─── Badge di stato ─────────────────────────────────────────────────────────
function BadgePagamento({ stato }) {
  const map = {
    confermato: { label: "✅ Pagamento confermato", cls: "ok" },
    dichiarato: { label: "⏳ In verifica", cls: "warn" },
    in_attesa: { label: "🔴 Pagamento in attesa", cls: "bad" },
    rifiutato: { label: "❌ Ricevuta rifiutata", cls: "bad" },
    annullata: { label: "Annullata", cls: "muted" },
  };
  const s = map[stato] || map.in_attesa;
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
}
// Lo stato "valido" salvato nel database non si aggiorna da solo col
// passare dei giorni: va sempre confrontato con la data di scadenza reale,
// altrimenti un certificato scaduto risulta ancora "valido" all'infinito
// (bug segnalato da Solomon il 02/09/2026, caso Codenotti Vittoria).
function certificatoStatoEffettivo(stato, scadenza) {
  if (stato !== "valido" || !scadenza) return stato;
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
  return new Date(scadenza) < oggi ? "scaduto" : stato;
}

// Certificato ancora valido ma che scade entro 30 giorni (oggi compreso):
// il socio deve poter caricare quello rinnovato prima che scada.
function certificatoInScadenza(stato, scadenza) {
  if (stato !== "valido" || !scadenza) return false;
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
  const giorni = (new Date(scadenza) - oggi) / 86400000;
  return giorni >= 0 && giorni <= 30;
}

function BadgeCertificato({ stato, scadenza }) {
  const statoEffettivo = certificatoStatoEffettivo(stato, scadenza);
  const map = {
    valido: { label: "✅ Certificato valido", cls: "ok" },
    dichiarato: { label: "⏳ In verifica", cls: "warn" },
    mancante: { label: "🔴 Certificato mancante", cls: "bad" },
    scaduto: { label: "⚠️ Certificato scaduto", cls: "bad" },
    rifiutato: { label: "❌ Certificato rifiutato", cls: "bad" },
  };
  const s = map[statoEffettivo] || map.mancante;
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
}

// ─── Firma digitale (canvas semplice) ───────────────────────────────────────
function FirmaCanvas({ onChange }) {
  const ref = useRef(null);
  const drawing = useRef(false);

  const pos = (e, canvas) => {
    const rect = canvas.getBoundingClientRect();
    const p = e.touches ? e.touches[0] : e;
    return { x: p.clientX - rect.left, y: p.clientY - rect.top };
  };

  const start = (e) => {
    drawing.current = true;
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const { x, y } = pos(e, canvas);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const move = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const canvas = ref.current;
    const ctx = canvas.getContext("2d");
    const { x, y } = pos(e, canvas);
    ctx.lineTo(x, y);
    ctx.stroke();
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    onChange(ref.current.toDataURL("image/png").split(",")[1]);
  };
  const clear = () => {
    const canvas = ref.current;
    canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    onChange(null);
  };

  return (
    <div>
      <canvas
        ref={ref}
        width={340}
        height={120}
        style={{ border: "1px solid #cbd5e1", borderRadius: 8, background: "#fff", touchAction: "none", width: "100%" }}
        onMouseDown={start}
        onMouseMove={move}
        onMouseUp={end}
        onMouseLeave={end}
        onTouchStart={start}
        onTouchMove={move}
        onTouchEnd={end}
      />
      <button type="button" onClick={clear} style={styles.linkBtn}>
        Cancella firma
      </button>
    </div>
  );
}

// ─── Modale upload ricevuta ─────────────────────────────────────────────────
// iscrizionePrincipale: la card da cui si è aperto il modale (sempre inclusa).
// altreIscrizioni: gli altri corsi attivi della stessa persona che non hanno
// ancora un pagamento confermato — la persona può selezionare quali coprire
// con la STESSA ricevuta, invece di doverla ricaricare identica per ognuno
// (caso frequente: chi frequenta più corsi fa un unico pagamento cumulativo).
function ModaleRicevuta({ iscrizionePrincipale, altreIscrizioni, onClose, onDone, callFnWithAuth }) {
  const [tipoPagamento, setTipoPagamento] = useState("annuale");
  const [importo, setImporto] = useState("");
  const [dataPagamento, setDataPagamento] = useState("");
  const [nota, setNota] = useState("");
  const [documento, setDocumento] = useState(null);
  const [altriSelezionati, setAltriSelezionati] = useState(new Set());
  const [loading, setLoading] = useState(false);
  const [errore, setErrore] = useState("");

  const toggleAltro = (id) => {
    setAltriSelezionati((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const invia = async () => {
    if (!documento || !dataPagamento || !importo) {
      setErrore("Compila importo, data e allega la ricevuta.");
      return;
    }
    setLoading(true);
    setErrore("");
    const iscrizioneIds = [iscrizionePrincipale.id, ...altriSelezionati];
    const r = await callFnWithAuth({
      action: "upload_documento",
      tipo: "ricevuta",
      iscrizione_ids: iscrizioneIds,
      dichiarazione: { tipo_pagamento: tipoPagamento, importo: Number(importo), data_pagamento: dataPagamento, nota: nota || null },
      ...(await campiUpload(documento)),
    });
    setLoading(false);
    if (r.ok) onDone(r.message);
    else setErrore(r.error || "Errore durante l'invio.");
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3>Carica ricevuta di pagamento</h3>
        <p style={{ color: "#64748b", fontSize: 13, marginTop: -6 }}>
          Per il corso: <b>{iscrizionePrincipale.corsi?.disciplina}</b> ({iscrizionePrincipale.corsi?.sedi?.nome})
        </p>
        <label style={styles.label}>Tipo di pagamento effettuato</label>
        <select value={tipoPagamento} onChange={(e) => setTipoPagamento(e.target.value)} style={styles.input}>
          <option value="annuale">Quota annuale (unica soluzione)</option>
          <option value="quad1">1° quadrimestre</option>
          <option value="quad2">2° quadrimestre</option>
        </select>
        <label style={styles.label}>Importo versato (€)</label>
        <input type="number" value={importo} onChange={(e) => setImporto(e.target.value)} style={styles.input} />
        <label style={styles.label}>Data del pagamento</label>
        <input type="date" value={dataPagamento} onChange={(e) => setDataPagamento(e.target.value)} style={styles.input} />
        <label style={styles.label}>Foto o PDF della ricevuta</label>
        <CampoDocumento onChange={setDocumento} colore={G} etichettaPulsante="📷 Fotografa o scegli la ricevuta" />

        {altreIscrizioni.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <label style={styles.label}>Questo pagamento copre anche altri tuoi corsi?</label>
            <p style={{ color: "#64748b", fontSize: 12.5, marginTop: -4, marginBottom: 8 }}>
              Se hai fatto un unico pagamento per più corsi insieme, seleziona qui gli altri corsi: non dovrai
              ricaricare la stessa ricevuta più volte.
            </p>
            {altreIscrizioni.map((i) => (
              <label key={i.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, padding: "6px 0", cursor: "pointer" }}>
                <input type="checkbox" checked={altriSelezionati.has(i.id)} onChange={() => toggleAltro(i.id)} />
                {i.corsi?.disciplina} — {i.corsi?.sedi?.nome}
              </label>
            ))}
          </div>
        )}

        <label style={styles.label}>Nota per la segreteria (facoltativa)</label>
        <textarea
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          placeholder="Note aggiuntive per la segreteria, se servono"
          rows={3}
          style={{ ...styles.input, resize: "vertical", fontFamily: "inherit" }}
        />
        {errore && <p style={styles.errore}>{errore}</p>}
        <div style={styles.modalActions}>
          <button onClick={onClose} style={styles.btnSecondary}>Annulla</button>
          <button onClick={invia} disabled={loading} style={styles.btnPrimary}>
            {loading ? "Invio..." : "Invia"}
          </button>
        </div>
      </div>
    </div>
  );
}


// ─── 2ª RATA QUADRIMESTRALE (07/10/2026, regole di Solomon) ─────────────────
// Dal 1° al 25 gennaio chi ha pagato la 1ª rata (quad1) risponde, corso per
// corso, "Vuoi rinnovare la tua iscrizione per il secondo quadrimestre?".
// Chi dice Sì vede l'importo (quota 1ª rata dei corsi rinnovati, combinazioni
// comprese, meno i 40€ di iscrizione), la causale e carica la ricevuta; chi
// dice No libera il posto dal 25 gennaio. La finestra di date la decide il
// server (edge function area-tesserati), qui si mostra soltanto.
const IBAN_ASSOCIAZIONE = "IT11R0760111200000023388259";
const CC_POSTALE = "23388259";

function corsoPerMotore(i) {
  const c = i.corsi || {};
  return {
    corso: c.disciplina,
    nomeVisualizzato: c.nome_visualizzato || c.disciplina,
    sede: c.sedi?.nome,
    codice_corso: c.codice_corso,
    orario: c.giorni_orari,
    ha_variante_frequenza: c.ha_variante_frequenza,
    mese_inizio: c.mese_inizio,
    quota_annuale: c.quota_annuale,
    quota_quad1: c.quota_quad1,
    quota_annuale_1x: c.quota_annuale_1x,
    quota_quad1_1x: c.quota_quad1_1x,
    quota_annuale_badia: c.quota_annuale_badia,
    quota_quad1_badia: c.quota_quad1_badia,
    quota_adesione: c.quota_adesione,
    annoInizioStagione: Number(String(i.stagioni?.data_inizio || "").slice(0, 4)) || new Date().getFullYear(),
  };
}

function BadgeRata2({ stato }) {
  const map = {
    dichiarato: { label: "⏳ Ricevuta 2ª rata in verifica", cls: "warn" },
    confermato: { label: "✅ 2ª rata confermata", cls: "ok" },
    rifiutato: { label: "❌ Ricevuta 2ª rata rifiutata", cls: "bad" },
  };
  const s = map[stato];
  return s ? <span className={`badge ${s.cls}`}>{s.label}</span> : null;
}

// 11/12/2026 (regola di Solomon): chi non ha mai consegnato il certificato medico non può
// rinnovare il 2° quadrimestre finché non lo carica (controllo anche nel DB, trigger
// trg_rinnovo_rata2_serve_certificato).
function CardRinnovoRata2({ socio, iscrizioni, finestra, onCarica, onVediDocumento, callFnWithAuth, onFatto, senzaCertificato = false, onApriCertificato }) {
  const bloccata = (i) => ["dichiarato", "confermato"].includes(i.stato_pagamento_rata2);
  const [scelte, setScelte] = useState(() =>
    Object.fromEntries(iscrizioni.map((i) => [i.id, i.rinnovo_rata2_risposta === "no" ? false : i.rinnovo_rata2_risposta === "si" ? true : null]))
  );
  const [salvando, setSalvando] = useState(false);
  const [errore, setErrore] = useState("");

  const conSi = iscrizioni.filter((i) => i.rinnovo_rata2_risposta === "si");
  const anno = corsoPerMotore(iscrizioni[0]).annoInizioStagione;
  const importo = conSi.length
    ? importoSecondaRata(conSi.map((i) => ({ corso: corsoPerMotore(i), frequenza: i.frequenza || "2x", giornoScelto: i.giorno_scelto })), anno)
    : null;
  const causale = conSi.length
    ? `${(socio.nome || "").trim().toUpperCase()} ${(socio.cognome || "").trim().toUpperCase()} ${conSi
        .map((i) => componiCodice(corsoPerMotore(i), i.frequenza, "q2"))
        .join(" + ")}`
    : "";
  const daPagare = conSi.filter((i) => !bloccata(i));
  const modificabili = iscrizioni.filter((i) => !bloccata(i));
  const tutteRisposte = modificabili.every((i) => scelte[i.id] !== null && scelte[i.id] !== undefined);
  const cambiate = modificabili.some((i) => (scelte[i.id] === true ? "si" : scelte[i.id] === false ? "no" : null) !== (i.rinnovo_rata2_risposta || null));

  const conferma = async () => {
    if (!tutteRisposte) { setErrore("Rispondi Sì o No per ogni corso."); return; }
    setSalvando(true); setErrore("");
    const r = await callFnWithAuth({
      action: "risposta_rinnovo_rata2",
      scelte: modificabili.map((i) => ({ iscrizione_id: i.id, rinnova: scelte[i.id] === true })),
    });
    setSalvando(false);
    if (r.ok) onFatto(r.message);
    else setErrore(r.error || "Errore durante il salvataggio.");
  };

  const pill = (attivo, colore) => ({
    border: `1.5px solid ${attivo ? colore : "#cbd5e1"}`, background: attivo ? colore : "#fff", color: attivo ? "#fff" : "#334155",
    borderRadius: 20, padding: "5px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer",
  });

  return (
    <div style={{ ...styles.card, marginBottom: 24, border: "2px solid #F5A623", background: "#FFFBF2" }}>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>🔁 Vuoi rinnovare la tua iscrizione per il secondo quadrimestre?</div>
      <div style={{ fontSize: 13, color: "#64748b", marginBottom: 12 }}>
        {finestra.aperta
          ? <>Puoi rispondere e pagare la 2ª rata fino al <b>{fmtData(finestra.al)}</b>. Dopo questa data i posti di chi non ha rinnovato vengono liberati.</>
          : <>Il periodo per rinnovare si è chiuso il {fmtData(finestra.al)}.</>}
      </div>

      {senzaCertificato && finestra.aperta && (
        <div style={{ background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 10, padding: 12, marginBottom: 10, fontSize: 13.5, color: "#991B1B" }}>
          <b>🩺 Per rinnovare devi prima caricare il certificato medico.</b><br />
          Non ci risulta ancora il tuo certificato per l'attività sportiva non agonistica: caricalo qui e poi potrai confermare il rinnovo.
          <div><button onClick={onApriCertificato} style={{ ...styles.btnPrimary, marginTop: 10 }}>📷 Carica il certificato medico</button></div>
        </div>
      )}

      {iscrizioni.map((i) => (
        <div key={i.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", borderTop: "1px solid #F1E3C8", padding: "10px 0" }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{i.corsi?.nome_visualizzato || i.corsi?.disciplina}</div>
            <div style={{ fontSize: 12.5, color: "#64748b" }}>{giorniOrariVisualizzati(i.corsi, i.frequenza, i.giorno_scelto)} · {i.corsi?.sedi?.nome}</div>
          </div>
          {bloccata(i) ? (
            <BadgeRata2 stato={i.stato_pagamento_rata2} />
          ) : finestra.aperta ? (
            <div style={{ display: "flex", gap: 6 }}>
              <button style={{ ...pill(scelte[i.id] === true, "#16a34a"), ...(senzaCertificato ? { opacity: 0.4, cursor: "not-allowed" } : {}) }} disabled={senzaCertificato}
                title={senzaCertificato ? "Carica prima il certificato medico" : undefined}
                onClick={() => setScelte((p) => ({ ...p, [i.id]: true }))}>Sì, rinnovo</button>
              <button style={pill(scelte[i.id] === false, "#64748b")} onClick={() => setScelte((p) => ({ ...p, [i.id]: false }))}>No</button>
            </div>
          ) : (
            <span style={{ fontSize: 13, color: "#64748b" }}>{i.rinnovo_rata2_risposta === "si" ? "Rinnovo richiesto" : i.rinnovo_rata2_risposta === "no" ? "Non rinnovato" : "Nessuna risposta"}</span>
          )}
          {i.stato_pagamento_rata2 === "rifiutato" && i.rata2_nota && (
            <div style={{ width: "100%", fontSize: 12.5, color: "#991B1B" }}><b>Motivo:</b> {i.rata2_nota}</div>
          )}
        </div>
      ))}

      {finestra.aperta && modificabili.length > 0 && (cambiate || !tutteRisposte) && (
        <div style={{ marginTop: 8 }}>
          <button onClick={conferma} disabled={salvando} style={styles.btnPrimary}>{salvando ? "Salvataggio..." : "Conferma la mia scelta"}</button>
          {errore && <p style={styles.errore}>{errore}</p>}
        </div>
      )}

      {conSi.length > 0 && !cambiate && (
        <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, marginTop: 12, fontSize: 13.5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span>Quota 2ª rata da versare:</span>
            <b style={{ fontSize: 17, color: "#C24709" }}>{importo !== null ? `${importo}€` : "da verificare in segreteria"}</b>
          </div>
          <div style={{ color: "#475569", lineHeight: 1.5 }}>
            Bonifico: IBAN <b style={{ fontFamily: "monospace" }}>{IBAN_ASSOCIAZIONE}</b><br />
            Bollettino: c/c postale <b>{CC_POSTALE}</b><br />
            Intestato a <b>ASSOCIAZIONE SEMPRE IN FORMA</b>
          </div>
          <div style={{ marginTop: 8, fontSize: 12, color: "#64748b" }}>Causale:</div>
          <div style={{ fontFamily: "monospace", background: "#F8FAFC", border: "1px solid #e2e8f0", borderRadius: 6, padding: "6px 8px" }}>{causale}</div>
          {daPagare.length > 0 && (
            <button onClick={() => onCarica({ iscrizioni: daPagare, importo })} style={{ ...styles.btnPrimary, marginTop: 12 }}>
              📄 Carica la ricevuta della 2ª rata
            </button>
          )}
          {conSi.filter((i) => i.ricevuta_rata2_url).slice(0, 1).map((i) => (
            <button key={i.id} style={{ ...styles.btnVedi, marginTop: 12, marginLeft: 8 }} onClick={() => onVediDocumento("ricevuta_rata2", i.id)}>👁 Vedi ricevuta caricata</button>
          ))}
        </div>
      )}
    </div>
  );
}

function ModaleRicevutaRata2({ dati, onClose, onDone, callFnWithAuth, tipo = "ricevuta_rata2", titolo = "Ricevuta della 2ª rata" }) {
  const [importo, setImporto] = useState(dati.importo !== null && dati.importo !== undefined ? String(dati.importo) : "");
  const [dataPagamento, setDataPagamento] = useState("");
  const [nota, setNota] = useState("");
  const [documento, setDocumento] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errore, setErrore] = useState("");

  const invia = async () => {
    if (!documento || !dataPagamento || !importo) { setErrore("Compila importo, data e allega la ricevuta."); return; }
    setLoading(true); setErrore("");
    const r = await callFnWithAuth({
      action: "upload_documento",
      tipo,
      iscrizione_ids: dati.iscrizioni.map((i) => i.id),
      dichiarazione: { importo: Number(String(importo).replace(",", ".")), data_pagamento: dataPagamento, nota: nota || null },
      ...(await campiUpload(documento)),
    });
    setLoading(false);
    if (r.ok) onDone(r.message);
    else setErrore(r.error || "Errore durante l'invio.");
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3>{titolo}</h3>
        <p style={{ color: "#64748b", fontSize: 13, marginTop: -6 }}>
          Per: <b>{dati.iscrizioni.map((i) => i.corsi?.nome_visualizzato || i.corsi?.disciplina).join(", ")}</b>
        </p>
        <label style={styles.label}>Importo versato (€)</label>
        <input type="number" value={importo} onChange={(e) => setImporto(e.target.value)} style={styles.input} />
        <label style={styles.label}>Data del pagamento</label>
        <input type="date" value={dataPagamento} onChange={(e) => setDataPagamento(e.target.value)} style={styles.input} />
        <label style={styles.label}>Foto o PDF della ricevuta</label>
        <CampoDocumento onChange={setDocumento} colore={G} etichettaPulsante="📷 Fotografa o scegli la ricevuta" />
        <label style={styles.label}>Nota per la segreteria (facoltativa)</label>
        <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} style={{ ...styles.input, resize: "vertical", fontFamily: "inherit" }} />
        {errore && <p style={styles.errore}>{errore}</p>}
        <div style={styles.modalActions}>
          <button onClick={onClose} style={styles.btnSecondary}>Annulla</button>
          <button onClick={invia} disabled={loading} style={styles.btnPrimary}>{loading ? "Invio..." : "Invia"}</button>
        </div>
      </div>
    </div>
  );
}


// ─── DA 1 A 2 VOLTE A SETTIMANA (08/10/2026) ────────────────────────────────
// Chi frequenta 1 volta un corso "a coppia" (e ha già pagato o caricato la
// ricevuta) può aggiungere l'altro giorno da qui. L'integrazione è la
// differenza tra il prezzo di tutti i suoi corsi con questo a 2 volte e il
// prezzo di oggi, con lo stesso motore del modulo di iscrizione; da gennaio i
// corsi pagati con l'annuale si ricalcolano sulla quota da gennaio (regola di
// Solomon del 07/10/2026). Il server controlla che l'altro giorno abbia posto.
function pagamentoMotore(tipo) {
  return tipo === "quad1" ? "q1" : tipo === "quad2" ? "q2" : "annuale";
}

function calcolaIntegrazioneSeconda(target, iscrizioniAttive) {
  const pagate = iscrizioniAttive.filter((i) => ["confermato", "dichiarato"].includes(i.stato_pagamento));
  if (!pagate.some((i) => i.id === target.id)) return null;
  const sel = (i, cambia) => ({
    corso: corsoPerMotore(i),
    frequenza: cambia ? "2x" : i.frequenza || "2x",
    giornoScelto: cambia ? null : i.giorno_scelto,
    pagamento: pagamentoMotore(i.tipo_pagamento),
    inizioPersonalizzato: i.inizio_personalizzato,
  });
  const anno = corsoPerMotore(target).annoInizioStagione;
  const daGennaio = new Date() >= new Date(anno + 1, 0, 1);
  const prima = pagate.map((i) => sel(i, false));
  const dopo = pagate.map((i) => {
    const s = sel(i, i.id === target.id);
    return daGennaio && s.pagamento === "annuale" ? { ...s, pagamento: "q2" } : s;
  });
  // 03/11/2026 (regola di Solomon): stessa disciplina → differenza per intero, senza mesi trascorsi
  const opz = { alla: dataIntegrazionePerIntero(anno) };
  const a = calcolaPrezzoTotale(prima, opz).totale;
  const b = calcolaPrezzoTotale(dopo, opz).totale;
  if (a === null || a === undefined || b === null || b === undefined) return null;
  return Math.max(0, Math.round((b - a) * 100) / 100);
}

function ModaleSecondaFrequenza({ iscrizione, importo, causale, onClose, onDone, callFnWithAuth }) {
  const [loading, setLoading] = useState(false);
  const [errore, setErrore] = useState("");
  const giorni = estraiGiorniSingoli(iscrizione.corsi?.giorni_orari);
  const altro = giorni.find((g) => g.giorno !== iscrizione.giorno_scelto);

  const conferma = async () => {
    setLoading(true); setErrore("");
    const r = await callFnWithAuth({ action: "aggiungi_seconda_frequenza", iscrizione_id: iscrizione.id, importo, causale });
    setLoading(false);
    if (r.ok) onDone(r.message);
    else setErrore(r.error || "Errore durante la richiesta.");
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3>Aggiungi la seconda lezione</h3>
        <p style={{ fontSize: 14, color: "#334155" }}>
          <b>{iscrizione.corsi?.nome_visualizzato || iscrizione.corsi?.disciplina}</b> ({iscrizione.corsi?.sedi?.nome})<br />
          Oggi frequenti il <b>{iscrizione.giorno_scelto}</b>: aggiungi anche il <b>{altro ? `${altro.giorno} ${altro.orario}` : "secondo giorno"}</b>.
        </p>
        <div style={{ background: "#FFFBF2", border: "1px solid #FDE68A", borderRadius: 10, padding: 12, fontSize: 13.5 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Integrazione da versare:</span>
            <b style={{ fontSize: 17, color: "#C24709" }}>{importo !== null ? `${importo}€` : "da calcolare in segreteria"}</b>
          </div>
          <div style={{ color: "#64748b", fontSize: 12.5, marginTop: 6 }}>
            Paghi solo la differenza rispetto a quanto hai già versato. Ricevi un'email con le coordinate e carichi qui la ricevuta:
            il secondo giorno si aggiunge alla tua frequenza quando la segreteria conferma il pagamento.
            Se hai cambiato idea prima di pagare, puoi annullare la richiesta.
          </div>
          {causale && (
            <>
              <div style={{ marginTop: 8, fontSize: 12, color: "#64748b" }}>Causale:</div>
              <div style={{ fontFamily: "monospace", background: "#fff", border: "1px solid #e2e8f0", borderRadius: 6, padding: "6px 8px" }}>{causale}</div>
            </>
          )}
        </div>
        {errore && <p style={styles.errore}>{errore}</p>}
        <div style={styles.modalActions}>
          <button onClick={onClose} style={styles.btnSecondary}>Annulla</button>
          <button onClick={conferma} disabled={loading} style={styles.btnPrimary}>{loading ? "Invio..." : "Sì, voglio frequentare 2 volte"}</button>
        </div>
      </div>
    </div>
  );
}

function BoxIntegrazione({ iscrizione, causale, onCarica, onVediDocumento, onAnnulla }) {
  const stato = iscrizione.integrazione_stato;
  // 12/10/2026: richiesta della 2ª lezione non ancora attiva (frequenza ancora 1 volta)
  const inAttesaSeconda = iscrizione.frequenza === "1x" && !!iscrizione.integrazione_giorno_precedente;
  const altroGiorno = inAttesaSeconda
    ? (estraiGiorniSingoli(iscrizione.corsi?.giorni_orari).find((g) => g.giorno !== iscrizione.giorno_scelto)?.giorno || "secondo giorno")
    : null;
  const etichette = {
    in_attesa: { t: "🔴 Integrazione da pagare", c: "#991B1B" },
    dichiarato: { t: "⏳ Ricevuta integrazione in verifica", c: "#92400E" },
    confermato: { t: "✅ Integrazione confermata", c: "#166534" },
    rifiutato: { t: "❌ Ricevuta integrazione rifiutata", c: "#991B1B" },
  };
  const e = etichette[stato];
  if (!e) return null;
  return (
    <div style={{ background: "#FFFBF2", border: "1px solid #FDE68A", borderRadius: 8, padding: "8px 10px", fontSize: 12.5, marginBottom: 10 }}>
      <div style={{ fontWeight: 600, color: e.c }}>
        {e.t}{iscrizione.integrazione_importo != null ? ` · ${iscrizione.integrazione_importo}€` : ""}
      </div>
      <div style={{ color: "#64748b" }}>
        {inAttesaSeconda
          ? <>Richiesta 2ª lezione: il <b>{altroGiorno}</b> si aggiunge appena la segreteria conferma il pagamento. Per ora frequenti solo il {iscrizione.giorno_scelto}.</>
          : <>2ª lezione aggiunta{iscrizione.integrazione_giorno_precedente ? ` (prima frequentavi solo il ${iscrizione.integrazione_giorno_precedente})` : ""}.</>}
      </div>
      {stato === "rifiutato" && iscrizione.integrazione_nota && <div style={{ color: "#991B1B" }}><b>Motivo:</b> {iscrizione.integrazione_nota}</div>}
      {["in_attesa", "rifiutato"].includes(stato) && (
        <>
          <div style={{ marginTop: 6, color: "#475569" }}>
            IBAN <b style={{ fontFamily: "monospace" }}>{IBAN_ASSOCIAZIONE}</b> · c/c postale <b>{CC_POSTALE}</b><br />
            Causale: <span style={{ fontFamily: "monospace" }}>{causale}</span>
          </div>
          <button style={{ ...styles.btnSmall, marginTop: 8 }} onClick={onCarica}>📄 Carica ricevuta integrazione</button>
          {inAttesaSeconda && onAnnulla && (
            <button style={{ ...styles.btnSmall, marginTop: 8, marginLeft: 6, background: "#F1F5F9", color: "#475569", border: "1px solid #CBD5E1" }} onClick={onAnnulla}>
              ↩ Annulla richiesta
            </button>
          )}
        </>
      )}
      {iscrizione.integrazione_ricevuta_url && (
        <button style={{ ...styles.btnVedi, marginTop: 8, marginLeft: 6 }} onClick={() => onVediDocumento("ricevuta_integrazione", iscrizione.id)}>👁 Vedi ricevuta integrazione</button>
      )}
    </div>
  );
}

// ─── Modale upload certificato ──────────────────────────────────────────────
// `perSede` (28/09/2026): chi frequenta la SEDE (Via del Brolo) carica il
// certificato sulla propria scheda SEDE (azione upload_certificato_sede), non
// su un'iscrizione ai corsi in palestra. Per scelta di Solomon, per ora il
// certificato SEDE non passa dalla verifica della segreteria.
function ModaleCertificato({ iscrizioneIds, perSede = false, onClose, onDone, callFnWithAuth }) {
  const [scadenza, setScadenza] = useState("");
  const [documento, setDocumento] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errore, setErrore] = useState("");

  const invia = async () => {
    const erroreData = erroreScadenzaCertificato(scadenza);
    if (erroreData) { setErrore(erroreData); return; }
    if (!documento) { setErrore("Allega la foto o il PDF del certificato."); return; }
    setLoading(true);
    setErrore("");
    const r = await callFnWithAuth(
      perSede
        ? {
            action: "upload_certificato_sede",
            dichiarazione: { data_scadenza: scadenza },
            ...(await campiUpload(documento)),
          }
        : {
            action: "upload_documento",
            tipo: "certificato",
            iscrizione_ids: iscrizioneIds,
            dichiarazione: { data_scadenza: scadenza },
            ...(await campiUpload(documento)),
          }
    );
    setLoading(false);
    if (r.ok) onDone(r.message);
    else setErrore(r.error || "Errore durante l'invio.");
  };

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3>Carica certificato medico{perSede ? " — SEDE" : ""}</h3>
        <label style={styles.label}>Data di scadenza indicata sul certificato</label>
        <CampoDataNascita value={scadenza} onChange={setScadenza} cosa="di scadenza" annoMin={new Date().getFullYear()} annoMax={new Date().getFullYear() + 3} anniCrescenti />
        <p style={{ fontSize: 12, color: "#64748b", margin: "4px 0 10px" }}>⚠️ La data di <b>scadenza</b>, non quella della visita o di rilascio.</p>
        <label style={styles.label}>Foto o PDF del certificato</label>
        <CampoDocumento onChange={setDocumento} colore={G} etichettaPulsante="📷 Fotografa o scegli il certificato" />
        {errore && <p style={styles.errore}>{errore}</p>}
        <div style={styles.modalActions}>
          <button onClick={onClose} style={styles.btnSecondary}>Annulla</button>
          <button onClick={invia} disabled={loading} style={styles.btnPrimary}>
            {loading ? "Invio..." : "Invia"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Modale rinnovo ─────────────────────────────────────────────────────────
function ModaleRinnovo({ iscrizione, stagioneAttivaNome, onClose, onDone, callFnWithAuth }) {
  const [presaVisione, setPresaVisione] = useState(false);
  const [firma, setFirma] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errore, setErrore] = useState("");

  const invia = async () => {
    if (!presaVisione || !firma) {
      setErrore("Devi prendere visione dei regolamenti e firmare per rinnovare.");
      return;
    }
    setLoading(true);
    setErrore("");
    const r = await callFnWithAuth({
      action: "richiedi_rinnovo",
      iscrizione_id: iscrizione.id,
      presa_visione: true,
      firma_base64: firma,
    });
    setLoading(false);
    if (r.ok) onDone(r.message);
    else setErrore(r.error || "Errore durante l'invio.");
  };

  const corso = iscrizione.corsi;

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3>Rinnova per la stagione {stagioneAttivaNome}</h3>
        <p style={{ color: "#475569", fontSize: 14 }}>
          {corso?.disciplina} — {giorniOrariVisualizzati(corso, iscrizione.frequenza, iscrizione.giorno_scelto)} ({corso?.sedi?.nome})
        </p>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "12px 0" }}>
          <input type="checkbox" checked={presaVisione} onChange={(e) => setPresaVisione(e.target.checked)} />
          <span style={{ fontSize: 14 }}>
            Confermo di aver preso visione dello Statuto, del Regolamento e dell'Informativa Privacy
            dell'associazione, validi anche per la nuova stagione.
          </span>
        </label>
        <label style={styles.label}>Firma</label>
        <FirmaCanvas onChange={setFirma} />
        {errore && <p style={styles.errore}>{errore}</p>}
        <div style={styles.modalActions}>
          <button onClick={onClose} style={styles.btnSecondary}>Annulla</button>
          <button onClick={invia} disabled={loading} style={styles.btnPrimary}>
            {loading ? "Invio..." : "Conferma rinnovo"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Card di una singola iscrizione ─────────────────────────────────────────
function CardIscrizione({ iscrizione, onApriRicevuta, onApriCertificato, onVediDocumento, puoAggiungereSeconda, onAggiungiSeconda, causaleIntegrazione, onCaricaIntegrazione, onAnnullaSeconda }) {
  const corso = iscrizione.corsi;
  return (
    <div style={styles.card}>
      <div style={{ fontWeight: 600 }}>{corso?.disciplina}</div>
      <div style={{ color: "#64748b", fontSize: 13, marginBottom: 8 }}>
        {giorniOrariVisualizzati(corso, iscrizione.frequenza, iscrizione.giorno_scelto)} · {corso?.sedi?.nome}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <BadgePagamento stato={iscrizione.stato_pagamento} />
        <BadgeCertificato stato={iscrizione.stato_certificato} scadenza={iscrizione.data_scadenza_certificato} />
      </div>
      <div style={{ fontSize: 13, color: "#475569", marginBottom: 10 }}>
        {iscrizione.tipo_pagamento && (
          <div>
            Tipo pagamento: {iscrizione.tipo_pagamento}
            {iscrizione.stagioni?.data_fine && ` · termine corso il ${fmtData(fineCorso(iscrizione.stagioni.data_fine, iscrizione.stato_pagamento_rata2 === "confermato" ? "quad2" : iscrizione.tipo_pagamento))}`}
          </div>
        )}
        {iscrizione.data_scadenza_certificato && (() => {
          // Prima era sempre "Certificato in scadenza il ..." anche a scadenza
          // già passata — fuorviante, perché il badge sopra diceva "scaduto"
          // ma il testo sotto sembrava un avviso ancora da venire. Corretto
          // il 15/09/2026 su segnalazione di Solomon.
          const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
          const gia_scaduto = new Date(iscrizione.data_scadenza_certificato) < oggi;
          return (
            <div style={gia_scaduto ? { color: "#B91C1C", fontWeight: 600 } : undefined}>
              {gia_scaduto ? "Certificato scaduto il " : "Certificato in scadenza il "}
              {fmtData(iscrizione.data_scadenza_certificato)}
            </div>
          );
        })()}
      </div>
      <BoxIntegrazione iscrizione={iscrizione} causale={causaleIntegrazione} onCarica={onCaricaIntegrazione} onVediDocumento={onVediDocumento} onAnnulla={onAnnullaSeconda} />
      {(iscrizione.stato_pagamento === "rifiutato" || iscrizione.stato_certificato === "rifiutato") && iscrizione.note && (
        <div style={{ background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 8, padding: "8px 10px", fontSize: 12.5, color: "#991B1B", marginBottom: 10 }}>
          <b>Motivo del rifiuto:</b> {iscrizione.note}
        </div>
      )}
      {iscrizione.nota_socio && (
        <div style={{ background: "#F0F9FF", border: "1px solid #BAE6FD", borderRadius: 8, padding: "8px 10px", fontSize: 12.5, color: "#075985", marginBottom: 10 }}>
          <b>📣 Comunicazione dalla segreteria:</b> {iscrizione.nota_socio}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {["in_attesa", "rifiutato"].includes(iscrizione.stato_pagamento) && (
          <button style={styles.btnSmall} onClick={onApriRicevuta}>📄 Invia ricevuta</button>
        )}
        {["mancante", "scaduto", "rifiutato"].includes(certificatoStatoEffettivo(iscrizione.stato_certificato, iscrizione.data_scadenza_certificato)) ? (
          <button style={styles.btnSmall} onClick={onApriCertificato}>🩺 Invia certificato</button>
        ) : certificatoInScadenza(iscrizione.stato_certificato, iscrizione.data_scadenza_certificato) && (
          // 19/11/2026 (caso Delbarba Daniela): il certificato scadeva OGGI e
          // risultava ancora "valido", quindi il pulsante non compariva e non
          // c'era modo di caricare quello rinnovato. Ora si può caricare il
          // nuovo nei 30 giorni prima della scadenza.
          <button style={styles.btnSmall} onClick={onApriCertificato}>🩺 Carica il nuovo certificato</button>
        )}
        {/* 07/10/2026: il socio può rivedere i documenti che ha caricato */}
        {iscrizione.ricevuta_url && (
          <button style={styles.btnVedi} onClick={() => onVediDocumento("ricevuta", iscrizione.id)}>👁 Vedi ricevuta</button>
        )}
        {iscrizione.certificato_url && (
          <button style={styles.btnVedi} onClick={() => onVediDocumento("certificato", iscrizione.id)}>👁 Vedi certificato</button>
        )}
        {iscrizione.ricevuta_rata2_url && (
          <button style={styles.btnVedi} onClick={() => onVediDocumento("ricevuta_rata2", iscrizione.id)}>👁 Vedi ricevuta 2ª rata</button>
        )}
        {puoAggiungereSeconda && (
          <button style={{ ...styles.btnSmall, background: "#ECFDF5", color: "#065F46", border: "1px solid #A7F3D0" }} onClick={onAggiungiSeconda}>
            ➕ Aggiungi la 2ª lezione
          </button>
        )}
      </div>
      {/* 17/10/2026: invito al gruppo WhatsApp del corso, grande e in fondo alla scheda */}
      {iscrizione.whatsapp_link && (
        <a href={iscrizione.whatsapp_link} target="_blank" rel="noopener noreferrer"
          style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, padding: "12px 16px", borderRadius: 12,
            background: "#25D366", color: "white", textDecoration: "none", boxShadow: "0 2px 6px rgba(37,211,102,0.35)" }}>
          <svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true" style={{ flexShrink: 0 }}>
            <path fill="#fff" d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.9-1.6l-.4-.3-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C5 9.9 9.9 5.1 16 5.1s11 4.8 11 10.7-4.9 10.6-11 10.6zm6-7.9c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.3-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.3.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.7s1.2 3.2 1.4 3.4c.2.2 2.4 3.6 5.7 5 .8.3 1.4.5 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.6-.4z"/>
          </svg>
          <span style={{ lineHeight: 1.3 }}>
            <span style={{ display: "block", fontWeight: 700, fontSize: 15.5 }}>Entra nel gruppo WhatsApp del corso</span>
            <span style={{ display: "block", fontSize: 12.5, opacity: 0.95 }}>per rimanere sempre aggiornato su lezioni e avvisi</span>
          </span>
        </a>
      )}
    </div>
  );
}

// ─── Sezione attestati di pagamento e frequenza ─────────────────────────────
// Mostra gli attestati che la segreteria ha reso disponibili (dopo averli
// generati, stampati, firmati a mano e ricaricati firmati). Se non ce ne sono,
// la sezione non compare affatto.
// ─── Card SEDE (Via del Brolo) ──────────────────────────────────────────────
const GIORNI_SETTIMANA = ["Domenica", "Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato"];

function CardSede({ sede, onApriCertificato, onVediDocumento }) {
  const cert = sede.certificato || {};
  const stato = cert.presente ? "valido" : "mancante";
  const scaduto = certificatoStatoEffettivo(stato, cert.data_scadenza) === "scaduto";
  return (
    <div style={{ ...styles.card, marginBottom: 24 }}>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>I tuoi corsi in SEDE (Via del Brolo)</div>
      {(sede.turni || []).length > 0 ? (
        <ul style={{ margin: "0 0 12px", paddingLeft: 18, color: "#475569", fontSize: 14 }}>
          {sede.turni.map((t, idx) => (
            <li key={idx}>
              {GIORNI_SETTIMANA[t.giorno_settimana] || ""} ore {String(t.orario || "").slice(0, 5)}
              {t.istruttore ? ` · con ${t.istruttore}` : ""}
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ color: "#64748b", fontSize: 13, margin: "0 0 12px" }}>Nessun turno attivo al momento.</p>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <BadgeCertificato stato={stato} scadenza={cert.data_scadenza} />
        {cert.data_scadenza && (
          <span style={{ fontSize: 13, color: scaduto ? "#991B1B" : "#64748b" }}>
            {scaduto ? "scaduto il" : "valido fino al"} {fmtData(cert.data_scadenza)}
          </span>
        )}
      </div>
      <button onClick={onApriCertificato} style={{ ...styles.btnSmall, marginTop: 12 }}>
        📎 {cert.presente ? "Carica un nuovo certificato" : "Carica il certificato medico"}
      </button>
      {cert.presente && (
        <button onClick={() => onVediDocumento("certificato_sede")} style={{ ...styles.btnVedi, marginTop: 12, marginLeft: 8 }}>
          👁 Vedi certificato
        </button>
      )}
    </div>
  );
}

function SezioneAttestati({ callFnWithAuth }) {
  const [attestati, setAttestati] = useState(null); // null = non ancora caricati
  const [scaricandoId, setScaricandoId] = useState(null);

  useEffect(() => {
    (async () => {
      const r = await callFnWithAuth({ action: "lista_attestati" });
      if (r.ok) setAttestati(r.attestati || []);
      else setAttestati([]);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scarica = async (id) => {
    // Apriamo subito una scheda vuota, nello stesso istante del click: alcuni browser
    // bloccano silenziosamente window.open() se arriva DOPO un'attesa (await) sul server,
    // perché non lo riconoscono più come azione diretta dell'utente.
    const finestra = window.open("", "_blank");
    setScaricandoId(id);
    const r = await callFnWithAuth({ action: "url_attestato", attestato_id: id });
    setScaricandoId(null);
    if (r.ok) {
      if (finestra) finestra.location.href = r.url;
      else window.open(r.url, "_blank"); // fallback se comunque bloccata
    } else {
      if (finestra) finestra.close();
      alert(r.error || "Impossibile scaricare l'attestato in questo momento.");
    }
  };

  if (!attestati || attestati.length === 0) return null;

  return (
    <div style={{ ...styles.card, marginBottom: 24 }}>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 10 }}>🧾 I tuoi attestati</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {attestati.map((a) => (
          <div key={a.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
            gap: 10, flexWrap: "wrap", borderTop: "1px solid #e2e8f0", paddingTop: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{a.nome_attivita}</div>
              <div style={{ color: "#64748b", fontSize: 12.5 }}>
                €{a.importo} · {a.durata_testo}
                {a.data_inizio && a.data_fine ? ` · dal ${fmtData(a.data_inizio)} al ${fmtData(a.data_fine)}` : ""}
              </div>
            </div>
            <button onClick={() => scarica(a.id)} disabled={scaricandoId === a.id} style={styles.btnSmall}>
              {scaricandoId === a.id ? "Apertura..." : "📄 Scarica PDF"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Componente principale ─────────────────────────────────────────────────
export default function AreaTesserati() {
  const [cf, setCf] = useState("");
  const [email, setEmail] = useState("");
  const [loginErrore, setLoginErrore] = useState("");
  const [loadingLogin, setLoadingLogin] = useState(false);

  const [sessione, setSessione] = useState(null); // { cf, email }
  const [dati, setDati] = useState(null); // { socio, iscrizioni }
  const [loadingDati, setLoadingDati] = useState(false);
  const [erroreDati, setErroreDati] = useState("");
  const [messaggio, setMessaggio] = useState("");

  const [modaleRicevuta, setModaleRicevuta] = useState(null); // iscrizione o null
  const [modaleCertificato, setModaleCertificato] = useState(null);
  const [modaleCertificatoSede, setModaleCertificatoSede] = useState(false);
  const [modaleRinnovo, setModaleRinnovo] = useState(null);
  const [modaleRata2, setModaleRata2] = useState(null); // { iscrizioni, importo }
  const [modaleSeconda, setModaleSeconda] = useState(null); // { iscrizione, importo, causale }
  const [modaleIntegrazione, setModaleIntegrazione] = useState(null); // { iscrizioni, importo }
  const [scaricandoTessera, setScaricandoTessera] = useState(false);
  const [scaricandoTesseraAssoc, setScaricandoTesseraAssoc] = useState(false);

  const callFnWithAuth = (payload) => callFn({ ...payload, cf: sessione.cf, email: sessione.email });

  // 12/10/2026: la pagina si apre SUBITO al tocco e solo dopo riceve il
  // link (come per ricevute e certificati): dal telefono una finestra aperta
  // dopo l'attesa del server veniva bloccata e "non scaricava niente".
  const scaricaTesseraUfficiale = async () => {
    const finestra = window.open("", "_blank");
    setScaricandoTessera(true);
    const r = await callFnWithAuth({ action: "url_tessera_ufficiale" });
    setScaricandoTessera(false);
    if (r.ok) {
      if (finestra) finestra.location.href = r.url;
      else window.location.href = r.url;
    } else {
      if (finestra) finestra.close();
      alert(r.error || "Impossibile scaricare la tessera in questo momento.");
    }
  };

  // Tessera associativa: PDF e immagine preparati in anticipo, così al tocco
  // il telefono apre subito la finestra per salvarla (12/10/2026).
  const [fileTessera, setFileTessera] = useState({ pdf: null, png: null, errore: null });
  const socioTessera = dati?.socio || null;
  const tesseraValida = !!socioTessera && statoTessera(socioTessera) === "valida";
  useEffect(() => {
    if (!tesseraValida) return;
    let attivo = true;
    setFileTessera({ pdf: null, png: null, errore: null });
    (async () => {
      try {
        const pdf = await preparaTesseraPdf(socioTessera);
        if (attivo) setFileTessera((f) => ({ ...f, pdf }));
        const png = await preparaTesseraImmagine(socioTessera, pdf);
        if (attivo) setFileTessera((f) => ({ ...f, png }));
      } catch (e) {
        if (attivo) setFileTessera((f) => ({ ...f, errore: e.message }));
      }
    })();
    return () => { attivo = false; };
  }, [tesseraValida, socioTessera?.cf, socioTessera?.numero_tessera, socioTessera?.scadenza_tessera]);

  // Apre la ricevuta o il certificato caricati (07/10/2026). La scheda si apre
  // subito al clic, altrimenti il browser la blocca come popup. I vecchi file
  // senza estensione vengono scaricati e aperti con il tipo giusto, così si
  // vedono invece di finire tra i download come file sconosciuto.
  const vediDocumento = async (tipo, iscrizioneId) => {
    const finestra = window.open("", "_blank");
    const r = await callFnWithAuth({ action: "url_documento", tipo, iscrizione_id: iscrizioneId });
    if (!r.ok) {
      if (finestra) finestra.close();
      alert(r.error || "Impossibile aprire il documento in questo momento.");
      return;
    }
    let url = r.url;
    if (!r.ha_estensione) {
      try {
        const blob = await (await fetch(r.url)).blob();
        const testa = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
        const mime = tipoDaBytes(testa) || blob.type || "application/octet-stream";
        url = URL.createObjectURL(new Blob([blob], { type: mime }));
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch {
        // se non riesce, si prova comunque con il link diretto
      }
    }
    if (finestra) finestra.location.href = url;
    else window.open(url, "_blank");
  };

  // Ripristina la sessione salvata sul dispositivo
  useEffect(() => {
    const savedCf = localStorage.getItem(LS_CF);
    const savedEmail = localStorage.getItem(LS_EMAIL);
    if (savedCf && savedEmail) setSessione({ cf: savedCf, email: savedEmail });
  }, []);

  useEffect(() => {
    // Dopo il login (o il logout) si riparte dall'inizio: login e area sono la
    // stessa pagina del browser, che altrimenti resterebbe scorsa dov'era.
    window.scrollTo(0, 0);
    if (sessione) caricaDati();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessione]);

  const caricaDati = async () => {
    setLoadingDati(true);
    const r = await callFn({ action: "get_dati", cf: sessione.cf, email: sessione.email });
    // 17/10/2026: link dei gruppi WhatsApp dei corsi già pagati (non blocca mai il caricamento)
    if (r.ok && (r.iscrizioni || []).some((i) => i.stato_pagamento === "confermato")) {
      try {
        const w = await fetch(`${SUPABASE_URL}/functions/v1/invita-gruppo-whatsapp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` },
          body: JSON.stringify({ action: "links_socio", cf: sessione.cf, email: sessione.email }),
        }).then((x) => x.json());
        const links = (w && w.links) || {};
        r.iscrizioni = r.iscrizioni.map((i) => (links[i.id] ? { ...i, whatsapp_link: links[i.id] } : i));
      } catch { /* senza link il resto dell'area funziona lo stesso */ }
    }
    setLoadingDati(false);
    if (r.ok) {
      setDati(r);
      setErroreDati("");
    } else if (r.networkError) {
      // Problema temporaneo di connessione: NON disconnettere, mostra solo un avviso con "riprova"
      setErroreDati(r.error);
    } else if (r.error && r.error.includes("Sessione non valida")) {
      // Il server ha verificato CF+email e non corrispondono più davvero: qui sì, disconnetti
      setDati(null);
      setSessione(null);
      localStorage.removeItem(LS_CF);
      localStorage.removeItem(LS_EMAIL);
      setLoginErrore(r.error);
    } else {
      // Altro tipo di errore imprevisto: non disconnettere, mostra solo l'avviso
      setErroreDati(r.error || "Si è verificato un problema. Riprova.");
    }
  };

  const login = async () => {
    if (!cf.trim() || !email.trim()) {
      setLoginErrore("Inserisci codice fiscale ed email.");
      return;
    }
    setLoadingLogin(true);
    setLoginErrore("");
    const r = await callFn({ action: "login", cf, email });
    setLoadingLogin(false);
    if (r.ok) {
      localStorage.setItem(LS_CF, cf.trim().toUpperCase());
      localStorage.setItem(LS_EMAIL, email.trim().toLowerCase());
      setSessione({ cf: cf.trim().toUpperCase(), email: email.trim().toLowerCase() });
    } else {
      setLoginErrore(r.error);
    }
  };

  const logout = () => {
    localStorage.removeItem(LS_CF);
    localStorage.removeItem(LS_EMAIL);
    setSessione(null);
    setDati(null);
    setCf("");
    setEmail("");
  };

  // ── Schermata di login ──
  if (!sessione) {
    return (
      <>
        <IntestazioneScura sottotitolo="AREA TESSERATI" />
        <div style={styles.page}>
        <div style={styles.loginBox}>
          <h2 style={{ marginTop: 0 }}>Area Tesserati</h2>
          <p style={{ color: "#64748b", fontSize: 14 }}>A.S.D. Sempre In Forma</p>
          <form
            autoComplete="on"
            onSubmit={(e) => {
              e.preventDefault();
              login();
            }}
          >
            <label style={styles.label}>Codice Fiscale</label>
            <input
              style={styles.input}
              value={cf}
              onChange={(e) => setCf(e.target.value.toUpperCase())}
              placeholder=""
              maxLength={16}
              name="username"
              autoComplete="username"
            />
            <label style={styles.label}>Email</label>
            <input
              style={styles.input}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder=""
              type="email"
              name="email"
              autoComplete="email"
            />
            {loginErrore && <p style={styles.errore}>{loginErrore}</p>}
            <button type="submit" disabled={loadingLogin} style={{ ...styles.btnPrimary, width: "100%", marginTop: 12 }}>
              {loadingLogin ? "Verifica in corso..." : "Accedi"}
            </button>
          </form>
          <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 16 }}>
            Usa lo stesso codice fiscale e la stessa email indicati al momento dell'iscrizione.
            Problemi ad accedere? Scrivi alla segreteria su{" "}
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
    return <div style={styles.page}><p>Caricamento dati in corso...</p></div>;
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

  const { socio, iscrizioni } = dati;
  // Chi frequenta solo la SEDE vede una versione ridotta (niente iscrizioni,
  // pagamenti, rinnovi o QR delle palestre) — vedi edge function area-tesserati.
  const soloSede = !!socio.solo_sede;
  const sede = dati.sede;
  const iscrizioniAttive = iscrizioni.filter((i) => i.stagioni?.attiva);
  const stagioneAttivaNome = iscrizioniAttive[0]?.stagioni?.nome
    ?? iscrizioni.find((i) => i.stagioni?.attiva)?.stagioni?.nome;

  // Corsi dell'ultima stagione NON attiva, non ancora rinnovati nella stagione attiva
  const ultimaStagionePassata = iscrizioni
    .filter((i) => !i.stagioni?.attiva)
    .sort((a, b) => (b.stagioni?.data_inizio || "").localeCompare(a.stagioni?.data_inizio || ""))[0]?.stagioni;

  const corsiDaRinnovare = ultimaStagionePassata
    ? iscrizioni.filter(
        (i) =>
          i.stagione_id === ultimaStagionePassata.id &&
          !iscrizioniAttive.some((a) => a.corso_id === i.corso_id)
      )
    : [];

  const idsCertificatoAttivi = iscrizioniAttive.map((i) => i.id);

  // 2ª rata: iscrizioni con la 1ª rata quadrimestrale (pagata o in verifica)
  const finestraRata2 = dati.rinnovo_rata2;
  const iscrizioniQuad1 = iscrizioniAttive.filter(
    (i) => i.tipo_pagamento === "quad1" && ["confermato", "dichiarato"].includes(i.stato_pagamento)
  );
  // 2ª lezione dello stesso corso (08/10/2026)
  const puoAggiungereSeconda = (i) =>
    i.frequenza === "1x" && !!i.corsi?.ha_variante_frequenza && !!i.giorno_scelto &&
    ["confermato", "dichiarato"].includes(i.stato_pagamento) &&
    !["in_attesa", "dichiarato"].includes(i.integrazione_stato) &&
    !(i.integrazione_giorno_precedente && i.integrazione_stato === "rifiutato");
  const causaleIntegrazione = (i) =>
    `${(socio.nome || "").trim().toUpperCase()} ${(socio.cognome || "").trim().toUpperCase()} ${componiCodice(corsoPerMotore(i), "2x", pagamentoMotore(i.tipo_pagamento))} INTEGRAZIONE`;

  // Certificato mai consegnato: nessuna iscrizione con certificato (valido o scaduto) e nessuno in SEDE
  const senzaCertificato =
    !iscrizioniAttive.some((i) => ["valido", "scaduto"].includes(i.stato_certificato) || i.certificato_url) &&
    !(sede?.certificato?.presente);

  const mostraRata2 =
    !!finestraRata2 && iscrizioniQuad1.length > 0 &&
    (finestraRata2.aperta || (finestraRata2.chiusa && iscrizioniQuad1.some((i) => i.rinnovo_rata2_risposta === "si" || i.stato_pagamento_rata2)));

  return (
    <>
      <IntestazioneScura sottotitolo="AREA TESSERATI" />
      <div style={styles.page}>
      <div style={styles.container}>
        <div style={styles.header}>
          <div>
            <h2 style={{ margin: 0 }}>Ciao {socio.nome} 👋</h2>
            <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>
              {socio.numero_tessera ? `Tessera n. ${socio.numero_tessera}` : "Numero tessera non ancora assegnato"}
            </p>
          </div>
          <button onClick={logout} style={styles.btnSecondary}>Esci</button>
        </div>

        {messaggio && <div style={styles.msgOk}>{messaggio}</div>}

        {socio.is_admin_blocked && (
          <div style={styles.msgBad}>
            ⚠️ {socio.blocco_motivo || "Contatta la segreteria per poter proseguire con l'iscrizione."}
          </div>
        )}

        <div style={styles.quickRow}>
          {!soloSede && <a href="/iscriviti" style={styles.quickBtn}>📝 Nuova iscrizione</a>}
          {!soloSede && <a href="/prova" style={styles.quickBtn}>🎯 Prova un corso</a>}
          <a
            href={`https://wa.me/${WHATSAPP_NUM}?text=${encodeURIComponent(
              `Ciao, sono ${socio.nome} ${socio.cognome} (tessera ${socio.numero_tessera || "n/d"}), avrei bisogno di...`
            )}`}
            target="_blank"
            rel="noreferrer"
            style={styles.quickBtn}
          >
            💬 Contatta la segreteria
          </a>
        </div>

        {/* 13/10/2026: la tessera la vede anche chi frequenta la SEDE (serve per la visita medica convenzionata) */}
        {statoTessera(socio) === "valida" && (
          <div style={{ ...styles.card, marginBottom: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>La tua tessera associativa</div>
            <div style={{ fontSize: 13, color: "#64748b", marginBottom: 12 }}>
              {soloSede
                ? "È la tua tessera virtuale: mostrala dal telefono ai centri medici convenzionati per la visita. Se preferisci averla su carta, scarica la versione da stampare."
                : "È la tua tessera virtuale: mostrala dal telefono ai centri medici convenzionati e all'ingresso in palestra (il QR serve per il check-in). Se preferisci averla su carta, scarica la versione da stampare."}
            </div>
            <TesseraAssociativa socio={socio} />
            <button
              onClick={() => fileTessera.png && salvaFile(fileTessera.png)}
              disabled={!fileTessera.png}
              style={{ ...styles.btnPrimary, marginTop: 16, width: "100%", maxWidth: 380, display: "block", marginLeft: "auto", marginRight: "auto", opacity: fileTessera.png ? 1 : 0.6 }}
            >
              {fileTessera.png ? "📲 Salva la tessera sul telefono (immagine)" : "Preparo la tessera..."}
            </button>
            <button
              onClick={() => fileTessera.pdf && salvaFile(fileTessera.pdf)}
              disabled={!fileTessera.pdf}
              style={{ ...styles.btnSecondary, marginTop: 8, width: "100%", maxWidth: 380, display: "block", marginLeft: "auto", marginRight: "auto", opacity: fileTessera.pdf ? 1 : 0.6 }}
            >
              🖨️ Scarica la versione da stampare (PDF)
            </button>
            <div style={{ fontSize: 12, color: "#64748b", maxWidth: 380, margin: "8px auto 0", textAlign: "center" }}>
              Dal telefono si apre la finestra "Condividi": scegli <b>Salva immagine</b> (o <b>Salva su File</b>) per tenerla nel telefono.
              Se hai aperto questa pagina da WhatsApp, Instagram o Facebook e non funziona, aprila con Safari o Chrome.
            </div>
            {fileTessera.errore && (
              <div style={{ fontSize: 12, color: "#991B1B", textAlign: "center", marginTop: 6 }}>Non è stato possibile preparare il file: {fileTessera.errore}</div>
            )}
          </div>
        )}

        {soloSede && statoTessera(socio) !== "valida" && (
          <div style={{ ...styles.card, marginBottom: 12, fontSize: 13, color: "#64748b" }}>
            🪪 La tua tessera associativa comparirà qui appena la segreteria avrà registrato il tesseramento per la stagione in corso.
          </div>
        )}

        {!soloSede && statoTessera(socio) !== "valida" && (
        <div id="tessera-stampabile" style={{ ...styles.card, marginBottom: 12, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <img
            src={`https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(socio.cf)}`}
            alt="QR check-in"
            width={140}
            height={140}
            style={{ borderRadius: 8, border: "1px solid #e2e8f0" }}
          />
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Check-in in palestra</div>
            <div style={{ fontSize: 13, color: "#64748b", margin: "4px 0" }}>
              {socio.nome} {socio.cognome}
            </div>
            <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 6 }}>
              Mostra questo QR all'ingresso in palestra.
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>
              🪪 La tua tessera associativa comparirà qui appena la segreteria avrà registrato il tesseramento per la stagione in corso.
            </div>
          </div>
        </div>
        )}

        {sede && (
          <CardSede sede={sede} onApriCertificato={() => setModaleCertificatoSede(true)} onVediDocumento={vediDocumento} />
        )}

        {socio.tessera_ufficiale_disponibile && (
          <div style={{ ...styles.card, marginBottom: 24 }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>Tessera ufficiale dell'ente</div>
            {socio.numero_tessera && (
              <div style={{ fontSize: 13, color: "#64748b", marginBottom: 10 }}>
                Tessera n. {socio.numero_tessera}{socio.ente_tessera ? ` (${socio.ente_tessera})` : ""}
              </div>
            )}
            <button onClick={scaricaTesseraUfficiale} disabled={scaricandoTessera} style={styles.btnPrimary}>
              {scaricandoTessera ? "Preparo il file..." : "📄 Scarica la tessera dell'ente (PDF)"}
            </button>
          </div>
        )}

        <SezioneAttestati callFnWithAuth={callFnWithAuth} />

        {!soloSede && mostraRata2 && (
          <CardRinnovoRata2
            socio={socio}
            iscrizioni={iscrizioniQuad1}
            finestra={finestraRata2}
            onCarica={setModaleRata2}
            onVediDocumento={vediDocumento}
            callFnWithAuth={callFnWithAuth}
            onFatto={(msg) => { setMessaggio(msg); caricaDati(); }}
            senzaCertificato={senzaCertificato}
            onApriCertificato={() => setModaleCertificato(iscrizioniAttive.find((i) => i.stato_certificato === "mancante") || iscrizioniQuad1[0])}
          />
        )}

        {!soloSede && (<>
        <h3>La tua stagione in corso {stagioneAttivaNome ? `— ${stagioneAttivaNome}` : ""}</h3>
        {iscrizioniAttive.length === 0 && (
          <p style={{ color: "#64748b" }}>Non risultano ancora iscrizioni per la stagione in corso.</p>
        )}
        <div style={styles.grid}>
          {iscrizioniAttive.map((i) => (
            <CardIscrizione
              key={i.id}
              iscrizione={i}
              onApriRicevuta={() => setModaleRicevuta(i)}
              onApriCertificato={() => setModaleCertificato(i)}
              onVediDocumento={vediDocumento}
              puoAggiungereSeconda={puoAggiungereSeconda(i)}
              onAggiungiSeconda={() => setModaleSeconda({ iscrizione: i, importo: calcolaIntegrazioneSeconda(i, iscrizioniAttive), causale: causaleIntegrazione(i) })}
              causaleIntegrazione={causaleIntegrazione(i)}
              onCaricaIntegrazione={() => setModaleIntegrazione({ iscrizioni: [i], importo: i.integrazione_importo })}
              onAnnullaSeconda={async () => {
                if (!window.confirm("Vuoi annullare la richiesta della seconda lezione? Continuerai a frequentare una volta a settimana.")) return;
                const r = await callFnWithAuth({ action: "annulla_seconda_frequenza", iscrizione_id: i.id });
                if (r.ok) { setMessaggio(r.message); caricaDati(); }
                else alert(r.error || "Non è stato possibile annullare la richiesta.");
              }}
            />
          ))}
        </div>

        {corsiDaRinnovare.length > 0 && (
          <>
            <h3>Corsi frequentati nella stagione {ultimaStagionePassata?.nome}</h3>
            <p style={{ color: "#64748b", fontSize: 14 }}>
              Non risultano ancora rinnovati per la stagione in corso.
            </p>
            <div style={styles.grid}>
              {corsiDaRinnovare.map((i) => (
                <div key={i.id} style={styles.card}>
                  <div style={{ fontWeight: 600 }}>{i.corsi?.disciplina}</div>
                  <div style={{ color: "#64748b", fontSize: 13, marginBottom: 10 }}>
                    {giorniOrariVisualizzati(i.corsi, i.frequenza, i.giorno_scelto)} · {i.corsi?.sedi?.nome}
                  </div>
                  <button style={styles.btnPrimary} onClick={() => setModaleRinnovo(i)}>
                    🔄 Rinnova per {stagioneAttivaNome}
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        </>)}
      </div>

      {modaleRicevuta && (
        <ModaleRicevuta
          iscrizionePrincipale={modaleRicevuta}
          altreIscrizioni={iscrizioniAttive.filter(
            (i) => i.id !== modaleRicevuta.id && ["in_attesa", "rifiutato"].includes(i.stato_pagamento)
          )}
          onClose={() => setModaleRicevuta(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => {
            setModaleRicevuta(null);
            setMessaggio(msg);
            caricaDati();
          }}
        />
      )}
      {modaleCertificato && (
        <ModaleCertificato
          iscrizioneIds={idsCertificatoAttivi.length ? idsCertificatoAttivi : [modaleCertificato.id]}
          onClose={() => setModaleCertificato(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => {
            setModaleCertificato(null);
            setMessaggio(msg);
            caricaDati();
          }}
        />
      )}
      {modaleCertificatoSede && (
        <ModaleCertificato
          perSede
          onClose={() => setModaleCertificatoSede(false)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => {
            setModaleCertificatoSede(false);
            setMessaggio(msg);
            caricaDati();
          }}
        />
      )}
      {modaleSeconda && (
        <ModaleSecondaFrequenza
          {...modaleSeconda}
          onClose={() => setModaleSeconda(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => { setModaleSeconda(null); setMessaggio(msg); caricaDati(); }}
        />
      )}
      {modaleIntegrazione && (
        <ModaleRicevutaRata2
          dati={modaleIntegrazione}
          tipo="ricevuta_integrazione"
          titolo="Ricevuta dell'integrazione"
          onClose={() => setModaleIntegrazione(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => { setModaleIntegrazione(null); setMessaggio(msg); caricaDati(); }}
        />
      )}
      {modaleRata2 && (
        <ModaleRicevutaRata2
          dati={modaleRata2}
          onClose={() => setModaleRata2(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => {
            setModaleRata2(null);
            setMessaggio(msg);
            caricaDati();
          }}
        />
      )}
      {modaleRinnovo && (
        <ModaleRinnovo
          iscrizione={modaleRinnovo}
          stagioneAttivaNome={stagioneAttivaNome}
          onClose={() => setModaleRinnovo(null)}
          callFnWithAuth={callFnWithAuth}
          onDone={(msg) => {
            setModaleRinnovo(null);
            setMessaggio(msg);
            caricaDati();
          }}
        />
      )}
    </div>
    <SiteFooter />
    <ChatWidget />
    </>
  );
}

// ─── Stili ──────────────────────────────────────────────────────────────────
const styles = {
  page: { minHeight: "100%", background: "#f8fafc", padding: 20, fontFamily: "system-ui, sans-serif" },
  container: { maxWidth: 900, margin: "0 auto" },
  loginBox: { maxWidth: 380, margin: "60px auto", background: "#fff", padding: 28, borderRadius: 14, boxShadow: "0 1px 3px rgba(0,0,0,0.08)" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  label: { display: "block", fontSize: 13, fontWeight: 600, color: "#334155", marginTop: 10, marginBottom: 4 },
  input: { width: "100%", padding: "9px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 14, boxSizing: "border-box" },
  errore: { color: "#dc2626", fontSize: 13, marginTop: 8 },
  btnPrimary: { background: "#F5A623", color: "#fff", border: "none", padding: "10px 16px", borderRadius: 8, fontWeight: 600, cursor: "pointer" },
  btnSecondary: { background: "#e2e8f0", color: "#334155", border: "none", padding: "10px 16px", borderRadius: 8, fontWeight: 600, cursor: "pointer" },
  btnSmall: { background: "#FEF3E2", color: "#92400E", border: "1px solid #FBD38D", padding: "6px 10px", borderRadius: 8, fontSize: 13, cursor: "pointer" },
  btnVedi: { background: "#fff", color: "#334155", border: "1px solid #CBD5E1", padding: "6px 10px", borderRadius: 8, fontSize: 13, cursor: "pointer" },
  linkBtn: { background: "none", border: "none", color: "#F5A623", fontSize: 12, cursor: "pointer", marginTop: 4 },
  quickRow: { display: "flex", gap: 10, flexWrap: "wrap", margin: "16px 0 24px" },
  quickBtn: { background: "#fff", border: "1px solid #e2e8f0", padding: "10px 14px", borderRadius: 10, textDecoration: "none", color: "#334155", fontSize: 14, fontWeight: 500 },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14, marginBottom: 24 },
  card: { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 16 },
  msgOk: { background: "#dcfce7", color: "#166534", padding: 12, borderRadius: 8, marginBottom: 16, fontSize: 14 },
  msgBad: { background: "#fee2e2", color: "#991b1b", padding: 12, borderRadius: 8, marginBottom: 16, fontSize: 14 },
  overlay: { position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 50 },
  modal: { background: "#fff", borderRadius: 14, padding: 24, width: "100%", maxWidth: 420, maxHeight: "90vh", overflowY: "auto" },
  modalActions: { display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 },
};
