import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { McpServerConfig, McpServerStatus, ToolInfo } from "../../shared/types";
import type { ToolSpec } from "../agent/provider";

const PREFIX = "mcp__";

interface Connection {
  config: McpServerConfig;
  client: Client;
  tools: Array<{ name: string; description: string; inputSchema: unknown }>;
}

function childEnv(extra: Record<string, string>): Record<string, string> {
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") base[key] = value;
  }
  return { ...base, ...extra };
}

function asText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return JSON.stringify(result, null, 2);
  const parts = content.map((item: any) => {
    if (item?.type === "text") return String(item.text ?? "");
    return `[${item?.type ?? "unknown"} content]`;
  });
  return parts.join("\n");
}

/** Manages stdio MCP servers and exposes their tools to the agent. */
export class McpManager {
  private connections = new Map<string, Connection>();
  private errors = new Map<string, string>();
  private lastServers: McpServerConfig[] = [];

  async reload(servers: McpServerConfig[]): Promise<void> {
    await this.closeAll();
    this.lastServers = servers;
    for (const server of servers) {
      if (!server.enabled || !server.command) continue;
      try {
        await this.connect(server);
      } catch (err: any) {
        this.errors.set(server.id, err?.message ?? String(err));
      }
    }
  }

  private async connect(server: McpServerConfig): Promise<void> {
    const transport = new StdioClientTransport({
      command: server.command,
      args: server.args,
      env: childEnv(server.env ?? {}),
    });
    const client = new Client(
      { name: "starfate", version: "0.1.0" },
      { capabilities: {} },
    );
    await client.connect(transport);
    const listed = await client.listTools();
    this.connections.set(server.id, {
      config: server,
      client,
      tools: listed.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: tool.inputSchema,
      })),
    });
  }

  private toolId(serverId: string, toolName: string): string {
    return `${PREFIX}${serverId}__${toolName}`;
  }

  /** Tool specs in OpenAI function-calling format, namespaced per server. */
  specs(): ToolSpec[] {
    const specs: ToolSpec[] = [];
    for (const connection of this.connections.values()) {
      for (const tool of connection.tools) {
        specs.push({
          type: "function",
          function: {
            name: this.toolId(connection.config.id, tool.name),
            description: `[${connection.config.name}] ${tool.description}`,
            parameters: (tool.inputSchema as Record<string, unknown>) ?? {
              type: "object",
              properties: {},
            },
          },
        });
      }
    }
    return specs;
  }

  meta(): ToolInfo[] {
    const meta: ToolInfo[] = [];
    for (const connection of this.connections.values()) {
      for (const tool of connection.tools) {
        meta.push({
          name: this.toolId(connection.config.id, tool.name),
          description: `[${connection.config.name}] ${tool.description}`,
        });
      }
    }
    return meta;
  }

  status(): McpServerStatus[] {
    const status: McpServerStatus[] = [];
    for (const server of this.lastServers) {
      const connection = this.connections.get(server.id);
      status.push({
        id: server.id,
        name: server.name || server.id,
        toolCount: connection?.tools.length ?? 0,
        error: this.errors.get(server.id),
      });
    }
    return status;
  }

  handles(name: string): boolean {
    return name.startsWith(PREFIX);
  }

  async call(name: string, argsJson: string): Promise<string> {
    for (const connection of this.connections.values()) {
      for (const tool of connection.tools) {
        if (this.toolId(connection.config.id, tool.name) !== name) continue;
        const args = argsJson ? JSON.parse(argsJson) : {};
        const result = await connection.client.callTool({ name: tool.name, arguments: args });
        return asText(result);
      }
    }
    throw new Error(`MCP-инструмент не найден: ${name}`);
  }

  async closeAll(): Promise<void> {
    for (const connection of this.connections.values()) {
      try {
        await connection.client.close();
      } catch {
        // Ignore shutdown errors.
      }
    }
    this.connections.clear();
    this.errors.clear();
  }
}
