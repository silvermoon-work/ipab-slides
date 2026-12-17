import { runViewer } from "@ipab/viewer-sdk";
import type * as ViewerSdk from "@ipab/viewer-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { slidesViewer } from "../src/app.js";

vi.mock("@ipab/viewer-sdk", async (original) => ({
  ...(await original<typeof ViewerSdk>()),
  runViewer: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Slides Viewer entrypoint", { tags: ["unit"] }, () => {
  it("runs the ViewerDefinition through the host context", async () => {
    const context = { appCid: "bafy-app" };
    vi.stubGlobal("ipab", context);
    vi.mocked(runViewer).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-deck",
      revision: 0,
    });
    await import("../src/main.js");
    expect(runViewer).toHaveBeenCalledWith({ context, viewer: slidesViewer });
  });

  it.each([new Error("slides startup failed"), "non-error failure"])(
    "reports startup failures (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "bafy-app" });
      vi.mocked(runViewer).mockRejectedValue(failure);
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/main.js");
      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalled();
      });
      expect(process.exitCode).toBe(1);
    },
  );
});
