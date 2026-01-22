
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { translateText } from './services/geminiService';
import { AIResponse } from './types';

// Optimized Audio Decoders
const decodeBase64 = (base64: string): Uint8Array => {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

const decodeAudioData = async (
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> => {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
};

// Memoized RubyText to avoid regex overhead on every render
const RubyText = React.memo<{ text: string; forcePlain?: boolean }>(({ text, forcePlain }) => {
  if (!text) return null;
  
  if (forcePlain) {
    return <span>{text.replace(/([\u4e00-\u9faf]+)\(([\u3040-\u309f\u30a0-\u30ff]+)\)/g, '$1')}</span>;
  }

  // Split text by Kanji(Kana) patterns
  const parts = text.split(/([\u4e00-\u9faf]+\([\u3040-\u309f\u30a0-\u30ff]+\))/g);

  return (
    <span className="inline-flex flex-wrap items-baseline">
      {parts.map((part, i) => {
        const match = part.match(/([\u4e00-\u9faf]+)\(([\u3040-\u309f\u30a0-\u30ff]+)\)/);
        if (match) {
          return (
            <ruby key={i} className="inline-flex flex-col items-center align-bottom leading-none mx-[0.05em]">
              <span className="text-inherit">{match[1]}</span>
              <rt className="block text-[0.3em] text-zinc-500 font-normal mt-1 uppercase tracking-tighter" style={{ rubyPosition: 'under' }}>
                {match[2]}
              </rt>
            </ruby>
          );
        }
        return <span key={i} className="leading-none">{part}</span>;
      })}
    </span>
  );
});

const App: React.FC = () => {
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [result, setResult] = useState<AIResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  
  // Ref-based cache for performance (prevents re-renders just for storage)
  const audioCacheRef = useRef<Record<string, AudioBuffer>>({});
  const [audioState, setAudioState] = useState<Record<string, 'ready' | 'loading' | 'idle'>>({});
  
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const getAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [inputText]);

  const sortedTranslations = useMemo(() => {
    if (!result) return [];
    const order = { 'Chinese': 0, 'Japanese': 1, 'English': 2 };
    return [...result.translations].sort((a, b) => {
      const aVal = order[a.language as keyof typeof order] ?? 99;
      const bVal = order[b.language as keyof typeof order] ?? 99;
      return aVal - bVal;
    });
  }, [result]);

  const fetchAudio = async (text: string, lang: string) => {
    const cacheKey = `${lang}:${text}`;
    if (audioCacheRef.current[cacheKey] || audioState[cacheKey] === 'loading') return;

    setAudioState(prev => ({ ...prev, [cacheKey]: 'loading' }));
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const voice = lang === 'English' ? 'Puck' : 'Kore';
      const cleanPrompt = lang === 'English' ? `Say: ${text}` : `${text.replace(/\([^)]*\)/g, '')}`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ parts: [{ text: cleanPrompt }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        const ctx = getAudioContext();
        const decoded = decodeBase64(base64Audio);
        const buffer = await decodeAudioData(decoded, ctx, 24000, 1);
        audioCacheRef.current[cacheKey] = buffer;
        setAudioState(prev => ({ ...prev, [cacheKey]: 'ready' }));
        return buffer;
      }
    } catch (err) {
      console.error("Audio generation error:", err);
      setAudioState(prev => ({ ...prev, [cacheKey]: 'idle' }));
    }
    return null;
  };

  const handleTranslate = useCallback(async () => {
    const trimmed = inputText.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError(null);
    audioCacheRef.current = {};
    setAudioState({});
    
    try {
      const data = await translateText(trimmed);
      setResult(data);
      
      // Immediate background pre-fetching for main translations
      data.translations.forEach(t => {
        if (t.language === 'English' || t.language === 'Japanese') {
          fetchAudio(t.text, t.language);
        }
      });
    } catch (err) {
      setError('Service temporarily unavailable. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [inputText, loading]);

  const playTTS = async (text: string, lang: string) => {
    if (!text || (lang !== 'Japanese' && lang !== 'English')) return;
    
    const cacheKey = `${lang}:${text}`;
    let buffer = audioCacheRef.current[cacheKey];

    if (!buffer) {
      buffer = await fetchAudio(text, lang) || undefined;
    }

    if (buffer) {
      setPlaying(text);
      const ctx = getAudioContext();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.onended = () => setPlaying(null);
      source.start(0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      handleTranslate();
    }
  };

  return (
    <div className="min-h-screen bg-black text-white selection:bg-zinc-800 transition-colors duration-700 font-sans">
      <div className="max-w-4xl mx-auto px-6 py-12 md:py-24 flex flex-col items-center">
        
        <header className="w-full text-center mb-16 space-y-4 animate-in fade-in duration-1000">
          <h1 className="text-4xl md:text-5xl font-extralight tracking-[0.3em] uppercase">
            Zen Translate
          </h1>
          <div className="flex items-center justify-center gap-4 text-zinc-600">
            <span className="h-[1px] w-8 bg-zinc-800"></span>
            <p className="text-[10px] md:text-xs font-light tracking-[0.2em] uppercase">
              CN • JP • EN
            </p>
            <span className="h-[1px] w-8 bg-zinc-800"></span>
          </div>
        </header>

        <div className="w-full group relative mb-20 animate-in fade-in slide-in-from-top-4 duration-700">
          <div className="relative border border-zinc-900 bg-zinc-950/50 rounded-xl overflow-hidden focus-within:border-zinc-700 focus-within:bg-zinc-950 transition-all duration-500 shadow-2xl">
            <textarea
              ref={textareaRef}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type anything..."
              className="w-full bg-transparent text-xl md:text-2xl font-light py-8 px-8 md:px-10 focus:outline-none transition-all resize-none min-h-[160px] leading-relaxed placeholder:text-zinc-800 text-zinc-200"
              autoFocus
            />
            
            <div className="flex items-center justify-between px-8 py-4 border-t border-zinc-900/50 bg-black/40 backdrop-blur-sm">
              <span className="text-[10px] text-zinc-700 tracking-widest uppercase">
                {loading ? 'Processing...' : '⌘ + ENTER'}
              </span>
              
              <button
                onClick={handleTranslate}
                disabled={loading || !inputText.trim()}
                className="flex items-center gap-3 px-8 py-2.5 rounded-full border border-zinc-800 text-[11px] tracking-[0.15em] uppercase transition-all duration-300 hover:bg-white hover:text-black hover:border-white disabled:opacity-20 active:scale-95"
              >
                {loading ? 'Wait...' : 'Translate'}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="w-full p-4 border border-red-900/20 text-red-500/80 text-[10px] tracking-[0.2em] mb-12 uppercase text-center rounded-lg animate-pulse">
            {error}
          </div>
        )}

        {result && !loading && (
          <div className="w-full space-y-24 animate-in fade-in slide-in-from-bottom-8 duration-700">
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-16 gap-y-16">
              {sortedTranslations.map((trans, idx) => {
                const state = audioState[`${trans.language}:${trans.text}`] || 'idle';
                const isChinese = trans.language === 'Chinese';
                const showSpeaker = trans.language === 'English' || trans.language === 'Japanese';
                
                return (
                  <div key={idx} className={`group relative ${isChinese ? 'md:col-span-2 border-b border-zinc-900/50 pb-12' : 'md:col-span-1'}`}>
                    <div className="absolute -left-6 top-0 bottom-0 w-[1px] bg-gradient-to-b from-zinc-800 to-transparent group-hover:from-white transition-colors duration-700"></div>
                    <div className="flex items-center justify-between mb-4">
                      <p className="text-[10px] tracking-[0.3em] text-zinc-600 uppercase font-medium">{trans.language}</p>
                      {showSpeaker && (
                        <button 
                          onClick={() => playTTS(trans.text, trans.language)}
                          className={`transition-all duration-300 ${playing === trans.text ? 'text-white scale-110' : state === 'ready' ? 'text-zinc-600 hover:text-white' : 'text-zinc-800 opacity-40'}`}
                        >
                          {state === 'loading' ? (
                            <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                          ) : (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                              {state === 'ready' && <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>}
                            </svg>
                          )}
                        </button>
                      )}
                    </div>
                    <div className="space-y-4">
                      <h2 
                        onClick={() => playTTS(trans.text, trans.language)}
                        className={`${isChinese ? 'text-4xl md:text-6xl' : 'text-3xl md:text-4xl'} font-light tracking-tight text-zinc-100 ${showSpeaker ? 'cursor-pointer hover:text-white transition-colors' : ''}`}
                      >
                        <RubyText text={trans.text} />
                      </h2>
                      {trans.pronunciation && (
                        <div className="flex items-center gap-2">
                          <span className="text-zinc-500 text-sm font-light italic tracking-wider bg-zinc-900/40 px-3 py-1 rounded border border-zinc-900/50">
                            {trans.language === 'English' ? `[${trans.pronunciation}]` : trans.pronunciation}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-24 border-t border-zinc-900/50">
              <div className="flex items-center gap-6 mb-16">
                <h3 className="text-[11px] tracking-[0.4em] text-zinc-500 uppercase font-semibold">Usage Context</h3>
                <div className="h-[1px] w-full bg-gradient-to-r from-zinc-900 to-transparent"></div>
              </div>

              <div className="grid grid-cols-1 gap-20">
                {result.examples.map((example, idx) => (
                  <div key={idx} className="group/ex">
                    <div className="flex flex-col gap-6">
                      <span className="text-[9px] w-fit px-3 py-1 bg-zinc-900 text-zinc-500 uppercase tracking-widest font-bold rounded-full group-hover/ex:text-zinc-300 transition-colors">
                        {example.category}
                      </span>
                      <div className="space-y-8">
                        <div 
                          className="w-fit cursor-pointer group/read-main"
                          onClick={() => {
                            const isJP = /[\u3040-\u30ff\u4e00-\u9faf]/.test(example.original) && !/[a-zA-Z]/.test(example.original);
                            playTTS(example.original, isJP ? 'Japanese' : 'English');
                          }}
                        >
                          <p className="text-xl md:text-2xl text-zinc-300 font-light leading-relaxed group-hover/ex:text-white transition-colors inline-flex items-center gap-3">
                            <RubyText text={example.original} forcePlain={true} />
                            <svg className="opacity-0 group-hover/read-main:opacity-40 transition-opacity" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                            </svg>
                          </p>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-4">
                          {Object.entries(example.translations).map(([lang, text]) => {
                            const isPlayable = lang === 'Japanese' || lang === 'English';
                            return (
                              <div 
                                key={lang} 
                                onClick={() => isPlayable && playTTS(text as string, lang)}
                                className={`space-y-2 border-l border-zinc-900 pl-4 group-hover/ex:border-zinc-800 transition-colors ${isPlayable ? 'cursor-pointer hover:bg-white/5' : ''}`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-[8px] tracking-[0.2em] text-zinc-600 uppercase font-bold">{lang}</span>
                                  {isPlayable && <svg className="opacity-20" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon></svg>}
                                </div>
                                <p className="text-[13px] text-zinc-500 font-light leading-relaxed">
                                  <RubyText text={text as string} forcePlain={true} />
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {loading && (
          <div className="w-full space-y-16 animate-pulse">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
              {[1, 2, 3, 4].map(i => (
                <div key={i} className={`space-y-4 ${i === 1 ? 'md:col-span-2' : ''}`}>
                  <div className="h-3 w-16 bg-zinc-900 rounded"></div>
                  <div className="h-12 bg-zinc-900 rounded-lg"></div>
                </div>
              ))}
            </div>
          </div>
        )}

        <footer className="mt-40 pb-12 w-full text-center opacity-40 hover:opacity-100 transition-opacity duration-500">
          <p className="text-[9px] tracking-[0.5em] uppercase text-zinc-800 font-light">
            Zen Translate • Intelligent Design
          </p>
        </footer>
      </div>
    </div>
  );
};

export default App;
