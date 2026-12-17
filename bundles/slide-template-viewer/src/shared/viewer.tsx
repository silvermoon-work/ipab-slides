import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import type { ViewerSessionState } from "@ipab/viewer-sdk/view";
import {
  DEFAULT_TEMPLATE_VIEW_STATE,
  templateViewStateSchema,
  type PreviewRenderState,
  type TemplateViewData,
  type TemplateViewState,
} from "./model.js";

function target(locator: string, label: string, kind: string, excerpt: string) {
  return {
    "data-ipab-target": locator,
    "data-ipab-label": label,
    "data-ipab-kind": kind,
    "data-ipab-excerpt": excerpt.slice(0, 240),
  };
}

export interface TemplateViewerProps {
  readonly state: ViewerSessionState<TemplateViewData>;
  readonly onDomChange?: () => void;
  readonly onViewStateChange?: (patch: Partial<TemplateViewState>) => void;
  readonly preview?: PreviewRenderState;
  readonly previewDataRef?: Ref<PreviewDataHandle>;
}

export interface PreviewDataHandle {
  reveal(): void;
}

function PreviewData({
  data,
  onDomChange,
  ref,
}: {
  readonly data: NonNullable<TemplateViewState["preview"]>["data"];
  readonly onDomChange: (() => void) | undefined;
  readonly ref: Ref<PreviewDataHandle> | undefined;
}) {
  const [open, setOpen] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      reveal() {
        setOpen(true);
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    onDomChange?.();
  }, [open, onDomChange]);
  return (
    <details
      className="preview-data"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>Preview Data</summary>
      {open && (
        <pre
          {...target(
            "template/preview/data",
            "Preview Data",
            "data",
            JSON.stringify(data),
          )}
        >
          <code>{JSON.stringify(data, null, 2)}</code>
        </pre>
      )}
    </details>
  );
}

export function TemplateViewer({
  state,
  onDomChange,
  onViewStateChange,
  preview: customPreview,
  previewDataRef,
}: TemplateViewerProps) {
  const { model, meta } = state;
  const { manifest } = model;
  const viewState = templateViewStateSchema.parse(
    meta.viewState ?? DEFAULT_TEMPLATE_VIEW_STATE,
  );
  const { theme, sourceOpen } = viewState;
  const preview: PreviewRenderState =
    viewState.preview === null
      ? { status: "ready", html: model.exampleHtml }
      : (customPreview ?? { status: "loading" });
  const canvas = useRef<HTMLDivElement>(null);
  const modules = manifest.runtime.modules ?? [];
  const styles = manifest.implementation.styles ?? [];

  useLayoutEffect(() => {
    canvas.current
      ?.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, img, svg, table, pre")
      .forEach((element, index) => {
        const label =
          element.getAttribute("alt") ??
          element.getAttribute("aria-label") ??
          element.textContent.trim();
        const attributes = target(
          `template/preview/element/${String(index + 1)}`,
          label || element.tagName.toLowerCase(),
          element.tagName.toLowerCase(),
          label,
        );
        for (const [name, value] of Object.entries(attributes)) {
          element.setAttribute(name, value);
        }
      });
    onDomChange?.();
  }, [
    model,
    theme,
    sourceOpen,
    preview.status,
    preview.status === "ready" ? preview.html : null,
    onDomChange,
  ]);

  return (
    <main className="template-view">
      <style
        dangerouslySetInnerHTML={{
          __html: `${theme === "dark" ? model.darkThemeCss : model.lightThemeCss}\n${model.templateCss}`,
        }}
      />
      <aside className="session-state" aria-label="Session state">
        <span>Read-only</span>
        <span>Status: {meta.status}</span>
        <span>Revision: {meta.revision}</span>
        <span>Dirty: {String(meta.dirty)}</span>
        <span className="confirmed-cid">
          Confirmed CID: {meta.confirmedCid}
        </span>
      </aside>
      <header
        className="template-header"
        {...target(
          "template",
          manifest.title,
          "template",
          manifest.description,
        )}
      >
        <span className="readonly-badge">Slide Template</span>
        <h1>{manifest.title}</h1>
        <p className="template-description">{manifest.description}</p>
        <dl
          className="meta-list"
          {...target("template/metadata", "Metadata", "metadata", manifest.id)}
        >
          <div>
            <dt>Template ID</dt>
            <dd>
              <code>{manifest.id}</code>
            </dd>
          </div>
          <div>
            <dt>Protocol</dt>
            <dd>{`v${String(manifest.version)}`}</dd>
          </div>
          <div>
            <dt>React</dt>
            <dd>
              <code>{manifest.runtime.react}</code>
            </dd>
          </div>
          <div>
            <dt>Host Modules</dt>
            <dd>
              {modules.length > 0 ? <code>{modules.join(", ")}</code> : "none"}
            </dd>
          </div>
        </dl>
      </header>
      <section
        className="guidance-card"
        aria-labelledby="guidance-title"
        {...target(
          "template/guidance",
          "When to Use",
          "guidance",
          manifest.whenToUse,
        )}
      >
        <h2 id="guidance-title">When to Use</h2>
        <p>{manifest.whenToUse}</p>
      </section>
      <section className="preview-section" aria-labelledby="preview-title">
        <div className="section-heading">
          <div>
            <h2 id="preview-title">Slide Preview (16:9)</h2>
            <span className="preview-mode">
              {viewState.preview === null
                ? "Bundle example"
                : "Temporary preview"}
            </span>
          </div>
          {viewState.preview !== null && (
            <button
              className="preview-reset"
              type="button"
              onClick={() => {
                onViewStateChange?.({ preview: null });
              }}
            >
              Reset
            </button>
          )}
          <div className="theme-toggle" role="group" aria-label="Preview theme">
            <button
              type="button"
              className={theme === "light" ? "active" : ""}
              aria-pressed={theme === "light"}
              onClick={() => {
                onViewStateChange?.({ theme: "light" });
              }}
            >
              Light
            </button>
            <button
              type="button"
              className={theme === "dark" ? "active" : ""}
              aria-pressed={theme === "dark"}
              onClick={() => {
                onViewStateChange?.({ theme: "dark" });
              }}
            >
              Dark
            </button>
          </div>
        </div>
        {preview.status === "loading" && (
          <p role="status">Rendering preview...</p>
        )}
        {preview.status === "error" && (
          <p role="alert" className="preview-error">
            {preview.message}
          </p>
        )}
        {preview.status === "ready" && (
          <div
            className="slide-stage"
            data-theme={theme}
            {...target(
              "template/preview",
              viewState.preview === null
                ? "Example Preview"
                : "Temporary Preview",
              "slide",
              manifest.title,
            )}
          >
            <div className="reveal">
              <div className="slides">
                <section
                  className="present"
                  data-slide-id="example"
                  data-template={manifest.id}
                >
                  <div
                    ref={canvas}
                    className="ipab-slide-canvas"
                    {...target(
                      "template/preview/canvas",
                      "Slide Canvas",
                      "canvas",
                      manifest.title,
                    )}
                    dangerouslySetInnerHTML={{ __html: preview.html }}
                  />
                </section>
              </div>
            </div>
          </div>
        )}
        {viewState.preview !== null && (
          <PreviewData
            ref={previewDataRef}
            data={viewState.preview.data}
            onDomChange={onDomChange}
          />
        )}
      </section>
      <section className="contract-section" aria-labelledby="contract-title">
        <h2 id="contract-title">Data Contract &amp; Example</h2>
        <div className="contract-grid">
          <article
            className="code-card"
            {...target(
              "template/schema",
              "JSON Schema",
              "schema",
              model.formattedSchema,
            )}
          >
            <h3>JSON Schema</h3>
            <pre>
              <code>{model.formattedSchema}</code>
            </pre>
          </article>
          <article
            className="code-card"
            {...target(
              "template/example",
              "Example Payload",
              "example",
              model.formattedExample,
            )}
          >
            <h3>Example Payload</h3>
            <pre>
              <code>{model.formattedExample}</code>
            </pre>
          </article>
        </div>
      </section>
      <section className="source-section" aria-labelledby="source-title">
        <h2 id="source-title">Implementation</h2>
        <p className="source-meta">
          Entry: <code>{manifest.implementation.entry}</code>
          {styles.length > 0 && (
            <>
              {" · "}Styles: <code>{styles.join(", ")}</code>
            </>
          )}
        </p>
        <details
          open={sourceOpen}
          onToggle={(event) => {
            const nextOpen = event.currentTarget.open;
            if (nextOpen !== sourceOpen) {
              onViewStateChange?.({ sourceOpen: nextOpen });
            }
          }}
        >
          <summary>Source</summary>
          {sourceOpen && (
            <pre
              {...target(
                "template/source",
                "Template Source",
                "source",
                model.entrySource,
              )}
            >
              <code>{model.entrySource}</code>
            </pre>
          )}
        </details>
      </section>
    </main>
  );
}
