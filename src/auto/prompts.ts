/**
 * LLM prompts and tool definitions for the `opencli auto` command.
 */

import type { LLMMessage, LLMTool } from './types.js';

// ── System Prompt ─────────────────────────────────────────────────────

export function buildSystemPrompt(task: string): string {
  return `You are a browser automation agent. You control a real Chrome browser.

## Task
${task}

## How It Works
You receive a DOM snapshot of the current page. Interactive elements are marked with [N] indices.
You must call tools to interact with elements — navigate, click, type, scroll, wait, evaluate.

## Rules
1. Read the page state carefully before acting. Identify the correct [N] index.
2. After clicking a link or button that changes the page, the next snapshot will show new indices. Do not reuse old indices.
3. After clicking, the page may need a moment to load. Use wait(seconds) or wait for specific text/selector.
4. If an action fails, try an alternative: scroll to reveal the element, try a different index, or use evaluate() with a CSS selector.
5. Be efficient — use the minimum steps needed. Combine related actions when possible.
6. For data extraction, use evaluate() to run JavaScript that returns JSON.stringify of the data.
7. When the task is complete, call the done() tool with the result data.
8. If you cannot complete the task, call done() with an error message explaining why.

## Element References
- [N] marks interactive elements in the snapshot (buttons, links, inputs, selects, etc.)
- Use the N value as the "ref" parameter in click(), type(), select() tools
- Indices change after page navigation — always use the latest snapshot

## Output
- For scraping tasks: extract data as an array of objects with consistent field names
- For form tasks: confirm successful submission
- For navigation tasks: return the final result or information found`;
}

// ── Tool Definitions ──────────────────────────────────────────────────

export function getToolDefinitions(): LLMTool[] {
  return [
    {
      name: 'navigate',
      description: 'Navigate to a URL in the browser. Use this to go to a new page.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to navigate to' },
          description: { type: 'string', description: 'What you expect to find or do on this page' },
        },
        required: ['url'],
      },
    },
    {
      name: 'click',
      description: 'Click an interactive element by its [N] index from the DOM snapshot. The element is scrolled into view automatically.',
      inputSchema: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element index from snapshot, e.g. "5"' },
          description: { type: 'string', description: 'What you expect to happen after clicking' },
        },
        required: ['ref'],
      },
    },
    {
      name: 'type',
      description: 'Click an input/textarea element and type text into it. Use after clicking to focus the element.',
      inputSchema: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Input element index from snapshot' },
          text: { type: 'string', description: 'Text to type' },
          description: { type: 'string', description: 'What you are typing and why' },
        },
        required: ['ref', 'text'],
      },
    },
    {
      name: 'press',
      description: 'Press a keyboard key (e.g. Enter, Escape, Tab, Control+a).',
      inputSchema: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key to press (e.g. "Enter", "Escape", "Tab", "Control+a")' },
          description: { type: 'string', description: 'Why you are pressing this key' },
        },
        required: ['key'],
      },
    },
    {
      name: 'scroll',
      description: 'Scroll the page up or down to reveal more content.',
      inputSchema: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['up', 'down'], description: 'Scroll direction' },
          amount: { type: 'number', description: 'Pixels to scroll (default: 500)' },
          description: { type: 'string', description: 'What you are looking for by scrolling' },
        },
        required: ['direction'],
      },
    },
    {
      name: 'wait',
      description: 'Wait for a specified duration, or until a CSS selector or text appears on the page.',
      inputSchema: {
        type: 'object',
        properties: {
          seconds: { type: 'number', description: 'Wait time in seconds' },
          selector: { type: 'string', description: 'Wait until a CSS selector appears in the DOM' },
          waitForText: { type: 'string', description: 'Wait until specific text appears on the page' },
          description: { type: 'string', description: 'What you are waiting for' },
        },
      },
    },
    {
      name: 'evaluate',
      description: 'Execute JavaScript in the page context. Returns the result. Use for data extraction or custom interactions. Always wrap in IIFE: (function(){ ... })() and return JSON.stringify(result).',
      inputSchema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'JavaScript code to execute. Must be an expression or IIFE that returns a value.' },
          description: { type: 'string', description: 'What this code does' },
        },
        required: ['code'],
      },
    },
    {
      name: 'screenshot',
      description: 'Take a screenshot of the current page. Use sparingly — prefer state/snapshot for inspection.',
      inputSchema: {
        type: 'object',
        properties: {
          description: { type: 'string', description: 'Why you need a screenshot' },
        },
      },
    },
    {
      name: 'done',
      description: 'Signal that the task is complete. Provide the final result data or an error message if the task cannot be completed.',
      inputSchema: {
        type: 'object',
        properties: {
          data: { type: 'string', description: 'Final result as JSON string, or a text summary' },
          summary: { type: 'string', description: 'Brief summary of what was accomplished' },
        },
        required: ['summary'],
      },
    },
  ];
}

// ── Observation Formatting ────────────────────────────────────────────

export function formatInitialObservation(task: string, snapshot: string): string {
  return `Task: ${task}

Current page state:
${snapshot}

Plan your first action.`;
}

export function formatStepObservation(
  task: string,
  snapshot: string,
  lastAction: string,
  success: boolean,
  resultData?: string,
): string {
  const status = success ? 'Success' : 'Failed';
  let msg = `Task: ${task}

Last action: ${lastAction}
Result: ${status}`;
  if (!success) {
    msg += '\nError occurred. Try an alternative approach — scroll, use a different element index, or wait for the page to load.';
  }
  if (resultData) {
    msg += `\nExtracted data:\n${resultData}`;
  }
  msg += `\n\nCurrent page state:\n${snapshot}`;
  return msg;
}

// ── Plan-only mode ────────────────────────────────────────────────────

export function buildPlanOnlyPrompt(task: string, snapshot?: string): LLMMessage[] {
  const systemContent = `You are a browser automation planner. Given a task and the current page state, create a step-by-step plan of browser actions to accomplish the task.

Output a numbered plan with action descriptions. For each step specify:
- The action type (navigate, click, type, evaluate, wait, scroll, etc.)
- The target element index [N] if applicable
- Any relevant parameters

If the page has not been loaded yet, start with a navigate action.

Available actions:
1. navigate(url) — Go to a URL
2. click(ref) — Click element [ref] from the DOM snapshot
3. type(ref, text) — Type text into element [ref]
4. press(key) — Press a keyboard key
5. scroll(direction) — Scroll the page
6. wait(seconds) — Wait for time to pass
7. evaluate(code) — Execute JavaScript in the page
8. extract(fields) — Extract data from the page using evaluate

Keep the plan concise and efficient. Aim for the minimum number of steps.`;

  let userContent = `Task: ${task}\n`;
  if (snapshot) {
    userContent += `\nCurrent page state:\n${snapshot}`;
  } else {
    userContent += '\nNo page is currently open. Start by navigating to the appropriate URL.';
  }

  return [
    { role: 'system' as const, content: systemContent },
    { role: 'user' as const, content: userContent },
  ];
}
