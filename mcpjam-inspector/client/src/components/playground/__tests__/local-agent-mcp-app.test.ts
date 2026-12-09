import { describe, expect, it } from "vitest";
import { resolveLocalAgentMcpAppTool } from "../local-agent-mcp-app";

describe("resolveLocalAgentMcpAppTool", () => {
  const toolsMetadata = {
    create_view: {
      ui: { resourceUri: "ui://excalidraw/view.html" },
    },
  };
  const toolServerMap = {
    create_view: "Excalidraw (App)",
  };

  it("matches Copilot double-dash and Codex/Claude mcp__ prefixed UI tool titles", () => {
    expect(
      resolveLocalAgentMcpAppTool(
        "Excalidraw--App--create_view",
        toolsMetadata,
        toolServerMap,
      ),
    ).toMatchObject({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
    });

    expect(
      resolveLocalAgentMcpAppTool(
        "mcp__Excalidraw_App__create_view",
        toolsMetadata,
        toolServerMap,
      ),
    ).toMatchObject({
      toolName: "create_view",
      serverId: "Excalidraw (App)",
    });
  });
});
