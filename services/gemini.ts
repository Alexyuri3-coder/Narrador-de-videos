
import { GoogleGenAI, Modality, Type } from "@google/genai";
import { NarrationStyle, VideoFrame, VoiceType, NarrationSegment } from "../types";

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

export const analyzeVideoIntegral = async (
  frames: VideoFrame[],
  style: NarrationStyle,
  duration: number
): Promise<{ segments: NarrationSegment[]; analysis: string }> => {
  // Aumentado para 80-100 frames para capturar detalhes minuciosos em 10 minutos
  const maxFrames = 85;
  const step = Math.max(1, Math.floor(frames.length / maxFrames));
  const selectedFrames = frames.filter((_, i) => i % step === 0).slice(0, maxFrames);
  
  const imageParts = selectedFrames.map(frame => ({
    inlineData: {
      mimeType: "image/jpeg",
      data: frame.data.split(',')[1]
    }
  }));

  const stylePrompts = {
    [NarrationStyle.NEUTRAL]: "profissional, fluido e informativo",
    [NarrationStyle.FUNNY]: "espirituoso, dinâmico e cômico",
    [NarrationStyle.DIDACTIC]: "explicativo, detalhado e envolvente",
    [NarrationStyle.DOCUMENTARY]: "narrativo, épico e profundamente descritivo",
    [NarrationStyle.EXCITED]: "eufórico, rápido e vibrante",
    [NarrationStyle.DRAMATIC]: "intenso, carregado de emoção e pausas estratégicas",
    [NarrationStyle.SUSPENSE]: "tenso, atmosférico e misterioso"
  };

  const prompt = `
    Você é um roteirista e narrador premiado. Sua tarefa é analisar este vídeo de ${duration.toFixed(0)} segundos e criar uma NARRATIVA FLUIDA E DETALHADA.
    
    DIRETRIZES DE FLUIDEZ:
    1. A narração deve cobrir o vídeo INTEGRALMENTE, sem grandes vácuos de silêncio.
    2. Descreva detalhes minuciosos das cenas: cores, movimentos, expressões, mudanças de ambiente e ações sutis.
    3. Transforme a análise em uma história contínua, onde um segmento se conecta logicamente ao próximo.
    4. Use o estilo: ${stylePrompts[style]}.
    5. Distribua os segmentos de forma que a cada 5 a 15 segundos haja uma nova intervenção narrativa.
    
    ESTRUTURA DE SAÍDA:
    Crie uma lista de segmentos com 'startTime' (segundos) e 'text' (a fala).
    O texto deve ser natural para leitura em voz alta.
    
    Retorne rigorosamente em JSON:
    {
      "analysis": "resumo detalhado dos visuais e da progressão da história",
      "segments": [
        { "startTime": 0, "text": "Iniciamos nossa jornada observando..." },
        { "startTime": 8, "text": "Agora, note como os detalhes em destaque revelam..." }
      ]
    }
  `;

  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: { parts: [...imageParts, { text: prompt }] },
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          analysis: { type: Type.STRING },
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                startTime: { type: Type.NUMBER },
                text: { type: Type.STRING }
              },
              required: ["startTime", "text"]
            }
          }
        },
        required: ["analysis", "segments"]
      }
    }
  });

  return JSON.parse(response.text || '{}');
};

export const generateSegmentTTS = async (text: string, voice: VoiceType, style: NarrationStyle): Promise<string> => {
  // Ajuste de entonação para garantir fluidez na fala sintetizada
  const styleContext = `Estilo ${style}. Leia de forma fluida, clara e natural, respeitando a pontuação:`;
  
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash-preview-tts",
    contents: [{ parts: [{ text: `${styleContext} ${text}` }] }],
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voice },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData?.data;
  if (!base64Audio) throw new Error("Erro na síntese de voz do segmento.");
  return base64Audio;
};

export const decodePCM = async (
  base64: string,
  ctx: AudioContext
): Promise<AudioBuffer> => {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  
  const dataInt16 = new Int16Array(bytes.buffer);
  const buffer = ctx.createBuffer(1, dataInt16.length, 24000);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < dataInt16.length; i++) channelData[i] = dataInt16[i] / 32768.0;
  return buffer;
};
