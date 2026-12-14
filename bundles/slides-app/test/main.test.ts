import { runEditor } from "@ipab/open-sdk/editor";
import type * as OpenSdkEditor from "@ipab/open-sdk/editor";
import { afterEach, describe, expect, it, vi } from "vitest";
import { slidesEditor } from "../src/app.js";

vi.mock("@ipab/open-sdk/editor", async (original) => ({
  ...(await original<typeof OpenSdkEditor>()),
  runEditor: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Slides App entrypoint", { tags: ["unit"] }, () => {
  it("passes slidesEditor to runEditor", async () => {
    vi.mocked(runEditor).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-out",
      revision: 0,
    });

    await import("../src/main.js");

    expect(runEditor).toHaveBeenCalledWith({
      editor: slidesEditor,
    });
    expect(slidesEditor.views).toHaveLength(1);
    expect(slidesEditor.views?.[0]?.entry).toBe("resources/web/index.html");
    expect(slidesEditor.views?.[0]?.assetRoot).toBe("resources/web");
  });

  it.each([new Error("slides startup failed"), "non-error failure"])(
    "reports startup failures on stderr (%j)",
    async (failure) => {
      vi.mocked(runEditor).mockRejectedValue(failure);
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      await import("../src/main.js");

      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalled();
      });
      expect(process.exitCode).toBe(1);
    },
  );
});
