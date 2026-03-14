/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { 
  Mic, 
  MicOff, 
  X,
  Volume2, 
  VolumeX, 
  Send, 
  BookOpen, 
  MessageSquare, 
  Award, 
  ChevronRight, 
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Play,
  User,
  Sparkles,
  BrainCircuit,
  Menu
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI, Modality } from "@google/genai";
import ReactMarkdown from 'react-markdown';

// Helper to extract text from React children
const extractText = (children: any): string => {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(extractText).join('');
  if (children && typeof children === 'object' && children.props && children.props.children) {
    return extractText(children.props.children);
  }
  return '';
};

// Types
type Level = 'Beginner' | 'Elementary' | 'Intermediate' | 'Upper Intermediate' | 'Advanced';

interface StudentProfile {
  commonMistakes: string[];
  interests: string[];
  strengths: string[];
  lastTopics: string[];
  learningStyle: string;
}

interface LearnedItem {
  id: string;
  original: string;
  translation: string;
  type: 'vocabulary' | 'grammar' | 'phrase';
  context?: string;
}

interface Message {
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  audioUrl?: string;
  feedback?: {
    grammar?: string;
    pronunciation?: string;
    suggestion?: string;
  };
}

interface LessonStep {
  id: number;
  title: string;
  description: string;
}

const LESSON_STEPS: LessonStep[] = [
  { id: 1, title: "Giới thiệu", description: "Giới thiệu chủ đề bài học" },
  { id: 2, title: "Từ vựng", description: "Dạy từ vựng quan trọng" },
  { id: 3, title: "Ngữ pháp", description: "Giải thích cấu trúc câu" },
  { id: 4, title: "Hội thoại mẫu", description: "Ví dụ hội thoại" },
  { id: 5, title: "Luyện nói", description: "Luyện nói với AI" },
  { id: 6, title: "Trắc nghiệm", description: "Câu hỏi trắc nghiệm" },
  { id: 7, title: "Phản hồi", description: "Phản hồi và sửa lỗi" },
  { id: 8, title: "Tổng kết", description: "Tổng kết bài học" },
];

export default function App() {
  const [level, setLevel] = useState<Level>('Beginner');
  const [currentStep, setCurrentStep] = useState(1);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isTtsEnabled, setIsTtsEnabled] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [topic, setTopic] = useState('Ordering Food');
  const [lastInputMethod, setLastInputMethod] = useState<'text' | 'voice'>('text');
  const [studentProfile, setStudentProfile] = useState<StudentProfile>({
    commonMistakes: [],
    interests: [],
    strengths: [],
    lastTopics: [],
    learningStyle: 'Thích giải thích chi tiết'
  });
  const [learnedItems, setLearnedItems] = useState<LearnedItem[]>([]);
  const [activeTab, setActiveTab] = useState<'progress' | 'review' | 'profile'>('progress');
  const [isVocabModalOpen, setIsVocabModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  
  const chatEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);
  const synthRef = useRef<SpeechSynthesis | null>(null);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAudioUrlRef = useRef<string | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const speechSessionRef = useRef<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const transcriptRef = useRef<string>('');

  // Initialize AI
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

  const cleanupAudio = () => {
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.src = "";
        currentAudioRef.current.load();
      } catch (e) {}
      currentAudioRef.current = null;
    }
    if (currentAudioUrlRef.current) {
      URL.revokeObjectURL(currentAudioUrlRef.current);
      currentAudioUrlRef.current = null;
    }
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
        audioSourceRef.current.disconnect();
      } catch (e) {}
      audioSourceRef.current = null;
    }
  };

  const playBase64Audio = async (base64: string) => {
    cleanupAudio();
    
    try {
      const binStr = atob(base64);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }

      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      const audioCtx = audioContextRef.current;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      let audioBuffer: AudioBuffer;
      
      // Check if it's WAV (RIFF header)
      const isWav = bytes.length > 4 && 
                    bytes[0] === 0x52 && // R
                    bytes[1] === 0x49 && // I
                    bytes[2] === 0x46 && // F
                    bytes[3] === 0x46;   // F
                    
      if (isWav) {
        audioBuffer = await audioCtx.decodeAudioData(bytes.buffer.slice(0));
      } else {
        // Assume raw PCM 16-bit, 24kHz, mono
        const int16Array = new Int16Array(bytes.buffer);
        const float32Array = new Float32Array(int16Array.length);
        for (let i = 0; i < int16Array.length; i++) {
          float32Array[i] = int16Array[i] / 32768.0;
        }
        audioBuffer = audioCtx.createBuffer(1, float32Array.length, 24000);
        audioBuffer.getChannelData(0).set(float32Array);
      }

      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(audioCtx.destination);
      audioSourceRef.current = source;

      return new Promise<void>((resolve, reject) => {
        source.onended = () => {
          cleanupAudio();
          resolve();
        };
        source.start();
      });
    } catch (e) {
      console.error("Audio preparation failed:", e);
      throw e;
    }
  };

  useEffect(() => {
    // Pre-load voices
    if (window.speechSynthesis) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices();
      };
    }

    // Initialize Speech Recognition
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'en-US';

      recognitionRef.current.onresult = (event: any) => {
        const transcript = Array.from(event.results)
          .map((result: any) => result[0])
          .map((result) => result.transcript)
          .join('');
        
        if (isSpeaking || isLoading) return;
        
        setInputText(transcript);
        transcriptRef.current = transcript;
      };

      recognitionRef.current.onerror = () => {
        setIsRecording(false);
      };

      recognitionRef.current.onend = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          mediaRecorderRef.current.stop();
        }
        setIsRecording(false);
      };
    }

    // Initialize Speech Synthesis
    synthRef.current = window.speechSynthesis;

    // Initial message from Ms. Anna
    const initialGreeting = `Chào bạn! 👋 Mình là **Ms. Anna**, giáo viên tiếng Anh của bạn đây! ✨ Hôm nay chúng ta sẽ cùng nhau khám phá chủ đề *"${topic}"* nhé. Bạn đã sẵn sàng chưa nào? 🚀`;
    setMessages([{
      role: 'model',
      text: initialGreeting,
      timestamp: Date.now()
    }]);
    // We don't speak the initial greeting automatically unless we want to, 
    // but the user said "only when I use mic". 
    // However, for the very first greeting, it's usually fine. 
    // Let's stick to the rule strictly.
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const speak = async (text: string, force: boolean = false) => {
    if (!isTtsEnabled) return;
    if (!force && lastInputMethod !== 'voice') return;
    
    if (synthRef.current) synthRef.current.cancel();
    cleanupAudio();

    if (isRecording) {
      recognitionRef.current?.stop();
      setIsRecording(false);
    }

    if (!text.trim()) return;

    const sessionId = Date.now();
    speechSessionRef.current = sessionId;
    setIsSpeaking(true);

    // Split text into sentences and detect language for each
    const sentences = text.match(/[^.!?]+[.!?]*/g)?.filter(s => s.trim().length > 0) || [text];
    const chunks: { text: string; lang: 'en-US' | 'vi-VN' }[] = [];

    sentences.forEach(sentence => {
      // Improved markdown stripping for TTS
      const cleanSentence = sentence
        .replace(/(\*\*|__)(.*?)\1/g, '$2') // Bold
        .replace(/(\*|_)(.*?)\1/g, '$2')    // Italic
        .replace(/\[(.*?)\]\(.*?\)/g, '$1') // Links
        .replace(/`{1,3}.*?`{1,3}/g, '')    // Code blocks
        .replace(/[#*`~_]/g, '')            // Remaining symbols
        .trim();
        
      if (!cleanSentence) return;

      const hasVietnamese = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(sentence);
      const lang = hasVietnamese ? 'vi-VN' : 'en-US';
      
      if (lang === 'vi-VN' && cleanSentence.length > 150) {
        const subChunks = cleanSentence.match(/[^,;:]+[,;:]*/g) || [cleanSentence];
        subChunks.forEach(sc => {
          if (sc.trim()) chunks.push({ text: sc.trim(), lang });
        });
      } else {
        chunks.push({ text: cleanSentence, lang });
      }
    });

    if (chunks.length === 0) {
      setIsSpeaking(false);
      return;
    }

    let currentChunkIndex = 0;

    const playNextChunk = async () => {
      if (speechSessionRef.current !== sessionId) return;

      if (currentChunkIndex >= chunks.length) {
        setIsSpeaking(false);
        return;
      }

      const chunk = chunks[currentChunkIndex];
      
      const playWithBrowser = () => {
        const utterance = new SpeechSynthesisUtterance(chunk.text);
        utterance.lang = chunk.lang;
        utterance.rate = 0.9;
        
        // Select best voice (Northern Vietnamese for vi-VN)
        const voices = window.speechSynthesis.getVoices();
        if (chunk.lang === 'vi-VN') {
          const femaleVoices = ['Google Tiếng Việt', 'Microsoft HoaiMy', 'Linh'];
          let selectedVoice = null;
          for (const name of femaleVoices) {
            selectedVoice = voices.find(v => v.name.includes(name));
            if (selectedVoice) break;
          }
          // Fallback to any Vietnamese voice EXCEPT Microsoft An (which is male)
          if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('vi') && !v.name.includes('An'));
          if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('vi'));
          if (selectedVoice) utterance.voice = selectedVoice;
        } else {
          const enVoices = ['Google US English', 'Microsoft Zira', 'Samantha', 'Alex'];
          let selectedVoice = null;
          for (const name of enVoices) {
            selectedVoice = voices.find(v => v.name.includes(name) && v.lang.includes('en'));
            if (selectedVoice) break;
          }
          if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('en'));
          if (selectedVoice) utterance.voice = selectedVoice;
        }
        
        utterance.onstart = () => {
          if (speechSessionRef.current === sessionId) {
            setIsSpeaking(true);
          } else {
            synthRef.current?.cancel();
          }
        };

        utterance.onend = () => {
          if (speechSessionRef.current === sessionId) {
            currentChunkIndex++;
            playNextChunk();
          }
        };

        utterance.onerror = () => {
          if (speechSessionRef.current === sessionId) {
            currentChunkIndex++;
            playNextChunk();
          }
        };

        synthRef.current?.speak(utterance);
      };

      if (chunk.lang === 'vi-VN') {
        try {
          setIsSpeaking(true);
          const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(chunk.text)}`;
          const audio = new Audio(url);
          currentAudioRef.current = audio;
          
          await new Promise<void>((resolve, reject) => {
            audio.onended = () => resolve();
            audio.onerror = reject;
            audio.play().catch(reject);
          });
          
          if (speechSessionRef.current === sessionId) {
            currentChunkIndex++;
            playNextChunk();
          }
        } catch (err) {
          console.warn("Google TTS failed, falling back to browser TTS", err);
          playWithBrowser();
        }
      } else {
        playWithBrowser();
      }
    };

    playNextChunk();
  };

  const playPronunciation = async (text: string, lang: 'en-US' | 'vi-VN' = 'en-US') => {
    if (synthRef.current) synthRef.current.cancel();
    cleanupAudio();

    const sessionId = Date.now();
    speechSessionRef.current = sessionId;

    const trimmedText = text.trim();
    // Ensure there's actual content to speak
    if (!trimmedText || !/[a-zA-Z0-9]/.test(trimmedText)) return;

    // Use Google Translate TTS for Vietnamese to guarantee Northern accent
    if (lang === 'vi-VN') {
      try {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(trimmedText)}`;
        const audio = new Audio(url);
        currentAudioRef.current = audio;
        
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = reject;
          audio.play().catch(reject);
        });
        return;
      } catch (err) {
        console.warn("Google TTS failed, falling back to browser TTS", err);
      }
    } else {
      try {
        const response = await ai.models.generateContent({
          model: "gemini-2.5-flash-preview-tts",
          contents: [{ parts: [{ text: `Say: ${trimmedText}` }] }],
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Kore' },
              },
            },
          },
        });

        const part = response.candidates?.[0]?.content?.parts?.[0];
        const base64Audio = part?.inlineData?.data;

        if (base64Audio && base64Audio.length > 64) {
          if (speechSessionRef.current !== sessionId) return;
          try {
            await playBase64Audio(base64Audio);
            return;
          } catch (playError) {
            console.error("Pronunciation play failed:", playError);
            cleanupAudio();
          }
        }
      } catch (error: any) {
        if (error?.message?.includes('429') || error?.message?.includes('RESOURCE_EXHAUSTED')) {
          console.warn("Gemini TTS Quota exceeded, falling back to browser voice.");
        } else {
          console.error("Pronunciation Error:", error);
        }
      }
    }

    if (speechSessionRef.current !== sessionId) return;
    // Fallback to browser TTS
    const utterance = new SpeechSynthesisUtterance(trimmedText);
    utterance.lang = lang;
    utterance.rate = 0.8;
    
    // Select best voice
    const voices = window.speechSynthesis.getVoices();
    if (lang === 'vi-VN') {
      const femaleVoices = ['Google Tiếng Việt', 'Microsoft HoaiMy', 'Linh'];
      let selectedVoice = null;
      for (const name of femaleVoices) {
        selectedVoice = voices.find(v => v.name.includes(name));
        if (selectedVoice) break;
      }
      // Fallback to any Vietnamese voice EXCEPT Microsoft An (which is male)
      if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('vi') && !v.name.includes('An'));
      if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('vi'));
      if (selectedVoice) utterance.voice = selectedVoice;
    } else {
      const enVoices = ['Google US English', 'Microsoft Zira', 'Samantha', 'Alex'];
      let selectedVoice = null;
      for (const name of enVoices) {
        selectedVoice = voices.find(v => v.name.includes(name) && v.lang.includes('en'));
        if (selectedVoice) break;
      }
      if (!selectedVoice) selectedVoice = voices.find(v => v.lang.includes('en'));
      if (selectedVoice) utterance.voice = selectedVoice;
    }

    synthRef.current?.speak(utterance);
  };

  const toggleRecording = async () => {
    if (isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsRecording(false);
    } else {
      if (isSpeaking) {
        cleanupAudio();
        setIsSpeaking(false);
        if (synthRef.current) synthRef.current.cancel();
      }
      
      setLastInputMethod('voice');
      setInputText('');
      transcriptRef.current = '';

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mediaRecorder = new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        audioChunksRef.current = [];

        mediaRecorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        mediaRecorder.onstop = () => {
          const audioBlob = new Blob(audioChunksRef.current, { type: mediaRecorder.mimeType || 'audio/webm' });
          const reader = new FileReader();
          reader.readAsDataURL(audioBlob);
          reader.onloadend = () => {
            const base64data = (reader.result as string).split(',')[1];
            handleSendAudioMessage(base64data, audioBlob, transcriptRef.current);
          };
          stream.getTracks().forEach(track => track.stop());
        };

        mediaRecorder.start();
        setIsRecording(true);

        if (recognitionRef.current) {
          recognitionRef.current.start();
        }
      } catch (err) {
        console.error("Error accessing microphone:", err);
        alert("Không thể truy cập micro. Vui lòng cấp quyền trong trình duyệt.");
      }
    }
  };

  const handleSendAudioMessage = async (base64Audio: string, audioBlob: Blob, transcribedText: string) => {
    const audioUrl = URL.createObjectURL(audioBlob);
    const userMsg: Message = {
      role: 'user',
      text: transcribedText || "🎤 *Tin nhắn thoại*",
      audioUrl,
      timestamp: Date.now()
    };
    setMessages(prev => [...prev, userMsg]);
    setInputText('');
    setIsLoading(true);

    try {
      const systemInstruction = `
        Bạn là Ms. Anna, giáo viên tiếng Anh siêu thân thiện và nhiệt tình.
        Học viên đang ở trình độ: ${level}.
        Chủ đề hiện tại: ${topic}.
        Bước hiện tại trong bài học: ${LESSON_STEPS[currentStep - 1].title}.

        Quy tắc:
        1. Luôn phản hồi như một giáo viên cực kỳ thân thiện, nhiệt tình và kiên nhẫn.
        2. SỬ DỤNG NHIỀU BIỂU TƯỢNG CẢM XÚC (EMOJIS) 🌟🎉😊.
        3. SỬ DỤNG MARKDOWN: In đậm (**text**) cho các từ vựng quan trọng.
        4. KHÔNG chào hỏi lại nếu cuộc trò chuyện đã bắt đầu.

        ĐẶC BIỆT KHI CÓ FILE ÂM THANH (HỌC VIÊN ĐANG LUYỆN NÓI):
        - Hãy NGHE THẬT KỸ file âm thanh đính kèm.
        - Đánh giá chi tiết phát âm, trọng âm, ngữ điệu của học viên.
        - Chỉ ra các từ phát âm sai (nếu có) và hướng dẫn chi tiết cách đặt khẩu hình miệng (răng, môi, lưỡi) để sửa.
        - Cung cấp link YouTube để học viên xem video minh họa khẩu hình miệng (ví dụ: [Xem video hướng dẫn phát âm âm /θ/](https://www.youtube.com/results?search_query=how+to+pronounce+th+sound+in+english)).
        - Chấm điểm phát âm (ví dụ: 8/10) và luôn dành lời khen ngợi, động viên! 👏
      `;

      const parts: any[] = [
        { inlineData: { mimeType: audioBlob.type || 'audio/webm', data: base64Audio } }
      ];
      
      if (transcribedText) {
        parts.push({ text: `Học viên định nói: "${transcribedText}". Hãy đánh giá phát âm trong file audio.` });
      } else {
        parts.push({ text: `Hãy đánh giá phát âm của tôi trong file audio này.` });
      }

      const response = await ai.models.generateContent({
        model: "gemini-3.1-pro-preview",
        contents: [{ parts }],
        config: {
          systemInstruction
        }
      });

      const aiText = response.text || "Cô đã nghe được giọng của em rồi! Phát âm khá tốt, hãy tiếp tục phát huy nhé! 🌟";
      
      const aiMessage: Message = {
        role: 'model',
        text: aiText,
        timestamp: Date.now()
      };

      setMessages(prev => [...prev, aiMessage]);
      speak(aiText);
    } catch (error) {
      console.error("Audio Chat Error:", error);
      setMessages(prev => [...prev, {
        role: 'model',
        text: "Xin lỗi, cô đang gặp chút vấn đề kỹ thuật khi nghe file âm thanh. Em có thể nói lại được không? 😅",
        timestamp: Date.now()
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendMessage = async (text: string = inputText, method: 'text' | 'voice' = 'text') => {
    if (!text.trim() || isLoading) return;

    setLastInputMethod(method);
    const userMessage: Message = {
      role: 'user',
      text: text,
      timestamp: Date.now()
    };

    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    setIsLoading(true);

    try {
      const systemInstruction = `
        Bạn là Ms. Anna, giáo viên tiếng Anh người Việt với 10 năm kinh nghiệm.
        Học viên đang ở trình độ: ${level}.
        Chủ đề hiện tại: ${topic}.
        Bước hiện tại trong bài học: ${LESSON_STEPS[currentStep - 1].title}.

        Hồ sơ học viên (AI hãy học hỏi từ đây):
        - Lỗi hay gặp: ${studentProfile.commonMistakes.join(', ') || 'Chưa rõ'}
        - Sở thích: ${studentProfile.interests.join(', ') || 'Chưa rõ'}
        - Điểm mạnh: ${studentProfile.strengths.join(', ') || 'Chưa rõ'}
        - Phong cách học: ${studentProfile.learningStyle}
        
        Quy tắc:
        1. Luôn phản hồi như một giáo viên cực kỳ thân thiện, nhiệt tình và kiên nhẫn.
        2. SỬ DỤNG NHIỀU BIỂU TƯỢNG CẢM XÚC (EMOJIS) 🌟🎉😊 để thể hiện cảm xúc, sự khích lệ và làm cho cuộc trò chuyện sinh động hơn.
        3. Nếu học viên nói tiếng Anh sai, hãy sửa lỗi (ngữ pháp/từ vựng) một cách nhẹ nhàng, khích lệ và giải thích bằng tiếng Việt.
        4. Dùng tiếng Việt để giải thích và tiếng Anh để luyện tập.
        5. Luôn khen ngợi và động viên học viên (ví dụ: "Giỏi quá! 👏", "Tuyệt vời! 🌟").
        6. Khuyến khích học viên nói nhiều hơn.
        7. Phản hồi ngắn gọn, súc tích nhưng đầy năng lượng tích cực.
        8. Nếu đang ở bước "Luyện nói", hãy đóng vai (roleplay) tự nhiên và thú vị.
        9. SỬ DỤNG MARKDOWN: 
           - In đậm (**text**) cho các từ vựng quan trọng.
           - In nghiêng (*text*) cho các câu ví dụ tiếng Anh.
        10. KHÔNG chào hỏi lại (ví dụ: "Chào bạn", "Chào em") nếu cuộc trò chuyện đã bắt đầu. Hãy đi thẳng vào bài học hoặc trả lời trực tiếp.
        
        Định dạng phản hồi:
        Hãy trả lời trực tiếp. Nếu có sửa lỗi, hãy để trong một phần riêng hoặc giải thích rõ ràng.
      `;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: messages.concat(userMessage).map(m => ({
          role: m.role,
          parts: [{ text: m.text }]
        })),
        config: {
          systemInstruction
        }
      });

      const aiText = response.text || "Xin lỗi, mình gặp chút trục trặc. Bạn nói lại được không?";
      
      const aiMessage: Message = {
        role: 'model',
        text: aiText,
        timestamp: Date.now()
      };

      setMessages(prev => [...prev, aiMessage]);
      setIsLoading(false);
      
      // Only speak if user used voice
      if (method === 'voice') {
        speak(aiText);
      }

      // Periodically update student profile (every 4 messages)
      if (messages.length > 0 && messages.length % 2 === 0) {
        updateProfile([...messages, userMessage, aiMessage]);
        extractLearnedItems([...messages, userMessage, aiMessage]);
      }
    } catch (error) {
      console.error("AI Error:", error);
      setIsLoading(false);
    }
  };

  const updateProfile = async (history: Message[]) => {
    try {
      const prompt = `
        Dựa trên lịch sử trò chuyện sau, hãy cập nhật hồ sơ học tập của học viên.
        Trả về định dạng JSON với các trường: commonMistakes (mảng string), interests (mảng string), strengths (mảng string), learningStyle (string).
        
        Lịch sử:
        ${history.slice(-6).map(m => `${m.role}: ${m.text}`).join('\n')}
      `;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [{ parts: [{ text: prompt }] }],
        config: {
          responseMimeType: "application/json"
        }
      });

      if (response.text) {
        const newProfile = JSON.parse(response.text);
        setStudentProfile(prev => ({
          ...prev,
          ...newProfile
        }));
      }
    } catch (error) {
      console.error("Profile Update Error:", error);
    }
  };

  const extractLearnedItems = async (history: Message[]) => {
    try {
      const prompt = `
        Dựa trên lịch sử trò chuyện sau, hãy trích xuất các từ vựng (vocabulary), cấu trúc ngữ pháp (grammar) và các cụm từ (phrase) quan trọng mà học viên đã học.
        Trả về định dạng JSON là một mảng các đối tượng với các trường: original (tiếng Anh), translation (tiếng Việt), type ('vocabulary' | 'grammar' | 'phrase'), context (câu ví dụ nếu có).
        
        Lịch sử:
        ${history.slice(-10).map(m => `${m.role}: ${m.text}`).join('\n')}
      `;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [{ parts: [{ text: prompt }] }],
        config: {
          responseMimeType: "application/json"
        }
      });

      if (response.text) {
        const newItems: any[] = JSON.parse(response.text);
        setLearnedItems(prev => {
          const existingTexts = new Set(prev.map(item => item.original.toLowerCase()));
          const uniqueNewItems = newItems
            .filter(item => !existingTexts.has(item.original.toLowerCase()))
            .map(item => ({ ...item, id: Math.random().toString(36).substr(2, 9) }));
          return [...prev, ...uniqueNewItems];
        });
      }
    } catch (error) {
      console.error("Extract Items Error:", error);
    }
  };

  const goToStep = (stepId: number) => {
    if (stepId === currentStep) return;
    
    setCurrentStep(stepId);
    const step = LESSON_STEPS.find(s => s.id === stepId);
    if (step) {
      const transitionMsg = `Chúng ta sẽ chuyển sang bước: ${step.title}. ${step.description}. Bạn đã sẵn sàng chưa?`;
      setMessages(prev => [...prev, {
        role: 'model',
        text: transitionMsg,
        timestamp: Date.now()
      }]);
      speak(transitionMsg);
    }
  };

  const handleNextTopic = async () => {
    setIsLoading(true);
    try {
      const prompt = `Học viên đã hoàn thành lộ trình cho chủ đề "${topic}". Hãy gợi ý một chủ đề tiếp theo phù hợp với trình độ ${level} và sở thích của học viên (${studentProfile.interests.join(', ')}). Giới thiệu ngắn gọn về chủ đề mới này và hỏi học viên có muốn bắt đầu không.`;
      
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [{ parts: [{ text: prompt }] }],
        config: {
          systemInstruction: `Bạn là Ms. Anna, giáo viên tiếng Anh siêu thân thiện và nhiệt tình. Phản hồi ngắn gọn, tràn đầy năng lượng tích cực bằng tiếng Việt. BẮT BUỘC SỬ DỤNG NHIỀU EMOJIS 🌟🎉😊. SỬ DỤNG MARKDOWN: In đậm (**text**) cho từ vựng quan trọng.`
        }
      });

      const aiText = response.text || "Chúng ta đã hoàn thành bài học hôm nay rồi! 🎉 Bạn muốn học chủ đề gì tiếp theo nào? ✨";
      
      const aiMessage: Message = {
        role: 'model',
        text: aiText,
        timestamp: Date.now()
      };

      setMessages(prev => [...prev, aiMessage]);
      speak(aiText);
    } catch (error) {
      console.error("Next Topic Error:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const nextStep = () => {
    if (currentStep < LESSON_STEPS.length) {
      goToStep(currentStep + 1);
    } else {
      handleNextTopic();
    }
  };

  const sidebarContent = (
    <>
      {/* Tabs for Sidebar */}
      <div className="flex bg-white p-1 rounded-xl border border-black/5 shadow-sm">
        <button 
          onClick={() => setActiveTab('progress')}
          className={`flex-1 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all ${activeTab === 'progress' ? 'bg-emerald-500 text-white shadow-md' : 'text-gray-400 hover:text-gray-600'}`}
        >
          Lộ trình
        </button>
        <button 
          onClick={() => setActiveTab('review')}
          className={`flex-1 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all ${activeTab === 'review' ? 'bg-emerald-500 text-white shadow-md' : 'text-gray-400 hover:text-gray-600'}`}
        >
          Ôn tập
        </button>
        <button 
          onClick={() => setActiveTab('profile')}
          className={`flex-1 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all ${activeTab === 'profile' ? 'bg-emerald-500 text-white shadow-md' : 'text-gray-400 hover:text-gray-600'}`}
        >
          Hồ sơ
        </button>
      </div>

      {activeTab === 'profile' && (
        <div className="bg-white rounded-2xl p-5 border border-black/5 shadow-sm">
          <h2 className="font-bold text-sm uppercase tracking-widest text-indigo-500 mb-4 flex items-center gap-2">
            <BrainCircuit size={16} /> AI Đang học về bạn
          </h2>
          <div className="space-y-4">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase mb-1">Phong cách học</p>
              <p className="text-xs font-medium text-gray-700">{studentProfile.learningStyle}</p>
            </div>
            {studentProfile.commonMistakes.length > 0 && (
              <div>
                <p className="text-[10px] font-bold text-gray-400 uppercase mb-1">Lỗi cần chú ý</p>
                <div className="flex flex-wrap gap-1">
                  {studentProfile.commonMistakes.slice(0, 5).map((m, i) => (
                    <span key={i} className="bg-red-50 text-red-600 text-[10px] px-2 py-0.5 rounded-full border border-red-100">{m}</span>
                  ))}
                </div>
              </div>
            )}
            {studentProfile.interests.length > 0 && (
              <div>
                <p className="text-[10px] font-bold text-gray-400 uppercase mb-1">Sở thích</p>
                <div className="flex flex-wrap gap-1">
                  {studentProfile.interests.slice(0, 5).map((m, i) => (
                    <span key={i} className="bg-indigo-50 text-indigo-600 text-[10px] px-2 py-0.5 rounded-full border border-indigo-100">{m}</span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'review' && (
        <div className="flex flex-col gap-4">
          <div className="bg-white rounded-2xl p-5 border border-black/5 shadow-sm">
            <h2 className="font-bold text-sm uppercase tracking-widest text-emerald-600 mb-4 flex items-center gap-2">
              <Award size={16} /> Từ vựng & Ngữ pháp
            </h2>
            
            {learnedItems.length === 0 ? (
              <div className="text-center py-8">
                <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-3 text-gray-300">
                  <BookOpen size={24} />
                </div>
                <p className="text-xs text-gray-400">Chưa có từ vựng nào được lưu. Hãy tiếp tục trò chuyện nhé!</p>
              </div>
            ) : (
              <div className="space-y-6">
                {['vocabulary', 'grammar', 'phrase'].map((type) => {
                  const items = learnedItems.filter(i => i.type === type);
                  if (items.length === 0) return null;
                  
                  return (
                    <div key={type}>
                      <h3 className="text-[10px] font-bold text-gray-400 uppercase mb-3 flex items-center gap-2">
                        {type === 'vocabulary' ? 'Từ vựng' : type === 'grammar' ? 'Ngữ pháp' : 'Mẫu câu'}
                        <span className="bg-gray-100 text-gray-500 px-1.5 rounded-md">{items.length}</span>
                      </h3>
                      <div className="space-y-3">
                        {items.map((item) => (
                          <div key={item.id} className="group bg-gray-50/50 hover:bg-emerald-50 p-3 rounded-xl border border-black/5 transition-all">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex-1">
                                <p className="font-bold text-sm text-gray-800">{item.original}</p>
                                <p className="text-xs text-gray-500 italic mb-1">{item.translation}</p>
                                {item.context && (
                                  <p className="text-[10px] text-gray-400 leading-tight">"{item.context}"</p>
                                )}
                              </div>
                              <button 
                                onClick={() => playPronunciation(item.original)}
                                className="p-1.5 bg-white rounded-lg text-emerald-600 shadow-sm opacity-0 group-hover:opacity-100 transition-opacity"
                              >
                                <Volume2 size={14} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'progress' && (
        <div className="bg-white rounded-2xl p-5 border border-black/5 shadow-sm">
          <h2 className="font-bold text-sm uppercase tracking-widest text-gray-400 mb-4 flex items-center gap-2">
            <BookOpen size={16} /> Lộ trình bài học
          </h2>
          <div className="space-y-2">
            {LESSON_STEPS.map((step) => (
              <div 
                key={step.id}
                onClick={() => {
                  goToStep(step.id);
                  setIsMobileMenuOpen(false);
                }}
                className={`relative flex items-start gap-3 p-3 rounded-xl transition-all cursor-pointer ${
                  currentStep === step.id 
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' 
                    : currentStep > step.id 
                      ? 'text-gray-400' 
                      : 'text-gray-500 hover:bg-gray-50'
                }`}
              >
                <div className={`mt-1 flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
                  currentStep === step.id 
                    ? 'bg-emerald-500 text-white' 
                    : currentStep > step.id 
                      ? 'bg-emerald-100 text-emerald-600' 
                      : 'bg-gray-200 text-gray-500'
                }`}>
                  {currentStep > step.id ? <CheckCircle2 size={12} /> : step.id}
                </div>
                <div>
                  <p className="font-bold text-sm">{step.title}</p>
                  <p className="text-[11px] opacity-70 leading-tight">{step.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {currentStep < LESSON_STEPS.length ? (
        <div className="bg-emerald-600 rounded-2xl p-5 text-white shadow-xl shadow-emerald-100 relative overflow-hidden group">
          <div className="relative z-10">
            <h3 className="font-bold text-lg mb-1">Chủ đề hôm nay</h3>
            <p className="text-emerald-100 text-sm mb-4">{topic}</p>
            <button 
              onClick={() => {
                nextStep();
                setIsMobileMenuOpen(false);
              }}
              disabled={isLoading}
              className="w-full bg-white text-emerald-600 font-bold py-2.5 rounded-xl flex items-center justify-center gap-2 hover:bg-emerald-50 transition-colors disabled:opacity-70"
            >
              Bước tiếp theo <ChevronRight size={18} />
            </button>
          </div>
          <Sparkles className="absolute -right-4 -bottom-4 text-emerald-500/30 w-24 h-24 rotate-12 group-hover:scale-110 transition-transform" />
        </div>
      ) : (
        <button 
          onClick={() => {
            nextStep();
            setIsMobileMenuOpen(false);
          }}
          disabled={isLoading}
          className="w-full text-left bg-indigo-600 rounded-2xl p-5 text-white shadow-xl shadow-indigo-100 relative overflow-hidden group hover:bg-indigo-700 transition-all disabled:opacity-70 disabled:cursor-not-allowed"
        >
          <div className="relative z-10">
            <div className="flex items-center gap-2 mb-1">
              <Sparkles size={20} className="text-indigo-200" />
              <h3 className="font-bold text-lg">Hoàn thành chủ đề!</h3>
            </div>
            <p className="text-indigo-100 text-sm mb-4">Bạn đã học xong "{topic}".</p>
            <div className="w-full bg-white text-indigo-600 font-bold py-2.5 rounded-xl flex items-center justify-center gap-2 shadow-sm group-hover:shadow-md transition-all">
              Chủ đề tiếp theo <ChevronRight size={18} />
            </div>
          </div>
          <BrainCircuit className="absolute -right-4 -bottom-4 text-indigo-500/30 w-24 h-24 rotate-12 group-hover:scale-110 transition-transform" />
        </button>
      )}
    </>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans selection:bg-emerald-100">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-black/5 px-4 lg:px-6 py-3 lg:py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2 lg:gap-3">
            <button 
              onClick={() => setIsMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <Menu size={24} />
            </button>
            <div className="w-8 h-8 lg:w-10 lg:h-10 bg-emerald-500 rounded-xl flex items-center justify-center text-white shadow-lg shadow-emerald-200">
              <Sparkles size={20} className="lg:w-6 lg:h-6" />
            </div>
            <div>
              <h1 className="font-bold text-base lg:text-lg tracking-tight">AI English Teacher</h1>
              <p className="text-[10px] lg:text-xs text-emerald-600 font-medium uppercase tracking-wider">Ms. Anna • {level}</p>
            </div>
          </div>
          
          <div className="flex items-center gap-2 lg:gap-4">
            <select 
              value={level} 
              onChange={(e) => setLevel(e.target.value as Level)}
              className="hidden md:block bg-gray-100 border-none rounded-lg px-3 py-1.5 text-sm font-medium focus:ring-2 focus:ring-emerald-500 outline-none transition-all"
            >
              <option>Beginner</option>
              <option>Elementary</option>
              <option>Intermediate</option>
              <option>Upper Intermediate</option>
              <option>Advanced</option>
            </select>
            
            <button 
              onClick={() => setIsTtsEnabled(!isTtsEnabled)}
              className={`p-2 rounded-full transition-colors ${isTtsEnabled ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-gray-400'}`}
            >
              {isTtsEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
            </button>

            <button 
              onClick={() => setIsVocabModalOpen(true)}
              className="flex items-center gap-2 bg-emerald-500 text-white px-3 py-2 lg:px-4 lg:py-2 rounded-xl font-bold text-sm shadow-lg shadow-emerald-200 hover:bg-emerald-600 transition-all"
            >
              <Award size={18} />
              <span className="hidden sm:inline">Kho từ vựng</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 lg:gap-8 p-4 lg:p-6 h-[calc(100dvh-70px)] lg:h-[calc(100vh-80px)] relative">
        {/* Mobile Sidebar Overlay */}
        <AnimatePresence>
          {isMobileMenuOpen && (
            <>
              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIsMobileMenuOpen(false)}
                className="fixed inset-0 bg-black/20 z-40 lg:hidden backdrop-blur-sm"
              />
              <motion.aside 
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
                className="fixed inset-y-0 left-0 w-[300px] bg-[#F8F9FA] z-50 p-6 shadow-2xl flex flex-col gap-6 overflow-y-auto lg:hidden custom-scrollbar"
              >
                <div className="flex items-center justify-between mb-2">
                  <h2 className="font-bold text-lg">Menu</h2>
                  <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 bg-gray-100 rounded-full text-gray-500">
                    <X size={20} />
                  </button>
                </div>
                {sidebarContent}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex flex-col gap-6 overflow-y-auto pr-4 custom-scrollbar">
          {sidebarContent}
        </aside>

        {/* Chat Area */}
        <section className="flex flex-col bg-white rounded-2xl lg:rounded-3xl border border-black/5 shadow-xl overflow-hidden relative">
          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 lg:p-6 space-y-4 lg:space-y-6 custom-scrollbar">
            <AnimatePresence initial={false}>
              {messages.map((msg, idx) => (
                <motion.div
                  key={msg.timestamp + idx}
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div className={`flex gap-3 max-w-[85%] ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
                    <div className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center ${
                      msg.role === 'user' ? 'bg-indigo-100 text-indigo-600' : 'bg-emerald-100 text-emerald-600'
                    }`}>
                      {msg.role === 'user' ? <User size={16} /> : <Sparkles size={16} />}
                    </div>
                    <div className={`p-3 lg:p-4 rounded-2xl text-sm leading-relaxed shadow-sm ${
                      msg.role === 'user' 
                        ? 'bg-emerald-500 text-white rounded-tr-none' 
                        : 'bg-gray-50 text-gray-800 rounded-tl-none border border-gray-100'
                    }`}>
                      {msg.audioUrl && (
                        <audio controls src={msg.audioUrl} className="w-full h-10 mb-2" />
                      )}
                      <div className="markdown-body">
                        <ReactMarkdown
                          components={{
                            em: ({node, ...props}) => {
                              const content = extractText(props.children);
                              return (
                                <span 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    playPronunciation(content);
                                  }}
                                  className="italic cursor-pointer hover:text-emerald-600 transition-colors"
                                  title="Nhấn để nghe phát âm"
                                >
                                  {props.children}
                                </span>
                              );
                            },
                            strong: ({node, ...props}) => {
                              const content = extractText(props.children);
                              return (
                                <span 
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    playPronunciation(content);
                                  }}
                                  className="font-bold cursor-pointer hover:text-indigo-600 transition-colors"
                                  title="Nhấn để nghe phát âm"
                                >
                                  {props.children}
                                </span>
                              );
                            }
                          }}
                        >
                          {msg.text}
                        </ReactMarkdown>
                      </div>
                    </div>
                    {msg.role === 'model' && (
                      <button 
                        onClick={() => speak(msg.text, true)}
                        className="mt-auto mb-1 p-1.5 text-gray-400 hover:text-emerald-500 transition-colors"
                        title="Đọc cả đoạn"
                      >
                        <Volume2 size={16} />
                      </button>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-gray-50 p-4 rounded-2xl flex gap-2 items-center">
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce" />
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce [animation-delay:0.2s]" />
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce [animation-delay:0.4s]" />
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input Area */}
          <div className="p-3 lg:p-6 bg-gray-50/50 border-t border-black/5">
            <div className="max-w-3xl mx-auto flex items-center gap-2 lg:gap-3">
              <button 
                onClick={toggleRecording}
                className={`p-3 lg:p-4 rounded-xl lg:rounded-2xl transition-all relative ${
                  isRecording 
                    ? 'bg-red-50 text-red-500 shadow-lg shadow-red-100 border border-red-200' 
                    : 'bg-white text-gray-500 hover:text-emerald-600 shadow-sm border border-black/5'
                }`}
                title={isRecording ? "Dừng ghi âm" : "Bấm để nói"}
              >
                <AnimatePresence mode="wait">
                  {isRecording ? (
                    <motion.div
                      key="stop"
                      initial={{ scale: 0, rotate: -90 }}
                      animate={{ scale: 1, rotate: 0 }}
                      exit={{ scale: 0, rotate: 90 }}
                      transition={{ type: "spring", stiffness: 300, damping: 20 }}
                    >
                      <X size={24} className="animate-pulse" />
                    </motion.div>
                  ) : (
                    <motion.div
                      key="mic"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      exit={{ scale: 0 }}
                    >
                      <Mic size={24} />
                    </motion.div>
                  )}
                </AnimatePresence>
                {isRecording && (
                  <motion.span 
                    layoutId="recording-ring"
                    className="absolute inset-0 rounded-2xl border-2 border-red-500"
                    animate={{ scale: [1, 1.2, 1], opacity: [0.5, 0, 0.5] }}
                    transition={{ duration: 2, repeat: Infinity }}
                  />
                )}
              </button>
              
              <div className="flex-1 relative">
                <input 
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                  placeholder="Nhập tin nhắn..."
                  className="w-full bg-white border border-black/5 rounded-xl lg:rounded-2xl py-3 px-4 lg:py-4 lg:px-6 pr-12 lg:pr-14 text-sm focus:ring-2 focus:ring-emerald-500 outline-none shadow-sm transition-all"
                />
                <button 
                  onClick={() => handleSendMessage()}
                  disabled={!inputText.trim() || isLoading}
                  className="absolute right-1 lg:right-3 top-1/2 -translate-y-1/2 p-2 text-emerald-500 hover:bg-emerald-50 rounded-lg lg:rounded-xl transition-colors disabled:opacity-30"
                >
                  <Send size={20} />
                </button>
              </div>
            </div>
            <p className="text-center text-[10px] text-gray-400 mt-4 uppercase tracking-widest font-medium">
              Sử dụng trình duyệt Chrome để có trải nghiệm nhận diện giọng nói tốt nhất
            </p>
          </div>
        </section>
      </main>

      {/* Vocabulary Modal */}
      <AnimatePresence>
        {isVocabModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsVocabModalOpen(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative w-full max-w-4xl max-h-[90vh] bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            >
              <div className="p-6 border-b border-black/5 flex items-center justify-between bg-emerald-500 text-white">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
                    <Award size={24} />
                  </div>
                  <div>
                    <h2 className="font-bold text-xl">Kho Từ Vựng & Kiến Thức</h2>
                    <p className="text-emerald-100 text-xs">Tổng cộng {learnedItems.length} mục đã học</p>
                  </div>
                </div>
                <button 
                  onClick={() => setIsVocabModalOpen(false)}
                  className="p-2 hover:bg-white/20 rounded-full transition-colors"
                >
                  <X size={24} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 custom-scrollbar bg-gray-50">
                {learnedItems.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-gray-400">
                    <BookOpen size={64} className="mb-4 opacity-20" />
                    <p className="text-lg font-medium">Bạn chưa học từ vựng nào</p>
                    <p className="text-sm">Hãy bắt đầu trò chuyện với Ms. Anna để tích lũy kiến thức nhé!</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {['vocabulary', 'grammar', 'phrase'].map((type) => {
                      const items = learnedItems.filter(i => i.type === type);
                      if (items.length === 0) return null;

                      return (
                        <React.Fragment key={type}>
                          <div className="col-span-full mt-4 first:mt-0">
                            <h3 className="flex items-center gap-2 text-sm font-bold text-gray-500 uppercase tracking-widest">
                              <span className={`w-2 h-2 rounded-full ${
                                type === 'vocabulary' ? 'bg-emerald-500' : type === 'grammar' ? 'bg-indigo-500' : 'bg-amber-500'
                              }`} />
                              {type === 'vocabulary' ? 'Từ vựng' : type === 'grammar' ? 'Ngữ pháp' : 'Mẫu câu'}
                            </h3>
                          </div>
                          {items.map((item) => (
                            <motion.div 
                              layoutId={item.id}
                              key={item.id}
                              className="bg-white p-4 rounded-2xl border border-black/5 shadow-sm hover:shadow-md transition-all group"
                            >
                              <div className="flex justify-between items-start mb-2">
                                <h4 className="font-bold text-lg text-gray-800">{item.original}</h4>
                                <button 
                                  onClick={() => playPronunciation(item.original)}
                                  className="p-2 bg-emerald-50 text-emerald-600 rounded-xl hover:bg-emerald-100 transition-colors"
                                >
                                  <Volume2 size={16} />
                                </button>
                              </div>
                              <p className="text-sm text-emerald-600 font-medium mb-3">{item.translation}</p>
                              {item.context && (
                                <div className="bg-gray-50 p-2 rounded-lg border border-black/5">
                                  <p className="text-xs text-gray-500 italic leading-relaxed">
                                    "{item.context}"
                                  </p>
                                </div>
                              )}
                            </motion.div>
                          ))}
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="p-4 bg-white border-t border-black/5 text-center">
                <button 
                  onClick={() => setIsVocabModalOpen(false)}
                  className="px-8 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold rounded-xl transition-all"
                >
                  Đóng
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(0,0,0,0.05);
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(0,0,0,0.1);
        }
        .markdown-body p {
          margin-bottom: 0.5rem;
        }
        .markdown-body p:last-child {
          margin-bottom: 0;
        }
        .markdown-body strong {
          color: inherit;
          font-weight: 700;
        }
        .markdown-body em {
          font-style: italic;
          opacity: 0.9;
        }
      `}</style>
    </div>
  );
}
