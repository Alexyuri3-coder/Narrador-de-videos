
export enum NarrationStyle {
  NEUTRAL = 'neutral',
  FUNNY = 'funny',
  DIDACTIC = 'didactic',
  DOCUMENTARY = 'documentary',
  EXCITED = 'excited',
  DRAMATIC = 'dramatic',
  SUSPENSE = 'suspense'
}

export enum VoiceType {
  WOMAN = 'Kore',
  MAN = 'Puck',
  CHILD = 'Zephyr'
}

export interface VideoFrame {
  data: string; // base64
  timestamp: number;
}

export interface NarrationSegment {
  startTime: number;
  text: string;
  audioData?: string; // base64 PCM
  audioBuffer?: AudioBuffer; // Decoded buffer for playback
}

export interface NarrationResult {
  segments: NarrationSegment[];
  analysis: string;
}

export interface AppState {
  videoFile: File | null;
  videoUrl: string | null;
  isProcessing: boolean;
  status: string;
  style: NarrationStyle;
  voice: VoiceType;
  result: NarrationResult | null;
  error: string | null;
  progress: number;
}
