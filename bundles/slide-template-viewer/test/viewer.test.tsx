// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { TemplateViewer } from "../src/shared/viewer.js";
import { DEFAULT_TEMPLATE_VIEW_STATE } from "../src/shared/model.js";
import { makeState, makeViewData } from "./fixtures.js";

let root: Root | undefined;
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("read-only template rendering", { tags: ["unit"] }, () => {
  test("renders metadata, session status, preview and annotated semantic elements without editors", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    let state = makeState();
    const onDomChange = vi.fn();
    const onViewStateChange = (
      patch: Partial<typeof DEFAULT_TEMPLATE_VIEW_STATE>,
    ) => {
      state = {
        ...state,
        meta: {
          ...state.meta,
          viewState: { ...DEFAULT_TEMPLATE_VIEW_STATE, ...patch },
        },
      };
      root!.render(
        <TemplateViewer
          state={state}
          onDomChange={onDomChange}
          onViewStateChange={onViewStateChange}
        />,
      );
    };
    act(() => {
      root!.render(
        <TemplateViewer
          state={state}
          onDomChange={onDomChange}
          onViewStateChange={onViewStateChange}
        />,
      );
    });
    expect(container.textContent).toContain("Hero");
    expect(container.textContent).toContain("Use for opening slides.");
    expect(container.textContent).toContain("Revision: 0");
    expect(container.textContent).toContain("Dirty: false");
    expect(container.textContent).toContain(
      `Confirmed CID: ${state.meta.confirmedCid}`,
    );
    expect(container.textContent).toContain("Status: open");
    expect(
      container.querySelector("textarea, input, [contenteditable]"),
    ).toBeNull();
    expect(
      Array.from(container.querySelectorAll("button")).map(
        (button) => button.textContent,
      ),
    ).toEqual(["Light", "Dark"]);
    for (const element of container.querySelectorAll("[data-ipab-target]")) {
      for (const attribute of [
        "data-ipab-label",
        "data-ipab-kind",
        "data-ipab-excerpt",
      ]) {
        expect(element.hasAttribute(attribute)).toBe(true);
      }
    }
    expect(
      container.querySelector(
        'h1[data-ipab-target="template/preview/element/1"]',
      )?.textContent,
    ).toBe("Hello World");
    expect(
      container
        .querySelector("img[data-ipab-target]")
        ?.getAttribute("data-ipab-label"),
    ).toBe("Diagram");
    expect(
      container
        .querySelector("svg[data-ipab-target]")
        ?.getAttribute("data-ipab-label"),
    ).toBe("Icon");
    expect(
      container
        .querySelector('pre[data-ipab-target="template/preview/element/5"]')
        ?.getAttribute("data-ipab-label"),
    ).toBe("pre");
    const buttons = container.querySelectorAll("button");
    act(() => {
      buttons[1]!.click();
    });
    expect(
      container.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("dark");
    expect(container.querySelector("style")?.textContent).toContain("#000");
    act(() => {
      buttons[0]!.click();
    });
    expect(
      container.querySelector(".slide-stage")?.getAttribute("data-theme"),
    ).toBe("light");
    expect(onDomChange).toHaveBeenCalledTimes(3);

    act(() => {
      root!.render(
        <TemplateViewer
          state={{
            ...state,
            meta: {
              ...state.meta,
              revision: 3,
              dirty: true,
              confirmedCid: "next",
              status: "closed",
            },
          }}
        />,
      );
    });
    expect(container.textContent).toContain("Revision: 3");
    expect(container.textContent).toContain("Dirty: true");
    expect(container.textContent).toContain("Confirmed CID: next");
    expect(container.textContent).toContain("Status: closed");
  });

  test("renders templates with omitted modules/styles and an empty stylesheet", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const data = makeViewData();
    const container = document.createElement("div");
    root = createRoot(container);
    act(() => {
      root!.render(
        <TemplateViewer
          state={makeState({
            ...data,
            templateCss: "",
            manifest: {
              ...data.manifest,
              runtime: { react: "^19.0.0" },
              implementation: { entry: "template.mjs" },
            },
          })}
        />,
      );
    });
    expect(container.textContent).toContain("none");
    expect(container.textContent).not.toContain("Styles:");
  });
});
