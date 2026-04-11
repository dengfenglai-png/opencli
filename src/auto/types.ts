/**
 * Type definitions for the `opencli auto` RPA module.
 */

// ── Action Types ──────────────────────────────────────────────────────

export type ActionType =
  | 'navigate'
  | 'click'
  | 'type'
  | 'press'
  | 'scroll'
  | 'wait'
  | 'evaluate'
  | 'extract'
  | 'done'
  | 'screenshot';

export interface BrowserAction {
  type: ActionType;
  /** Element ref index (for click, type) */
  ref?: string;
  /** URL (for navigate) */
  url?: string;
  /** Text to type or JS to evaluate */
  text?: string;
  /** Key to press */
  key?: string;
  /** Scroll direction */
  direction?: 'up' | 'down';
  /** Scroll amount in pixels */
  amount?: number;
  /** Wait time in seconds */
  seconds?: number;
  /** CSS selector to wait for */
  selector?: string;
  /** Text to wait for on page */
  waitForText?: string;
  /** Human-readable description of this action (for logging) */
  description?: string;
}

// ── LLM Types ─────────────────────────────────────────────────────────

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content?: string;
  toolCalls?: LLMToolCall[];
  toolResults?: LLMToolResult[];
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMToolResult {
  toolCallId: string;
  content: string;
}

export interface LLMTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface LLMResponse {
  content: string;
  toolCalls: LLMToolCall[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens';
  usage: { inputTokens: number; outputTokens: number };
}

export interface LLMClient {
  chat(messages: LLMMessage[], tools: LLMTool[]): Promise<LLMResponse>;
}

// ── Engine Types ──────────────────────────────────────────────────────

export type OutputFormat = 'json' | 'csv' | 'table' | 'yaml' | 'plain';

export interface AutoConfig {
  provider: 'anthropic' | 'openai';
  model: string;
  maxSteps: number;
  timeout: number;
  maxTokens: number;
  format: OutputFormat;
  planOnly: boolean;
  interactive: boolean;
  verbose: boolean;
}

export interface StepResult {
  action: BrowserAction;
  success: boolean;
  error?: string;
  data?: unknown;
  durationMs: number;
}

export interface AutoResult {
  success: boolean;
  data?: unknown;
  steps: StepResult[];
  totalTokens: { input: number; output: number };
  durationMs: number;
  error?: string;
}
