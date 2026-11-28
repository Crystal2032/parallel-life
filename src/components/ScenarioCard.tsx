import type { ReactNode } from 'react';

interface ScenarioCardProps {
  tone: 'yellow' | 'blue' | 'coral';
  index: string;
  title: string;
  subtitle: string;
  chip?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function ScenarioCard({
  tone,
  index,
  title,
  subtitle,
  chip,
  children,
  footer,
}: ScenarioCardProps) {
  return (
    <article className={`scenario scenario--${tone}`}>
      <header className="scenario__head">
        <div className="scenario__topline">
          <span className="scenario__index">情景 {index}</span>
          {chip}
        </div>
        <h2 className="scenario__title">{title}</h2>
        <p className="scenario__sub">{subtitle}</p>
      </header>
      <div className="scenario__body">{children}</div>
      {footer && <footer className="scenario__foot">{footer}</footer>}
    </article>
  );
}
