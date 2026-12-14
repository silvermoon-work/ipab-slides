import { runMcpApp } from "@ipab/open-sdk/mcp-apps";
import type * as OpenSdk from "@ipab/open-sdk/mcp-apps";
import { afterEach, describe, expect, it, vi } from "vitest";
import { slidesApp } from "../src/app.js";
import { slidesMcpApp } from "../src/mcp.js";

vi.mock("@ipab/open-sdk/mcp-apps", async (original) => ({
  ...(await original<typeof OpenSdk>()),
  runMcpApp: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Slides App entrypoint", { tags: ["unit"] }, () => {
  it("passes slidesApp and MCP view definition to runMcpApp", async () => {
    const context = { appCid: "bafy-app" };
    vi.stubGlobal("ipab", context);
    vi.mocked(runMcpApp).mockResolvedValue({
      closed: Promise.resolve(),
    } as never);

    await import("../src/main.js");

    expect(runMcpApp).toHaveBeenCalledWith({
      context,
      app: slidesApp,
      mcpApp: slidesMcpApp,
    });
  });

  it.each([new Error("slides startup failed"), "non-error failure"])(
    "reports startup failures on stderr (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "bafy-app" });
      vi.mocked(runMcpApp).mockRejectedValue(failure);
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await import("../src/main.js");

      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalled();
      });
      expect(process.exitCode).toBe(1);
    },
  );
});
