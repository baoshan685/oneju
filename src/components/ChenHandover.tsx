import { CHEN_HANDOVER_FACTS, CHEN_ONBOARDING } from '../../shared/chenOnboarding';

export function ChenHandover() {
  return (
    <details className="chen-disclosure chen-handover">
      <summary>夜班交接单</summary>
      <p>{CHEN_ONBOARDING.intro}</p>
      <dl>
        {CHEN_HANDOVER_FACTS.map(({ id, label, value }) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
