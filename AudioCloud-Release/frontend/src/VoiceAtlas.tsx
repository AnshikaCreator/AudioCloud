import {useState, useRef, useEffect} from "react";
import "./VoiceAtlas.css";

type Names = Record<string,string>;
type Turn = {start:number; end:number; speaker:string};
type Data = {speakers:string[]; segments:Turn[]; similarity?: (number|null)[][]};

export function validateName(names:Names,id:string,input:string) {
  const clean = (s:string) => s.normalize("NFKC").replace(/\s+/gu," ").trim();
  const key = (s:string) => clean(s).toLowerCase();
  const name = clean(input);
  if (!name) return {error:"Enter a speaker name."};
  if (Object.entries(names).some(([other,label])=>other!==id && key(label)===key(name)))
    return {error:"Another speaker in this recording already uses that name. Choose a different name."};
  return {name};
}

export function Rename({id,names,save}:{id:string;names:Names;save:(name:string)=>void}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [draft,setDraft] = useState("");
  const [error,setError] = useState("");
  return <>
    <button className="va-edit" aria-label={"Rename "+names[id]} onClick={()=>{
      setDraft(names[id]); setError(""); modal.current?.showModal();
      requestAnimationFrame(()=>modal.current?.querySelector("input")?.select());
    }}>{names[id]} <small>Edit</small></button>
    <dialog className="va-dialog" ref={modal} aria-label="Rename speaker">
      <form onSubmit={e=>{
        e.preventDefault();
        const result=validateName(names,id,draft);
        if (!result.name) return setError(result.error || "Enter a speaker name.");
        save(result.name); modal.current?.close();
      }}>
        <label>Speaker name
          <input maxLength={48} value={draft} onChange={e=>{setDraft(e.target.value);setError("")}}/>
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="button" onClick={()=>modal.current?.close()}>Cancel</button>
        <button type="submit">Save name</button>
      </form>
    </dialog>
  </>;
}

export function profiles(data:Data) {
  return data.speakers.map(id=>{
    const turns:Turn[]=[];
    for(const t of data.segments.filter(s=>s.speaker===id && s.end>s.start).sort((a,b)=>a.start-b.start)){
      const last=turns[turns.length-1];
      if(last && last.end>=t.start) last.end=Math.max(last.end,t.end);
      else turns.push({...t});
    }
    const lengths=turns.map(t=>t.end-t.start);
    return {id,turns,total:lengths.reduce((a,b)=>a+b,0),longest:Math.max(0,...lengths)};
  });
}

export default function VoiceAtlas({data,names,save,url,duration,file}:{
  data:Data;names:Names;save:(id:string,name:string)=>void;url:string;duration:number;file:string
}){
  const rows=profiles(data);
  const sum=rows.reduce((a,b)=>a+b.total,0);
  const end=Math.max(duration,1,...data.segments.map(t=>t.end));
  const player=useRef<HTMLAudioElement>(null);
  const [active,setActive]=useState<Turn|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    const audio=player.current;
    if(!audio || !active) return;
    audio.currentTime=active.start;
    let live=true;
    audio.play().catch(()=>{if(live){setError("Preview unavailable. Try playback in Audio Lab.");setActive(null)}});
    const timer=window.setInterval(()=>{
      if(audio.currentTime>=active.end || audio.ended) setActive(null);
    },20);
    return ()=>{live=false;window.clearInterval(timer);audio.pause()};
  },[active]);
  const fmt=(n:number)=>n.toFixed(2)+"s";
  return <section className="va">
    <small>RECORDING / SPEAKER PROFILES</small>
    <h2>Voice Atlas</h2>
    <p>{file} · {fmt(duration)} · {rows.length} speakers</p>
    <audio ref={player} src={url} preload="metadata"/>
    <article>
      <h3>Speaker timeline</h3>
      <p>Select a highlighted turn to hear it in the original recording. Overlapping voices may be audible.</p>
      {rows.map(({id,turns})=><div className="va-track" key={id}>
        <strong>{names[id]}</strong><div>{turns.map(t=>{
          const label=names[id]+" · "+fmt(t.start)+" – "+fmt(t.end);
          return <button key={t.start} title={label} aria-label={label}
            style={{left:100*t.start/end+"%",width:100*(t.end-t.start)/end+"%"}}
            onClick={()=>{setError("");setActive(t)}}/>;
        })}</div>
      </div>)}
      <p>0s — {fmt(end)}</p>
      {active && <button onClick={()=>setActive(null)}>Stop preview · {names[active.speaker]}</button>}
      {error && <p role="alert">{error}</p>}
    </article>
    <div className="va-grid">{rows.map(({id,total,turns,longest},i)=>{
      const share=sum?100*total/sum:0;
      return <article key={id}>
        <small>PROFILE {String(i+1).padStart(2,"0")}</small>
        <h3><Rename id={id} names={names} save={name=>save(id,name)}/></h3>
        <p>{fmt(total)} · {share.toFixed(1)}% of combined speaker time</p>
        <progress max={100} value={share}/>
        <p>{turns.length} {turns.length===1?"turn":"turns"} · Average {fmt(total/(turns.length||1))} · Longest {fmt(longest)}</p>
        {!!turns.length && <button onClick={()=>{setError("");setActive(turns.find(t=>t.end-t.start===longest)!)}}>Play longest turn</button>}
        {total<3 && <p>Needs 3 seconds of speech to compare voices.</p>}
      </article>
    })}</div>
    <article>
      <h3>Voice similarity</h3>
      {rows.length < 2 ? <p>Choose a recording with at least two speakers.</p>
        : rows.filter(r=>r.total>=3).length < 2 ? <>
          {rows.filter(r=>r.total<3).map(r=>
            <p key={r.id}><strong>{names[r.id]}</strong> spoke for only {Math.floor((r.total+1e-9)*1000)/1000} {Math.abs(r.total-1)<1e-9?"second":"seconds"}.</p>)}
          <p>To compare voices, choose a recording where each person speaks for at least 3 seconds.</p>
        </> : !data.similarity ? <p>Generate the transcript again to compare voices.</p> : <>
          <p>The closer the score is to 1, the more alike the voices sound. A score can’t confirm who’s speaking.</p>
          <table><thead><tr><th>Voices</th><th>Similarity</th></tr></thead>
          <tbody>{rows.map((r,i)=>rows.slice(i+1).map((c,k)=>{
            const score=data.similarity?.[i]?.[i+k+1];
            return <tr key={r.id+"-"+c.id}>
              <th>{names[r.id]} &amp; {names[c.id]}</th>
              <td>{r.total<3||c.total<3?"Needs more speech":score?.toFixed(3)??"Unavailable"}</td>
            </tr>;
          }))}</tbody></table>
        </>}
    </article>
  </section>;
}
