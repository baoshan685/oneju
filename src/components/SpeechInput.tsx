import {
  useEffect,
  useId,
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
  canAskFirst?: boolean;
  exampleQuestion?: string;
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
  canAskFirst,
  exampleQuestion,
  onSubmitSpeech,
  onQuickContinue,
  onSkipTyping,
}: SpeechInputProps) {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const descriptions = [canAskFirst ? helpId : '', errorMessage ? errorId : ''].filter(Boolean).join(' ');

  useEffect(() => {
    if (!isThinking && document.activeElement === document.body) {
      textareaRef.current?.focus({ preventScroll: true });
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

  const returnAction = value.trim()
    ? '发送'
    : isTyping ? '快进台词'
      : phase === 'failed' ? '再次敲门'
        : phase === 'escaped' ? '前往下一扇门' : '发送';

  return (
    <footer className="speech-dock">
      <form className={`speech-form${isThinking ? ' pending' : ''}`} onSubmit={handleSubmit} aria-busy={isThinking}>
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
          aria-describedby={descriptions || undefined}
        />
        {!isThinking && (value.trim().length > 0 || phase !== 'playing' || isTyping) && (
          <button
            type="submit"
            className="speech-return-hint"
            title={`回车${returnAction}`}
            aria-label={returnAction}
          >
            ↵
          </button>
        )}
      </form>

      {canAskFirst && <p id={helpId} className="chen-input-tip">不必急着说服，可以先问老陈一个问题。</p>}
      {exampleQuestion && (
        <details className="chen-disclosure chen-example">
          <summary>查看起手示例</summary>
          <p>{exampleQuestion}</p>
        </details>
      )}
      {errorMessage && <p id={errorId} className="speech-error" role="alert">{errorMessage}</p>}
      <div className="speech-subline">
        <span className="speech-badge" role="status">{engineBadge}</span>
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
