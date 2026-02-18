
import React, { useState, useRef, useEffect } from 'react';
import { 
  NarrationStyle, 
  AppState, 
  VoiceType,
  NarrationSegment
} from './types';
import { 
  analyzeVideoIntegral, 
  generateSegmentTTS, 
  decodePCM 
} from './services/gemini';
import { extractFrames } from './utils/videoUtils';

const App: React.FC = () => {
  const [state, setState] = useState<AppState>({
    videoFile: null,
    videoUrl: null,
    isProcessing: false,
    status: 'Pronto para começar',
    style: NarrationStyle.NEUTRAL,
    voice: VoiceType.WOMAN,
    result: null,
    error: null,
    progress: 0
  });

  const [muteOriginal, setMuteOriginal] = useState(true);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingProgress, setRecordingProgress] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const activeSources = useRef<Map<number, AudioBufferSourceNode>>(new Map());
  const lastTriggeredSegment = useRef<number>(-1);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
      setState(prev => ({ 
        ...prev, 
        videoFile: file, 
        videoUrl: URL.createObjectURL(file), 
        result: null,
        error: null,
        status: 'Vídeo importado. Pronto para processamento de estúdio.'
      }));
    }
  };

  const processVideo = async () => {
    if (!videoRef.current || !state.videoUrl) return;

    try {
      setState(prev => ({ ...prev, isProcessing: true, progress: 2, status: 'Analisando frames para narração fluida...' }));
      
      const frames = await extractFrames(state.videoUrl);
      setState(prev => ({ ...prev, progress: 15, status: 'IA construindo narrativa detalhada...' }));

      const { segments, analysis } = await analyzeVideoIntegral(
        frames, 
        state.style, 
        videoRef.current.duration
      );

      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }

      const processedSegments: NarrationSegment[] = [];
      const total = segments.length;

      for (let i = 0; i < total; i++) {
        const seg = segments[i];
        const progressVal = 20 + Math.floor((i / total) * 75);
        setState(prev => ({ 
          ...prev, 
          progress: progressVal, 
          status: `Gerando voz: segmento ${i+1} de ${total}...` 
        }));

        const audioData = await generateSegmentTTS(seg.text, state.voice, state.style);
        const audioBuffer = await decodePCM(audioData, audioContextRef.current);
        
        processedSegments.push({ ...seg, audioData, audioBuffer });
      }

      setState(prev => ({
        ...prev,
        isProcessing: false,
        progress: 100,
        status: 'Produção concluída!',
        result: { segments: processedSegments, analysis }
      }));

      if (videoRef.current) videoRef.current.muted = true;

    } catch (err: any) {
      console.error(err);
      setState(prev => ({ ...prev, isProcessing: false, error: err.message, status: 'Falha na produção.' }));
    }
  };

  const handleTimeUpdate = () => {
    if (!videoRef.current || !state.result || !audioContextRef.current) return;
    
    const currentTime = videoRef.current.currentTime;
    const segments = state.result.segments;

    if (isRecording) {
      setRecordingProgress((currentTime / videoRef.current.duration) * 100);
    }

    segments.forEach((seg, index) => {
      if (currentTime >= seg.startTime && currentTime < seg.startTime + 0.4) {
        if (lastTriggeredSegment.current !== index && seg.audioBuffer) {
          lastTriggeredSegment.current = index;
          
          const source = audioContextRef.current!.createBufferSource();
          source.buffer = seg.audioBuffer;
          source.connect(audioContextRef.current!.destination);
          source.start(0);
          
          activeSources.current.set(index, source);
          source.onended = () => activeSources.current.delete(index);
        }
      }
    });

    if (currentTime < (segments[lastTriggeredSegment.current]?.startTime || 0)) {
        lastTriggeredSegment.current = -1;
    }
  };

  const stopAllAudio = () => {
    activeSources.current.forEach(s => s.stop());
    activeSources.current.clear();
    lastTriggeredSegment.current = -1;
  };

  const downloadFullScript = () => {
    if (!state.result) return;
    const content = `ANÁLISE VISUAL:\n${state.result.analysis}\n\nROTEIRO SINCRONIZADO:\n` + 
                    state.result.segments.map(s => `[${s.startTime.toFixed(1)}s]: ${s.text}`).join('\n\n');
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'roteiro-narrador-ai.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadFullAudio = async () => {
    if (!state.result || !audioContextRef.current) return;
    
    const segments = state.result.segments;
    const duration = videoRef.current?.duration || 0;
    const sampleRate = 24000;
    const totalSamples = Math.floor(duration * sampleRate);
    
    const finalBuffer = audioContextRef.current.createBuffer(1, totalSamples, sampleRate);
    const finalData = finalBuffer.getChannelData(0);

    segments.forEach(seg => {
      if (seg.audioBuffer) {
        const offset = Math.floor(seg.startTime * sampleRate);
        const sourceData = seg.audioBuffer.getChannelData(0);
        for (let i = 0; i < sourceData.length; i++) {
          if (offset + i < finalData.length) {
            finalData[offset + i] = sourceData[i];
          }
        }
      }
    });

    const wavBlob = audioBufferToWav(finalBuffer);
    const url = URL.createObjectURL(wavBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'narracao-completa.wav';
    a.click();
    URL.revokeObjectURL(url);
  };

  const audioBufferToWav = (buffer: AudioBuffer) => {
    const numOfChan = buffer.numberOfChannels;
    const length = buffer.length * numOfChan * 2 + 44;
    const bufferArr = new ArrayBuffer(length);
    const view = new DataView(bufferArr);
    const channels = [];
    let offset = 0;
    let pos = 0;

    const setUint16 = (data: number) => { view.setUint16(pos, data, true); pos += 2; };
    const setUint32 = (data: number) => { view.setUint32(pos, data, true); pos += 4; };

    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8);
    setUint32(0x45564157); // "WAVE"
    setUint32(0x20746d66); // "fmt "
    setUint32(16);
    setUint16(1); 
    setUint16(numOfChan);
    setUint32(buffer.sampleRate);
    setUint32(buffer.sampleRate * 2 * numOfChan);
    setUint16(numOfChan * 2);
    setUint16(16);
    setUint32(0x61746164); // "data"
    setUint32(length - pos - 4);

    for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));

    while (pos < length) {
      for (let i = 0; i < numOfChan; i++) {
        let sample = Math.max(-1, Math.min(1, channels[i][offset]));
        sample = (sample < 0 ? sample * 0x8000 : sample * 0x7FFF) | 0;
        view.setInt16(pos, sample, true);
        pos += 2;
      }
      offset++;
    }
    return new Blob([bufferArr], { type: 'audio/wav' });
  };

  const exportFinalVideo = async () => {
    if (!videoRef.current || !state.videoUrl) return;
    
    setIsRecording(true);
    setRecordingProgress(0);
    videoRef.current.currentTime = 0;
    stopAllAudio();

    // Capturar stream do elemento de vídeo
    const stream = (videoRef.current as any).captureStream ? (videoRef.current as any).captureStream() : (videoRef.current as any).mozCaptureStream();
    
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9,opus' });
    const chunks: Blob[] = [];

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'video-final-narrado.webm';
      a.click();
      URL.revokeObjectURL(url);
      setIsRecording(false);
    };

    recorder.start();
    videoRef.current.play();

    videoRef.current.onended = () => {
      recorder.stop();
      videoRef.current!.onended = null;
    };
  };

  return (
    <div className="min-h-screen p-4 md:p-10 flex flex-col items-center max-w-7xl mx-auto">
      <header className="w-full mb-10 text-center animate-in fade-in slide-in-from-top duration-700">
        <h1 className="text-5xl md:text-7xl font-black bg-clip-text text-transparent bg-gradient-to-r from-blue-400 via-indigo-400 to-emerald-400 mb-4 tracking-tighter">
          Narrador AI Studio
        </h1>
        <div className="flex flex-wrap items-center justify-center gap-4 text-slate-500 font-bold">
          <span className="px-4 py-1.5 bg-blue-500/10 text-blue-400 rounded-full text-[10px] border border-blue-500/20 uppercase tracking-widest">Produção Cinematográfica</span>
          <span className="w-1.5 h-1.5 bg-slate-700 rounded-full"></span>
          <span className="px-4 py-1.5 bg-emerald-500/10 text-emerald-400 rounded-full text-[10px] border border-emerald-500/20 uppercase tracking-widest">Até 10 Minutos</span>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 w-full">
        {/* Lado Esquerdo: Player & Detalhes */}
        <div className="lg:col-span-3 space-y-6">
          <div className="glass-panel rounded-[2.5rem] overflow-hidden relative shadow-2xl border border-white/10 flex flex-col bg-slate-900/60 transition-all duration-500">
            {!state.videoUrl ? (
              <label className="aspect-video flex flex-col items-center justify-center cursor-pointer hover:bg-slate-800/40 transition-all p-12 group">
                <div className="w-28 h-28 rounded-full bg-blue-500/10 flex items-center justify-center mb-8 group-hover:scale-110 transition-all duration-500">
                  <i className="fa-solid fa-cloud-arrow-up text-5xl text-blue-400"></i>
                </div>
                <span className="text-3xl font-black text-slate-200">Importar Vídeo</span>
                <span className="text-slate-500 mt-4 text-center max-w-sm">Substitua o áudio original por uma narração IA detalhada e fluida.</span>
                <input type="file" accept="video/*" onChange={handleFileUpload} className="hidden" />
              </label>
            ) : (
              <div className="relative group">
                <video 
                  ref={videoRef}
                  src={state.videoUrl} 
                  onTimeUpdate={handleTimeUpdate}
                  onPause={stopAllAudio}
                  onEnded={stopAllAudio}
                  onSeeked={() => { lastTriggeredSegment.current = -1; stopAllAudio(); }}
                  className="w-full aspect-video bg-black object-contain cursor-pointer"
                  onClick={() => videoRef.current?.paused ? videoRef.current.play() : videoRef.current?.pause()}
                />
                
                {isRecording && (
                   <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center z-50 animate-in fade-in duration-300 backdrop-blur-md">
                      <div className="w-20 h-20 rounded-full bg-red-500 animate-pulse mb-6 flex items-center justify-center">
                        <i className="fa-solid fa-record-vinyl text-white text-3xl"></i>
                      </div>
                      <h2 className="text-2xl font-black text-white mb-2 uppercase tracking-tighter">Gravando Vídeo Final</h2>
                      <p className="text-slate-400 text-sm mb-6">Aguarde o vídeo terminar para baixar o arquivo...</p>
                      <div className="w-64 h-2 bg-slate-800 rounded-full overflow-hidden">
                        <div className="h-full bg-red-500 transition-all duration-300" style={{ width: `${recordingProgress}%` }}></div>
                      </div>
                      <button 
                        onClick={() => { setIsRecording(false); videoRef.current?.pause(); }}
                        className="mt-8 text-xs font-bold text-slate-500 hover:text-white uppercase tracking-widest"
                      >
                        Cancelar Gravação
                      </button>
                   </div>
                )}

                {state.result && !isRecording && (
                  <div className="absolute top-8 left-8 flex items-center gap-4 pointer-events-none">
                     <div className="bg-emerald-600/90 text-white text-[11px] font-black uppercase tracking-[0.15em] px-4 py-2 rounded-2xl backdrop-blur-xl shadow-2xl flex items-center gap-3 border border-white/20">
                        <span className="w-2.5 h-2.5 bg-white rounded-full animate-pulse shadow-[0_0_10px_white]"></span>
                        Sincronia Fluida Ativa
                     </div>
                  </div>
                )}
              </div>
            )}
            
            <div className="bg-slate-950/90 p-6 flex flex-wrap items-center justify-between border-t border-white/10 backdrop-blur-2xl">
              <div className="flex flex-col gap-1.5 min-w-[200px]">
                <span className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">{state.isProcessing ? 'Produzindo' : 'Status'}</span>
                <div className="flex items-center gap-3">
                  {state.isProcessing && <div className="w-2.5 h-2.5 bg-blue-500 rounded-full animate-ping"></div>}
                  <span className="text-sm text-slate-200 font-bold tracking-tight">{state.status}</span>
                </div>
              </div>
              
              <div className="flex items-center gap-4 mt-4 sm:mt-0">
                 {state.result && (
                   <button 
                    onClick={() => { setMuteOriginal(!muteOriginal); if(videoRef.current) videoRef.current.muted = !muteOriginal; }}
                    className={`px-5 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all shadow-lg ${muteOriginal ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}`}
                   >
                     <i className={`fa-solid ${muteOriginal ? 'fa-volume-xmark' : 'fa-volume-high'} mr-2`}></i>
                     {muteOriginal ? 'Original Mudo' : 'Original Ativo'}
                   </button>
                 )}
                 {state.videoUrl && !state.isProcessing && (
                   <button onClick={() => setState(p => ({ ...p, videoUrl: null, result: null }))} className="text-slate-600 hover:text-red-400 transition-all text-[10px] font-black uppercase tracking-widest p-2">
                    Reiniciar
                   </button>
                 )}
              </div>
            </div>

            {state.isProcessing && (
              <div className="h-2 w-full bg-slate-900 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-500 transition-all duration-700" style={{ width: `${state.progress}%` }}></div>
              </div>
            )}
          </div>

          {state.result && (
            <div className="space-y-6 animate-in slide-in-from-bottom duration-700">
               {/* Centro de Exportação */}
               <div className="glass-panel p-8 rounded-[2rem] border border-white/10 bg-slate-900/80 shadow-2xl">
                  <h3 className="text-xl font-black text-white mb-6 uppercase tracking-tighter flex items-center gap-3">
                    <i className="fa-solid fa-download text-emerald-400"></i>
                    Centro de Exportação
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <button 
                      onClick={exportFinalVideo}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white font-black py-4 px-6 rounded-2xl transition-all shadow-xl shadow-emerald-900/30 flex flex-col items-center justify-center gap-2 group"
                    >
                      <i className="fa-solid fa-file-video text-2xl group-hover:scale-110 transition-transform"></i>
                      <span className="text-[10px] uppercase tracking-widest">Baixar Vídeo Final (WebM)</span>
                    </button>
                    <button 
                      onClick={downloadFullAudio}
                      className="bg-blue-600 hover:bg-blue-500 text-white font-black py-4 px-6 rounded-2xl transition-all shadow-xl shadow-blue-900/30 flex flex-col items-center justify-center gap-2 group"
                    >
                      <i className="fa-solid fa-file-audio text-2xl group-hover:scale-110 transition-transform"></i>
                      <span className="text-[10px] uppercase tracking-widest">Baixar Narração (WAV)</span>
                    </button>
                    <button 
                      onClick={downloadFullScript}
                      className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-black py-4 px-6 rounded-2xl transition-all border border-white/5 flex flex-col items-center justify-center gap-2 group"
                    >
                      <i className="fa-solid fa-file-lines text-2xl group-hover:scale-110 transition-transform"></i>
                      <span className="text-[10px] uppercase tracking-widest">Baixar Roteiro (TXT)</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-4 text-center italic font-medium uppercase tracking-widest">
                    * A exportação de vídeo captura o playback sincronizado em tempo real.
                  </p>
               </div>

               <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                  <div className="lg:col-span-2 glass-panel p-8 rounded-[2rem] space-y-4">
                      <h3 className="text-lg font-black text-white uppercase tracking-tighter">Análise Detalhada</h3>
                      <p className="text-sm text-slate-400 leading-relaxed font-medium italic">"{state.result.analysis}"</p>
                  </div>

                  <div className="lg:col-span-3 glass-panel p-8 rounded-[2rem] space-y-6">
                      <h3 className="text-lg font-black text-white uppercase tracking-tighter">Timeline de Segmentos</h3>
                      <div className="grid gap-3 max-h-[300px] overflow-y-auto pr-3 custom-scrollbar">
                        {state.result.segments.map((seg, i) => (
                          <div 
                            key={i} 
                            onClick={() => { if(videoRef.current) videoRef.current.currentTime = seg.startTime; }}
                            className="p-4 rounded-3xl bg-slate-800/30 border border-white/5 hover:bg-slate-800/60 transition-all cursor-pointer group flex gap-4 items-start"
                          >
                            <div className="bg-slate-900 px-3 py-1 rounded-xl text-[10px] font-black text-blue-400 border border-white/5">
                              {Math.floor(seg.startTime / 60)}:{(seg.startTime % 60).toString().padStart(2, '0')}
                            </div>
                            <p className="text-sm text-slate-300 font-medium flex-1">{seg.text}</p>
                          </div>
                        ))}
                      </div>
                  </div>
               </div>
            </div>
          )}

          {/* Seção 'Sobre a Produção' movida para cá para não atrapalhar os botões da barra lateral */}
          <div className="glass-panel p-8 rounded-[2.5rem] border border-white/5 mt-8">
             <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-2">
              <i className="fa-solid fa-circle-info text-blue-400"></i>
              Sobre a Produção
             </h4>
             <ul className="grid grid-cols-1 md:grid-cols-2 gap-6 text-[11px] text-slate-400 font-medium leading-relaxed">
               <li className="flex gap-4">
                 <i className="fa-solid fa-microchip text-blue-500 mt-0.5"></i>
                 <span>O sistema sincroniza cerca de 85 pontos chave para garantir fluidez total em até 10 minutos de vídeo, analisando detalhes visuais profundos.</span>
               </li>
               <li className="flex gap-4">
                 <i className="fa-solid fa-video text-emerald-500 mt-0.5"></i>
                 <span>A exportação de vídeo usa tecnologia de captura de fluxo para unificar a imagem original com a nova voz de alta definição.</span>
               </li>
               <li className="flex gap-4">
                 <i className="fa-solid fa-wave-square text-indigo-500 mt-0.5"></i>
                 <span>Utilizamos o Gemini 2.5 Flash Native Audio para uma síntese vocal expressiva em Português do Brasil.</span>
               </li>
               <li className="flex gap-4">
                 <i className="fa-solid fa-clock text-blue-400 mt-0.5"></i>
                 <span>O processamento é otimizado por segmentos, permitindo que vídeos longos sejam narrados sem perda de sincronia.</span>
               </li>
             </ul>
          </div>
        </div>

        {/* Lado Direito: Opções de Configuração */}
        <div className="space-y-6">
          <div className="glass-panel p-8 rounded-[2.5rem] space-y-10 sticky top-10 border border-white/10 bg-slate-900/80 shadow-2xl">
            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-[0.25em] mb-6">Persona Vocal</label>
              <div className="space-y-2">
                {[
                  { id: VoiceType.WOMAN, label: 'Kore (Elegante)', icon: 'fa-venus' },
                  { id: VoiceType.MAN, label: 'Puck (Autoridade)', icon: 'fa-mars' },
                  { id: VoiceType.CHILD, label: 'Zephyr (Jovial)', icon: 'fa-child' }
                ].map(v => (
                  <button
                    key={v.id}
                    onClick={() => setState(p => ({ ...p, voice: v.id as VoiceType }))}
                    className={`w-full p-4 rounded-2xl border transition-all flex items-center gap-4 text-sm font-bold ${
                      state.voice === v.id ? 'bg-blue-600 border-blue-400 text-white shadow-xl shadow-blue-500/30' : 'bg-slate-800/50 border-white/5 text-slate-400 hover:bg-slate-700'
                    }`}
                  >
                    <i className={`fa-solid ${v.icon} w-5`}></i>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black text-slate-500 uppercase tracking-[0.25em] mb-6">Estética Narrativa</label>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { id: NarrationStyle.DOCUMENTARY, label: 'Cinema', icon: 'fa-film' },
                  { id: NarrationStyle.DRAMATIC, label: 'Drama', icon: 'fa-masks-theater' },
                  { id: NarrationStyle.DIDACTIC, label: 'Aura', icon: 'fa-lightbulb' },
                  { id: NarrationStyle.FUNNY, label: 'Pop', icon: 'fa-face-laugh' },
                  { id: NarrationStyle.EXCITED, label: 'Rush', icon: 'fa-bolt-lightning' },
                  { id: NarrationStyle.NEUTRAL, label: 'Voz', icon: 'fa-microphone-lines' },
                ].map(s => (
                  <button
                    key={s.id}
                    onClick={() => setState(p => ({ ...p, style: s.id }))}
                    className={`p-3 rounded-2xl border transition-all text-[10px] font-black uppercase flex flex-col items-center gap-3 ${
                      state.style === s.id ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg shadow-indigo-500/30' : 'bg-slate-800/50 border-white/5 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <i className={`fa-solid ${s.icon} text-lg`}></i>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={processVideo}
              disabled={!state.videoUrl || state.isProcessing}
              className={`w-full py-6 rounded-[2rem] font-black text-xs uppercase tracking-[0.2em] transition-all ${
                !state.videoUrl || state.isProcessing
                  ? 'bg-slate-800 text-slate-600 cursor-not-allowed'
                  : 'bg-gradient-to-br from-blue-500 via-indigo-600 to-emerald-500 text-white shadow-2xl hover:scale-[1.03] active:scale-95'
              }`}
            >
              {state.isProcessing ? 'Produzindo...' : 'Gerar Produção'}
            </button>
          </div>
        </div>
      </div>

      <footer className="mt-24 py-12 border-t border-white/10 w-full flex flex-col md:flex-row items-center justify-between gap-8 text-slate-600 text-[10px] font-black uppercase tracking-[0.3em] opacity-50">
        <div className="flex items-center gap-4">
          <div className="w-10 h-10 rounded-2xl bg-slate-800 flex items-center justify-center border border-white/5">
            <i className="fa-solid fa-atom text-blue-500 text-lg"></i>
          </div>
          <span>Gemini Studio Visionary Edition v3.7</span>
        </div>
        <div className="flex gap-10">
          <span className="text-blue-500">Video Sync & Capture Ativado</span>
          <span>Análise Integral de 10 Minutos</span>
        </div>
      </footer>
    </div>
  );
};

export default App;
