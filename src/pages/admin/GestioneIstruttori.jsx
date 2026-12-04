import { useState, useEffect, useMemo } from "react";
import { createClient } from "@supabase/supabase-js";
import { dataInizioCorso, dataFineCorso, dateAttese } from "./lezioniPreviste.js";
import SettimanaIstruttori from "./SettimanaIstruttori.jsx";
import TesseramentoIstruttori from "./TesseramentoIstruttori.jsx";
import RecuperiLezioni from "./RecuperiLezioni.jsx";
import CertificatoIstruttore from "./CertificatoIstruttore.jsx";
import { calcolaSedePeriodo, testoCalcoloOre } from "./calcoloSede.js";

/* =====================================================================
   GESTIONE ISTRUTTORI — A.S.D. Sempre In Forma
   v2 — 22/06/2026: integrazione Supabase
   - Carica istruttori e corsi assegnati dal DB
   - Modifiche a compenso, corsi, aggiunte/rimozioni → scrivono su DB
   - Calendario lezioni: generato localmente, stati salvati su DB (lezioni)
   - Festività hardcodate (cambiano raramente), aggiornabili dall'admin
   ===================================================================== */

const SUPABASE_URL = "https://ebsuqdxflygxhuptnnun.supabase.co";
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVic3VxZHhmbHlneGh1cHRubnVuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIwNTU1OTcsImV4cCI6MjA5NzYzMTU5N30.KXgue3EKXZdZZ5vvkmHcEzO5OvFEAQWyuvMtLm2RtV0";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const C = {
  bg:"#F8F7F4",card:"#FFFFFF",border:"#E8E4DC",
  green:"#2D6A4F",greenL:"#D8F3DC",greenD:"#1B4332",
  amber:"#B45309",amberL:"#FEF3C7",
  red:"#991B1B",redL:"#FEE2E2",
  blue:"#1E3A5F",blueL:"#DBEAFE",
  purple:"#5B21B6",purpleL:"#EDE9FE",
  gray:"#6B7280",grayL:"#F3F4F6",
  text:"#1A1A1A",textSub:"#6B7280",
};

// Le festività/sospensioni Palestra ora vivono nella tabella "festivita"
// (sistema='palestra'), condivisa con la pagina Compensi — caricate al
// montaggio del componente, vedi useEffect più sotto. Non più hardcoded
// qui: due copie hardcoded (questa + quella in Compensi.jsx) si erano
// già disallineate una volta, non deve succedere di nuovo.

const MESI_STAGIONE = [
  {anno:2026,mese:9, label:"Set. 2026", labelFull:"Settembre 2026",  tipo:"extra",    opzionale:true,  minAdesioni:12},
  {anno:2026,mese:10,label:"Ott. 2026", labelFull:"Ottobre 2026",    tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2026,mese:11,label:"Nov. 2026", labelFull:"Novembre 2026",   tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2026,mese:12,label:"Dic. 2026", labelFull:"Dicembre 2026",   tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:1, label:"Gen. 2027", labelFull:"Gennaio 2027",    tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:2, label:"Feb. 2027", labelFull:"Febbraio 2027",   tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:3, label:"Mar. 2027", labelFull:"Marzo 2027",      tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:4, label:"Apr. 2027", labelFull:"Aprile 2027",     tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:5, label:"Mag. 2027", labelFull:"Maggio 2027",     tipo:"standard", opzionale:false, minAdesioni:0},
  {anno:2027,mese:6, label:"Giu. 2027", labelFull:"Giugno 2027",     tipo:"recupero", opzionale:true,  minAdesioni:12},
];

const COLORI_DISPONIBILI = ["#2D6A4F","#1E3A5F","#7C3AED","#B45309","#0F766E","#BE185D","#C2410C"];

function dateInRange(dataStr, dal, al){ return dataStr >= dal && dataStr <= al; }
function isDateSospesa(dataStr, sospensioni){ return sospensioni.some(s => dateInRange(dataStr, s.dal, s.al)); }
function fmtData(d){ return new Date(d).toLocaleDateString("it-IT",{weekday:"short",day:"2-digit",month:"short"}); }
function fmtEuro(n){ return "€"+Number(n).toFixed(2).replace(".",","); }

function StatoBadge({stato,small}){
  const conf={
    fatta:    {bg:C.greenL, color:C.greenD,label:"✓ Fatta"},
    sospesa:  {bg:"#E0E7FF",color:"#3730A3",label:"— Sospesa"},
    assente:  {bg:C.amberL, color:C.amber, label:"⚠ Assente"},
    sostituto:{bg:C.blueL,  color:C.blue,  label:"↔ Sostituto"},
    recupero: {bg:C.purpleL,color:C.purple,label:"↩ Recupero"},
  }[stato]||{bg:C.grayL,color:C.gray,label:stato};
  return <span style={{display:"inline-flex",alignItems:"center",padding:small?"2px 6px":"3px 9px",
    borderRadius:20,fontSize:small?9:11,fontWeight:600,background:conf.bg,color:conf.color,whiteSpace:"nowrap"}}>{conf.label}</span>;
}

// ── Componente principale ───────────────────────────────────────────────────────
export default function GestioneIstruttori({ onVaiAContratto }){
  const [tab,setTab]=useState("istruttori");
  const [istruttori,setIstruttori]=useState([]);
  const [mostraTesseramento,setMostraTesseramento]=useState(false);
  const [corsiDisponibili,setCorsiDisponibili]=useState([]);
  const [sospensioni,setSospensioni]=useState([]);
  const [meseSelIdx,setMeseSelIdx]=useState(2);
  const [lezioni,setLezioni]=useState([]);
  const [mesiGenerati,setMesiGenerati]=useState(new Set());
  const [mesiAttivi,setMesiAttivi]=useState({"2026-9":false,"2027-6":false});
  const [filterInstr,setFilterInstr]=useState("tutti");
  const [soloEccezioni,setSoloEccezioni]=useState(false); // Calendario: solo sostituzioni/annullamenti (13/10/2026)
  const [newPeriodo,setNewPeriodo]=useState({dal:"",al:"",desc:""});
  const [focusedInstr,setFocusedInstr]=useState(null);
  const [showAddInstr,setShowAddInstr]=useState(false);
  const [newInstr,setNewInstr]=useState({nome:"",cognome:"",email:"",telefono:"",compenso:"",tariffaOraria:"",tipo:"istruttore",colore:COLORI_DISPONIBILI[0]});
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState({});
  const [corsiInfoMap,setCorsiInfoMap]=useState({});
  const [sincronizzando,setSincronizzando]=useState(false);

  // ── Caricamento da Supabase ──────────────────────────────────────
  useEffect(()=>{ caricaDati(); caricaFestivita(); },[]);

  async function caricaFestivita(){
    const {data,error}=await supabase.from("festivita").select("*").eq("sistema","palestra").order("dal");
    if(!error) setSospensioni((data||[]).map(r=>({id:r.id, dal:r.dal, al:r.al, desc:r.descrizione})));
  }

  async function aggiungiSospensione(){
    if(!newPeriodo.dal||!newPeriodo.desc) return;
    const riga={sistema:"palestra", dal:newPeriodo.dal, al:newPeriodo.al||newPeriodo.dal, descrizione:newPeriodo.desc};
    const {data,error}=await supabase.from("festivita").insert(riga).select().single();
    if(error){ alert("Errore nel salvataggio: "+error.message); return; }
    setSospensioni(prev=>[...prev,{id:data.id, dal:data.dal, al:data.al, desc:data.descrizione}]);
    setNewPeriodo({dal:"",al:"",desc:""});
  }

  async function eliminaSospensione(id){
    const {error}=await supabase.from("festivita").delete().eq("id",id);
    if(error){ alert("Errore nell'eliminazione: "+error.message); return; }
    setSospensioni(prev=>prev.filter(s=>s.id!==id));
  }

  // Ore/forfait collaboratori del mese selezionato (ricaricati ad ogni cambio mese).
  // Ogni collaboratore ha una modalità fissa (oraria/forfait, su istruttori),
  // ma l'IMPORTO del forfait può cambiare di mese in mese — per questo vive
  // qui insieme alle ore, nella stessa riga mensile.
  const [oreCollab,setOreCollab]=useState({}); // {istruttoreId: {ore, forfait, note}}
  const [salvandoOre,setSalvandoOre]=useState({});
  useEffect(()=>{
    const m=MESI_STAGIONE[meseSelIdx];
    if(!m) return;
    supabase.from("ore_collaboratori").select("*").eq("anno",m.anno).eq("mese",m.mese)
      .then(({data})=>{
        const obj={};
        (data||[]).forEach(r=>{ obj[r.istruttore_id]={ore:r.ore, forfait:r.forfait, note:r.note||""}; });
        setOreCollab(obj);
      });
  },[meseSelIdx]);

  // Ore/compenso SEDE per istruttore nel mese selezionato (02/10/2026): prima le schede
  // e il totale contavano solo la Palestra, quindi chi lavorava solo in SEDE risultava a 0.
  // Stesso calcolo di Compensi (calcoloSede.js).
  const [sedeDati,setSedeDati]=useState({turni:[],eccezioni:[],festivita:[],inizio:null,fine:null});
  const [testoCopiato,setTestoCopiato]=useState(null);
  useEffect(()=>{
    const m=MESI_STAGIONE[meseSelIdx];
    if(!m) return;
    const mm=String(m.mese).padStart(2,"0");
    const inizio=`${m.anno}-${mm}-01`;
    const fine=`${m.anno}-${mm}-${String(new Date(m.anno,m.mese,0).getDate()).padStart(2,"0")}`;
    let annullato=false;
    Promise.all([
      supabase.from("sede_turni").select("id, istruttore_id, giorno_settimana, orario, ore, numero_persone_default, data_inizio, attivo").eq("attivo",true).not("data_inizio","is",null),
      supabase.from("sede_lezioni").select("id, data, orario, ore, numero_persone, stato, istruttore_id, istruttore_sostituto_id").gte("data",inizio).lte("data",fine),
      supabase.from("festivita").select("dal, al").eq("sistema","sede"),
    ]).then(([t,e,f])=>{
      if(annullato) return;
      setSedeDati({turni:t.data||[],eccezioni:e.data||[],festivita:f.data||[],inizio,fine});
    });
    return ()=>{ annullato=true; };
  },[meseSelIdx]);
  const sedePerIstr=useMemo(()=>{
    const out={};
    if(!sedeDati.inizio) return out;
    for(const t of istruttori){
      out[t.id]=calcolaSedePeriodo({turni:sedeDati.turni,eccezioni:sedeDati.eccezioni,dataInizio:sedeDati.inizio,dataFine:sedeDati.fine,festivita:sedeDati.festivita,istruttore:t,istruttoreId:t.id});
    }
    return out;
  },[istruttori,sedeDati]);

  // Pagamenti: insegnanti spuntati per sommare solo il loro compenso (richiesta di Solomon, 04/12/2026)
  const [selPag,setSelPag]=useState(()=>new Set());
  const toggleSelPag=(id)=>setSelPag(prev=>{ const n=new Set(prev); n.has(id)?n.delete(id):n.add(id); return n; });

  async function salvaOreCollaboratore(istruttoreId, ore){
    const m=MESI_STAGIONE[meseSelIdx];
    setSalvandoOre(p=>({...p,[istruttoreId]:true}));
    await supabase.from("ore_collaboratori").upsert(
      {istruttore_id:istruttoreId, anno:m.anno, mese:m.mese, ore, forfait:oreCollab[istruttoreId]?.forfait??null},
      {onConflict:"istruttore_id,anno,mese"}
    );
    setOreCollab(prev=>({...prev,[istruttoreId]:{...prev[istruttoreId],ore}}));
    setSalvandoOre(p=>({...p,[istruttoreId]:false}));
  }

  async function salvaForfaitCollaboratore(istruttoreId, forfait){
    const m=MESI_STAGIONE[meseSelIdx];
    setSalvandoOre(p=>({...p,[istruttoreId]:true}));
    await supabase.from("ore_collaboratori").upsert(
      {istruttore_id:istruttoreId, anno:m.anno, mese:m.mese, ore:oreCollab[istruttoreId]?.ore??0, forfait},
      {onConflict:"istruttore_id,anno,mese"}
    );
    setOreCollab(prev=>({...prev,[istruttoreId]:{...prev[istruttoreId],forfait}}));
    setSalvandoOre(p=>({...p,[istruttoreId]:false}));
  }

  async function aggiornaModalitaPagamento(id, modalita){
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,modalitaPagamento:modalita}:t));
    const {error}=await supabase.from("istruttori").update({modalita_pagamento:modalita}).eq("id",id);
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  async function caricaDati(){
    try{
      // Stagione attiva
      const {data:stag}=await supabase.from("stagioni").select("id,data_inizio").eq("attiva",true).single();

      // Corsi disponibili per assegnazione
      const {data:corsiDB}=await supabase
        .from("corsi")
        .select("id,codice_corso,disciplina,giorni_orari,mese_inizio,data_inizio_effettiva,data_fine_effettiva,sedi(nome)")
        .eq("stagione_id",stag.id)
        .order("codice_corso");
      setCorsiDisponibili(corsiDB||[]);

      // Istruttori con corsi assegnati
      const {data:istrDB}=await supabase
        .from("istruttori")
        .select(`
          id,nome,cognome,telefono,email,compenso_lezione_default,attivo,tipo,tariffa_oraria,modalita_pagamento,fa_segreteria,
          sede_attivo,accesso_sede,puo_stampare_elenco,tariffa_sede_1,tariffa_sede_2_3,tariffa_sede_4_5,
          indirizzo_residenza,cap,comune_residenza,provincia_residenza,cf,
          istruttori_corsi(
            id, giorno_settimana,
            corsi(id,disciplina,giorni_orari,sedi(nome))
          )
        `)
        .eq("attivo",true)
        .order("cognome");

      const formatted=(istrDB||[]).map((t,idx)=>{
        const corsiAssegnati=t.istruttori_corsi.map(ic=>ic.corsi);
        const corsiNomi=corsiAssegnati.map(c=>`${c.disciplina} ${c.sedi?.nome||""}`);
        // Stima giorni lezione dai corsi assegnati (lunedì=1...domenica=0)
        const giorniSet=new Set();
        corsiAssegnati.forEach(c=>{
          const go=c.giorni_orari||"";
          if(/Lun/i.test(go)) giorniSet.add(1);
          if(/Mar/i.test(go)) giorniSet.add(2);
          if(/Mer/i.test(go)) giorniSet.add(3);
          if(/Gio/i.test(go)) giorniSet.add(4);
          if(/Ven/i.test(go)) giorniSet.add(5);
          if(/Sab/i.test(go)) giorniSet.add(6);
        });
        return {
          id:t.id,
          nome:t.nome, cognome:t.cognome, telefono:t.telefono, email:t.email,
          tipo:t.tipo||"istruttore", tariffaOraria:t.tariffa_oraria||0, modalitaPagamento:t.modalita_pagamento||"oraria", faSegreteria:!!t.fa_segreteria,
          compenso:t.compenso_lezione_default||0,
          sedeAttivo:t.sede_attivo||false, accessoSede:t.accesso_sede||false, puoStampareElenco:!!t.puo_stampare_elenco,
          tariffaSede1:t.tariffa_sede_1, tariffaSede23:t.tariffa_sede_2_3, tariffaSede45:t.tariffa_sede_4_5,
          cf:t.cf, indirizzo_residenza:t.indirizzo_residenza, cap:t.cap, comune_residenza:t.comune_residenza, provincia_residenza:t.provincia_residenza,
          colore:COLORI_DISPONIBILI[idx%COLORI_DISPONIBILI.length],
          corsi_nomi:corsiNomi,
          corsi_ids:corsiAssegnati.map(c=>c.id),
          istruttori_corsi_ids:t.istruttori_corsi.map(ic=>ic.id),
          corsi_giorno:t.istruttori_corsi.map(ic=>ic.giorno_settimana), // null = tutti i giorni del corso
          giorniLezione:[...giorniSet].sort(),
        };
      });
      setIstruttori(formatted);

      // Mappa corso_id -> {nome, giorni_orari, istruttori: [{istruttoreId, giornoSettimana}]}.
      // Un corso può avere PIÙ istruttori (es. CrossTraining: Sabina+Michela
      // insegnano insieme ogni volta, entrambe pagate intere — giornoSettimana
      // null per entrambe; oppure Ginnastica Dolce Urago Mella: Michela solo
      // il lunedì, Nadia solo il giovedì — giornoSettimana valorizzato per
      // ciascuna). Prima teneva un solo istruttore per corso e il secondo
      // sovrascriveva silenziosamente il primo — bug corretto il 19/09/2026.
      // I collaboratori sono esclusi: controllano un corso ma non lo insegnano, non generano lezioni/compensi a lezione
      const corsiInfoObj={};
      formatted.filter(t=>t.tipo==="istruttore").forEach(t=>{
        t.corsi_ids.forEach((cid,i)=>{
          const corsoDB=(corsiDB||[]).find(c=>c.id===cid);
          if(!corsiInfoObj[cid]) corsiInfoObj[cid]={ nome:t.corsi_nomi[i], giorniOrari:corsoDB?.giorni_orari, inizio:dataInizioCorso(corsoDB,stag?.data_inizio), fine:dataFineCorso(corsoDB), istruttori:[] };
          corsiInfoObj[cid].istruttori.push({ istruttoreId:t.id, giornoSettimana:t.corsi_giorno[i] });
        });
      });
      setCorsiInfoMap(corsiInfoObj);

      // Sincronizza (legge/crea se mancanti) le lezioni reali del mese iniziale (Nov 2025)
      if(formatted.length>0 && Object.keys(corsiInfoObj).length>0){
        const lez=await sincronizzaMese(2026,11,corsiInfoObj);
        setLezioni(lez);
        setMesiGenerati(new Set(["2026-11"]));
      }
    }catch(err){
      console.error("Errore caricamento istruttori:",err);
    }finally{
      setLoading(false);
    }
  }

  // ── Sincronizza le lezioni di un mese con la tabella reale "lezioni" ──
  // Per ogni corso assegnato calcola le date attese in base al giorno della
  // settimana (dal campo giorni_orari), le confronta con quelle già presenti
  // nel database e crea SOLO quelle mancanti (stato "fatta", o "sospesa" se
  // cadono in un periodo di sospensione). Non tocca mai righe già esistenti,
  // quindi non sovrascrive un check-in già fatto da un istruttore.
  async function sincronizzaMese(anno, mese, corsiInfo){
    const corsoIds=Object.keys(corsiInfo);
    if(corsoIds.length===0) return [];

    const ultimoGiornoNum=new Date(anno,mese,0).getDate();
    const primoGiorno=`${anno}-${String(mese).padStart(2,'0')}-01`;
    const ultimoGiorno=`${anno}-${String(mese).padStart(2,'0')}-${String(ultimoGiornoNum).padStart(2,'0')}`;

    // Per ogni corso, per ogni giorno in cui si tiene, una riga PER CIASCUN
    // istruttore assegnato — filtrata al suo giorno specifico se ne ha uno
    // (es. Ginnastica Dolce Urago Mella), altrimenti per tutti i giorni del corso
    // (es. CrossTraining: entrambe insegnano sempre, entrambe pagate intere).
    // Le date prima dell'inizio del corso (mese_inizio / data_inizio_effettiva) non
    // esistono: un corso che parte a ottobre non ha lezioni a settembre.
    const dateAtt=dateAttese({corsiInfo,dal:primoGiorno,al:ultimoGiorno,sospensioni});

    const {data:esistenti}=await supabase.from("lezioni").select("*")
      .in("corso_id",corsoIds).gte("data",primoGiorno).lte("data",ultimoGiorno);
    const setEsistenti=new Set((esistenti||[]).map(l=>`${l.corso_id}_${l.data}_${l.istruttore_id}`));

    const oggiStr=new Date().toISOString().slice(0,10);

    const daInserire=dateAtt
      .filter(d=>!setEsistenti.has(`${d.corsoId}_${d.data}_${d.istruttoreId}`))
      // Le sospensioni (festività) si segnano sempre, in qualunque data.
      // Le lezioni "fatta" invece si pre-creano SOLO per le date già passate
      // (assunzione ragionevole per i compensi); oggi e le date future restano
      // senza riga finché non è l'istruttore stesso a confermare il check-in,
      // altrimenti risulterebbero "già segnate" ancora prima che la lezione si tenga.
      .filter(d=>d.sospesaDesc || d.data<oggiStr)
      .map(d=>({
        corso_id:d.corsoId,
        istruttore_id:d.istruttoreId,
        data:d.data,
        stato:d.sospesaDesc?"sospesa":"fatta",
        motivo_sospensione:d.sospesaDesc,
      }));

    let nuoveRighe=[];
    if(daInserire.length>0){
      const {data:inserite,error}=await supabase.from("lezioni").insert(daInserire).select();
      if(error) console.error("Errore creazione lezioni:",error);
      else nuoveRighe=inserite||[];
    }

    const reali=[...(esistenti||[]),...nuoveRighe].map(l=>({
      id:l.id,
      istruttoreId:l.istruttore_id,
      sostitutoId:l.istruttore_sostituto_id,
      corso:corsiInfo[l.corso_id]?.nome||"Corso",
      corsoId:l.corso_id,
      data:l.data,
      stato:l.stato,
      isRecupero:l.stato==="recupero",
      motivoSospensione:l.motivo_sospensione,
      esternoNome:l.sostituto_esterno_nome||null,
      esternoTelefono:l.sostituto_esterno_telefono||null,
      esternoImporto:l.sostituto_esterno_importo,
      nota:l.nota||null,
      inseritoDa:l.inserito_da||null,
    }));

    // Lezioni PREVISTE (oggi e date future senza riga): si mostrano subito, così i compensi
    // del mese si possono calcolare in anticipo. NON si scrivono nel database — altrimenti
    // il check-in degli istruttori le troverebbe "già segnate" prima che la lezione si tenga.
    // Contano come "fatta" finché non le si modifica qui o l'istruttore non fa il check-in.
    const previste=dateAtt
      .filter(d=>!d.sospesaDesc && d.data>=oggiStr && !setEsistenti.has(`${d.corsoId}_${d.data}_${d.istruttoreId}`))
      .map(d=>({
        id:`prev|${d.corsoId}|${d.data}|${d.istruttoreId}`,
        istruttoreId:d.istruttoreId,
        sostitutoId:null,
        corso:corsiInfo[d.corsoId]?.nome||"Corso",
        corsoId:d.corsoId,
        data:d.data,
        stato:"fatta",
        isRecupero:false,
        motivoSospensione:null,
        prevista:true,
      }));

    return [...reali,...previste];
  }

  // ── Aggiorna compenso su Supabase ───────────────────────────────
  async function aggiornaCompenso(id, nuovoCompenso){
    setSaving(p=>({...p,["comp_"+id]:true}));
    await supabase.from("istruttori").update({compenso_lezione_default:nuovoCompenso}).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,compenso:nuovoCompenso}:t));
    setSaving(p=>({...p,["comp_"+id]:false}));
  }

  // ── Aggiorna tariffa oraria collaboratore su Supabase ───────────
  async function aggiornaTariffaOraria(id, nuovaTariffa){
    setSaving(p=>({...p,["tar_"+id]:true}));
    await supabase.from("istruttori").update({tariffa_oraria:nuovaTariffa}).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,tariffaOraria:nuovaTariffa}:t));
    setSaving(p=>({...p,["tar_"+id]:false}));
  }

  // ── Aggiorna flag SEDE (insegna alla SEDE / accesso Area SEDE) ──
  async function aggiornaFlagSede(id, campo, valore){
    const chiaveStato = campo==="sede_attivo" ? "sedeAttivo" : campo==="puo_stampare_elenco" ? "puoStampareElenco" : "accessoSede";
    setSaving(p=>({...p,[campo+"_"+id]:true}));
    const {error}=await supabase.from("istruttori").update({[campo]:valore}).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,[chiaveStato]:valore}:t));
    setSaving(p=>({...p,[campo+"_"+id]:false}));
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  // ── Aggiorna tariffa SEDE per scaglione (1 / 2-3 / 4-5 persone) ──
  async function aggiornaTariffaSede(id, campo, valore){
    const mappaChiavi={tariffa_sede_1:"tariffaSede1",tariffa_sede_2_3:"tariffaSede23",tariffa_sede_4_5:"tariffaSede45"};
    setSaving(p=>({...p,[campo+"_"+id]:true}));
    const {error}=await supabase.from("istruttori").update({[campo]:valore}).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,[mappaChiavi[campo]]:valore}:t));
    setSaving(p=>({...p,[campo+"_"+id]:false}));
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  // ── Aggiungi istruttore ─────────────────────────────────────────
  async function aggiungiIstruttore(){
    if(!newInstr.nome.trim()||!newInstr.cognome.trim()) return;
    const {data,error}=await supabase.from("istruttori").insert({
      nome:newInstr.nome.trim(), cognome:newInstr.cognome.trim(),
      email:newInstr.email.trim().toLowerCase()||null,
      telefono:newInstr.telefono.trim()||null,
      tipo:newInstr.tipo,
      compenso_lezione_default:newInstr.tipo==="istruttore"?(parseFloat(newInstr.compenso)||0):0,
      tariffa_oraria:newInstr.tipo==="collaboratore"?(parseFloat(newInstr.tariffaOraria)||0):null,
      attivo:true
    }).select().single();
    if(!error&&data){
      setIstruttori(prev=>[...prev,{
        id:data.id, nome:data.nome, cognome:data.cognome,
        email:data.email, telefono:data.telefono,
        tipo:data.tipo, tariffaOraria:data.tariffa_oraria||0,
        compenso:data.compenso_lezione_default||0,
        colore:newInstr.colore, corsi_nomi:[], corsi_ids:[], corsi_giorno:[],
        istruttori_corsi_ids:[], giorniLezione:[],
      }]);
      setNewInstr({nome:"",cognome:"",email:"",telefono:"",compenso:"",tariffaOraria:"",tipo:"istruttore",colore:COLORI_DISPONIBILI[0]});
      setShowAddInstr(false);
    }else if(error){
      alert("Errore nel salvataggio: "+error.message);
    }
  }

  // ── Aggiorna email/telefono su Supabase ──────────────────────────
  async function aggiornaContatto(id, campo, valore){
    setSaving(p=>({...p,[campo+"_"+id]:true}));
    const payload = campo==="email" ? {email:valore.trim().toLowerCase()||null} : {telefono:valore.trim()||null};
    const {error}=await supabase.from("istruttori").update(payload).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,[campo]:payload[campo]}:t));
    setSaving(p=>({...p,[campo+"_"+id]:false}));
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  // ── Ruolo (27/09/2026) ─────────────────────────────────────────
  // istruttore | collaboratore | entrambi (= istruttore che fa anche ore di
  // segreteria: tipo "istruttore" + fa_segreteria). Il tipo decide il check-in
  // (l'istruttore registra le lezioni per i compensi, il collaboratore solo le
  // presenze); fa_segreteria aggiunge le ore di segreteria nei pagamenti.
  const ruoloDi=(t)=>t.tipo==="collaboratore"?"collaboratore":(t.faSegreteria?"entrambi":"istruttore");
  const faSegreteria=(t)=>t.tipo==="collaboratore"||t.faSegreteria;
  async function aggiornaRuolo(id, ruolo){
    const t=istruttori.find(x=>x.id===id);
    if(!t||ruoloDi(t)===ruolo) return;
    const etichette={istruttore:"Istruttore",collaboratore:"Collaboratore",entrambi:"Istruttore + segreteria"};
    if(!window.confirm(`Cambiare il ruolo di ${t.nome} ${t.cognome} in "${etichette[ruolo]}"?`)) return;
    const upd={tipo:ruolo==="collaboratore"?"collaboratore":"istruttore", fa_segreteria:ruolo==="entrambi"};
    const {error}=await supabase.from("istruttori").update(upd).eq("id",id);
    if(error){ alert("Errore: "+error.message); return; }
    setIstruttori(prev=>prev.map(x=>x.id===id?{...x,tipo:upd.tipo,faSegreteria:upd.fa_segreteria}:x));
  }

  // ── Aggiorna residenza (27/09/2026) ─────────────────────────────
  // Prima si poteva cambiare solo da Supabase. La residenza finisce nel
  // contratto di collaborazione generato da Compensi: dopo una modifica il
  // contratto va rigenerato da lì.
  const CAMPI_RESIDENZA=["indirizzo_residenza","cap","comune_residenza","provincia_residenza"];
  async function aggiornaResidenza(id, campo, valore){
    if(!CAMPI_RESIDENZA.includes(campo)) return;
    let v=valore.trim();
    if(campo==="provincia_residenza") v=v.toUpperCase();
    setSaving(p=>({...p,[campo+"_"+id]:true}));
    const {error}=await supabase.from("istruttori").update({[campo]:v||null}).eq("id",id);
    setIstruttori(prev=>prev.map(t=>t.id===id?{...t,[campo]:v||null}:t));
    setSaving(p=>({...p,[campo+"_"+id]:false}));
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  // ── Archivia istruttore ────────────────────────────────
  // Non cancelliamo la riga (resta per lo storico compensi/lezioni passate),
  // la segnamo solo come non più attiva: sparisce da qui e perde anche
  // l'accesso all'Area Istruttori (che controlla attivo=true al login).
  async function rimuoviIstruttore(id, nomeCompleto){
    if(!window.confirm(`Archiviare ${nomeCompleto}?\n\nNon perderà lo storico di lezioni/compensi passati, ma non comparirà più tra gli istruttori attivi né potrà più accedere all'Area Istruttori. Le assegnazioni ai corsi correnti verranno rimosse. Potrai sempre riattivarlo da "Istruttori archiviati".`)) return;
    setSaving(p=>({...p,["rimuovi_"+id]:true}));
    await supabase.from("istruttori_corsi").delete().eq("istruttore_id",id);
    const {error}=await supabase.from("istruttori").update({attivo:false}).eq("id",id);
    setSaving(p=>({...p,["rimuovi_"+id]:false}));
    if(error){ alert("Errore: "+error.message); return; }
    setIstruttori(prev=>prev.filter(t=>t.id!==id));
    if(focusedInstr===id) setFocusedInstr(null);
    if(mostraArchiviati) caricaArchiviati();
  }

  // ── Istruttori archiviati: elenco separato, caricato solo quando si apre
  // il pannello (non serve tenerlo in memoria sempre) ──────────────────
  const [archiviati,setArchiviati]=useState([]);
  const [mostraArchiviati,setMostraArchiviati]=useState(false);
  const [caricandoArchiviati,setCaricandoArchiviati]=useState(false);

  async function caricaArchiviati(){
    setCaricandoArchiviati(true);
    const {data,error}=await supabase.from("istruttori")
      .select("id,nome,cognome,tipo,compenso_lezione_default,tariffa_oraria")
      .eq("attivo",false).order("cognome");
    if(!error) setArchiviati(data||[]);
    setCaricandoArchiviati(false);
  }

  async function toggleMostraArchiviati(){
    const nuovoStato=!mostraArchiviati;
    setMostraArchiviati(nuovoStato);
    if(nuovoStato && archiviati.length===0) caricaArchiviati();
  }

  async function riattivaIstruttore(id, nomeCompleto){
    if(!window.confirm(`Riattivare ${nomeCompleto}? Tornerà tra gli istruttori attivi — dovrai riassegnargli i corsi.`)) return;
    setSaving(p=>({...p,["riattiva_"+id]:true}));
    const {error}=await supabase.from("istruttori").update({attivo:true}).eq("id",id);
    setSaving(p=>({...p,["riattiva_"+id]:false}));
    if(error){ alert("Errore: "+error.message); return; }
    setArchiviati(prev=>prev.filter(t=>t.id!==id));
    caricaDati();
  }

  // ── Assegna/rimuovi corso a istruttore ──────────────────────────
  async function toggleCorsoIstruttore(istrId, corsoId, attuale){
    const t=istruttori.find(x=>x.id===istrId);
    if(!t) return;
    if(attuale){
      // Rimuovi
      await supabase.from("istruttori_corsi").delete()
        .eq("istruttore_id",istrId).eq("corso_id",corsoId);
      setIstruttori(prev=>prev.map(x=>x.id===istrId
        ?{...x,corsi_ids:x.corsi_ids.filter(c=>c!==corsoId),
          corsi_nomi:x.corsi_nomi.filter((_,i)=>x.corsi_ids[i]!==corsoId),
          corsi_giorno:x.corsi_giorno.filter((_,i)=>x.corsi_ids[i]!==corsoId)}:x));
    }else{
      // Aggiungi
      const corso=corsiDisponibili.find(c=>c.id===corsoId);
      await supabase.from("istruttori_corsi").insert({istruttore_id:istrId,corso_id:corsoId});
      setIstruttori(prev=>prev.map(x=>x.id===istrId
        ?{...x,corsi_ids:[...x.corsi_ids,corsoId],
          corsi_nomi:[...x.corsi_nomi,`${corso?.disciplina||""} ${corso?.sedi?.nome||""}`],
          corsi_giorno:[...x.corsi_giorno,null]}:x));
    }
  }

  // Limita (o toglie il limite a) un istruttore a un solo giorno della
  // settimana per un corso specifico — serve quando più persone si
  // dividono lo stesso corso su giorni diversi (es. Ginnastica Dolce
  // Urago Mella: Michela il lunedì, Nadia il giovedì). Lasciato "Tutti i
  // giorni" (null) l'istruttore conta per ogni data del corso — il caso
  // di chi co-insegna sempre insieme a un'altra persona (es. CrossTraining).
  async function aggiornaGiornoCorso(istrId, corsoId, giorno){
    await supabase.from("istruttori_corsi").update({giorno_settimana:giorno}).eq("istruttore_id",istrId).eq("corso_id",corsoId);
    setIstruttori(prev=>prev.map(x=>x.id===istrId
      ?{...x,corsi_giorno:x.corsi_ids.map((cid,i)=>cid===corsoId?giorno:x.corsi_giorno[i])}:x));
    setCorsiInfoMap(prev=>{
      const info=prev[corsoId];
      if(!info) return prev;
      return {...prev,[corsoId]:{...info,istruttori:info.istruttori.map(ic=>ic.istruttoreId===istrId?{...ic,giornoSettimana:giorno}:ic)}};
    });
  }

  // ── Cambia/sincronizza mese ──────────────────────────────────────
  async function ensureMonth(idx){
    const m=MESI_STAGIONE[idx];
    setMeseSelIdx(idx);
    const pfx=`${m.anno}-${String(m.mese).padStart(2,'0')}`;
    setSincronizzando(true);
    const nuove=await sincronizzaMese(m.anno,m.mese,corsiInfoMap);
    setLezioni(prev=>[...prev.filter(l=>!l.data.startsWith(pfx)),...nuove]);
    setMesiGenerati(prev=>new Set([...prev,pfx]));
    setSincronizzando(false);
  }

  function attivaMe(idx){
    const m=MESI_STAGIONE[idx];
    const key=`${m.anno}-${m.mese}`;
    setMesiAttivi(p=>({...p,[key]:true}));
    ensureMonth(idx);
  }

  const meseSel=MESI_STAGIONE[meseSelIdx];
  const mesePfx=`${meseSel.anno}-${String(meseSel.mese).padStart(2,'0')}`;

  // Lezione "eccezione" per il filtro Solo sostituzioni e annullamenti
  function eEccezione(l){
    if(l.prevista) return false;
    if(l.stato==="sostituto"||l.stato==="assente") return true;
    return l.stato==="sospesa"&&!isDateSospesa(l.data,sospensioni); // le festività no
  }

  async function setStatoLezione(id, stato, sostitutoId=null){
    // Lezione prevista (non ancora nel database): "fatta" è già il suo stato; ogni altra scelta
    // (assente, sospesa, sostituto) crea la riga vera.
    if(String(id).startsWith("prev|")){
      if(stato==="fatta") return;
      const [,corsoId,data,istruttoreId]=String(id).split("|");
      const {data:riga,error}=await supabase.from("lezioni")
        .insert({corso_id:corsoId,istruttore_id:istruttoreId,data,stato,istruttore_sostituto_id:sostitutoId}).select().single();
      if(error){ alert("Errore nel salvataggio: "+error.message); return; }
      setLezioni(prev=>prev.map(l=>l.id===id?{...l,id:riga.id,stato,sostitutoId,isRecupero:stato==="recupero",prevista:false}:l));
      return;
    }
    setLezioni(prev=>prev.map(l=>l.id===id?{...l,stato,sostitutoId,isRecupero:stato==="recupero",esternoNome:null,esternoTelefono:null,esternoImporto:null}:l));
    // Cambiando stato da qui si tolgono anche gli eventuali dati dell'insegnante esterno (Area SEDE → Palestre)
    const {error}=await supabase.from("lezioni")
      .update({stato, istruttore_sostituto_id:sostitutoId, sostituto_esterno_nome:null, sostituto_esterno_telefono:null, sostituto_esterno_importo:null}).eq("id",id);
    if(error) alert("Errore nel salvataggio: "+error.message);
  }

  const lezMese=lezioni.filter(l=>l.data.startsWith(mesePfx));

  // Testo "Calcolo Ore" pronto per WhatsApp (formato condiviso con Compensi)
  async function copiaTestoOre(t,rep){
    const nomeMese=meseSel.labelFull.split(" ")[0];
    const oreSeg=faSegreteria(t)?(oreCollab[t.id]?.ore||0):0;
    const testo=testoCalcoloOre({
      nome:t.nome, dataInizio:sedeDati.inizio, dataFine:sedeDati.fine,
      righePalestra:rep.totLez>0?[{label:nomeMese,ore:rep.totLez}]:[],
      righeSede:rep.sede.righeSede,
      righeSegreteria:oreSeg>0?[{label:nomeMese,ore:oreSeg,forfait:t.modalitaPagamento==="forfait"?(oreCollab[t.id]?.forfait??null):null}]:[],
      orePalestraTotali:rep.totLez, oreSedeTotali:rep.sede.oreSedeTotali, oreSegreteriaTotali:oreSeg,
    });
    try{ await navigator.clipboard.writeText(testo); setTestoCopiato(t.id); setTimeout(()=>setTestoCopiato(null),2500); }
    catch{ window.prompt("Copia il testo:",testo); }
  }

  function reportInstr(istrId){
    const lz=lezMese.filter(l=>l.istruttoreId===istrId||l.sostitutoId===istrId);
    // Lezione sostituita (stato "sostituto"): la paga il sostituto, non il titolare. Se il sostituto
    // è esterno (sostitutoId vuoto) non la paga nessuno qui: è stato pagato in contanti. 13/10/2026.
    const fatte=lz.filter(l=>((l.istruttoreId===istrId||l.sostitutoId===istrId)&&(l.stato==="fatta"||l.isRecupero)||(l.stato==="sostituto"&&l.sostitutoId===istrId))&&!isDateSospesa(l.data,sospensioni)).length;
    const sospese=lz.filter(l=>l.stato==="sospesa"||isDateSospesa(l.data,sospensioni)).length;
    const assenti=lz.filter(l=>l.istruttoreId===istrId&&l.stato==="assente").length;
    const recuperi=lz.filter(l=>l.istruttoreId===istrId&&l.isRecupero).length;
    const sostituto=lz.filter(l=>l.sostitutoId===istrId&&l.istruttoreId!==istrId).length;
    const totLez=fatte; // 04/11/2026: "fatte" comprende già i recuperi (prima contati due volte)
    const t=istruttori.find(x=>x.id===istrId);
    const sede=sedePerIstr[istrId]||{righeSede:[],oreSedeTotali:0,importoSede:0};
    const totalePalestra=totLez*(t?.compenso||0);
    const totale=totalePalestra+sede.importoSede;
    return {fatte,sospese,assenti,recuperi,sostituto,totLez,totalePalestra,sede,totale,haAttivita:totLez>0||sede.oreSedeTotali>0};
  }

  // Totale del mese di una persona: lezioni palestra + SEDE + eventuale segreteria (stesso calcolo del totale generale)
  function totaleMesePersona(t){
    let tot=0;
    if(faSegreteria(t)){
      tot+=t.modalitaPagamento==="forfait" ? (oreCollab[t.id]?.forfait||0) : (oreCollab[t.id]?.ore||0)*(t.tariffaOraria||0);
    }
    if(t.tipo!=="collaboratore"){ const r=reportInstr(t.id); tot+=(r?.totale||0); }
    else { tot+=(sedePerIstr[t.id]?.importoSede||0); }
    return tot;
  }
  const totMese=istruttori.reduce((acc,t)=>acc+totaleMesePersona(t),0);

  // Recupero stagionale
  const lezTutte=lezioni.filter(l=>!l.isRecupero);
  const rec={
    // 04/11/2026 (Solomon): si recuperano solo le lezioni ANNULLATE (assente senza sostituto)
    sospese:lezTutte.filter(l=>l.stato==="assente").length,
    recuperate:lezioni.filter(l=>l.isRecupero).length,
    daRecuperare:0,
  };
  rec.daRecuperare=Math.max(0,rec.sospese-rec.recuperate);

  // ── RENDER ISTRUTTORI ─────────────────────────────────────────────────────────
  function renderIstruttori(){
    return(
      <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
          <div style={{fontSize:13,color:C.textSub}}>{istruttori.length} istruttori attivi</div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={()=>setMostraTesseramento(v=>!v)}
              style={{padding:"6px 13px",background:"white",border:`1px solid ${C.border}`,borderRadius:9,
                fontSize:12,fontWeight:600,color:C.textSub,cursor:"pointer"}}>
              🎫 Registri Libertas/ASI {mostraTesseramento?"▲":"▼"}
            </button>
            <button onClick={toggleMostraArchiviati}
              style={{padding:"6px 13px",background:"white",border:`1px solid ${C.border}`,borderRadius:9,
                fontSize:12,fontWeight:600,color:C.textSub,cursor:"pointer"}}>
              📦 Archiviati {mostraArchiviati?"▲":"▼"}
            </button>
            <button onClick={()=>setShowAddInstr(true)}
              style={{padding:"6px 13px",background:C.green,border:"none",borderRadius:9,
                fontSize:12,fontWeight:600,color:"white",cursor:"pointer"}}>
              + Aggiungi
            </button>
          </div>
        </div>

        {mostraTesseramento&&<TesseramentoIstruttori onChiudi={()=>setMostraTesseramento(false)}/>}

        {mostraArchiviati&&(
          <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,padding:"15px",marginBottom:14}}>
            <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:10}}>Istruttori archiviati</div>
            {caricandoArchiviati?(
              <div style={{fontSize:12,color:C.textSub}}>Caricamento…</div>
            ):archiviati.length===0?(
              <div style={{fontSize:12,color:C.textSub}}>Nessuno — tutti gli istruttori sono attivi.</div>
            ):(
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                {archiviati.map(t=>(
                  <div key={t.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",
                    padding:"8px 10px",background:"#F8FAFC",borderRadius:8}}>
                    <span style={{fontSize:12,color:C.text}}>{t.cognome} {t.nome} {t.tipo==="collaboratore"&&<span style={{color:C.textSub}}>(collaboratore)</span>}</span>
                    <button onClick={()=>riattivaIstruttore(t.id,`${t.cognome} ${t.nome}`)}
                      disabled={saving["riattiva_"+t.id]}
                      style={{padding:"5px 12px",background:C.green+"18",border:`1px solid ${C.green}`,borderRadius:7,
                        fontSize:11,fontWeight:600,color:C.greenD,cursor:"pointer"}}>
                      {saving["riattiva_"+t.id]?"…":"↩ Riattiva"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {showAddInstr&&(
          <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,padding:"15px",marginBottom:14}}>
            <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:12}}>Nuovo istruttore/collaboratore</div>
            <div style={{display:"flex",gap:8,marginBottom:10}}>
              <button onClick={()=>setNewInstr(p=>({...p,tipo:"istruttore"}))}
                style={{flex:1,padding:"7px",borderRadius:8,border:`1px solid ${newInstr.tipo==="istruttore"?C.green:C.border}`,
                  background:newInstr.tipo==="istruttore"?C.green+"18":"white",fontSize:12,fontWeight:600,
                  color:newInstr.tipo==="istruttore"?C.green:C.textSub,cursor:"pointer"}}>
                🧑‍🏫 Istruttore
              </button>
              <button onClick={()=>setNewInstr(p=>({...p,tipo:"collaboratore"}))}
                style={{flex:1,padding:"7px",borderRadius:8,border:`1px solid ${newInstr.tipo==="collaboratore"?C.green:C.border}`,
                  background:newInstr.tipo==="collaboratore"?C.green+"18":"white",fontSize:12,fontWeight:600,
                  color:newInstr.tipo==="collaboratore"?C.green:C.textSub,cursor:"pointer"}}>
                📋 Collaboratore
              </button>
            </div>
            {newInstr.tipo==="collaboratore"&&(
              <div style={{fontSize:11,color:C.textSub,marginBottom:10,background:"#F8FAFC",padding:"7px 9px",borderRadius:7}}>
                Il collaboratore controlla dei corsi ma non li insegna — non genera lezioni/compensi a lezione.
                Il pagamento si calcola dalle ore di segreteria (tab Pagamenti).
              </div>
            )}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"8px",marginBottom:10}}>
              <input placeholder="Nome" value={newInstr.nome} onChange={e=>setNewInstr(p=>({...p,nome:e.target.value}))}
                style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit"}}/>
              <input placeholder="Cognome" value={newInstr.cognome} onChange={e=>setNewInstr(p=>({...p,cognome:e.target.value}))}
                style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit"}}/>
              <input type="email" placeholder="Email (per l'accesso all'area istruttori)" value={newInstr.email} onChange={e=>setNewInstr(p=>({...p,email:e.target.value}))}
                style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit",gridColumn:"span 2"}}/>
              <input type="tel" placeholder="Telefono" value={newInstr.telefono} onChange={e=>setNewInstr(p=>({...p,telefono:e.target.value}))}
                style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit"}}/>
              {newInstr.tipo==="istruttore" ? (
                <input type="number" placeholder="Compenso/lez (€)" value={newInstr.compenso} onChange={e=>setNewInstr(p=>({...p,compenso:e.target.value}))}
                  style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit"}}/>
              ) : (
                <input type="number" placeholder="Tariffa oraria (€/h)" value={newInstr.tariffaOraria} onChange={e=>setNewInstr(p=>({...p,tariffaOraria:e.target.value}))}
                  style={{padding:"8px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:13,fontFamily:"inherit"}}/>
              )}
              <div style={{display:"flex",gap:5,alignItems:"center",gridColumn:"span 2"}}>
                {COLORI_DISPONIBILI.map(col=>(
                  <div key={col} onClick={()=>setNewInstr(p=>({...p,colore:col}))}
                    style={{width:22,height:22,borderRadius:"50%",background:col,cursor:"pointer",
                      border:newInstr.colore===col?`3px solid ${C.text}`:"2px solid transparent"}}/>
                ))}
              </div>
            </div>
            <div style={{display:"flex",gap:8}}>
              <button onClick={()=>setShowAddInstr(false)}
                style={{flex:1,padding:"9px",background:"white",border:`1px solid ${C.border}`,borderRadius:9,
                  fontSize:12,color:C.gray,cursor:"pointer"}}>Annulla</button>
              <button onClick={aggiungiIstruttore}
                style={{flex:2,padding:"9px",background:C.green,border:"none",borderRadius:9,
                  fontSize:12,fontWeight:600,color:"white",cursor:"pointer"}}>Salva</button>
            </div>
          </div>
        )}

        {loading&&<div style={{textAlign:"center",padding:32,color:C.textSub}}>⏳ Caricamento istruttori…</div>}

        {istruttori.filter(t=>filterInstr==="tutti"||t.id===filterInstr).map(t=>(
          <div key={t.id} style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,marginBottom:10}}>
            <div style={{padding:"13px 15px",display:"flex",alignItems:"center",justifyContent:"space-between",
              borderBottom:focusedInstr===t.id?`1px solid ${C.border}`:undefined,cursor:"pointer"}}
              onClick={()=>setFocusedInstr(focusedInstr===t.id?null:t.id)}>
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                <div style={{width:36,height:36,borderRadius:"50%",background:t.colore+"22",display:"flex",
                  alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:t.colore}}>
                  {(t.nome[0]||"")}{ (t.cognome[0]||"")}
                </div>
                <div>
                  <div style={{fontSize:13,fontWeight:600,color:C.text,display:"flex",alignItems:"center",gap:6}}>
                    {t.cognome} {t.nome}
                    {t.tipo==="collaboratore"&&(
                      <span style={{fontSize:9,fontWeight:700,color:"#7C3AED",background:"#EDE9FE",padding:"2px 6px",borderRadius:5}}>COLLABORATORE</span>
                    )}
                  </div>
                  <div style={{fontSize:11,color:C.textSub}}>
                    {t.tipo==="collaboratore"
                      ? `${t.corsi_nomi.length} cors${t.corsi_nomi.length===1?"o":"i"} da controllare`
                      : `${t.corsi_nomi.length} cors${t.corsi_nomi.length===1?"o":"i"} assegnat${t.corsi_nomi.length===1?"o":"i"}`}
                  </div>
                </div>
              </div>
              <div style={{display:"flex",alignItems:"center",gap:10}}>
                {t.tipo==="istruttore" ? (
                  <div style={{textAlign:"right"}}>
                    <input type="number" value={t.compenso}
                      onClick={e=>e.stopPropagation()}
                      onChange={e=>setIstruttori(prev=>prev.map(x=>x.id===t.id?{...x,compenso:parseFloat(e.target.value)||0}:x))}
                      onBlur={e=>aggiornaCompenso(t.id,parseFloat(e.target.value)||0)}
                      style={{width:60,padding:"3px 6px",border:`1px solid ${C.border}`,borderRadius:6,fontSize:12,textAlign:"center"}}/>
                    <div style={{fontSize:9,color:C.textSub,textAlign:"center"}}>€/lez</div>
                  </div>
                ) : (
                  <div style={{textAlign:"right"}}>
                    {t.modalitaPagamento==="forfait" ? (
                      <span style={{fontSize:9,fontWeight:700,color:"#7C3AED",background:"#EDE9FE",padding:"3px 7px",borderRadius:5}}>FORFAIT</span>
                    ) : (
                      <>
                        <input type="number" value={t.tariffaOraria}
                          onClick={e=>e.stopPropagation()}
                          onChange={e=>setIstruttori(prev=>prev.map(x=>x.id===t.id?{...x,tariffaOraria:parseFloat(e.target.value)||0}:x))}
                          onBlur={e=>aggiornaTariffaOraria(t.id,parseFloat(e.target.value)||0)}
                          style={{width:60,padding:"3px 6px",border:`1px solid ${C.border}`,borderRadius:6,fontSize:12,textAlign:"center"}}/>
                        <div style={{fontSize:9,color:C.textSub,textAlign:"center"}}>€/ora</div>
                      </>
                    )}
                  </div>
                )}
                <span style={{fontSize:13,color:C.gray}}>{focusedInstr===t.id?"▲":"▼"}</span>
              </div>
            </div>

            {focusedInstr===t.id&&(
              <div style={{padding:"12px 15px"}}>
                <CertificatoIstruttore istruttoreId={t.id} cf={t.cf} nome={`${t.cognome} ${t.nome}`}/>
                <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:10}}>
                  Contatti (usati anche per l'accesso all'Area Istruttori)
                </div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:14}}>
                  <div>
                    <input type="email" placeholder="Email" defaultValue={t.email||""}
                      onClick={e=>e.stopPropagation()}
                      onBlur={e=>aggiornaContatto(t.id,"email",e.target.value)}
                      style={{width:"100%",padding:"7px 9px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:12,fontFamily:"inherit",boxSizing:"border-box"}}/>
                    {saving["email_"+t.id]&&<div style={{fontSize:10,color:C.textSub,marginTop:2}}>Salvo…</div>}
                  </div>
                  <div>
                    <input type="tel" placeholder="Telefono" defaultValue={t.telefono||""}
                      onClick={e=>e.stopPropagation()}
                      onBlur={e=>aggiornaContatto(t.id,"telefono",e.target.value)}
                      style={{width:"100%",padding:"7px 9px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:12,fontFamily:"inherit",boxSizing:"border-box"}}/>
                                    {saving["telefono_"+t.id]&&<div style={{fontSize:10,color:C.textSub,marginTop:2}}>Salvo…</div>}
                  </div>
                </div>

                <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:8}}>
                  Ruolo
                </div>
                <div style={{display:"flex",gap:8,marginBottom:6}} onClick={e=>e.stopPropagation()}>
                  {[["istruttore","Istruttore"],["collaboratore","Collaboratore"],["entrambi","Istruttore + segreteria"]].map(([r,lab])=>{
                    const attivo=ruoloDi(t)===r;
                    return (
                      <button key={r} onClick={()=>aggiornaRuolo(t.id,r)}
                        style={{flex:1,padding:"7px",borderRadius:8,border:`1px solid ${attivo?C.green:C.border}`,
                          background:attivo?C.green+"18":"white",fontSize:12,fontWeight:600,color:attivo?C.greenD:C.textSub,cursor:"pointer"}}>
                        {lab}
                      </button>
                    );
                  })}
                </div>
                <div style={{fontSize:10,color:C.textSub,marginBottom:14}}>
                  {ruoloDi(t)==="istruttore"&&"Insegna: il check-in registra le lezioni, pagate a lezione."}
                  {ruoloDi(t)==="collaboratore"&&"Controlla i corsi ma non li insegna: il check-in registra solo le presenze; è pagato per le ore di segreteria."}
                  {ruoloDi(t)==="entrambi"&&"Insegna (lezioni pagate a lezione) e fa anche ore di segreteria, pagate a parte a ore o a forfait."}
                </div>

                <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:10}}>
                  Residenza (usata nel contratto)
                </div>
                <div style={{display:"grid",gridTemplateColumns:"2fr 0.8fr 1.4fr 0.6fr",gap:8,marginBottom:14}} onClick={e=>e.stopPropagation()}>
                  {[
                    ["indirizzo_residenza","Via e numero civico"],
                    ["cap","CAP"],
                    ["comune_residenza","Comune"],
                    ["provincia_residenza","Prov."],
                  ].map(([campo,ph])=>(
                    <div key={campo}>
                      <input placeholder={ph} defaultValue={t[campo]||""}
                        maxLength={campo==="provincia_residenza"?2:campo==="cap"?5:undefined}
                        onBlur={e=>{ if((e.target.value.trim()||null)!==(t[campo]||null)) aggiornaResidenza(t.id,campo,e.target.value) }}
                        style={{width:"100%",padding:"7px 9px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:12,fontFamily:"inherit",boxSizing:"border-box",textTransform:campo==="provincia_residenza"?"uppercase":"none"}}/>
                      {saving[campo+"_"+t.id]&&<div style={{fontSize:10,color:C.textSub,marginTop:2}}>Salvo…</div>}
                    </div>
                  ))}
                </div>

                {faSegreteria(t) && (
                  <div style={{marginBottom:14}}>
                    <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:8}}>
                      {t.tipo==="collaboratore"?"Modalità di pagamento":"Ore di segreteria — modalità di pagamento"}
                    </div>
                    {t.tipo!=="collaboratore"&&t.modalitaPagamento!=="forfait"&&(
                      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}} onClick={e=>e.stopPropagation()}>
                        <input type="number" value={t.tariffaOraria}
                          onChange={e=>setIstruttori(prev=>prev.map(x=>x.id===t.id?{...x,tariffaOraria:parseFloat(e.target.value)||0}:x))}
                          onBlur={e=>aggiornaTariffaOraria(t.id,parseFloat(e.target.value)||0)}
                          style={{width:70,padding:"5px 7px",border:`1px solid ${C.border}`,borderRadius:6,fontSize:12,textAlign:"center"}}/>
                        <span style={{fontSize:11,color:C.textSub}}>€/ora di segreteria</span>
                      </div>
                    )}
                    <div style={{display:"flex",gap:8}} onClick={e=>e.stopPropagation()}>
                      <button onClick={()=>aggiornaModalitaPagamento(t.id,"oraria")}
                        style={{flex:1,padding:"7px",borderRadius:8,border:`1px solid ${t.modalitaPagamento==="oraria"?C.green:C.border}`,
                          background:t.modalitaPagamento==="oraria"?C.green+"18":"white",fontSize:12,fontWeight:600,
                          color:t.modalitaPagamento==="oraria"?C.greenD:C.textSub,cursor:"pointer"}}>
                        A ore
                      </button>
                      <button onClick={()=>aggiornaModalitaPagamento(t.id,"forfait")}
                        style={{flex:1,padding:"7px",borderRadius:8,border:`1px solid ${t.modalitaPagamento==="forfait"?"#7C3AED":C.border}`,
                          background:t.modalitaPagamento==="forfait"?"#EDE9FE":"white",fontSize:12,fontWeight:600,
                          color:t.modalitaPagamento==="forfait"?"#7C3AED":C.textSub,cursor:"pointer"}}>
                        Forfait mensile
                      </button>
                    </div>
                    <div style={{fontSize:10,color:C.textSub,marginTop:6}}>
                      {t.modalitaPagamento==="forfait"
                        ? "L'importo del forfait si imposta ogni mese nella tab Pagamenti — può cambiare di mese in mese."
                        : "Tariffa oraria fissa (a fianco al nome) × ore dichiarate ogni mese nella tab Pagamenti."}
                    </div>
                  </div>
                )}

                <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:10}}>
                  Corsi assegnati
                </div>
                {/* Corsi assegnati */}
                {t.corsi_nomi.map((nome,i)=>(
                  <div key={i} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,
                    padding:"5px 9px",background:C.greenL,borderRadius:7,marginBottom:5}}>
                    <span style={{fontSize:12,color:C.greenD,flex:1}}>{nome}</span>
                    <select value={t.corsi_giorno?.[i]??""} onChange={e=>aggiornaGiornoCorso(t.id,t.corsi_ids[i],e.target.value===""?null:Number(e.target.value))}
                      title="Se il corso ha più istruttori, limita questa persona a un solo giorno della settimana"
                      style={{fontSize:11,padding:"3px 5px",borderRadius:6,border:`1px solid ${C.green}66`,background:"white",color:C.greenD}}>
                      <option value="">Tutti i giorni</option>
                      <option value="1">Solo Lunedì</option>
                      <option value="2">Solo Martedì</option>
                      <option value="3">Solo Mercoledì</option>
                      <option value="4">Solo Giovedì</option>
                      <option value="5">Solo Venerdì</option>
                      <option value="6">Solo Sabato</option>
                      <option value="0">Solo Domenica</option>
                    </select>
                    <button onClick={()=>toggleCorsoIstruttore(t.id,t.corsi_ids[i],true)}
                      style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:16,padding:0}}>×</button>
                  </div>
                ))}
                {/* Aggiungi corso */}
                <select onChange={e=>{if(e.target.value)toggleCorsoIstruttore(t.id,e.target.value,false);e.target.value="";}}
                  style={{width:"100%",padding:"7px 10px",border:`1px solid ${C.border}`,borderRadius:8,
                    fontSize:12,background:"white",cursor:"pointer",marginTop:5}}>
                  <option value="">+ Assegna un corso…</option>
                  {corsiDisponibili.filter(c=>!t.corsi_ids.includes(c.id)).map(c=>(
                    <option key={c.id} value={c.id}>{c.disciplina} — {c.sedi?.nome} ({c.giorni_orari})</option>
                  ))}
                </select>
                {/* Permesso di stampare la lista iscritti dall'Area Istruttori (02/12/2026) */}
                <label style={{display:"flex",alignItems:"center",gap:8,fontSize:12,color:C.text,marginTop:12,cursor:"pointer"}}>
                  <input type="checkbox" checked={!!t.puoStampareElenco}
                    onChange={e=>aggiornaFlagSede(t.id,"puo_stampare_elenco",e.target.checked)}/>
                  🖨️ Può stampare la lista iscritti dei suoi corsi (Area Istruttori)
                </label>
                {/* SEDE (Via del Brolo) — compensi a scaglione, registrati nell'Area SEDE separata */}
                <div style={{fontSize:11,fontWeight:700,color:C.textSub,textTransform:"uppercase",letterSpacing:"0.06em",marginTop:16,marginBottom:10}}>
                  SEDE (Via del Brolo)
                </div>
                <label style={{display:"flex",alignItems:"center",gap:8,fontSize:12,color:C.text,marginBottom:8,cursor:"pointer"}}>
                  <input type="checkbox" checked={!!t.sedeAttivo}
                    onChange={e=>aggiornaFlagSede(t.id,"sede_attivo",e.target.checked)}/>
                  Insegna alla SEDE
                </label>
                <label style={{display:"flex",alignItems:"center",gap:8,fontSize:12,color:C.text,marginBottom:10,cursor:"pointer"}}>
                  <input type="checkbox" checked={!!t.accessoSede}
                    onChange={e=>aggiornaFlagSede(t.id,"accesso_sede",e.target.checked)}/>
                  Accesso Area SEDE (login separato, stessa email+telefono)
                </label>
                {t.sedeAttivo&&(
                  <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8,marginBottom:6}}>
                    {[["tariffa_sede_1","tariffaSede1","1 persona"],
                      ["tariffa_sede_2_3","tariffaSede23","2-3 persone"],
                      ["tariffa_sede_4_5","tariffaSede45","4-5 persone"]].map(([campo,chiave,label])=>(
                      <div key={campo}>
                        <input type="number" placeholder="€/ora" value={t[chiave]??""}
                          onClick={e=>e.stopPropagation()}
                          onChange={e=>setIstruttori(prev=>prev.map(x=>x.id===t.id?{...x,[chiave]:e.target.value}:x))}
                          onBlur={e=>aggiornaTariffaSede(t.id,campo,e.target.value===""?null:parseFloat(e.target.value)||0)}
                          style={{width:"100%",padding:"6px 8px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:12,textAlign:"center",boxSizing:"border-box"}}/>
                        <div style={{fontSize:9,color:C.textSub,textAlign:"center",marginTop:2}}>{label}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Riepilogo mese (solo istruttori, i collaboratori sono a ore — vedi tab Pagamenti) */}
                {t.tipo==="istruttore" && (()=>{const r=reportInstr(t.id);return r&&(
                  <div style={{marginTop:12,background:"#FAFAF8",borderRadius:9,padding:"10px 12px",
                    border:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div style={{fontSize:11,color:C.textSub}}>{meseSel.labelFull} · {r.totLez} lezioni{r.sede.oreSedeTotali>0&&` + ${r.sede.oreSedeTotali} ore SEDE`}</div>
                    <div style={{fontSize:16,fontWeight:700,color:C.greenD}}>{fmtEuro(r.totale)}</div>
                  </div>
                );})()}

                <button onClick={()=>onVaiAContratto?.(t.id)}
                  style={{width:"100%",marginTop:14,padding:"9px",background:C.green+"18",border:`1px solid ${C.green}`,
                    borderRadius:9,fontSize:12,fontWeight:600,color:C.greenD,cursor:"pointer"}}>
                  📄 Contratto / Autocertificazione
                </button>

                <button onClick={()=>rimuoviIstruttore(t.id,`${t.cognome} ${t.nome}`)}
                  disabled={saving["rimuovi_"+t.id]}
                  style={{width:"100%",marginTop:8,padding:"9px",background:C.redL,border:`1px solid ${C.red}44`,
                    borderRadius:9,fontSize:12,fontWeight:600,color:C.red,cursor:"pointer"}}>
                  {saving["rimuovi_"+t.id]?"Archivio…":"📦 Archivia istruttore"}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  // ── RENDER CALENDARIO ─────────────────────────────────────────────────────────
  function renderCalendario(){
    const mesiVisibili=MESI_STAGIONE.map((m,i)=>{
      const key=`${m.anno}-${m.mese}`;
      const isExtra=m.opzionale;
      const isAttivo=!isExtra||mesiAttivi[key];
      return{...m,idx:i,key,isExtra,isAttivo};
    }).filter(m=>m.isAttivo||m.isExtra);

    return(
      <div>
        {/* Selezione mese */}
        <div style={{display:"flex",gap:5,overflowX:"auto",paddingBottom:4,marginBottom:12}}>
          {mesiVisibili.map(m=>{
            const tipoBg={standard:C.green,extra:C.amber,recupero:C.purple}[m.tipo];
            return(
              <button key={m.idx} onClick={()=>m.isAttivo?ensureMonth(m.idx):attivaMe(m.idx)}
                style={{padding:"5px 10px",border:`1px solid ${meseSelIdx===m.idx?tipoBg:C.border}`,borderRadius:20,
                  fontSize:10,fontWeight:500,cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,
                  background:meseSelIdx===m.idx?tipoBg+"22":m.isExtra&&!m.isAttivo?"#F9F9F9":"white",
                  color:meseSelIdx===m.idx?tipoBg:m.isExtra&&!m.isAttivo?C.textSub:C.textSub}}>
                {m.label}{m.isExtra&&!m.isAttivo?" ＋":""}
              </button>
            );
          })}
        </div>

        {/* Avviso mesi opzionali */}
        {sincronizzando&&(
          <div style={{fontSize:11,color:C.textSub,marginBottom:8}}>⏳ Sincronizzo le lezioni con il database…</div>
        )}
        {meseSel.opzionale&&(
          <div style={{background:C.amberL,border:`1px solid ${C.amber}33`,borderRadius:9,
            padding:"8px 12px",marginBottom:12,fontSize:11,color:C.amber}}>
            {meseSel.tipo==="extra"?"📣 Mese extra — attivato solo se ≥"+meseSel.minAdesioni+" adesioni (sondaggio WhatsApp)":
              "↩ Mese di recupero — attivato per lezioni non svolte durante la stagione"}
          </div>
        )}

        {/* Sospensioni */}
        <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:12,padding:"12px 14px",marginBottom:12}}>
          <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:8}}>Periodi di sospensione</div>
          {sospensioni.map((s)=>(
            <div key={s.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",
              padding:"4px 8px",background:"#E0E7FF",borderRadius:6,marginBottom:4}}>
              <span style={{fontSize:11,color:"#3730A3"}}>{s.desc}</span>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <span style={{fontSize:10,color:"#3730A3"}}>{s.dal===s.al?s.dal:`${s.dal} → ${s.al}`}</span>
                <button onClick={()=>eliminaSospensione(s.id)}
                  style={{background:"none",border:"none",color:C.red,cursor:"pointer",fontSize:13,padding:0}}>×</button>
              </div>
            </div>
          ))}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 2fr",gap:5,marginTop:8,alignItems:"center"}}>
            <input type="date" value={newPeriodo.dal} onChange={e=>setNewPeriodo(p=>({...p,dal:e.target.value}))}
              style={{padding:"6px 8px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:11}}/>
            <input type="date" value={newPeriodo.al} onChange={e=>setNewPeriodo(p=>({...p,al:e.target.value}))}
              style={{padding:"6px 8px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:11}} placeholder="Al (opz.)"/>
            <div style={{display:"flex",gap:5}}>
              <input value={newPeriodo.desc} onChange={e=>setNewPeriodo(p=>({...p,desc:e.target.value}))}
                placeholder="Descrizione" style={{flex:1,padding:"6px 8px",border:`1px solid ${C.border}`,borderRadius:7,fontSize:11,fontFamily:"inherit"}}/>
              <button onClick={aggiungiSospensione}
                style={{padding:"6px 10px",background:C.green,border:"none",borderRadius:7,
                  fontSize:11,fontWeight:600,color:"white",cursor:"pointer"}}>+</button>
            </div>
          </div>
        </div>

        {/* Solo sostituzioni e annullamenti (13/10/2026): come "solo modifiche" della SEDE.
            Eccezione = sostituita (interno o esterno), annullata, o sospesa a mano (non per festività). */}
        {(()=>{
          const nEcc=lezMese.filter(l=>eEccezione(l)&&(filterInstr==="tutti"||l.istruttoreId===filterInstr||l.sostitutoId===filterInstr)).length;
          return(
            <label style={{display:"flex",alignItems:"center",gap:8,background:"white",border:`1px solid ${soloEccezioni?C.blue:C.border}`,borderRadius:10,
              padding:"9px 13px",marginBottom:10,fontSize:12,fontWeight:600,color:soloEccezioni?C.blue:C.text,cursor:"pointer"}}>
              <input type="checkbox" checked={soloEccezioni} onChange={e=>setSoloEccezioni(e.target.checked)}/>
              ↔ Solo sostituzioni e annullamenti{filterInstr==="tutti"?" (tutti gli istruttori)":""} — {nEcc} nel mese
            </label>
          );
        })()}

        {filterInstr==="tutti"&&soloEccezioni&&(()=>{
          const ecc=lezMese.filter(eEccezione).sort((a,b)=>a.data.localeCompare(b.data)||a.corso.localeCompare(b.corso));
          const nomeI=id=>{const x=istruttori.find(i=>i.id===id);return x?`${x.cognome} ${x.nome}`:"—";};
          const contanti=ecc.filter(l=>l.stato==="sostituto"&&!l.sostitutoId).reduce((t,l)=>t+Number(l.esternoImporto||0),0);
          if(ecc.length===0) return(
            <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:12,color:C.textSub}}>Nessuna sostituzione o annullamento in questo mese.</div>
          );
          return(
            <div>
              {contanti>0&&(
                <div style={{fontSize:11,color:"#8a5a00",background:"#fff4e0",border:"1px solid #f0d9a8",borderRadius:8,padding:"7px 11px",marginBottom:8}}>
                  💵 Pagati in contanti a insegnanti esterni nel mese: <b>{contanti.toLocaleString("it-IT",{style:"currency",currency:"EUR"})}</b>
                </div>
              )}
              {ecc.map(l=>{
                let esito,col;
                if(l.stato==="sostituto"&&l.sostitutoId){esito=`↔ Sostituito da ${nomeI(l.sostitutoId)}`;col=C.blue;}
                else if(l.stato==="sostituto"){esito=`↔ Esterno: ${l.esternoNome||"—"}${l.esternoTelefono?` (${l.esternoTelefono})`:""} — ${Number(l.esternoImporto||0).toLocaleString("it-IT",{style:"currency",currency:"EUR"})} in contanti`;col="#8a5a00";}
                else if(l.stato==="assente"){esito="✕ Annullata (nessun sostituto)";col=C.red;}
                else {esito="— Sospesa";col="#3730A3";}
                return(
                  <div key={l.id} style={{background:"white",border:`1px solid ${C.border}`,borderLeft:`4px solid ${col}`,borderRadius:10,padding:"9px 13px",marginBottom:6}}>
                    <div style={{display:"flex",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
                      <div style={{fontSize:12,fontWeight:500,color:C.text}}>{fmtData(l.data)} — {l.corso}</div>
                      <button onClick={()=>{setFilterInstr(l.istruttoreId);}} title="Apri il calendario del titolare"
                        style={{background:"none",border:"none",color:C.textSub,fontSize:11,cursor:"pointer",textDecoration:"underline"}}>titolare: {nomeI(l.istruttoreId)}</button>
                    </div>
                    <div style={{fontSize:11,color:col,marginTop:3,fontWeight:600}}>{esito}</div>
                    {(l.nota||l.inseritoDa)&&(
                      <div style={{fontSize:10.5,color:C.gray,marginTop:3}}>
                        {l.nota&&<>📝 {l.nota}</>}{l.nota&&l.inseritoDa&&" · "}{l.inseritoDa&&<>segnato da {l.inseritoDa}</>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* Lezioni del mese */}
        {filterInstr!=="tutti"&&(()=>{
          const t=istruttori.find(x=>x.id===filterInstr);
          if(!t) return null;
          const lz=lezMese.filter(l=>(l.istruttoreId===t.id||l.sostitutoId===t.id)&&(!soloEccezioni||eEccezione(l)));
          if(soloEccezioni&&lz.length===0) return(
            <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:10,padding:"12px 14px",fontSize:12,color:C.textSub}}>Nessuna sostituzione o annullamento per questo istruttore nel mese.</div>
          );
          return(
            <div>
              {lz.some(l=>l.prevista)&&(
                <div style={{fontSize:11,color:C.blue,background:C.blueL,border:`1px solid ${C.blue}22`,borderRadius:8,padding:"7px 11px",marginBottom:8}}>
                  🗓 Le lezioni <b>previste</b> (tratteggiate) non sono ancora state svolte: contano già come svolte nei compensi del mese, finché non le modifichi qui o l'istruttore non fa il check-in.
                </div>
              )}
              {lz.sort((a,b)=>a.data.localeCompare(b.data)).map(l=>{
                const sospesa=isDateSospesa(l.data,sospensioni);
                return(
                  <div key={l.id} style={{background:l.prevista?"#FBFBF9":"white",border:`1px ${l.prevista?"dashed":"solid"} ${C.border}`,borderRadius:10,
                    padding:"11px 13px",marginBottom:7}}>
                    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:6}}>
                      <div>
                        <div style={{fontSize:12,fontWeight:500,color:C.text}}>{fmtData(l.data)} — {l.corso}
                          {l.prevista&&!sospesa&&<span style={{marginLeft:8,fontSize:10,fontWeight:600,color:C.blue,background:C.blueL,borderRadius:10,padding:"1px 7px"}}>🗓 prevista</span>}
                        </div>
                        {sospesa&&<div style={{fontSize:10,color:"#3730A3",marginTop:1}}>— Giorno sospeso (festività)</div>}
                      </div>
                      {!sospesa&&(
                        <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                          {[["fatta","✓",C.greenL,C.greenD],["assente","⚠",C.amberL,C.amber],
                            ["sospesa","—","#E0E7FF","#3730A3"]].map(([s,ic,bg,col])=>(
                            <button key={s} onClick={()=>setStatoLezione(l.id,s)}
                              style={{padding:"3px 8px",border:`1px solid ${col}44`,borderRadius:6,
                                fontSize:11,fontWeight:600,cursor:"pointer",
                                background:l.stato===s?bg:"white",color:l.stato===s?col:C.gray}}>
                              {ic}
                            </button>
                          ))}
                          <select onChange={e=>{if(e.target.value)setStatoLezione(l.id,"sostituto",e.target.value);e.target.value="";}}
                            style={{padding:"3px 7px",border:`1px solid ${C.blue}44`,borderRadius:6,
                              fontSize:11,background:"white",cursor:"pointer"}}>
                            <option value="">↔ Sostituto</option>
                            {istruttori.filter(x=>x.id!==t.id).map(x=>(
                              <option key={x.id} value={x.id}>{x.cognome} {x.nome}</option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    {l.sostitutoId&&(
                      <div style={{fontSize:11,color:C.blue,marginTop:4}}>
                        ↔ Sostituto: {istruttori.find(x=>x.id===l.sostitutoId)?.cognome||"—"} {istruttori.find(x=>x.id===l.sostitutoId)?.nome||""}
                      </div>
                    )}
                    {l.stato==="sostituto"&&!l.sostitutoId&&l.esternoNome&&(
                      <div style={{fontSize:11,color:"#8a5a00",marginTop:4}}>
                        ↔ Sostituto esterno: {l.esternoNome}{l.esternoTelefono?` (${l.esternoTelefono})`:""} — {Number(l.esternoImporto||0).toLocaleString("it-IT",{style:"currency",currency:"EUR"})} in contanti
                      </div>
                    )}
                    {(l.nota||l.inseritoDa)&&(
                      <div style={{fontSize:10.5,color:C.gray,marginTop:3}}>
                        {l.nota&&<>📝 {l.nota}</>}{l.nota&&l.inseritoDa&&" · "}{l.inseritoDa&&<>segnato da {l.inseritoDa}</>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
        {filterInstr==="tutti"&&!soloEccezioni&&(
          <div style={{background:C.blueL,border:`1px solid ${C.blue}33`,borderRadius:10,
            padding:"12px 14px",fontSize:12,color:C.blue}}>
            ℹ Seleziona un istruttore dal filtro in alto per visualizzare e modificare le sue lezioni, oppure spunta "Solo sostituzioni e annullamenti" per vederle tutte insieme.
          </div>
        )}
      </div>
    );
  }

  // ── RENDER PAGAMENTI ──────────────────────────────────────────────────────────
  function renderPagamenti(){
    return(
      <div>
        {/* Filtro mese */}
        <div style={{display:"flex",gap:5,overflowX:"auto",paddingBottom:4,marginBottom:12}}>
          {MESI_STAGIONE.map((m,i)=>{
            const tipoBg={standard:C.green,extra:C.amber,recupero:C.purple}[m.tipo];
            return(
              <button key={i} onClick={()=>ensureMonth(i)}
                style={{padding:"5px 10px",border:`1px solid ${meseSelIdx===i?tipoBg:C.border}`,borderRadius:20,
                  fontSize:10,fontWeight:500,cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,
                  background:meseSelIdx===i?tipoBg+"22":"white",color:meseSelIdx===i?tipoBg:C.textSub}}>
                {m.label}
              </button>
            );
          })}
        </div>

        {rec.sospese>0&&(
          <div style={{background:C.purpleL,border:`1px solid ${C.purple}33`,borderRadius:10,padding:"10px 14px",marginBottom:12,
            display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:6}}>
            <div style={{fontSize:12,color:C.purple}}>
              ↩ <strong>Recuperi:</strong> {rec.sospese} annullate · {rec.recuperate} recuperate · <strong>{rec.daRecuperare} da recuperare</strong> — dettagli nella scheda "↩ Recuperi"
            </div>
          </div>
        )}

        <div style={{background:C.greenL,border:`1px solid ${C.green}33`,borderRadius:12,padding:"13px 17px",marginBottom:12,
          display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <div>
            <div style={{fontSize:11,fontWeight:600,color:C.greenD,textTransform:"uppercase",letterSpacing:"0.06em"}}>Totale da pagare</div>
            <div style={{fontSize:11,color:C.textSub,marginTop:2}}>{meseSel.labelFull} · {istruttori.length} istruttori</div>
          </div>
          <div style={{fontSize:26,fontWeight:700,color:C.greenD}}>{fmtEuro(totMese)}</div>
        </div>

        {(()=>{
          const conImporto=istruttori.filter(t=>totaleMesePersona(t)>0);
          const scelti=istruttori.filter(t=>selPag.has(t.id));
          const totSel=scelti.reduce((a,t)=>a+totaleMesePersona(t),0);
          return(
            <div style={{background:"white",border:`1px solid ${selPag.size?C.blue+"66":C.border}`,borderRadius:12,padding:"10px 15px",marginBottom:12}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
                <div style={{fontSize:12,color:C.textSub}}>
                  ☑️ Spunta gli insegnanti per sommare solo il loro compenso
                </div>
                <div style={{display:"flex",gap:6}}>
                  <button onClick={()=>setSelPag(new Set(conImporto.map(t=>t.id)))}
                    style={{padding:"5px 11px",background:"white",border:`1px solid ${C.border}`,borderRadius:8,fontSize:11,fontWeight:600,color:C.textSub,cursor:"pointer"}}>
                    Seleziona tutti
                  </button>
                  <button onClick={()=>setSelPag(new Set())} disabled={!selPag.size}
                    style={{padding:"5px 11px",background:"white",border:`1px solid ${C.border}`,borderRadius:8,fontSize:11,fontWeight:600,color:C.textSub,cursor:selPag.size?"pointer":"default",opacity:selPag.size?1:0.5}}>
                    Nessuno
                  </button>
                </div>
              </div>
              {scelti.length>0&&(
                <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,marginTop:9,paddingTop:9,borderTop:`1px solid ${C.border}`}}>
                  <div>
                    <div style={{fontSize:11,fontWeight:600,color:C.blue,textTransform:"uppercase",letterSpacing:"0.06em"}}>Totale selezionati ({scelti.length})</div>
                    <div style={{fontSize:11,color:C.textSub,marginTop:2}}>{scelti.map(t=>`${t.cognome} ${t.nome}`).join(", ")}</div>
                  </div>
                  <div style={{fontSize:22,fontWeight:700,color:C.blue,whiteSpace:"nowrap"}}>{fmtEuro(totSel)}</div>
                </div>
              )}
            </div>
          );
        })()}

        {(()=>{
          // 04/12/2026: prima il riquadro usava il riepilogo della funzione area-sede, che non
          // toglieva le chiusure SEDE (festivita) e quindi mostrava piu ore delle schede e del totale
          // (es. Cordovani dicembre 74 ore invece di 48). Ora usa lo stesso calcolo (calcoloSede.js).
          const righe=istruttori.map(t=>({t,s:sedePerIstr[t.id]})).filter(x=>x.s&&x.s.oreSedeTotali>0)
            .sort((a,b)=>b.s.importoSede-a.s.importoSede);
          if(!righe.length) return null;
          return(
          <div style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,marginBottom:14,overflow:"hidden"}}>
            <div style={{padding:"12px 15px",borderBottom:`1px solid ${C.border}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div style={{fontSize:12,fontWeight:600,color:C.text}}>🏋️ Dettaglio SEDE (Via del Brolo) · già incluso nel totale</div>
              <div style={{fontSize:10,color:C.textSub}}>chiusure SEDE già tolte</div>
            </div>
            <div style={{padding:"9px 15px"}}>
              {righe.map(({t,s})=>(
                <div key={t.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"6px 0",borderBottom:`1px solid ${C.border}`}}>
                  <div style={{fontSize:12,color:C.text}}>
                    {t.cognome} {t.nome}
                    <span style={{fontSize:11,color:C.textSub}}> · {s.oreSedeTotali} ore</span>
                    {s.righeSede.some(r=>r.tariffaMancante)&&<span style={{fontSize:10,color:C.amber,marginLeft:6}}>⚠️ tariffa mancante</span>}
                  </div>
                  <div style={{fontSize:13,fontWeight:700,color:C.greenD}}>{fmtEuro(s.importoSede)}</div>
                </div>
              ))}
              <div style={{display:"flex",justifyContent:"space-between",paddingTop:8,marginTop:2}}>
                <div style={{fontSize:11,fontWeight:600,color:C.textSub}}>Totale SEDE {meseSel.labelFull}</div>
                <div style={{fontSize:14,fontWeight:700,color:C.greenD}}>{fmtEuro(righe.reduce((a,x)=>a+x.s.importoSede,0))}</div>
              </div>
            </div>
          </div>);
        })()}

        {istruttori.map(t=>{
          const rep=reportInstr(t.id);
          if(!rep||!rep.haAttivita) return null;
          const lezIstr=lezMese.filter(l=>l.istruttoreId===t.id||l.sostitutoId===t.id);
          return(
            <div key={t.id} style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,marginBottom:9,overflow:"hidden"}}>
              <div style={{padding:"12px 15px",display:"flex",alignItems:"center",justifyContent:"space-between",borderBottom:`1px solid ${C.border}`,background:selPag.has(t.id)?C.blue+"0F":"white"}}>
                <div style={{display:"flex",alignItems:"center",gap:9}}>
                  <input type="checkbox" checked={selPag.has(t.id)} onChange={()=>toggleSelPag(t.id)}
                    title="Somma nel totale selezionati" style={{width:18,height:18,cursor:"pointer",accentColor:C.blue}}/>
                  <div style={{width:34,height:34,borderRadius:"50%",background:t.colore+"22",display:"flex",alignItems:"center",justifyContent:"center",
                    fontSize:12,fontWeight:700,color:t.colore}}>{(t.nome[0]||"")}{(t.cognome[0]||"")}</div>
                  <div>
                    <div style={{fontSize:13,fontWeight:600,color:C.text}}>{t.cognome} {t.nome}</div>
                    <div style={{fontSize:11,color:C.textSub}}>{fmtEuro(t.compenso)}/lez · {rep.totLez} lezioni fatte{rep.sede.oreSedeTotali>0&&` · ${rep.sede.oreSedeTotali} ore SEDE`}</div>
                  </div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:18,fontWeight:700,color:C.greenD}}>{fmtEuro(rep.totale)}</div>
                  {rep.sostituto>0&&<div style={{fontSize:10,color:C.blue}}>+{rep.sostituto} come sostituto</div>}
                </div>
              </div>
              <div style={{padding:"9px 15px"}}>
                <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:5,marginBottom:9}}>
                  {[[rep.fatte,"Fatte",C.greenL,C.greenD],[rep.recuperi,"Recuperi",C.purpleL,C.purple],
                    [rep.sospese,"Sospese","#E0E7FF","#3730A3"],[rep.assenti,"Assenze",C.amberL,C.amber]].map(([v,l,bg,col])=>(
                    <div key={l} style={{background:bg,borderRadius:7,padding:"6px 4px",textAlign:"center"}}>
                      <div style={{fontSize:16,fontWeight:700,color:col}}>{v}</div>
                      <div style={{fontSize:9,color:col,textTransform:"uppercase",letterSpacing:"0.04em",marginTop:1}}>{l}</div>
                    </div>
                  ))}
                </div>
                <div style={{marginTop:9,padding:"9px 11px",background:"#FAFAF8",borderRadius:8,border:`1px solid ${C.border}`}}>
                  <div style={{display:"flex",justifyContent:"space-between",fontSize:12,color:C.textSub,marginBottom:2}}>
                    <span>{rep.totLez} lezioni × {fmtEuro(t.compenso)}</span>
                    <span style={{fontWeight:600,color:C.text}}>{fmtEuro(rep.totalePalestra)}</span>
                  </div>
                  {rep.sede.oreSedeTotali>0&&(
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:12,color:C.textSub,marginBottom:2}}>
                      <span>🏋️ SEDE · {rep.sede.oreSedeTotali} ore</span>
                      <span style={{fontWeight:600,color:C.text}}>{fmtEuro(rep.sede.importoSede)}</span>
                    </div>
                  )}
                  {rep.assenti>0&&<div style={{fontSize:11,color:C.amber}}>⚠️ {rep.assenti} assenz{rep.assenti===1?"a":"e"} non pagat{rep.assenti===1?"a":"e"}</div>}
                  {rep.sospese>0&&<div style={{fontSize:11,color:"#3730A3"}}>— {rep.sospese} lezioni sospese</div>}
                </div>
                <button onClick={()=>copiaTestoOre(t,rep)}
                  style={{width:"100%",marginTop:9,padding:"8px",background:testoCopiato===t.id?C.greenL:"white",border:`1px solid ${C.green}`,
                    borderRadius:8,fontSize:12,fontWeight:600,color:C.greenD,cursor:"pointer"}}>
                  {testoCopiato===t.id?"✓ Testo copiato":"📋 Copia testo per WhatsApp"}
                </button>
              </div>
            </div>
          );
        })}
        {istruttori.filter(faSegreteria).length>0 && (
          <div style={{marginTop:16,marginBottom:9}}>
            <div style={{fontSize:12,fontWeight:600,color:C.text,marginBottom:9}}>📋 Ore di segreteria (collaboratori e istruttori con segreteria)</div>
            {istruttori.filter(faSegreteria).map(t=>{
              const ore=oreCollab[t.id]?.ore||0;
              const forfait=oreCollab[t.id]?.forfait||0;
              const aForfait=t.modalitaPagamento==="forfait";
              const totale=aForfait?forfait:ore*(t.tariffaOraria||0);
              return(
                <div key={t.id} style={{background:"white",border:`1px solid ${C.border}`,borderRadius:13,marginBottom:9,padding:"12px 15px"}}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
                    <div style={{display:"flex",alignItems:"center",gap:9}}>
                      <input type="checkbox" checked={selPag.has(t.id)} onChange={()=>toggleSelPag(t.id)}
                        title="Somma nel totale selezionati (compreso il resto del suo compenso del mese)" style={{width:18,height:18,cursor:"pointer",accentColor:C.blue}}/>
                      <div style={{width:34,height:34,borderRadius:"50%",background:t.colore+"22",display:"flex",alignItems:"center",justifyContent:"center",
                        fontSize:12,fontWeight:700,color:t.colore}}>{(t.nome[0]||"")}{(t.cognome[0]||"")}</div>
                      <div>
                        <div style={{fontSize:13,fontWeight:600,color:C.text}}>{t.cognome} {t.nome}</div>
                        <div style={{fontSize:11,color:C.textSub}}>{aForfait?"Forfait mensile":`${fmtEuro(t.tariffaOraria||0)}/ora`}</div>
                      </div>
                    </div>
                    <div style={{fontSize:18,fontWeight:700,color:C.greenD}}>{fmtEuro(totale)}</div>
                  </div>
                  {aForfait ? (
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <input type="number" step="1" placeholder="Importo forfait" value={forfait||""}
                        onChange={e=>setOreCollab(prev=>({...prev,[t.id]:{...prev[t.id],forfait:parseFloat(e.target.value)||0}}))}
                        style={{width:110,padding:"7px 9px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:12}}/>
                      <span style={{fontSize:11,color:C.textSub}}>€ forfait in {meseSel.labelFull}</span>
                      <button onClick={()=>salvaForfaitCollaboratore(t.id,oreCollab[t.id]?.forfait||0)}
                        disabled={salvandoOre[t.id]}
                        style={{marginLeft:"auto",padding:"6px 13px",background:"#7C3AED",border:"none",borderRadius:8,
                          fontSize:12,fontWeight:600,color:"white",cursor:"pointer"}}>
                        {salvandoOre[t.id]?"Salvo…":"Salva"}
                      </button>
                    </div>
                  ) : (
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <input type="number" step="0.5" placeholder="Ore nel mese" value={ore||""}
                        onChange={e=>setOreCollab(prev=>({...prev,[t.id]:{...prev[t.id],ore:parseFloat(e.target.value)||0}}))}
                        style={{width:110,padding:"7px 9px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:12}}/>
                      <span style={{fontSize:11,color:C.textSub}}>ore in {meseSel.labelFull}</span>
                      <button onClick={()=>salvaOreCollaboratore(t.id,oreCollab[t.id]?.ore||0)}
                        disabled={salvandoOre[t.id]}
                        style={{marginLeft:"auto",padding:"6px 13px",background:C.green,border:"none",borderRadius:8,
                          fontSize:12,fontWeight:600,color:"white",cursor:"pointer"}}>
                        {salvandoOre[t.id]?"Salvo…":"Salva"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button onClick={()=>window.print()}
          style={{width:"100%",padding:"11px",background:C.greenL,border:`1px solid ${C.green}44`,borderRadius:10,
            fontSize:13,fontWeight:600,color:C.greenD,cursor:"pointer",marginTop:4}}>
          🖨 Stampa / Esporta report {meseSel.labelFull}
        </button>
      </div>
    );
  }

  return(
    <div style={{fontFamily:"'Segoe UI',system-ui,sans-serif",background:C.bg,minHeight:"100vh"}}>
      <div style={{background:"white",borderBottom:`1px solid ${C.border}`,padding:"13px 17px",
        display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div>
          <div style={{fontSize:15,fontWeight:700,color:C.text}}>👨‍🏫 Gestione Istruttori</div>
          <div style={{fontSize:11,color:C.textSub}}>A.S.D. Sempre In Forma · Stagione 2026/27</div>
        </div>
        <div style={{background:C.greenL,border:`1px solid ${C.green}33`,borderRadius:8,padding:"4px 11px",
          fontSize:11,fontWeight:600,color:C.greenD}}>{istruttori.length} istruttori</div>
      </div>

      {/* Filtro istruttore (per calendario) */}
      {tab==="calendario"&&(
        <div style={{background:"white",borderBottom:`1px solid ${C.border}`,padding:"8px 17px"}}>
          <select value={filterInstr} onChange={e=>setFilterInstr(e.target.value)}
            style={{width:"100%",padding:"7px 10px",border:`1px solid ${C.border}`,borderRadius:8,fontSize:12,background:"white",cursor:"pointer"}}>
            <option value="tutti">Tutti gli istruttori</option>
            {istruttori.map(t=><option key={t.id} value={t.id}>{t.cognome} {t.nome}</option>)}
          </select>
        </div>
      )}

      <div style={{background:"white",borderBottom:`1px solid ${C.border}`,padding:"0 17px",display:"flex",gap:0}}>
        {[["istruttori","👥 Istruttori"],["settimana","🗓 Settimana"],["calendario","📅 Calendario"],["recuperi","↩ Recuperi"],["pagamenti","💳 Pagamenti"]].map(([k,l])=>(
          <button key={k} onClick={()=>setTab(k)}
            style={{padding:"11px 15px",border:"none",borderBottom:`2.5px solid ${tab===k?C.green:"transparent"}`,
              background:"transparent",fontSize:12,fontWeight:tab===k?600:400,
              color:tab===k?C.greenD:C.textSub,cursor:"pointer",whiteSpace:"nowrap"}}>
            {l}
          </button>
        ))}
      </div>
      <div style={{maxWidth:tab==="settimana"?1180:800,margin:"0 auto",padding:"14px 13px"}}>
        {tab==="istruttori"&&renderIstruttori()}
        {tab==="settimana"&&<SettimanaIstruttori istruttori={istruttori} corsiDisponibili={corsiDisponibili}/>}
        {tab==="calendario"&&renderCalendario()}
        {tab==="recuperi"&&<RecuperiLezioni/>}
        {tab==="pagamenti"&&renderPagamenti()}
      </div>
    </div>
  );
}
