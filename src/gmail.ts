import { analyzePaste, type PasteAnalysis } from "./analyzer";
import { createPanel, type PanelController } from "./panel";

interface PanelState {
  controller: PanelController;
  timeoutId?: number;
}

export function findComposeEditor(event: Event): HTMLElement | null {
  for (const target of event.composedPath()) {
    if (!(target instanceof Element)) continue;
    const editor = target.closest<HTMLElement>('[contenteditable="true"][role="textbox"]');
    if (editor) return editor;
  }
  return null;
}

export function installPasteGuard(doc: Document = document): () => void {
  const panels = new WeakMap<HTMLElement, PanelState>();
  const knownEditors = new Set<HTMLElement>();

  const removePanel = (editor: HTMLElement) => {
    const state = panels.get(editor);
    if (!state) return;
    if (state.timeoutId !== undefined) doc.defaultView?.clearTimeout(state.timeoutId);
    state.controller.destroy();
    panels.delete(editor);
    knownEditors.delete(editor);
  };

  const showPanel = (editor: HTMLElement, analysis: PasteAnalysis) => {
    removePanel(editor);
    let controller: PanelController;
    controller = createPanel(editor, analysis, () => removePanel(editor));
    const state: PanelState = { controller };
    panels.set(editor, state);
    knownEditors.add(editor);
    if (analysis.recommendation === "none") {
      state.timeoutId = doc.defaultView?.setTimeout(() => removePanel(editor), 3000);
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    const editor = findComposeEditor(event);
    if (!editor || !event.clipboardData) return;
    const html = event.clipboardData.getData("text/html");
    const text = event.clipboardData.getData("text/plain");
    showPanel(editor, analyzePaste({ html, text }));
  };

  const onInput = (event: Event) => {
    const editor = findComposeEditor(event);
    if (editor && !(editor.textContent ?? "").trim()) removePanel(editor);
  };

  const observer = new MutationObserver(() => {
    for (const editor of knownEditors) {
      if (!editor.isConnected) removePanel(editor);
    }
  });

  doc.addEventListener("paste", onPaste as EventListener, true);
  doc.addEventListener("input", onInput, true);
  observer.observe(doc.documentElement, { childList: true, subtree: true });

  return () => {
    doc.removeEventListener("paste", onPaste as EventListener, true);
    doc.removeEventListener("input", onInput, true);
    observer.disconnect();
    for (const editor of knownEditors) removePanel(editor);
  };
}
