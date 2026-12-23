// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/extends-native-error -- Vite's Node side runs this outside the Effect runtime.
import * as NodeCrypto from "node:crypto";

import type { ClaudeEffort, GatewayModel, GatewayModels } from "./models.ts";

/** A failure whose message is fixed and safe to send to the caller. */
export class GatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly param: string | undefined;

  constructor(status: number, code: string, message: string, param?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.param = param;
  }
}

type JsonObject = Readonly<Record<string, unknown>>;

interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

type ChatMessage =
  | { readonly role: "system" | "developer" | "user"; readonly content: string }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string }
  | {
      readonly role: "assistant";
      readonly content: string;
      readonly tool_calls?: ReadonlyArray<ToolCall>;
    };

interface OfferedTool {
  readonly name: string;
  readonly description?: string;
  readonly parameters: JsonObject;
}

export interface ChatRequest {
  readonly model: GatewayModel;
  readonly effort: ClaudeEffort | undefined;
  readonly messages: ReadonlyArray<ChatMessage>;
  /** The tools the model may call in this turn, after `tool_choice`. Rakazo runs every one. */
  readonly tools: ReadonlyArray<OfferedTool>;
  readonly mustCall: boolean;
  readonly singleCall: boolean;
  readonly stream: boolean;
  readonly includeUsage: boolean;
}

interface AssistantReply {
  readonly content: string;
  readonly toolCalls: ReadonlyArray<ToolCall>;
}

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

interface CompletionMeta {
  readonly completionId: string;
  readonly created: number;
  readonly modelId: string;
}

const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_MESSAGES = 4000;
const MAX_TOOLS = 256;

export const GATEWAY_INSTRUCTIONS = [
  "You are the model behind a chat-completions API. The input is one JSON document.",
  "`messages` is the conversation in order: system and developer messages are your instructions; user, assistant and tool messages are the dialogue. Write the next assistant message.",
  "`tools` lists functions the caller can run for you. To call one, add an entry to tool_calls with its name and arguments_json, a JSON object encoded as a string that matches the tool's parameters. The caller runs it and sends the result back in a later tool message. Never invent tool results.",
  "You have one tool of your own, StructuredOutput, and it carries your whole reply, tool_calls included. Never call a function from `tools` directly: only its entry in tool_calls reaches the caller.",
  "Put any text for the user in content, or an empty string if there is none.",
].join("\n");

const invalid = (message: string) => new GatewayError(400, "invalid_request", message);

export const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function textOf(content: unknown, where: string): string {
  if (content === null || content === undefined) return "";
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) {
    throw invalid(`${where}.content must be a string or an array of parts`);
  }
  return content
    .map((part: unknown, index) => {
      if (!isObject(part) || part.type !== "text" || typeof part.text !== "string") {
        throw invalid(
          `${where}.content[${index}] is not a text part; only text input is supported`,
        );
      }
      return part.text;
    })
    .join("\n");
}

function parseToolCall(call: unknown, where: string): ToolCall {
  if (
    !isObject(call) ||
    call.type !== "function" ||
    typeof call.id !== "string" ||
    !isObject(call.function)
  ) {
    throw invalid(`${where} must be a function call with an id`);
  }
  const { name, arguments: callArguments } = call.function;
  if (typeof name !== "string" || typeof callArguments !== "string") {
    throw invalid(`${where}.function needs name and arguments strings`);
  }
  return { id: call.id, name, arguments: callArguments };
}

function parseMessage(message: unknown, index: number): ChatMessage {
  const where = `messages[${index}]`;
  if (!isObject(message)) throw invalid(`${where} must be an object`);
  const content = textOf(message.content, where);
  switch (message.role) {
    case "system":
    case "developer":
    case "user":
      return { role: message.role, content };
    case "tool":
      if (typeof message.tool_call_id !== "string" || message.tool_call_id === "") {
        throw invalid(`${where}.tool_call_id is required`);
      }
      return { role: "tool", tool_call_id: message.tool_call_id, content };
    case "assistant": {
      const calls = message.tool_calls;
      if (calls === undefined || calls === null) return { role: "assistant", content };
      if (!Array.isArray(calls)) throw invalid(`${where}.tool_calls must be an array`);
      return {
        role: "assistant",
        content,
        tool_calls: calls.map((call: unknown, callIndex) =>
          parseToolCall(call, `${where}.tool_calls[${callIndex}]`),
        ),
      };
    }
    default:
      throw invalid(`${where}.role is not supported`);
  }
}

function parseTools(tools: unknown): ReadonlyArray<OfferedTool> {
  if (tools === undefined || tools === null) return [];
  if (!Array.isArray(tools) || tools.length > MAX_TOOLS) {
    throw invalid(`tools must be an array of at most ${MAX_TOOLS}`);
  }
  const names = new Set<string>();
  return tools.map((tool: unknown, index) => {
    const where = `tools[${index}]`;
    if (!isObject(tool) || tool.type !== "function" || !isObject(tool.function)) {
      throw invalid(`${where} must be a function tool`);
    }
    const { name, description, parameters } = tool.function;
    if (typeof name !== "string" || !TOOL_NAME.test(name)) {
      throw invalid(`${where}.function.name is invalid`);
    }
    if (names.has(name)) throw invalid(`${where}.function.name is a duplicate`);
    names.add(name);
    if (parameters !== undefined && !isObject(parameters)) {
      throw invalid(`${where}.function.parameters must be an object`);
    }
    return {
      name,
      ...(typeof description === "string" ? { description } : {}),
      parameters: parameters ?? { type: "object", properties: {} },
    };
  });
}

function parseOfferedTools(
  toolChoice: unknown,
  tools: ReadonlyArray<OfferedTool>,
): Pick<ChatRequest, "tools" | "mustCall"> {
  if (toolChoice === undefined || toolChoice === null || toolChoice === "auto") {
    return { tools, mustCall: false };
  }
  if (toolChoice === "none") return { tools: [], mustCall: false };
  if (toolChoice === "required") {
    if (tools.length === 0) throw invalid("tool_choice required needs tools");
    return { tools, mustCall: true };
  }
  const choice = isObject(toolChoice) && toolChoice.type === "function" && toolChoice.function;
  const named = isObject(choice) ? tools.find((tool) => tool.name === choice.name) : undefined;
  if (named === undefined) throw invalid("tool_choice names no offered tool");
  return { tools: [named], mustCall: true };
}

/** Never swaps an effort the model lacks for another. Rakazo reads the listed ones and retries. */
function parseEffort(requested: unknown, model: GatewayModel): ClaudeEffort | undefined {
  if (requested === undefined || requested === null) return model.defaultEffort;
  const effort = model.efforts.find((candidate) => candidate === requested);
  if (effort !== undefined) return effort;
  throw new GatewayError(
    400,
    "unsupported_reasoning_effort",
    model.efforts.length === 0
      ? "reasoning_effort is not supported by this model"
      : `reasoning_effort must be one of: ${model.efforts.join(", ")}`,
    "reasoning_effort",
  );
}

export function parseChatRequest(body: unknown, models: GatewayModels): ChatRequest {
  if (!isObject(body)) throw invalid("body must be a JSON object");
  const id = typeof body.model === "string" ? body.model : "";
  const model = models.served.get(id);
  if (model === undefined) {
    const reason = models.refused.get(id) ?? "T3 does not list it";
    throw new GatewayError(404, "model_not_found", `model is not served: ${reason}`);
  }
  if (body.n !== undefined && body.n !== null && body.n !== 1) throw invalid("n must be 1");
  const format = body.response_format;
  if (format !== undefined && format !== null && !(isObject(format) && format.type === "text")) {
    throw invalid("response_format other than text is not supported");
  }
  if (body.logprobs === true || body.audio !== undefined || body.modalities !== undefined) {
    throw invalid("logprobs and audio are not supported");
  }
  const { messages } = body;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw invalid(`messages must be a non-empty array of at most ${MAX_MESSAGES}`);
  }
  return {
    model,
    effort: parseEffort(body.reasoning_effort, model),
    messages: messages.map(parseMessage),
    ...parseOfferedTools(body.tool_choice, parseTools(body.tools)),
    singleCall: body.parallel_tool_calls === false,
    stream: body.stream === true,
    includeUsage: isObject(body.stream_options) && body.stream_options.include_usage === true,
  };
}

/** The JSON Schema for Claude's structured output, which can only name the offered tools. */
export function replySchema({ tools }: Pick<ChatRequest, "tools">) {
  const content = { type: "string" };
  if (tools.length === 0) {
    return {
      type: "object",
      additionalProperties: false,
      required: ["content"],
      properties: { content },
    };
  }
  const toolCall = {
    type: "object",
    additionalProperties: false,
    required: ["name", "arguments_json"],
    properties: {
      name: { type: "string", enum: tools.map((tool) => tool.name) },
      arguments_json: { type: "string" },
    },
  };
  return {
    type: "object",
    additionalProperties: false,
    required: ["content", "tool_calls"],
    properties: { content, tool_calls: { type: "array", items: toolCall } },
  };
}

export function renderPrompt({ tools, messages, mustCall, singleCall }: ChatRequest): string {
  const [firstTool] = tools;
  const rules: Array<string> = [];
  if (mustCall && firstTool) {
    const target = tools.length === 1 ? `the tool ${firstTool.name}` : "at least one tool";
    rules.push(`You must call ${target} in this reply.`);
  }
  if (singleCall && firstTool) rules.push("Call at most one tool in this reply.");
  const document = JSON.stringify({ ...(firstTool ? { tools } : {}), messages });
  return rules.length > 0 ? `${rules.join("\n")}\n\n${document}` : document;
}

const invalidReply = (message: string) => new GatewayError(502, "provider_invalid_reply", message);

/** Checks Claude's structured output against the request. Rakazo alone runs the calls. */
export function toAssistantReply(output: unknown, chat: ChatRequest): AssistantReply {
  if (!isObject(output) || typeof output.content !== "string") {
    throw invalidReply("provider reply has no content string");
  }
  const calls = output.tool_calls ?? (chat.tools.length === 0 ? [] : undefined);
  if (!Array.isArray(calls)) throw invalidReply("provider reply has no tool_calls array");
  const toolCalls = calls.map((call: unknown) => {
    const tool = isObject(call) ? chat.tools.find(({ name }) => name === call.name) : undefined;
    if (!isObject(call) || tool === undefined) {
      throw invalidReply("provider called a tool that was not offered");
    }
    const callArguments =
      typeof call.arguments_json === "string" ? parseJson(call.arguments_json) : undefined;
    if (!isObject(callArguments)) {
      throw invalidReply("provider tool arguments are not a JSON object");
    }
    return {
      id: `call_${NodeCrypto.randomBytes(12).toString("hex")}`,
      name: tool.name,
      arguments: JSON.stringify(callArguments),
    };
  });
  if (chat.mustCall && toolCalls.length === 0) {
    throw invalidReply("provider did not call the required tool");
  }
  if (chat.singleCall && toolCalls.length > 1) {
    throw invalidReply("provider called several tools when one was allowed");
  }
  return { content: output.content, toolCalls };
}

const wireToolCall = ({ id, name, arguments: callArguments }: ToolCall) => ({
  id,
  type: "function",
  function: { name, arguments: callArguments },
});

const wireUsage = ({ promptTokens, completionTokens }: TokenUsage) => ({
  prompt_tokens: promptTokens,
  completion_tokens: completionTokens,
  total_tokens: promptTokens + completionTokens,
});

const finishReason = (reply: AssistantReply) =>
  reply.toolCalls.length > 0 ? "tool_calls" : "stop";

export function completionBody(meta: CompletionMeta, reply: AssistantReply, usage: TokenUsage) {
  const called = reply.toolCalls.length > 0;
  return {
    id: meta.completionId,
    object: "chat.completion",
    created: meta.created,
    model: meta.modelId,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: called && reply.content === "" ? null : reply.content,
          ...(called ? { tool_calls: reply.toolCalls.map(wireToolCall) } : {}),
        },
        finish_reason: finishReason(reply),
      },
    ],
    usage: wireUsage(usage),
  };
}

const chunkOf = (meta: CompletionMeta, rest: JsonObject) => ({
  id: meta.completionId,
  object: "chat.completion.chunk",
  created: meta.created,
  model: meta.modelId,
  ...rest,
});

const deltaChunk = (meta: CompletionMeta, delta: JsonObject, finish: string | null = null) =>
  chunkOf(meta, { choices: [{ index: 0, delta, finish_reason: finish }] });

export const roleChunk = (meta: CompletionMeta) =>
  deltaChunk(meta, { role: "assistant", content: "" });

/** Claude answers whole, so the text and the calls each arrive in one chunk. */
export function replyChunks(
  meta: CompletionMeta,
  reply: AssistantReply,
  usage: TokenUsage | undefined,
) {
  return [
    ...(reply.content === "" ? [] : [deltaChunk(meta, { content: reply.content })]),
    ...(reply.toolCalls.length === 0
      ? []
      : [
          deltaChunk(meta, {
            tool_calls: reply.toolCalls.map((call, index) => ({ index, ...wireToolCall(call) })),
          }),
        ]),
    deltaChunk(meta, {}, finishReason(reply)),
    ...(usage ? [chunkOf(meta, { choices: [], usage: wireUsage(usage) })] : []),
  ];
}
