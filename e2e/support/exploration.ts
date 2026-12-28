/** What the exploring agent answers (scripts/agent/explore-schema.json): a bug it can show again with these steps. */
export type Step =
  | { do: 'goto'; target: string } // path, e.g. /dashboard
  | { do: 'click'; target: string } // visible text or accessible name
  | { do: 'fill'; target: string; value: string } // label or placeholder

export type Symptom = {
  /** What can be seen after the steps, only when the bug is there. */
  kind: 'text_present' | 'text_missing' | 'page_too_wide' | 'stuck_loading' | 'app_error';
  /** For text_present and text_missing. */
  text?: string;
}

export type ExploredBug = {
  title: string;
  severity: 'high' | 'medium' | 'low';
  device: 'desktop' | 'mobile';
  steps: Step[];
  symptom: Symptom;
  expected: string;
  observed: string;
}

export const describeStep = (step: Step) =>
  step.do === 'goto' ? `Open ${step.target}` : step.do === 'click' ? `Click "${step.target}"` : `Type "${step.value}" in "${step.target}"`

export const describeSymptom = ({ kind, text }: Symptom) => ({
  text_present: `The page shows "${text}"`,
  text_missing: `The page does not show "${text}"`,
  page_too_wide: 'The page is wider than the screen',
  stuck_loading: 'The page is still loading after a minute',
  app_error: 'The app throws an exception, or its API answers 5xx (other than a source that is down)',
}[kind])
