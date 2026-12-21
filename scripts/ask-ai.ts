// Asks Claude a question about your game with the planner's MCP server attached, and prints the answer.
//   npm run ask -- "What are the strengths and weaknesses of my start as Rome?"
// Credentials come from the environment like any Anthropic client: ANTHROPIC_API_KEY or
// ANTHROPIC_AUTH_TOKEN, and ANTHROPIC_BASE_URL for a local proxy. CIV5_AI_MODEL picks the model.

import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join } from "node:path";

const question = process.argv.slice(2).join(" ").trim();
if (!question) throw new Error('Usage: npm run ask -- "your question"');
const MODEL = process.env.CIV5_AI_MODEL ?? "claude-opus-5-5";
const MAX_STEPS = Number(process.env.CIV5_AI_STEPS ?? 60);

const mcp = new Client({ name: "civ5-ask", version: "0.1.0" });
await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dirname, "../src/mcp/server.ts")], env: process.env as Record<string, string> }));
const { tools } = await mcp.listTools();
const instructions = mcp.getInstructions() ?? "";

const client = new Anthropic();
const messages: Anthropic.MessageParam[] = [{ role: "user", content: question }];
const log = (text: string) => process.stderr.write(`${text}\n`);

try {
  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await client.messages
      .stream({
        model: MODEL,
        max_tokens: 64000,
        thinking: { type: "adaptive" },
        output_config: { effort: "high" },
        system: `You help a Civilization V player plan their game, using the build planner's tools. Whenever you build or change a plan, end your answer with the complete turn-by-turn checklist from turn 0 through amassing the army and the attack, every step, from the checklist tool.\n\n${instructions}`,
        tools: tools.map((t) => ({ name: t.name, description: t.description ?? "", input_schema: t.inputSchema as Anthropic.Tool.InputSchema })),
        messages,
      })
      .finalMessage();
    // Keep every block, thinking included, so the next request continues the same reasoning.
    messages.push({ role: "assistant", content: response.content });
    for (const block of response.content) if (block.type === "text" && response.stop_reason === "tool_use") log(`… ${block.text.trim()}`);

    if (response.stop_reason === "refusal") throw new Error(`The model declined: ${response.stop_details?.explanation ?? "no reason given"}`);
    if (response.stop_reason !== "tool_use") {
      for (const block of response.content) if (block.type === "text") console.log(block.text);
      break;
    }
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      log(`→ ${block.name} ${JSON.stringify(block.input)}`);
      try {
        const result = await mcp.callTool({ name: block.name, arguments: block.input as Record<string, unknown> });
        const text = (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");
        if (result.isError) log(`  ✗ ${text.slice(0, 200)}`);
        results.push({ type: "tool_result", tool_use_id: block.id, content: text, ...(result.isError ? { is_error: true } : {}) });
      } catch (error) {
        results.push({ type: "tool_result", tool_use_id: block.id, content: String(error), is_error: true });
      }
    }
    // All results of one turn go back in a single message.
    messages.push({ role: "user", content: results });
  }
} finally {
  await mcp.close();
}
