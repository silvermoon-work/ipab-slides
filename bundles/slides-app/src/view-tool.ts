import { randomUUID } from "node:crypto";
import type { McpAppToolBinding } from "@ipab/open-sdk/mcp-apps";
import { z } from "zod";

const CHUNK_CHARS = 128 * 1024;
const MAX_PENDING_RESULTS = 4;

export function createViewTools() {
  const pending = new Map<string, string>();

  function chunk(resultId: string, offset: number) {
    const json = pending.get(resultId);
    if (json === undefined)
      throw new Error("View result expired; retry the operation");
    if (offset >= json.length)
      throw new Error("View result offset is out of range");
    const end = Math.min(offset + CHUNK_CHARS, json.length);
    return {
      content: [],
      structuredContent: {
        resultId,
        json: json.slice(offset, end),
        nextOffset: end < json.length ? end : null,
      },
    };
  }

  function defineViewTool<Input, Output extends Record<string, unknown>>(
    name: string,
    options: {
      readonly request: z.ZodType<Input>;
      readonly response: z.ZodType<Output>;
      readonly handle: (
        input: Input,
        context: { readonly signal?: AbortSignal },
      ) => Output | Promise<Output>;
    },
  ): McpAppToolBinding {
    return {
      name,
      description: `Slides view: ${name}. Returns JSON chunks; continue with readViewResult while nextOffset is non-null.`,
      inputSchema: options.request,
      visibility: ["app"],
      async handler(input, context) {
        const value = options.response.parse(
          await options.handle(options.request.parse(input), context),
        );
        const resultId = randomUUID();
        pending.set(resultId, JSON.stringify(value));
        if (pending.size > MAX_PENDING_RESULTS) {
          pending.delete(pending.keys().next().value!);
        }
        return chunk(resultId, 0);
      },
    };
  }

  const request = z
    .object({
      resultId: z.string().min(1),
      offset: z.number().int().nonnegative(),
    })
    .strict();
  const readViewResult: McpAppToolBinding = {
    name: "readViewResult",
    description:
      "Read a chunk of an immutable view result. The latest four results remain available.",
    inputSchema: request,
    visibility: ["app"],
    annotations: { readOnlyHint: true },
    handler(input) {
      const { resultId, offset } = request.parse(input);
      return chunk(resultId, offset);
    },
  };
  return { defineViewTool, readViewResult };
}
