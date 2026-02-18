
import { VideoFrame } from "../types";

export const extractFrames = (
  videoUrl: string,
  intervalSeconds: number = 2 // Intervalo base reduzido para maior detalhismo
): Promise<VideoFrame[]> => {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.muted = true;
    video.crossOrigin = "anonymous";

    const frames: VideoFrame[] = [];
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');

    video.onloadedmetadata = () => {
      const duration = video.duration;
      // Para vídeos longos, buscamos um equilíbrio: no máximo 100 frames para análise profunda
      // Isso dá 1 frame a cada 6s em um vídeo de 10 min.
      const dynamicInterval = Math.max(intervalSeconds, duration / 100);
      
      video.currentTime = 0;

      const capture = () => {
        if (!context) return;
        // Resolução balanceada para Gemini Flash analisar detalhes sem estourar payload
        const scale = Math.min(1, 640 / video.videoWidth);
        canvas.width = video.videoWidth * scale;
        canvas.height = video.videoHeight * scale;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        
        frames.push({
          data: canvas.toDataURL('image/jpeg', 0.6),
          timestamp: video.currentTime
        });
        
        const nextTime = video.currentTime + dynamicInterval;
        if (nextTime < duration) {
          video.currentTime = nextTime;
        } else {
          resolve(frames);
        }
      };
      video.onseeked = capture;
    };
    video.onerror = () => reject(new Error("Falha ao processar a mídia para análise detalhada."));
  });
};
