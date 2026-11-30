import {
  DEFENSE_STAGE_LABELS,
  type DefenseStage,
  type GamePhase,
  type GuardProfile,
} from '../../shared/types';
import closedDoor from '../assets/cell-door.webp';
import openDoor from '../assets/cell-door-open.webp';

interface DoorSlitProps {
  guard: GuardProfile;
  stage: DefenseStage;
  phase: GamePhase;
  turn: number;
  suspicion: number;
  isThinking: boolean;
  tensionPulse: boolean;
  showTelemetry: boolean;
  /** 守卫把观察口合死了：读不到表情，也不该再看得清他 */
  hatchClosed?: boolean;
}

export function DoorSlit({
  guard,
  stage,
  phase,
  turn,
  suspicion,
  isThinking,
  tensionPulse,
  showTelemetry,
  hatchClosed = false,
}: DoorSlitProps) {
  const isVoidDark = guard.id === 'warden0' && stage === 0 && phase === 'playing';
  const highSuspicion = suspicion >= Math.round(guard.redlines.immediateLockoutSuspicion * 0.72);

  const apertureClass =
    phase === 'failed'
      ? 'slit-aperture slammed'
      : `slit-aperture stage-${stage}${isThinking ? ' thinking' : ''}${isVoidDark ? ' void-dark' : ''}${highSuspicion && stage < 3 ? ' tense' : ''}`;

  const casingClass = `slit-casing${phase === 'failed' ? ' slammed' : ''}${phase === 'escaped' ? ' opened' : ''}${tensionPulse ? ' tension-pulse' : ''}`;

  return (
    <header
      className={`door-slit-region ${phase}${hatchClosed ? ' hatch-closed' : ''}`}
      aria-label="铁门观察口状态"
    >
      <div className="door-scene" aria-hidden="true">
        <img
          className="door-scene-image"
          src={phase === 'escaped' ? openDoor : closedDoor}
          alt=""
          fetchPriority="high"
        />
      </div>

      <div className="slit-frame">
        <div className={casingClass}>
          <span className="slit-rivet left" aria-hidden="true" />
          <div className="slit-track">
            <div className={apertureClass} />
          </div>
          <span className="slit-rivet right" aria-hidden="true" />
        </div>
        <div
          className={`slit-beam${phase === 'failed' ? ' slammed' : ` stage-${stage}`}${isVoidDark ? ' void-dark' : ''}`}
          aria-hidden="true"
        />
      </div>

      <div className="slit-meta">
        <span className="slit-guard-identity">
          {guard.doorNumber} · {guard.name}
          <span className="slit-guard-archetype">（{guard.archetype}）</span>
        </span>

        {hatchClosed && phase === 'playing' && (
          <span className="slit-status-hatch">观察口合死 · 读不到他的表情</span>
        )}
        {phase === 'playing' && (
          <div
            className="chance-dots"
            title={`已开口 ${turn} / ${guard.maxTurns} 次`}
            aria-label={`剩余 ${Math.max(0, guard.maxTurns - turn)} 次开口机会`}
          >
            {Array.from({ length: guard.maxTurns }).map((_, i) => {
              const spent = i < turn;
              const danger = !spent && highSuspicion;
              return (
                <span
                  key={i}
                  className={`chance-dot${spent ? ' spent' : ''}${danger ? ' danger' : ''}`}
                />
              );
            })}
          </div>
        )}

        {phase === 'escaped' && <span className="slit-status-escaped">铁门已开</span>}

        {phase === 'failed' && <span className="slit-status-failed">观察口合死</span>}

        {showTelemetry && phase === 'playing' && (
          <span className="slit-telemetry">
            [{DEFENSE_STAGE_LABELS[stage]} · 警觉 {suspicion}/{guard.redlines.immediateLockoutSuspicion}]
          </span>
        )}
      </div>
    </header>
  );
}
