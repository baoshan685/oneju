import { useEffect, useRef, useState } from 'react';
import type { VoiceTone } from '../../shared/types';
import { soundEngine } from '../audio/soundEngine';

interface TypewriterTextProps {
  text: string;
  cadenceMs: number;
  voiceTone: VoiceTone;
  instant?: boolean;
  streaming?: boolean;
  skipSignal?: number;
  onProgress?: () => void;
  onComplete?: () => void;
}

function delayForChar(ch: string, baseMs: number): number {
  if (ch === '\n') return baseMs + 280;
  if ('。？！.?!'.includes(ch)) return baseMs + 220;
  if ('，、；：,:;'.includes(ch)) return baseMs + 105;
  if ('…—'.includes(ch)) return baseMs + 150;
  return baseMs + Math.round((Math.random() - 0.5) * 10);
}

export function TypewriterText({
  text,
  cadenceMs,
  voiceTone,
  instant = false,
  streaming = false,
  skipSignal = 0,
  onProgress,
  onComplete,
}: TypewriterTextProps) {
  const [visibleCount, setVisibleCount] = useState(instant || streaming ? text.length : 0);
  const doneRef = useRef(instant);
  const prevLenRef = useRef(streaming ? text.length : 0);
  const lastSkipRef = useRef(skipSignal);
  const onProgressRef = useRef(onProgress);
  const onCompleteRef = useRef(onComplete);
  onProgressRef.current = onProgress;
  onCompleteRef.current = onComplete;

  // Live SSE streaming mode: display incoming tokens immediately with subtle sound ticks
  useEffect(() => {
    if (!streaming) return;
    setVisibleCount(text.length);
    doneRef.current = false;
    if (text.length > prevLenRef.current) {
      const lastChar = text[text.length - 1] ?? '';
      if (lastChar && !/[\s，。、；：…—]/.test(lastChar)) {
        soundEngine.playCharTick(voiceTone);
      }
      prevLenRef.current = text.length;
      onProgressRef.current?.();
    }
  }, [streaming, text, voiceTone]);

  // Standard typewriter mode (when not streaming)
  useEffect(() => {
    if (streaming) return;

    if (instant) {
      setVisibleCount(text.length);
      doneRef.current = true;
      onCompleteRef.current?.();
      return;
    }

    // If this entry just finished live streaming (already displayed full text), complete immediately!
    if (prevLenRef.current > 0 && prevLenRef.current >= text.length) {
      setVisibleCount(text.length);
      doneRef.current = true;
      onCompleteRef.current?.();
      return;
    }

    setVisibleCount(0);
    doneRef.current = false;
    let idx = 0;
    let timer: number | undefined;

    const step = () => {
      if (doneRef.current) return;
      idx += 1;
      setVisibleCount(idx);
      const ch = text[idx - 1] ?? '';
      if (ch && !/[\s，。、；：…—]/.test(ch)) {
        soundEngine.playCharTick(voiceTone);
      }
      onProgressRef.current?.();

      if (idx >= text.length) {
        doneRef.current = true;
        onCompleteRef.current?.();
        return;
      }
      timer = window.setTimeout(step, delayForChar(ch, cadenceMs));
    };

    timer = window.setTimeout(step, 80);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [text, cadenceMs, voiceTone, instant, streaming]);

  // External keyboard skip trigger
  useEffect(() => {
    if (skipSignal !== lastSkipRef.current) {
      lastSkipRef.current = skipSignal;
      if (!streaming && !doneRef.current) {
        doneRef.current = true;
        setVisibleCount(text.length);
        onCompleteRef.current?.();
      }
    }
  }, [skipSignal, streaming, text.length]);

  const skip = () => {
    if (!streaming && !doneRef.current) {
      doneRef.current = true;
      setVisibleCount(text.length);
      onCompleteRef.current?.();
    }
  };

  const isTyping = streaming || visibleCount < text.length;

  return (
    <span
      onClick={skip}
      title={!streaming && isTyping ? '点击或按回车立即显示全文' : undefined}
      style={{ cursor: !streaming && isTyping ? 'pointer' : 'default' }}
    >
      {text.slice(0, streaming ? text.length : visibleCount)}
      {isTyping && <span className="typing-caret" aria-hidden="true" />}
    </span>
  );
}
