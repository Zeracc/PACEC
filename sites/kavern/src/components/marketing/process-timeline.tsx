import styles from './marketing.module.css';

interface ProcessStep {
  title: string;
  description: string;
}

interface ProcessTimelineProps {
  steps: readonly ProcessStep[];
}

export function ProcessTimeline({ steps }: ProcessTimelineProps) {
  return (
    <ol className={styles.timeline}>
      {steps.map((step, index) => (
        <li key={step.title}>
          <span>{String(index + 1).padStart(2, '0')}</span>
          <h3>{step.title}</h3>
          <p>{step.description}</p>
        </li>
      ))}
    </ol>
  );
}
