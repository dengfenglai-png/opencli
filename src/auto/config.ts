/**
 * Configuration loading for the `opencli auto` command.
 *
 * Priority (highest first): CLI flags > env vars > config file > defaults.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ConfigError } from '../errors.js';
import type { AutoConfig, OutputFormat } from './types.js';

const CONFIG_DIR = path.join(os.homedir(), '.opencli');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

interface AutoConfigFile {
  auto?: {
    provider?: 'anthropic' | 'openai';
    model?: string;
    maxSteps?: number;
    timeout?: number;
    maxTokens?: number;
  };
}

function readConfigFile(): AutoConfigFile {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
    return JSON.parse(raw) as AutoConfigFile;
  } catch {
    return {};
  }
}

const DEFAULT_MODELS: Record<string, string> = {
  anthropic: 'claude-sonnet-4-20250514',
  openai: 'gpt-4o',
};

export function loadAutoConfig(cliOverrides: {
  provider?: string;
  model?: string;
  maxSteps?: string;
  timeout?: string;
  maxTokens?: string;
  format?: string;
  plan?: boolean;
  interactive?: boolean;
  verbose?: boolean;
} = {}): AutoConfig {
  const file = readConfigFile();

  // Provider: CLI > env > config file > auto-detect from API keys
  let provider: 'anthropic' | 'openai';
  if (cliOverrides.provider === 'anthropic' || cliOverrides.provider === 'openai') {
    provider = cliOverrides.provider;
  } else if (process.env.OPENCLI_AUTO_PROVIDER === 'anthropic' || process.env.OPENCLI_AUTO_PROVIDER === 'openai') {
    provider = process.env.OPENCLI_AUTO_PROVIDER;
  } else if (file.auto?.provider === 'anthropic' || file.auto?.provider === 'openai') {
    provider = file.auto.provider;
  } else if (process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    provider = 'openai';
  } else if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
    provider = 'anthropic';
  } else {
    throw new ConfigError(
      'No LLM API key found',
      'Set ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN or OPENAI_API_KEY environment variable',
    );
  }

  // Model
  const model = cliOverrides.model
    ?? process.env.OPENCLI_AUTO_MODEL
    ?? file.auto?.model
    ?? DEFAULT_MODELS[provider];

  // Numeric limits
  const maxSteps = parseInt(cliOverrides.maxSteps ?? '', 10) || file.auto?.maxSteps || 50;
  const timeout = parseInt(cliOverrides.timeout ?? '', 10) || file.auto?.timeout || 180;
  const maxTokens = parseInt(cliOverrides.maxTokens ?? '', 10) || file.auto?.maxTokens || 200000;

  // Output format
  const format = (cliOverrides.format as OutputFormat) || 'table';

  return {
    provider,
    model,
    maxSteps,
    timeout,
    maxTokens,
    format,
    planOnly: cliOverrides.plan ?? false,
    interactive: cliOverrides.interactive ?? false,
    verbose: cliOverrides.verbose ?? false,
  };
}

/**
 * Validate that the API key for the chosen provider is set.
 * Returns the key (for use by the LLM client).
 */
export function getApiKey(provider: 'anthropic' | 'openai'): string {
  if (provider === 'anthropic') {
    const key = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
    if (!key) throw new ConfigError('ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN not set', 'Export your Anthropic API key');
    return key;
  }
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new ConfigError('OPENAI_API_KEY not set', 'Export your OpenAI API key: export OPENAI_API_KEY=sk-...');
  return key;
}

/**
 * Get custom base URL for a provider (for proxy/compatible endpoints).
 */
export function getBaseUrl(provider: 'anthropic' | 'openai'): string | undefined {
  if (provider === 'anthropic') {
    return process.env.ANTHROPIC_BASE_URL || undefined;
  }
  return process.env.OPENAI_BASE_URL || undefined;
}
