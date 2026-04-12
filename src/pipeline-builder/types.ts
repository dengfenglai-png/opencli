/**
 * Types for the interactive wizard command.
 */

export type StepKind =
  | 'navigate'
  | 'click'
  | 'type'
  | 'select'
  | 'press'
  | 'scroll'
  | 'wait'
  | 'evaluate';

export interface RecordedStep {
  kind: StepKind;
  /** Human-readable description */
  description: string;
  /** Parameters for this step */
  params: Record<string, unknown>;
}

export interface WizardResult {
  site: string;
  name: string;
  description: string;
  domain: string;
  steps: RecordedStep[];
  yamlPath: string;
}
