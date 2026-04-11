/**
 * LLM client abstraction — supports Anthropic and OpenAI providers.
 *
 * Both SDKs are optional dependencies imported dynamically so that
 * users who don't use `opencli auto` are not affected.
 */

import type { LLMClient, LLMMessage, LLMResponse, LLMTool, LLMToolCall } from './types.js';
import { ConfigError } from '../errors.js';
import { getApiKey } from './config.js';
import type { AutoConfig } from './types.js';

// ── Anthropic Adapter ─────────────────────────────────────────────────

function toAnthropicTools(tools: LLMTool[]): unknown[] {
  return tools.map(t => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));
}

function toAnthropicMessages(messages: LLMMessage[]): unknown[] {
  const result: unknown[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') continue; // handled separately
    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      const content: unknown[] = [{ type: 'text', text: msg.content }];
      for (const tc of msg.toolCalls) {
        content.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      result.push({ role: 'assistant', content });
    } else if (msg.role === 'user' && msg.toolResults?.length) {
      const content: unknown[] = [];
      for (const tr of msg.toolResults) {
        content.push({ type: 'tool_result', tool_use_id: tr.toolCallId, content: tr.content });
      }
      result.push({ role: 'user', content });
    } else {
      result.push({ role: msg.role, content: msg.content });
    }
  }
  return result;
}

async function createAnthropicClient(config: AutoConfig): Promise<LLMClient> {
  const apiKey = getApiKey('anthropic');
  let Anthropic: any;
  try {
    Anthropic = (await import('@anthropic-ai/sdk')).default;
  } catch {
    throw new ConfigError(
      '@anthropic-ai/sdk not installed',
      'Run: npm install @anthropic-ai/sdk',
    );
  }

  const client = new Anthropic({ apiKey });

  return {
    async chat(messages: LLMMessage[], tools: LLMTool[]): Promise<LLMResponse> {
      const systemMsg = messages.find(m => m.role === 'system');
      const conversation = toAnthropicMessages(messages);
      const apiTools = tools.length > 0 ? toAnthropicTools(tools) : undefined;

      const resp = await client.messages.create({
        model: config.model,
        max_tokens: 4096,
        system: systemMsg?.content ?? '',
        messages: conversation,
        tools: apiTools as any,
      });

      const toolCalls: LLMToolCall[] = [];
      let content = '';
      let stopReason: LLMResponse['stopReason'] = 'end_turn';

      if (resp.stop_reason === 'tool_use') {
        stopReason = 'tool_use';
      } else if (resp.stop_reason === 'max_tokens') {
        stopReason = 'max_tokens';
      }

      for (const block of resp.content) {
        if (block.type === 'text') {
          content += block.text;
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            arguments: block.input as Record<string, unknown>,
          });
        }
      }

      return {
        content,
        toolCalls,
        stopReason,
        usage: {
          inputTokens: resp.usage.input_tokens,
          outputTokens: resp.usage.output_tokens,
        },
      };
    },
  };
}

// ── OpenAI Adapter ────────────────────────────────────────────────────

function toOpenAITools(tools: LLMTool[]): unknown[] {
  return tools.map(t => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

function toOpenAIMessages(messages: LLMMessage[]): unknown[] {
  const result: unknown[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      result.push({ role: 'system', content: msg.content });
    } else if (msg.role === 'assistant' && msg.toolCalls?.length) {
      const msgObj: any = { role: 'assistant', content: msg.content };
      msgObj.tool_calls = msg.toolCalls.map(tc => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
      }));
      result.push(msgObj);
    } else if (msg.role === 'user' && msg.toolResults?.length) {
      for (const tr of msg.toolResults) {
        result.push({
          role: 'tool',
          tool_call_id: tr.toolCallId,
          content: tr.content,
        });
      }
    } else {
      result.push({ role: msg.role, content: msg.content });
    }
  }
  return result;
}

async function createOpenAIClient(config: AutoConfig): Promise<LLMClient> {
  const apiKey = getApiKey('openai');
  let OpenAI: any;
  try {
    OpenAI = (await import('openai')).default;
  } catch {
    throw new ConfigError(
      'openai not installed',
      'Run: npm install openai',
    );
  }

  const client = new OpenAI({ apiKey });

  return {
    async chat(messages: LLMMessage[], tools: LLMTool[]): Promise<LLMResponse> {
      const apiMessages = toOpenAIMessages(messages);
      const apiTools = tools.length > 0 ? toOpenAITools(tools) : undefined;

      const resp = await client.chat.completions.create({
        model: config.model,
        messages: apiMessages,
        tools: apiTools as any,
        max_tokens: 4096,
      });

      const choice = resp.choices[0];
      const message = choice?.message;

      const toolCalls: LLMToolCall[] = [];
      if (message?.tool_calls) {
        for (const tc of message.tool_calls) {
          toolCalls.push({
            id: tc.id,
            name: tc.function.name,
            arguments: JSON.parse(tc.function.arguments),
          });
        }
      }

      let stopReason: LLMResponse['stopReason'] = 'end_turn';
      if (choice?.finish_reason === 'tool_calls') {
        stopReason = 'tool_use';
      } else if (choice?.finish_reason === 'max_tokens') {
        stopReason = 'max_tokens';
      }

      return {
        content: message?.content ?? '',
        toolCalls,
        stopReason,
        usage: {
          inputTokens: resp.usage?.prompt_tokens ?? 0,
          outputTokens: resp.usage?.completion_tokens ?? 0,
        },
      };
    },
  };
}

// ── Factory ───────────────────────────────────────────────────────────

export async function createLLMClient(config: AutoConfig): Promise<LLMClient> {
  switch (config.provider) {
    case 'anthropic': return createAnthropicClient(config);
    case 'openai': return createOpenAIClient(config);
    default:
      throw new ConfigError(
        `Unknown provider: ${config.provider}`,
        'Supported providers: anthropic, openai',
      );
  }
}
