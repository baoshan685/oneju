import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { DefenseStage, GamePhase } from '../../shared/types';
import { soundEngine } from '../audio/soundEngine';

interface SpeechInputProps {
  phase: GamePhase;
  stage: DefenseStage;
  isThinking: boolean;
  isTyping: boolean;
  errorMessage: string | null;
  engineBadge: string;
  onSubmitSpeech: (text: string) => void;
  onQuickContinue: () => void;
  onSkipTyping: () => void;
}

const MAX_LEN = 220;

export function SpeechInput({
  phase,
  stage,
  isThinking,
  isTyping,
  errorMessage,
  engineBadge,
  onSubmitSpeech,
  onQuickContinue,
  onSkipTyping,
}: SpeechInputProps) {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if (!isThinking) {
      textareaRef.current?.focus();
    }
  }, [isThinking, phase]);

  // Auto-grow textarea between 1 and 4 lines while keeping the single-line hairline aesthetic
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 112);
    el.style.height = `${Math.max(28, nextHeight)}px`;
  }, [value]);

  const doSubmit = () => {
    soundEngine.unlock();
    if (isThinking) return;

    const trimmed = value.trim();
    if (!trimmed) {
      if (isTyping) {
        onSkipTyping();
        return;
      }
      if (phase !== 'playing') {
        onQuickContinue();
      }
      return;
    }

    onSubmitSpeech(trimmed);
    setValue('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isComposingRef.current) return;
    doSubmit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    soundEngine.unlock();
    const nativeKeyCode = (e.nativeEvent as { keyCode?: number }).keyCode;
    if (isComposingRef.current || e.nativeEvent.isComposing || nativeKeyCode === 229) {
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      doSubmit();
    }
  };

  let placeholder = '对着门缝说……';
  if (isThinking) {
    placeholder = '门外正在思忖……';
  } else if (isTyping && !value.trim()) {
    placeholder = '按回车快进台词，或直接键入回应……';
  } else if (phase === 'failed') {
    placeholder = '按回车再次敲门，或直接键入新说辞……';
  } else if (phase === 'escaped') {
    placeholder = '按回车推开下一扇门……';
  } else if (stage === 2) {
    placeholder = '门闩已松，补上最后一句……';
  } else if (stage === 1) {
    placeholder = '对方动摇了，回应门外的反问……';
  }

  return (
    <footer className="speech-dock">
      <form className={`speech-form${isThinking ? ' pending' : ''}`} onSubmit={handleSubmit}>
        <textarea
          ref={textareaRef}
          className="speech-input"
          rows={1}
          value={value}
          onChange={(e) => setValue(e.target.value.slice(0, MAX_LEN))}
          onKeyDown={handleKeyDown}
          onPointerDown={() => soundEngine.unlock()}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          disabled={isThinking}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-label="隔着门缝对守卫说话"
        />
        {!isThinking && (value.trim().length > 0 || phase !== 'playing' || isTyping) && (
          <button
            type="submit"
            className="speech-return-hint"
            title={isTyping && !value.trim() ? '回车快进台词' : '回车发送'}
            aria-label={isTyping && !value.trim() ? '快进台词' : '发送'}
          >
            ↵
          </button>
        )}
      </form>

      <div className="speech-subline">
        {errorMessage ? (
          <span className="speech-error">{errorMessage}</span>
        ) : (
          <span className="speech-badge">{engineBadge}</span>
        )}
        {value.length > 120 ? (
          <span className="speech-counter">
            {value.length}/{MAX_LEN}
          </span>
        ) : (
          <span className="speech-shortcuts">回车开口 · /走廊 · /刻痕 · /重来</span>
        )}
      </div>
    </footer>
  );
}
