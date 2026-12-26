import VoiceAtlas, { Rename } from "./VoiceAtlas";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type SetStateAction,
} from "react";

import {
  AudioLines,
  Activity,
  AudioWaveform,
  BarChart3,
  Bell,
  ChevronDown,
  CircleHelp,
  FileAudio,
  Files,
  Fingerprint,
  FolderSearch,
  Headphones,
  Mic2,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Waves,
  Play,
  Pause,
  LoaderCircle,
  Clock,
  Trash2,
  CheckCircle2,
} from "lucide-react";

import "./App.css";

const API_URL = "http://127.0.0.1:8000";

const navigation = [
  { label: "Overview", icon: Activity },
  { label: "Case Explorer", icon: FolderSearch },
  { label: "Audio Lab", icon: AudioWaveform },
  { label: "Voice Atlas", icon: Fingerprint },
  { label: "Pattern Studio", icon: BarChart3 },
  { label: "Transcript Intelligence", icon: Files },
  { label: "Recording Compare", icon: Waves },
  { label: "Evidence Vault", icon: ShieldCheck },
];

type WaveformPoint = {
  min: number;
  max: number;
};

type AudioAnalysis = {
  duration_seconds: number;
  sample_rate: number;
  channels: number;
  rms_level: number;
  peak_amplitude: number;
  spectral_centroid_mean: number;
  waveform: WaveformPoint[];
};

type TranscriptionWord = {
  word: string;
  start: number;
  end: number;
  speaker?: string | null;
};

type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
  words: TranscriptionWord[];
  speaker?: string | null;
};

type DiarizationResult = {
  similarity?: (number|null)[][];
  speakers: string[];
  speaker_count: number;
  segments: {
    start: number;
    end: number;
    speaker: string;
  }[];
};

type SpeakerIsolationResult = {
  mode: "speech" | "timeline";
  original_seconds: number;
  speech_seconds: number;
  processing_seconds: number;
  speaker: string;
  filename: string;
  duration_seconds: number;
  segments_isolated: number;
  sample_rate: number;
};

type TranscriptionResult = {
  language: string;
  language_probability: number;
  duration: number;
  processing_time: number;
  segments: TranscriptSegment[];
};

// Every recording owns its own workflow data, even when another recording is active.
const defaults = { start:0, end:null as number|null, speed:1, gain:0, noise:0, clarity:false };
type Edit = typeof defaults;
type Recording = {
  edit: Edit;
  editError?: string;
  output?: { url:string; blob:Blob; name:string; settings:Edit };
  id: string;
  file: File;
  url: string;
  savedName: string | null;
  analysis: AudioAnalysis | null;
  transcription: TranscriptionResult | null;
  diarization: DiarizationResult | null;
  speakerNames: Record<string, string>;
  selectedIsolationSpeaker: string;
  mode: "speech" | "timeline";
  isolationResult: SpeakerIsolationResult | null;
  currentTime: number;
  isPlaying: boolean;
  transcriptSearch: string;
  job: "uploading" | "analyzing" | "transcribing" | "isolating" | null;
  errorMessage: string;
  transcriptionError: string;
  isolationError: string;
};

const supportedExtensions = new Set(["wav", "mp3", "flac", "m4a", "ogg", "aac"]);
const maxFileSize = 50 * 1024 * 1024;

function makeRecording(file: File, url: string): Recording {
  return {
    edit:{...defaults}, id: crypto.randomUUID(), file, url,
    savedName: null, analysis: null, transcription: null, diarization: null,
    speakerNames: {}, selectedIsolationSpeaker: "", mode: "speech",
    isolationResult: null, currentTime: 0, isPlaying: false,
    transcriptSearch: "", job: null, errorMessage: "",
    transcriptionError: "", isolationError: "",
  };
}

function recordingStatus(recording: Recording) {
  if (recording.job === "uploading") return "Uploading";
  if (recording.job === "analyzing") return "Analyzing";
  if (recording.job === "transcribing") return "Transcribing";
  if (recording.job === "isolating") return "Extracting voice";
  if (recording.errorMessage) return "Analysis failed";
  if (recording.transcription) return "Transcript ready";
  if (recording.analysis) return "Analyzed";
  return "Awaiting analysis";
}

function fileSizeLabel(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function App() {
  const [activePage, setActivePage] = useState("Overview");
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [importError, setImportError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState("");
  const busyRef = useRef(false);
  const objectUrls = useRef(new Set<string>());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<SVGSVGElement | null>(null);

  const activeRecording = recordings.find((recording) => recording.id === activeId);
  const audioFile = activeRecording?.file ?? null;
  const audioUrl = activeRecording?.url ?? null;
  const analysis = activeRecording?.analysis ?? null;
  // Do not unlock downstream AI modules until basic analysis succeeds.
  const savedName = analysis ? activeRecording?.savedName ?? null : null;
  const transcription = activeRecording?.transcription ?? null;
  const diarization = activeRecording?.diarization ?? null;
  const speakerNames = activeRecording?.speakerNames ?? {};
  const selectedIsolationSpeaker = activeRecording?.selectedIsolationSpeaker ?? "";
  const mode = activeRecording?.mode ?? "speech";
  const isolationResult = activeRecording?.isolationResult ?? null;
  const currentTime = activeRecording?.currentTime ?? 0;
  const isPlaying = activeRecording?.isPlaying ?? false;
  const transcriptSearch = activeRecording?.transcriptSearch ?? "";
  const errorMessage = activeRecording?.errorMessage ?? "";
  const transcriptionError = activeRecording?.transcriptionError ?? "";
  const isolationError = activeRecording?.isolationError ?? "";
  const isProcessing = activeRecording?.job === "uploading" || activeRecording?.job === "analyzing";
  const isTranscribing = activeRecording?.job === "transcribing";
  const isIsolating = activeRecording?.job === "isolating";

  const pendingRecordings = recordings.filter((recording) => !recording.analysis);
  const completedCount = recordings.length - pendingRecordings.length;
  const totalDuration = recordings.reduce((sum, recording) => sum + (recording.analysis?.duration_seconds ?? 0), 0);
  const speakerDetectionCount = recordings.reduce((sum, recording) =>
    sum + (recording.diarization?.speaker_count ?? Object.keys(recording.speakerNames).length), 0);
  const detectedCount = recordings.filter(recording => recording.transcription !== null).length;

  // Bind every update to a recording ID. Out-of-order responses cannot overwrite
  // a different recording when the user switches tabs or active recordings.
  const updateRecording = (id: string, update: Partial<Recording> | ((recording: Recording) => Partial<Recording>)) => {
    setRecordings(old => old.map(recording => recording.id === id
      ? { ...recording, ...(typeof update === "function" ? update(recording) : update) }
      : recording));
  };

  const setField = <K extends keyof Recording>(key: K, next: SetStateAction<Recording[K]>) => {
    if (!activeId) return;
    updateRecording(activeId, recording => ({
      [key]: typeof next === "function"
        ? (next as (previous: Recording[K]) => Recording[K])(recording[key])
        : next,
    } as Partial<Recording>));
  };

  const setSpeakerNames = (next: SetStateAction<Record<string, string>>) => setField("speakerNames", next);
  const setSelectedIsolationSpeaker = (next: string) => setField("selectedIsolationSpeaker", next);
  const setMode = (next: Recording["mode"]) => setField("mode", next);
  const setIsolationError = (next: string) => setField("isolationError", next);
  const setIsolationResult = (next: SpeakerIsolationResult | null) => setField("isolationResult", next);
  const setTranscriptSearch = (next: string) => setField("transcriptSearch", next);
  const setCurrentTime = (next: number) => setField("currentTime", next);
  const setIsPlaying = (next: boolean) => setField("isPlaying", next);

  // Keep all imported URLs valid until explicitly removed or the app unmounts.
  // Switching recordings must not revoke the previous recording's URL.
  useEffect(() => {
    const urls = objectUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const selectRecording = (id: string) => {
    if (id === activeId) return;
    audioRef.current?.pause();
    if (activeId) updateRecording(activeId, { isPlaying: false });
    setActiveId(id);
  };

  const handleFileSelection = (files: File[]) => {
    if (!files.length) return;
    const errors: string[] = [];
    const imported: Recording[] = [];
    for (const file of files) {
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!file.name.includes(".") || !supportedExtensions.has(extension)) {
        errors.push(`${file.name}: unsupported audio format.`);
        continue;
      }
      if (file.size === 0 || file.size > maxFileSize) {
        errors.push(`${file.name}: ${file.size === 0 ? "empty file" : "exceeds 50 MB"}.`);
        continue;
      }
      const url = URL.createObjectURL(file);
      objectUrls.current.add(url);
      imported.push(makeRecording(file, url));
    }
    setImportError(errors.join(" "));
    if (imported.length) {
      setRecordings(old => [...old, ...imported]);
      if (!activeId) setActiveId(imported[0].id);
    }
  };

  const removeRecording = (id: string) => {
    if (busyRef.current) return;
    const recording = recordings.find(item => item.id === id);
    if (!recording) return;
    if (recording.analysis || recording.savedName) {
      if (!window.confirm(`Remove "${recording.file.name}" and its results from this workspace? The uploaded backend file will remain on disk.`)) return;
    }
    if (id === activeId) {
      audioRef.current?.pause();
      setActiveId(recordings.find(item => item.id !== id)?.id ?? null);
    }
    setRecordings(old => old.filter(item => item.id !== id));
    if (recording.output) { URL.revokeObjectURL(recording.output.url); objectUrls.current.delete(recording.output.url); }
    URL.revokeObjectURL(recording.url);
    objectUrls.current.delete(recording.url);
  };

  // Serialize expensive backend work; the UI remains browsable on a CPU-only machine.
  const beginJob = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  };

  const finishJob = () => {
    busyRef.current = false;
    setBusy(false);
    setBatchProgress("");
  };

  // A failed analysis retries against its already uploaded file, not a duplicate upload.
  const analyzeRecording = async (recording: Recording) => {
    const id = recording.id;
    let uploadedName = recording.savedName;
    updateRecording(id, { job: uploadedName ? "analyzing" : "uploading", errorMessage: "" });
    try {
      if (!uploadedName) {
        const formData = new FormData();
        formData.append("file", recording.file);
        const uploadResponse = await fetch(`${API_URL}/api/audio/upload`, {
          method: "POST", body: formData,
        });
        const uploadResult = await uploadResponse.json();
        if (!uploadResponse.ok) throw new Error(uploadResult.detail || "Audio upload failed.");
        if (typeof uploadResult.file?.saved_name !== "string" || !uploadResult.file.saved_name) {
          throw new Error("Upload response did not contain a filename.");
        }
        uploadedName = uploadResult.file.saved_name as string;
        updateRecording(id, { savedName: uploadedName, job: "analyzing" });
      }
      const response = await fetch(`${API_URL}/api/audio/analyze/${encodeURIComponent(uploadedName)}`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Audio analysis failed.");
      if (!result.analysis || !Array.isArray(result.analysis.waveform) || !result.analysis.waveform.length ||
          !Number.isFinite(result.analysis.duration_seconds)) {
        throw new Error("The backend returned invalid analysis data.");
      }
      updateRecording(id, { analysis: result.analysis });
    } catch (error) {
      updateRecording(id, { errorMessage: errorText(error, "Audio processing failed.") });
    } finally {
      updateRecording(id, { job: null });
    }
  };

  const handleUploadAndAnalyze = async () => {
    if (!activeRecording || activeRecording.analysis || !beginJob()) return;
    try {
      await analyzeRecording(activeRecording);
    } finally {
      finishJob();
    }
  };

  const handleAnalyzeAll = async () => {
    const queue = [...pendingRecordings];
    if (!queue.length || !beginJob()) return;
    try {
      for (let index = 0; index < queue.length; index++) {
        setBatchProgress(`${index + 1} of ${queue.length}: ${queue[index].file.name}`);
        // Each failure is caught per recording, so remaining items can continue.
        await analyzeRecording(queue[index]);
      }
    } finally {
      finishJob();
    }
  };

  const handleTranscribe = async () => {
    if (!activeId || !savedName || !beginJob()) return;
    const recordingId = activeId;
    const sourceName = savedName;
    updateRecording(recordingId, { job: "transcribing", transcriptionError: "" });

    try {
      const requestStart = performance.now();
      const response = await fetch(
        `${API_URL}/api/audio/transcribe/${encodeURIComponent(sourceName)}`,
        { method: "POST" }
      );
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.detail || "Transcription and speaker analysis could not be completed.");
      }

      const transcriptionResult = result.transcription as TranscriptionResult;
      const diarizationResult = (result.diarization ?? null) as DiarizationResult | null;
      if (!Array.isArray(transcriptionResult?.segments)) {
        throw new Error("The backend response did not contain a valid transcript.");
      }
      const speakerIds = diarizationResult?.speakers?.length
        ? diarizationResult.speakers
        : Array.from(new Set(transcriptionResult.segments.flatMap(segment => [
            ...(segment.speaker ? [segment.speaker] : []),
            ...segment.words.map(word => word.speaker).filter((speaker): speaker is string => Boolean(speaker)),
          ])));
      const processingTime = (performance.now() - requestStart) / 1000;
      updateRecording(recordingId, recording => ({
        transcription: { ...transcriptionResult, processing_time: processingTime },
        diarization: diarizationResult,
        speakerNames: Object.fromEntries(speakerIds.map((id, index) => [id, recording.speakerNames[id] ?? `Speaker ${index + 1}`])),
        selectedIsolationSpeaker: speakerIds.includes(recording.selectedIsolationSpeaker)
          ? recording.selectedIsolationSpeaker : speakerIds[0] ?? "",
        isolationError: "",
        isolationResult: null,
      }));
    } catch (error) {
      // Keep any previously successful transcript available on failure.
      updateRecording(recordingId, { transcriptionError: errorText(error, "Something went wrong while generating the transcript.") });
    } finally {
      updateRecording(recordingId, { job: null });
      finishJob();
    }
  };

  const handleIsolateSpeaker = async () => {
    if (!activeId || !savedName || !selectedIsolationSpeaker || !beginJob()) return;
    const recordingId = activeId;
    const sourceName = savedName;
    updateRecording(recordingId, { job: "isolating", isolationError: "" });
    try {
      const params = new URLSearchParams({ speaker_id: selectedIsolationSpeaker, mode });
      const response = await fetch(
        `${API_URL}/api/audio/isolate/${encodeURIComponent(sourceName)}?${params.toString()}`,
        { method: "POST" }
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Speaker isolation failed.");
      if (result.isolation?.mode !== mode) throw new Error("Check the extraction mode in backend/main.py.");
      updateRecording(recordingId, { isolationResult: result.isolation });
    } catch (error) {
      updateRecording(recordingId, { isolationError: errorText(error, "Something went wrong during speaker isolation.") });
    } finally {
      updateRecording(recordingId, { job: null });
      finishJob();
    }
  };

  const seekToTime = (time: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.currentTime = Math.max(0, time);
    setCurrentTime(audio.currentTime);
  };

  const downloadTranscript = (format: "txt" | "srt") => {
    if (!transcription) return;

    let content = "";

    if (format === "txt") {
      content = transcription.segments
        .map((segment) => {
          const speaker = segment.speaker
            ? `${speakerNames[segment.speaker] ?? segment.speaker}: `
            : "";
          return `[${formatTime(segment.start)}] ${speaker}${segment.text}`;
        })
        .join("\n");
    } else {
      content = transcription.segments
        .map((segment, index) => {
          return [
            String(index + 1),
            `${formatSrtTime(segment.start)} --> ${formatSrtTime(segment.end)}`,
            `${segment.speaker ? `[${speakerNames[segment.speaker] ?? segment.speaker}] ` : ""}${segment.text}`,
          ].join("\n");
        })
        .join("\n\n");
    }

    const blob = new Blob([content], {
      type: format === "srt" ? "text/plain;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${audioFile?.name.replace(/\.[^.]+$/, "") ?? "audiocloud"}-transcript.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const togglePlayback = () => {
    const audio = audioRef.current;

    if (!audio) return;

    if (audio.paused) {
      void audio.play().catch(() => setIsPlaying(false));
    } else {
      audio.pause();
    }
  };

  const seekAudio = (
    event: MouseEvent<SVGSVGElement>
  ) => {
    const audio = audioRef.current;
    const waveform = waveformRef.current;

    if (!audio || !waveform || !audio.duration) {
      return;
    }

    const rect = waveform.getBoundingClientRect();

    const clickPosition = event.clientX - rect.left;

    const percentage = Math.max(
      0,
      Math.min(1, clickPosition / rect.width)
    );

    audio.currentTime = percentage * audio.duration;

    setCurrentTime(audio.currentTime);
  };

  const [labTab, setLabTab] = useState<"edit" | "isolate">("edit");
  const [labProgress, setLabProgress] = useState("");
  const ready = recordings.filter(r => r.analysis && r.savedName);
  const duration = analysis?.duration_seconds ?? 0;
  const edit = activeRecording?.edit ?? defaults;
  const stop = edit.end ?? duration;
  const validRange = stop > edit.start && stop <= duration;
  const output = activeRecording?.output;
  const changed = output && JSON.stringify(output.settings) !== JSON.stringify(edit);
  const changeEdit = (patch: Partial<Edit>) => {
    if (activeId && !busy) updateRecording(activeId, {edit:{...edit,...patch}, editError:""});
  };
  const renderAudio = async (batch: boolean) => {
    if (!activeRecording || !analysis || !validRange || !beginJob()) return;
    const queue = batch ? ready : [activeRecording];
    document.querySelectorAll<HTMLAudioElement>(".lab audio").forEach(a=>a.pause());
    let failures = 0;
    try {
      for (const [index, item] of queue.entries()) {
        const settings = {...item.edit, speed:edit.speed, gain:edit.gain, noise:edit.noise, clarity:edit.clarity};
        setLabProgress(`Processing ${index+1}/${queue.length} · ${item.file.name}`);
        updateRecording(item.id,{edit:settings,editError:""});
        try {
          const length = item.analysis!.duration_seconds;
          if ((settings.end ?? length) <= settings.start || (settings.end ?? length) > length)
            throw new Error("Check this recording’s trim points.");
          const res = await fetch(`${API_URL}/api/audio/edit/${encodeURIComponent(item.savedName!)}`,{
            method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(settings)
          });
          if (!res.ok) {
            const data = await res.json().catch(()=>null);
            throw new Error(typeof data?.detail === "string" ? data.detail : "Render failed. Check the backend.");
          }
          const blob = await res.blob();
          if (!blob.type.startsWith("audio/") || blob.size <= 44) throw new Error("Empty audio response.");
          const url = URL.createObjectURL(blob);
          objectUrls.current.add(url);
          const name = item.file.name.replace(/\.[^.]+$/, "") + "-edited.wav";
          updateRecording(item.id,{output:{url,blob,name,settings}});
          if (item.output) {
            URL.revokeObjectURL(item.output.url);
            objectUrls.current.delete(item.output.url);
          }
        } catch (err) {
          failures++;
          updateRecording(item.id,{editError:errorText(err,"Render failed.")});
        }
      }
    } finally {
      setLabProgress(batch ? `${queue.length-failures} rendered · ${failures} failed` : "");
      finishJob();
    }
  };

  const renderPageContent = () => {
    switch (activePage) {
      case "Overview":
        return null;

      case "Case Explorer":
        return (
          <div className="module-placeholder">
            <h2>Case Explorer</h2>
            <p>
              Explore your recordings and investigation cases.
            </p>
          </div>
        );

      case "Audio Lab":
        return (
          <>
            <div className="lab-tabs">
              <button aria-pressed={labTab==="edit"} onClick={()=>setLabTab("edit")}>Editing &amp; Enhancement</button>
              <button aria-pressed={labTab==="isolate"} onClick={()=>setLabTab("isolate")}>Speaker Isolation</button>
            </div>
            {labTab==="edit" ? (
              <section className="lab" onPlayCapture={event=>{
                event.currentTarget.querySelectorAll("audio").forEach(player=>{if(player!==event.target) player.pause()});
              }}>
                {!analysis || !activeRecording ? <div className="panel">
                  <h2>Choose an analyzed recording</h2>
                  <button className="primary-button" onClick={()=>setActivePage("Overview")}>Open Overview</button>
                </div> : <>
                  <div className="panel">
                    <div className="panel-heading"><div><span className="section-kicker">TRIM · SECONDS</span>
                      <h3>{activeRecording.file.name}</h3></div>
                      <button className="text-button" disabled={busy} onClick={()=>changeEdit(defaults)}>Reset settings</button>
                    </div>
                    <svg className="lab-wave" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label="Highlighted trim range">
                      {analysis.waveform.map((p,i)=><line key={i} x1={i*1000/analysis.waveform.length} x2={i*1000/analysis.waveform.length}
                        y1={49-45*p.max} y2={51-45*p.min} stroke={i/analysis.waveform.length*duration>=edit.start && i/analysis.waveform.length*duration<=stop?"#dfbf76":"#564d3b"} strokeWidth={750/analysis.waveform.length}/>)}
                      {[edit.start,stop].map((t,i)=><path key={i} d={`M${1000*t/(duration||1)} 0v100`} stroke="#fff1be" strokeWidth="2"/>)}
                    </svg>
                    <fieldset disabled={busy}>
                      {(["start","end"] as const).map(k=><div className="lab-line" key={k}>
                        <span>{k==="start"?"Start":"End"}</span>
                        <input aria-label={k+" slider"} type="range" min={0} max={duration} step="any" value={edit[k]??duration}
                          onChange={e=>changeEdit({[k]:Math.min(duration,Math.round(+e.target.value*1000)/1000)})}/>
                        <input type="number" aria-label={k+" seconds"} min={0} max={duration} step="any" value={edit[k]??duration}
                          onChange={e=>changeEdit({[k]:Math.max(0,Math.min(duration,+e.target.value))})}/>
                      </div>)}
                    </fieldset>
                    <p>{validRange ? `Estimated output length · ${((stop-edit.start)/edit.speed).toFixed(2)} seconds` : "Choose an end time after the start."}</p>
                  </div>
                  <div className="panel">
                    <h3>Sound adjustments</h3>
                    <fieldset disabled={busy}>
                      {([["speed","Speed",0.5,2,0.05,"×"],["gain","Volume",-24,12,1," dB"],["noise","Noise reduction",0,20,1," dB"]] as const).map(([key,label,min,max,step,unit])=>
                        <label className="lab-line" key={key}>{label}
                          <input type="range" min={min} max={max} step={step} value={edit[key]} onChange={e=>changeEdit({[key]:+e.target.value})}/>
                          <strong>{key==="noise"&&!edit.noise?"Off":edit[key]+unit}</strong>
                        </label>)}
                      <label><input type="checkbox" checked={edit.clarity} onChange={e=>changeEdit({clarity:e.target.checked})}/> Enhance speech clarity</label>
                    </fieldset>
                    <p>Clarity reduces low rumble and lifts speech frequencies. Noise reduction works best on steady hiss.</p>
                    <div className="audio-actions">
                      <button className="primary-button" disabled={busy||!validRange} onClick={()=>void renderAudio(false)}>Render edited WAV</button>
                      {ready.length>1 && <button className="secondary-button" disabled={busy||!validRange} onClick={()=>{
                        if(window.confirm("Apply these sound adjustments to all analyzed recordings? Each keeps its own trim range. Successful renders replace previous previews.")) void renderAudio(true);
                      }}>Apply to all analyzed ({ready.length})</button>}
                    </div>
                    <p role="status">{labProgress}</p>
                    {activeRecording.editError && <div className="error-message" role="alert">{activeRecording.editError}</div>}
                  </div>
                  <div className="panel">
                    <h3>Compare playback</h3>
                    <div className="lab-pair">
                      <div>Original · full recording<audio controls src={activeRecording.url}/></div>
                      <div>Last render {changed && "· settings changed"}
                        {output ? <><audio controls key={output.url} src={output.url}/>
                          <a download={output.name} href={output.url}>Download WAV</a>
                          {output.blob.size<=maxFileSize ? <button className="text-button" disabled={busy} onClick={()=>{
                            handleFileSelection([new File([output.blob],output.name,{type:"audio/wav"})]);
                            setActivePage("Overview");
                          }}>Add copy to Overview</button> : <p>Above the 50 MB import limit. Trim a shorter clip to reuse it.</p>}
                        </> : <p>Render a WAV to preview your edits.</p>}
                      </div>
                    </div>
                  </div>
                  {ready.length>1 && <div className="panel"><h3>Rendered files</h3>
                    {ready.map(r=><div key={r.id} className="lab-row"><button className="text-button" onClick={()=>selectRecording(r.id)}>{r.file.name}</button>
                      {r.editError && <span>Failed · {r.editError}</span>}
                      {r.output ? <a download={r.output.name} href={r.output.url}>Download last WAV</a> : !r.editError && "Pending"}</div>)}
                  </div>}
                </>}
              </section>
            ) : (
          <section className="speaker-isolation-workspace">
            <div className="speaker-isolation-heading">
              <div>
                <span className="section-kicker">AUDIO PROCESSING LAB</span>
                <h2>Speaker Isolation</h2>
                <p>
                  Identify individual speakers and extract their speech
                  from the uploaded recording.
                </p>
              </div>

              <span className="isolation-status">
                {savedName ? "RECORDING LOADED" : "AWAITING RECORDING"}
              </span>
            </div>

            <div className="isolation-recording-panel">
              <div>
                <span className="section-kicker">SOURCE RECORDING</span>
                <h3>{audioFile?.name ?? "No recording selected"}</h3>
                <p>
                  {savedName
                    ? "Your recording is uploaded and ready for speaker analysis."
                    : "Upload and analyse a recording from the Overview workspace first."}
                </p>
              </div>
            </div>

            {!savedName && (
              <div className="isolation-empty-state">
                <h3>No recording available</h3>
                <p>
                  Go to Overview, select an audio file and complete
                  the upload and analysis process.
                </p>
                <button
                  type="button"
                  onClick={() => setActivePage("Overview")}
                >
                  Go to Overview
                </button>
              </div>
            )}

            {savedName && !diarization && (
              <div className="isolation-empty-state">
                <h3>Speaker identification required</h3>
                <p>
                  First identify the speakers in your recording.
                  AudioCloud will generate the transcript and speaker analysis.
                </p>

                <button
                  type="button"
                  onClick={handleTranscribe}
                  disabled={busy}
                >
                  {isTranscribing
                    ? "Identifying speakers..."
                    : "Identify speakers"}
                </button>

                {transcriptionError && (
                  <p className="isolation-error">{transcriptionError}</p>
                )}
              </div>
            )}

            {savedName && diarization && (
              <>
                <div className="isolation-section-heading">
                  <div>
                    <span className="section-kicker">SPEAKER DETECTION</span>
                    <h3>Detected Speakers</h3>
                  </div>

                  <span className="isolation-count">
                    {diarization.speaker_count} SPEAKERS
                  </span>
                </div>

                <div className="isolation-speaker-grid">
                  {diarization.speakers.map((speaker, index) => (
                    <button
                      type="button"
                      key={speaker}
                      disabled={isIsolating}
                      className={`isolation-speaker-card ${
                        selectedIsolationSpeaker === speaker ? "selected" : ""
                      }`}
                      onClick={() => {
                        setSelectedIsolationSpeaker(speaker);
                        setIsolationError("");
                        setIsolationResult(null);
                      }}
                    >
                      <span className="isolation-speaker-number">
                        SPEAKER 0{index + 1}
                      </span>

                      <strong>
                        {speakerNames[speaker] ?? speaker}
                      </strong>

                      <span className="isolation-speaker-id">
                        {speaker}
                      </span>

                      <span className="isolation-speaker-selection">
                        {selectedIsolationSpeaker === speaker
                          ? "SELECTED"
                          : "SELECT SPEAKER"}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="isolation-action-panel">
                  <div>
                    <span className="section-kicker">EXTRACTION CONTROL</span>
                    <h3>Extraction mode</h3>
                    <div role="group" aria-label="Extraction mode" style={{display:"flex", gap:8, flexWrap:"wrap"}}>
                      {(["speech", "timeline"] as const).map(option => (
                        <button type="button" key={option} disabled={isIsolating}
                          aria-pressed={mode === option}
                          onClick={() => {setMode(option); setIsolationResult(null); setIsolationError("");}}
                          style={{border:"1px solid #b59a55", borderRadius:6, padding:"9px 14px",
                            cursor:"pointer", background:mode === option ? "#b59a55" : "transparent",
                            color:mode === option ? "#100f0d" : "#e8d6aa"}}>
                          {option === "speech" ? "Speech Only" : "Preserve Timeline"}
                        </button>
                      ))}
                    </div>
                    <p>{mode === "speech" ? "Join this speaker’s turns and skip the gaps." :
                      "Mute other intervals and keep the original timing."} Overlapping voices may remain.</p>
                  </div>

                  <button
                    type="button"
                    className="isolation-run-button"
                    onClick={handleIsolateSpeaker}
                    disabled={!selectedIsolationSpeaker || busy}
                  >
                    {isIsolating
                      ? "Processing audio..."
                      : "Extract Selected Voice"}
                  </button>
                </div>

                {isolationError && (
                  <div className="isolation-error">
                    {isolationError}
                  </div>
                )}

                {isolationResult && (
                  <div className="isolation-result-panel">
                    <span className="section-kicker">ISOLATION COMPLETE</span>
                    <h3>
                      {speakerNames[isolationResult.speaker] ??
                        isolationResult.speaker}
                    </h3>

                    <p>Original {isolationResult.original_seconds.toFixed(2)}s · Speech {isolationResult.speech_seconds.toFixed(2)}s · Extracted in {isolationResult.processing_seconds.toFixed(2)}s</p>
                    <div className="isolation-result-stats">
                      <div>
                        <strong>
                          {isolationResult.segments_isolated}
                        </strong>
                        <span>Speech segments</span>
                      </div>

                      <div>
                        <strong>
                          {isolationResult.duration_seconds.toFixed(2)}s
                        </strong>
                        <span>Audio duration</span>
                      </div>

                      <div>
                        <strong>
                          {(isolationResult.sample_rate / 1000).toFixed(1)} kHz
                        </strong>
                        <span>Sample rate</span>
                      </div>
                    </div>

                    <audio
                      className="isolation-audio-player"
                      controls
                      src={`${API_URL}/api/audio/isolated/${encodeURIComponent(
                        isolationResult.filename
                      )}`}
                    />

                    <a
                      className="isolation-download-link"
                      href={`${API_URL}/api/audio/isolated/${encodeURIComponent(
                        isolationResult.filename
                      )}`}
                      download={isolationResult.filename}
                    >
                      Download isolated audio
                    </a>
                  </div>
                )}
              </>
            )}
          </section>
            )}
          </>
        );

      case "Voice Atlas":
        if (!audioUrl || !diarization?.speakers.length || !transcription) return (
          <section className="va"><h2>Voice Atlas</h2><article>
            <p>{!savedName ? "Upload a recording to begin." : isTranscribing ? "Identifying speakers…" : transcription ? "No speakers detected. Try another recording." : "Generate a transcript to identify the speakers."}</p>
            <button onClick={()=>setActivePage(savedName && !transcription ? "Transcript Intelligence":"Overview")}>{savedName && !transcription ? "Open Transcript Intelligence":"Open Overview"}</button>
          </article></section>
        );
        return <VoiceAtlas data={diarization} names={speakerNames} file={audioFile?.name ?? "Recording"}
          duration={transcription.duration} url={audioUrl}
          save={(id,name)=>setSpeakerNames(old=>({...old,[id]:name}))}/>;

      case "Pattern Studio":
        return (
          <div className="module-placeholder">
            <h2>Pattern Studio</h2>
            <p>
              Discover patterns in audio recordings.
            </p>
          </div>
        );

      case "Transcript Intelligence":
        return (
          <section className="transcript-workspace">
            <div className="transcript-page-heading">
              <div>
                <span className="section-kicker">SPEECH INTELLIGENCE</span>
                <h2>Transcript Intelligence</h2>
                <p>
                  Generate searchable, timestamped speech transcripts from your recording.
                </p>
              </div>
              <button
                className="primary-button"
                onClick={handleTranscribe}
                disabled={!savedName || busy}
              >
                {isTranscribing ? (
                  <>
                    <LoaderCircle size={17} className="spin-icon" />
                    Transcribing...
                  </>
                ) : (
                  <>
                    <Mic2 size={17} />
                    {transcription ? "Regenerate transcript" : "Generate transcript"}
                  </>
                )}
              </button>
            </div>

            {!savedName && (
              <div className="panel transcript-empty">
                <div className="empty-icon"><FileAudio size={22} /></div>
                <h3>No recording uploaded</h3>
                <p>Go to Overview, select an audio file, and choose Upload & Analyze.</p>
                <button className="text-button" onClick={() => setActivePage("Overview")}>
                  Go to Overview
                </button>
              </div>
            )}

            {savedName && !transcription && (
              <div className="panel transcript-empty">
                <div className="empty-icon"><AudioLines size={22} /></div>
                <h3>Your recording is ready for transcription</h3>
                <p>
                  AudioCloud will detect the spoken language and generate segment
                  and word-level timestamps. Processing time depends on recording length.
                </p>
                {transcriptionError && (
                  <div className="error-message">{transcriptionError}</div>
                )}
              </div>
            )}

            {transcription && (
              <>
                <div className="transcript-stats-grid">
                  <div className="transcript-stat">
                    <span>Detected language</span>
                    <strong>{transcription.language.toUpperCase()}</strong>
                  </div>
                  <div className="transcript-stat">
                    <span>Language confidence</span>
                    <strong>{(transcription.language_probability * 100).toFixed(1)}%</strong>
                  </div>
                  <div className="transcript-stat">
                    <span>Transcript segments</span>
                    <strong>{transcription.segments.length}</strong>
                  </div>
                  <div className="transcript-stat">
                    <span>Total request time</span>
                    <strong>{transcription.processing_time.toFixed(1)} sec</strong>
                  </div>
                </div>

                <div className="panel transcript-panel">
                  <div className="transcript-audio-controls">
                    <button
                      className="play-button"
                      onClick={togglePlayback}
                      aria-label={isPlaying ? "Pause audio" : "Play audio"}
                    >
                      {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                    </button>
                    <span className="time-display">{formatTime(currentTime)}</span>
                    <input
                      className="transcript-progress"
                      type="range"
                      min="0"
                      max={transcription.duration || 1}
                      step="0.05"
                      value={Math.min(currentTime, transcription.duration)}
                      onChange={(event) => seekToTime(Number(event.target.value))}
                      aria-label="Seek through audio"
                    />
                    <span className="time-display">
                      {formatTime(transcription.duration)}
                    </span>
                  </div>

                  <div className="panel-heading transcript-panel-heading">
                    <div>
                      <span className="section-kicker">TIMESTAMPED SPEECH</span>
                      <h3>Transcript viewer</h3>
                    </div>
                    <div className="transcript-export-actions">
                      <span className="transcript-speaker-count">
                        <span className="speaker-count-dot" />
                        {diarization?.speaker_count ?? Object.keys(speakerNames).length} {((diarization?.speaker_count ?? Object.keys(speakerNames).length) === 1) ? "speaker" : "speakers"}
                      </span>
                      <button className="text-button" onClick={() => downloadTranscript("txt")}>
                        Export TXT
                      </button>
                      <button className="text-button" onClick={() => downloadTranscript("srt")}>
                        Export SRT
                      </button>
                    </div>
                  </div>

                  <div className="transcript-search">
                    <Search size={17} />
                    <input
                      type="search"
                      value={transcriptSearch}
                      onChange={(event) => setTranscriptSearch(event.target.value)}
                      placeholder="Search words or phrases in this transcript..."
                    />
                    {transcriptSearch && (
                      <button
                        className="transcript-clear-search"
                        onClick={() => setTranscriptSearch("")}
                        aria-label="Clear transcript search"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <div className="transcript-list">
                    {transcription.segments
                      .filter((segment) =>
                        segment.text.toLowerCase().includes(transcriptSearch.trim().toLowerCase())
                      )
                      .map((segment, segmentIndex) => {
                        const segmentIsActive =
                          currentTime >= segment.start && currentTime <= segment.end;

                        return (
                          <div
                            className={`transcript-segment ${segmentIsActive ? "active" : ""}`}
                            key={`${segment.start}-${segmentIndex}`}
                          >
                            <button
                              className="transcript-timestamp"
                              onClick={() => seekToTime(segment.start)}
                              title="Jump to this segment"
                            >
                              {formatTime(segment.start)}
                            </button>
                            <div className="transcript-segment-content">
                              {(() => {
                                const speakerId =
                                  segment.speaker ??
                                  segment.words.find((word) => word.speaker)?.speaker;
                                if (!speakerId) return null;
                                
                                const speakerNumber = Math.max(
                                  1,
                                  Object.keys(speakerNames).indexOf(speakerId) + 1
                                );
                                return (
                                  <div className={`transcript-speaker-chip speaker-tone-${((speakerNumber - 1) % 4) + 1}`}>
                                    <span className="speaker-chip-avatar">{speakerNumber}</span>
                                    <Rename id={speakerId} names={speakerNames}
                                      save={name=>setSpeakerNames(old=>({...old,[speakerId]:name}))}/>
                                  </div>
                                );
                              })()}
                              {segment.words.length > 0 ? (
                                <p className="transcript-words">
                                  {segment.words.map((word, wordIndex) => {
                                    const isActive =
                                      currentTime >= word.start && currentTime < word.end;
                                    return (
                                      <button
                                        key={`${word.start}-${wordIndex}`}
                                        className={`transcript-word ${isActive ? "active" : ""}`}
                                        onClick={() => seekToTime(word.start)}
                                        title={`Jump to ${formatTime(word.start)}`}
                                      >
                                        {word.word}
                                      </button>
                                    );
                                  })}
                                </p>
                              ) : (
                                <button
                                  className="transcript-segment-text"
                                  onClick={() => seekToTime(segment.start)}
                                >
                                  {segment.text}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                    {transcription.segments.filter((segment) =>
                      segment.text.toLowerCase().includes(transcriptSearch.trim().toLowerCase())
                    ).length === 0 && (
                      <div className="transcript-no-results">
                        No transcript segments match “{transcriptSearch}”.
                      </div>
                    )}
                  </div>

                  <div className="transcript-footnote">
                    Select any word or timestamp to seek the audio. Word timing is model-generated
                    and may not be perfectly aligned in every recording.
                  </div>
                </div>
              </>
            )}

            {transcriptionError && transcription && (
              <div className="error-message">{transcriptionError}</div>
            )}
          </section>
        );

      case "Recording Compare":
        return (
          <div className="module-placeholder">
            <h2>Recording Compare</h2>
            <p>
              Compare multiple audio recordings.
            </p>
          </div>
        );

      case "Evidence Vault":
        return (
          <div className="module-placeholder">
            <h2>Evidence Vault</h2>
            <p>
              Manage your audio evidence securely.
            </p>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <AudioLines size={25} />
          </div>

          <div>
            <h1>AudioCloud</h1>
            <span>INTELLIGENCE PLATFORM</span>
          </div>
        </div>

        <button className="workspace-select">
          <div className="workspace-icon">AC</div>

          <div className="workspace-text">
            <strong>Research Workspace</strong>
            <span>Personal environment</span>
          </div>

          <ChevronDown size={15} />
        </button>

        <div className="nav-heading">WORKSPACE</div>

        <nav className="navigation">
          {navigation.map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.label}
                className={`nav-item ${
                  activePage === item.label ? "active" : ""
                }`}
                onClick={() => {audioRef.current?.pause(); setActivePage(item.label)}}
              >
                <Icon size={18} strokeWidth={1.7} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="system-status">
            <span className="status-dot" />
            <span>Local environment</span>
            <span className="status-label">READY</span>
          </div>

          <button className="nav-item">
            <Settings size={18} />
            <span>Settings</span>
          </button>

          <button className="nav-item">
            <CircleHelp size={18} />
            <span>Help & Documentation</span>
          </button>

          <div className="profile">
            <div className="profile-avatar">AC</div>

            <div>
              <strong>AudioCloud Analyst</strong>
              <span>Local account</span>
            </div>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{activePage}</strong>
          </div>

          <div className="topbar-actions">
            <div className="local-badge">
              <span className="status-dot" />
              Local mode
            </div>

            <button className="icon-button" aria-label="Search">
              <Search size={18} />
            </button>

            <button
              className="icon-button"
              aria-label="Notifications"
            >
              <Bell size={18} />
            </button>
          </div>
        </header>

        <div className="page-content">
          {activePage !== "Overview" && recordings.length > 0 && (
            <div className="recording-context">
              <FileAudio size={18} aria-hidden="true" />
              <label htmlFor="active-recording">Active recording</label>
              <select id="active-recording" value={activeId ?? ""} onChange={event => selectRecording(event.target.value)}>
                {recordings.map(recording => (
                  <option key={recording.id} value={recording.id}>
                    {recording.file.name} · {recordingStatus(recording)}
                  </option>
                ))}
              </select>
              {busy && <span className="recording-context-busy"><LoaderCircle size={14} className="spin-icon" /> Processing</span>}
            </div>
          )}
          {audioUrl && (
            <audio
              key={activeId}
              ref={audioRef}
              src={audioUrl}
              preload="metadata"
              onLoadedMetadata={(event) => {
                if (Number.isFinite(event.currentTarget.duration)) {
                  event.currentTarget.currentTime = Math.min(currentTime, event.currentTarget.duration);
                }
              }}
              onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
              onEnded={() => setIsPlaying(false)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
            />
          )}
          {activePage === "Overview" ? (
            <>
              <section className="welcome-section">
                <div>
                  <div className="eyebrow">
                    <Sparkles size={14} />
                    AUDIO INTELLIGENCE WORKSPACE
                  </div>

                  <h2>
                    Understand the signal.
                    <br />
                    <span>Discover the patterns.</span>
                  </h2>

                  <p>
                    A unified environment for audio analysis,
                    voice exploration and speech intelligence.
                  </p>
                </div>

                <button className="primary-button" type="button" onClick={() => fileInputRef.current?.click()}>
                  <Plus size={17} />
                  Add recordings
                </button>
              </section>

              <section className="metrics-grid">
                <MetricCard icon={<FileAudio size={19} />} label="Audio files"
                  value={String(recordings.length)} note={`${recordings.filter(r => r.savedName).length} uploaded to backend`} />
                <MetricCard icon={<CheckCircle2 size={19} />} label="Analyzed recordings"
                  value={String(completedCount)} note={`${pendingRecordings.length} awaiting or requiring analysis`} />
                <MetricCard icon={<Clock size={19} />} label="Analyzed duration"
                  value={formatTime(totalDuration)} note="Total duration of analyzed recordings" />
                <MetricCard icon={<Users size={19} />} label="Speaker detections"
                  value={String(speakerDetectionCount)} note={detectedCount ? `Across ${detectedCount} transcribed recordings` : "Generate transcripts to detect speakers"} />
              </section>

              <section className="workspace-grid">
                <div className="panel upload-panel">
                  <div className="panel-heading">
                    <div>
                      <h3>Import audio evidence</h3>
                    </div>
                    <span className="panel-icon"><Upload size={18} /></span>
                  </div>

                  <label className={`upload-zone ${isDragging ? "drag-active" : ""}`}
                    onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setIsDragging(true); }}
                    onDragLeave={event => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragging(false);
                    }}
                    onDrop={event => {
                      event.preventDefault();
                      setIsDragging(false);
                      handleFileSelection(Array.from(event.dataTransfer.files));
                    }}
                  >
                    <input ref={fileInputRef} type="file" multiple accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.aac"
                      onChange={event => {
                        handleFileSelection(Array.from(event.target.files ?? []));
                        event.target.value = "";
                      }}
                    />
                    <div className="upload-symbol"><Upload size={23} /></div>
                    <strong>{isDragging ? "Drop to add recordings" : "Drop one or more audio files here"}</strong>
                    <span>or click to browse your local files</span>
                    <span className="file-formats">WAV · MP3 · FLAC · M4A · OGG · AAC</span>
                    <span>Up to 50 MB per recording</span>
                  </label>

                  <div className="audio-actions">
                    <button className="primary-button" onClick={handleUploadAndAnalyze}
                      disabled={!activeRecording || !!analysis || busy}>
                      {isProcessing ? <><LoaderCircle size={17} className="spin-icon" /> Processing…</>
                        : analysis ? <><CheckCircle2 size={17} /> Selected analyzed</>
                        : <><Sparkles size={17} /> {errorMessage ? "Retry selected" : "Upload & Analyze selected"}</>}
                    </button>
                    <button className="secondary-button" onClick={handleAnalyzeAll}
                      disabled={!pendingRecordings.length || busy}>
                      Analyze all ({pendingRecordings.length})
                    </button>
                  </div>

                  {batchProgress && <div className="batch-progress" role="status"><LoaderCircle size={15} className="spin-icon" /><span>{batchProgress}</span></div>}
                  {importError && <div className="error-message" role="alert">{importError}</div>}
                  {errorMessage && <div className="error-message" role="alert">{audioFile?.name}: {errorMessage}</div>}
                  {busy && !batchProgress && <p className="workspace-hint">An audio task is running. You can switch recordings while it finishes.</p>}
                  <div className="upload-footer"><ShieldCheck size={15} /><span>Files are processed by your local backend.</span></div>
                </div>

                <div className="panel recordings-panel">
                  <div className="panel-heading">
                    <div><h3>Recording library</h3></div>
                    <span className="recording-total">{recordings.length} {recordings.length === 1 ? "file" : "files"}</span>
                  </div>

                  {recordings.length ? (
                    <div className="recordings-list" aria-label="Imported recordings">
                      {recordings.map(recording => (
                        <div key={recording.id} className={`recording-row ${recording.id === activeId ? "selected" : ""}`}>
                          <button type="button" className="recording-select" onClick={() => selectRecording(recording.id)}
                            aria-pressed={recording.id === activeId} title={recording.file.name}>
                            <span className="recording-file-icon"><FileAudio size={19} /></span>
                            <span className="recording-info">
                              <strong>{recording.file.name}</strong>
                              <span>{fileSizeLabel(recording.file.size)}{recording.analysis ? ` · ${formatTime(recording.analysis.duration_seconds)}` : ""}</span>
                              <span className={`recording-status ${recording.errorMessage ? "failed" : recording.analysis ? "ready" : ""}`}>
                                {recording.job && <LoaderCircle size={12} className="spin-icon" />}
                                {recordingStatus(recording)}
                              </span>
                            </span>
                            {recording.id === activeId && <span className="selected-indicator">Active</span>}
                          </button>
                          <button className="recording-remove" type="button" disabled={busy}
                            onClick={() => removeRecording(recording.id)} aria-label={`Remove ${recording.file.name} from workspace`}
                            title="Remove from workspace (does not delete the backend file)"><Trash2 size={16} /></button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="empty-state">
                      <div className="empty-icon"><Files size={22} /></div>
                      <strong>No recordings yet</strong>
                      <p>Import audio files to build a recording library.</p>
                    </div>
                  )}
                  {recordings.length > 0 && <p className="workspace-hint">Select a recording to view its waveform and use it in any audio module. Results stay separate while this app is open.</p>}
                </div>

                {analysis && audioUrl && (
                  <div className="panel waveform-panel">
                    <div className="panel-heading">
                      <div>
                        <span className="section-kicker">
                          AUDIO SIGNAL ANALYSIS
                        </span>
                        <h3>Waveform Inspector</h3>
                        <p className="waveform-filename">{audioFile?.name}</p>
                      </div>

                      <span className="panel-icon">
                        <AudioWaveform size={18} />
                      </span>
                    </div>

                    <div className="waveform-container">
                      <svg
                        ref={waveformRef}
                        className="waveform-svg"
                        viewBox={`0 0 ${analysis.waveform.length} 100`}
                        preserveAspectRatio="none"
                        onClick={seekAudio}
                      >
                        {analysis.waveform.map(
                          (point, index) => {
                            const top =
                              50 - point.max * 45;

                            const height = Math.max(
                              1,
                              (point.max - point.min) * 45
                            );

                            const progress =
                              analysis.duration_seconds > 0
                                ? currentTime /
                                  analysis.duration_seconds
                                : 0;

                            const played =
                              index /
                                analysis.waveform.length <=
                              progress;

                            return (
                              <rect
                                key={index}
                                x={index}
                                y={top}
                                width="0.7"
                                height={height}
                                rx="0.2"
                                className={
                                  played
                                    ? "waveform-bar played"
                                    : "waveform-bar"
                                }
                              />
                            );
                          }
                        )}
                      </svg>
                    </div>

                    <div className="waveform-controls">
                      <button
                        className="play-button"
                        onClick={togglePlayback}
                        aria-label={
                          isPlaying
                            ? "Pause audio"
                            : "Play audio"
                        }
                      >
                        {isPlaying ? (
                          <Pause size={18} />
                        ) : (
                          <Play size={18} />
                        )}
                      </button>

                      <span className="time-display">
                        {formatTime(currentTime)}
                      </span>

                      <span className="time-separator">/</span>

                      <span className="time-display">
                        {formatTime(
                          analysis.duration_seconds
                        )}
                      </span>
                    </div>

                    <div className="analysis-details">
                      <div>
                        <span>Sample rate</span>
                        <strong>
                          {analysis.sample_rate.toLocaleString()} Hz
                        </strong>
                      </div>

                      <div>
                        <span>Channels</span>
                        <strong>{analysis.channels}</strong>
                      </div>

                      <div>
                        <span>RMS level</span>
                        <strong>{analysis.rms_level}</strong>
                      </div>

                      <div>
                        <span>Peak amplitude</span>
                        <strong>
                          {analysis.peak_amplitude}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}
                {activeRecording && !analysis && (
                  <div className="panel waveform-panel waveform-pending">
                    <AudioWaveform size={24} />
                    <div><h3>{audioFile?.name}</h3><p>{isProcessing ? "Analyzing this recording…" : "Upload and analyze this recording to view its waveform and audio statistics."}</p></div>
                  </div>
                )}
              </section>

              <section className="panel tools-panel">
                <div className="panel-heading">
                  <div>
                    <span className="section-kicker">
                      INTELLIGENCE MODULES
                    </span>
                    <h3>
                      Explore your analytical workspace
                    </h3>
                  </div>

                  <span className="coming-soon">
                    MODULES IN DEVELOPMENT
                  </span>
                </div>

                <div className="tools-grid">
                  <ToolCard open={title=>{audioRef.current?.pause();setActivePage(title)}}
                    icon={<Headphones size={20} />}
                    title="Audio Lab"
                    description="Trim, enhance and isolate voices."
                  />

                  <ToolCard open={title=>{audioRef.current?.pause();setActivePage(title)}}
                    icon={<Fingerprint size={20} />}
                    title="Voice Atlas"
                    description="Explore acoustic profiles and speaker clusters."
                  />

                  <ToolCard open={title=>{audioRef.current?.pause();setActivePage(title)}}
                    icon={<BarChart3 size={20} />}
                    title="Pattern Studio"
                    description="Visualise speech activity and audio patterns."
                  />

                  <ToolCard open={title=>{audioRef.current?.pause();setActivePage(title)}}
                    icon={<Mic2 size={20} />}
                    title="Transcript Intelligence"
                    description="Searchable, timestamped speech analysis."
                  />
                </div>
              </section>

              <footer className="page-footer">
                <span>
                  AudioCloud · AI & Machine Learning
                </span>
                <span>Development build 0.2.0 · Multi-recording workspace</span>
              </footer>
            </>
          ) : (
            <div key={activeId ?? "no-recording"}>{renderPageContent()}</div>
          )}
        </div>
      </main>
    </div>
  );
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);

  return `${minutes.toString().padStart(2, "0")}:${remainingSeconds
    .toString()
    .padStart(2, "0")}`;
}

function formatSrtTime(seconds: number) {
  const milliseconds = Math.floor((seconds % 1) * 1000);
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;

  return `${hours.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}:${remainingSeconds
    .toString()
    .padStart(2, "0")},${milliseconds.toString().padStart(3, "0")}`;
}

function MetricCard({
  icon,
  label,
  value,
  note,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="metric-card">
      <div className="metric-top">
        <span className="metric-icon">{icon}</span>
        <span className="metric-label">{label}</span>
      </div>

      <strong className="metric-value">{value}</strong>
      <span className="metric-note">{note}</span>
    </div>
  );
}

function ToolCard({
  open,
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  open: (title:string)=>void;
  title: string;
  description: string;
}) {
  return (
    <button className="tool-card" onClick={()=>open(title)}>
      <span className="tool-icon">{icon}</span>
      <strong>{title}</strong>
      <p>{description}</p>
      <span className="tool-arrow">
        Explore module ↗
      </span>
    </button>
  );
}

export default App;
