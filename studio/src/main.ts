import type { Diagnostic } from "./models/diagnostic.js";
import type { ProjectFileNode, RnxProject } from "./models/project.js";
import type { ProjectSettingsUpdate, TerminalResult, ZoomDirection } from "./rennixApi.js";
import { CheckerService } from "./services/checkerService.js";
import { ProjectService } from "./services/projectService.js";

const projectService = new ProjectService();
const checkerService = new CheckerService();
const defaultUiScale = 1.25;
const uiScaleStep = 0.05;
let globalEventsBound = false;
let unsavedDialogResolver: ((choice: "save" | "discard" | "cancel") => void) | null = null;
let editorLayoutSyncToken = 0;
let pendingEnterScrollGuard: EnterScrollGuard | null = null;
const editorIndent = "    ";

interface EnterScrollGuard {
  scrollTop: number;
  visibleTop: number;
  visibleBottom: number;
}

interface EditorTab {
  path: string;
  name: string;
  text: string;
  dirty: boolean;
  selectionStart: number;
  selectionEnd: number;
  scrollTop: number;
}

const initialEditorText = 'label start:\n    "Welcome to RenNix Studio."\n';

const state = {
  project: projectService.createSampleProject(),
  diagnostics: [{ severity: "info", message: "RenNix Studio ready." }] as Diagnostic[],
  activeFile: "script.rnx",
  activeFilePath: "game/script.rnx",
  editorText: initialEditorText,
  openTabs: [{
    path: "game/script.rnx",
    name: "script.rnx",
    text: initialEditorText,
    dirty: false,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0
  }] as EditorTab[],
  status: "Ready",
  explorerWidth: 260,
  panelHeight: 319,
  activePanel: "problems" as "problems" | "output" | "terminal",
  selectedExplorerNode: null as { path: string; name: string; kind: ProjectFileNode["kind"] } | null,
  explorerKeyboardMode: false,
  collapsedPaths: new Set<string>(),
  terminalCommand: "",
  terminalCwd: "RenNix",
  terminalOutput: "PowerShell\nPS RenNix>",
  outputText: "RenNix Studio Output\nNo build output yet.",
  dirty: false,
  hasProject: !window.rennix,
  showStartDialog: Boolean(window.rennix),
  defaultProjectRoot: "Documents\\RenNix Projects",
  defaultProjectRootLoaded: false,
  openMenu: null as "file" | null,
  focusEditorAfterRender: false,
  editorSelectionStart: 0,
  editorSelectionEnd: 0,
  editorScrollTop: 0,
  showUnsavedDialog: false,
  isWindowMaximized: false,
  contextMenu: null as { x: number; y: number; targetPath: string; targetName: string; targetKind: ProjectFileNode["kind"] } | null,
  tabContextMenu: null as { x: number; y: number; path: string; name: string } | null,
  projectContextMenu: null as { x: number; y: number } | null,
  projectSettingsDialog: false,
  newProjectDialog: null as { projectName: string } | null,
  newFileDialog: null as { folderPath: string; fileName: string } | null,
  renameDialog: null as { path: string; name: string; kind: ProjectFileNode["kind"] } | null,
  newFolderDialog: null as { folderPath: string; folderName: string } | null,
  deleteDialog: null as { path: string; name: string; kind: ProjectFileNode["kind"] } | null,
  findOpen: false,
  findQuery: "",
  findMatchIndex: -1,
  findMatchCount: 0,
  uiScale: defaultUiScale
};

function render(): void {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) {
    return;
  }

  captureEditorStateBeforeRender();
  applyUiScale();
  app.innerHTML = `
    <div class="shell">
      ${renderTitleBar()}
      ${state.showStartDialog && !state.hasProject ? renderStartScreen() : renderWorkbench()}
      ${renderStatusBar()}
      ${state.contextMenu ? renderFolderContextMenu() : ""}
      ${state.tabContextMenu ? renderTabContextMenu() : ""}
      ${state.projectContextMenu ? renderProjectContextMenu() : ""}
      ${state.projectSettingsDialog ? renderProjectSettingsDialog() : ""}
      ${state.newProjectDialog ? renderNewProjectDialog() : ""}
      ${state.newFileDialog ? renderNewFileDialog() : ""}
      ${state.renameDialog ? renderRenameDialog() : ""}
      ${state.newFolderDialog ? renderNewFolderDialog() : ""}
      ${state.deleteDialog ? renderDeleteDialog() : ""}
      ${state.showUnsavedDialog ? renderUnsavedDialog() : ""}
    </div>
  `;

  bindEvents();
  void loadStartupSettings();
  void refreshTerminalCwd();
  restoreFocus();
  restoreEditorScroll();
  restoreEditorFocus();
}

function renderWorkbench(): string {
  return `
    <div class="workbench" style="--explorer-width: ${state.explorerWidth}px;">
      ${renderActivityBar()}
      ${renderExplorer(state.project)}
      <div class="vertical-splitter" data-resize="explorer" role="separator" aria-orientation="vertical"></div>
      <section class="main-column" style="--panel-height: ${state.panelHeight}px;">
        ${renderEditor()}
        <div class="horizontal-splitter" data-resize="panel" role="separator" aria-orientation="horizontal"></div>
        ${renderPanel(state.diagnostics)}
      </section>
    </div>
  `;
}

function renderTitleBar(): string {
  return `
    <header class="title-bar">
      <nav class="main-menu">
        <div class="menu-wrapper">
          ${renderMenuLabel("File", "F", "file")}
          ${state.openMenu === "file" ? renderFileMenu() : ""}
        </div>
        ${renderMenuLabel("Edit", "E")}
        ${renderMenuLabel("View", "V")}
        ${renderMenuLabel("Run", "R")}
        ${renderMenuLabel("Tools", "T")}
      </nav>
      <button class="command-center" aria-label="Command Center">RenNix Studio</button>
      <div class="window-controls" aria-hidden="true">
        <button class="window-minimize" data-window-action="minimize" aria-label="Minimize"></button>
        <button class="window-maximize ${state.isWindowMaximized ? "restore" : ""}" data-window-action="maximize" aria-label="${state.isWindowMaximized ? "Restore" : "Maximize"}"></button>
        <button class="window-close" data-window-action="close" aria-label="Close"></button>
      </div>
    </header>
  `;
}

function renderMenuLabel(label: string, key: string, menuId?: "file"): string {
  const menuAttributes = menuId ? ` data-menu="${menuId}"` : "";
  const activeClass = state.openMenu === menuId ? " active" : "";

  return `
    <button class="menu-item${activeClass}"${menuAttributes}>
      <span>${label}</span><small>(${key})</small>
    </button>
  `;
}

function renderFileMenu(): string {
  const startScreenOpen = state.showStartDialog && !state.hasProject;

  return `
    <div class="menu-dropdown">
      <button data-action="new-project" ${startScreenOpen ? "disabled" : ""}>New Project</button>
      <button data-action="open-project">Open Folder</button>
      <div class="menu-separator"></div>
      <button data-action="save-file" ${state.hasProject ? "" : "disabled"}>Save</button>
      <button data-action="save-all" ${state.hasProject ? "" : "disabled"}>Save All</button>
    </div>
  `;
}

function renderStartScreen(): string {
  return `
    <main class="start-screen">
      <section class="start-dialog">
        <div>
          <h1>RenNix Studio</h1>
          <p>Create a new project or open an existing project folder to get started.</p>
        </div>
        <form class="start-form">
          <label>
            <span>Project Name</span>
            <input class="start-project-name" value="MyGame" autocomplete="off" />
          </label>
          <div class="start-path">${escapeHtml(state.defaultProjectRoot)}</div>
          <div class="start-actions">
            <button class="primary" data-action="start-create-project" type="submit">New Project</button>
            <button data-action="start-open-project" type="button">Open Folder</button>
          </div>
        </form>
      </section>
    </main>
  `;
}

function renderUnsavedDialog(): string {
  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="unsaved-title">
        <h2 id="unsaved-title">Unsaved Changes</h2>
        <p>${escapeHtml(state.activeFile)} has unsaved changes.</p>
        <div class="modal-actions">
          <button class="primary" data-unsaved-choice="save">Save</button>
          <button data-unsaved-choice="discard">Don't Save</button>
          <button data-unsaved-choice="cancel">Cancel</button>
        </div>
      </section>
    </div>
  `;
}

function renderNewProjectDialog(): string {
  if (!state.newProjectDialog) {
    return "";
  }

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title">
        <h2 id="new-project-title">New Project</h2>
        <p>${escapeHtml(state.defaultProjectRoot)}</p>
        <form class="new-project-form">
          <input class="new-project-name" value="${escapeAttribute(state.newProjectDialog.projectName)}" autocomplete="off" spellcheck="false" />
          <div class="modal-actions">
            <button class="primary" type="submit">Create</button>
            <button type="button" data-action="cancel-new-project">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderNewFileDialog(): string {
  if (!state.newFileDialog) {
    return "";
  }

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="new-file-title">
        <h2 id="new-file-title">New File</h2>
        <p>${escapeHtml(state.newFileDialog.folderPath)}</p>
        <form class="new-file-form">
          <input class="new-file-name" value="${escapeAttribute(state.newFileDialog.fileName)}" autocomplete="off" spellcheck="false" />
          <div class="modal-actions">
            <button class="primary" type="submit">Create</button>
            <button type="button" data-action="cancel-new-file">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderRenameDialog(): string {
  if (!state.renameDialog) {
    return "";
  }

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-title">
        <h2 id="rename-title">Rename</h2>
        <p>${escapeHtml(state.renameDialog.path)}</p>
        <form class="rename-file-form">
          <input class="rename-file-name" value="${escapeAttribute(state.renameDialog.name)}" autocomplete="off" spellcheck="false" />
          <div class="modal-actions">
            <button class="primary" type="submit">Rename</button>
            <button type="button" data-action="cancel-rename">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderNewFolderDialog(): string {
  if (!state.newFolderDialog) {
    return "";
  }

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="new-folder-title">
        <h2 id="new-folder-title">New Folder</h2>
        <p>${escapeHtml(state.newFolderDialog.folderPath)}</p>
        <form class="new-folder-form">
          <input class="new-folder-name" value="${escapeAttribute(state.newFolderDialog.folderName)}" autocomplete="off" spellcheck="false" />
          <div class="modal-actions">
            <button class="primary" type="submit">Create</button>
            <button type="button" data-action="cancel-new-folder">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderDeleteDialog(): string {
  if (!state.deleteDialog) {
    return "";
  }

  const label = state.deleteDialog.kind === "directory" ? "Folder" : "File";

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title">
        <h2 id="delete-title">Delete ${label}</h2>
        <p>${escapeHtml(state.deleteDialog.path)}</p>
        <div class="modal-actions">
          <button class="danger" data-action="confirm-delete">Delete</button>
          <button data-action="cancel-delete">Cancel</button>
        </div>
      </section>
    </div>
  `;
}

function renderProjectSettingsDialog(): string {
  const debugProfile = state.project.buildProfiles.find((profile) => profile.id === "debug");
  const releaseProfile = state.project.buildProfiles.find((profile) => profile.id === "release");

  return `
    <div class="modal-overlay" role="presentation">
      <section class="modal-dialog project-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="project-settings-title">
        <h2 id="project-settings-title">Project Settings</h2>
        <form class="project-settings-form">
          <label>
            <span>Project Name</span>
            <input class="project-setting-name" value="${escapeAttribute(state.project.name)}" autocomplete="off" spellcheck="false" />
          </label>
          <div class="settings-grid">
            <label>
              <span>RNX Language</span>
              <input class="project-setting-language-version" value="${escapeAttribute(state.project.language.version)}" autocomplete="off" spellcheck="false" />
            </label>
            <label>
              <span>Native Target</span>
              <input class="project-setting-target-version" value="${escapeAttribute(state.project.target.version)}" autocomplete="off" spellcheck="false" />
            </label>
          </div>
          <label>
            <span>Start Label</span>
            <input class="project-setting-start-label" value="${escapeAttribute(state.project.game.startLabel)}" autocomplete="off" spellcheck="false" />
          </label>
          <div class="settings-grid">
            <label>
              <span>Width</span>
              <input class="project-setting-width" type="number" min="320" max="7680" value="${state.project.game.resolution.width}" />
            </label>
            <label>
              <span>Height</span>
              <input class="project-setting-height" type="number" min="240" max="4320" value="${state.project.game.resolution.height}" />
            </label>
          </div>
          <div class="settings-grid">
            <label>
              <span>Debug Build</span>
              <input class="project-setting-debug-output" value="${escapeAttribute(debugProfile?.outputPath ?? "build/debug")}" autocomplete="off" spellcheck="false" />
            </label>
            <label>
              <span>Release Build</span>
              <input class="project-setting-release-output" value="${escapeAttribute(releaseProfile?.outputPath ?? "build/release")}" autocomplete="off" spellcheck="false" />
            </label>
          </div>
          <div class="modal-actions">
            <button class="primary" type="submit">Save</button>
            <button type="button" data-action="cancel-project-settings">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `;
}

function renderActivityBar(): string {
  return `
    <aside class="activity-bar" aria-label="Primary navigation">
      <button class="activity-item active" title="Explorer">EX</button>
      <button class="activity-item" title="Search">SR</button>
      <button class="activity-item" title="Run">RN</button>
      <button class="activity-item" title="Extensions">XT</button>
      <div class="activity-spacer"></div>
      <button class="activity-item" title="Settings">ST</button>
    </aside>
  `;
}

function renderExplorer(project: RnxProject): string {
  return `
    <aside class="side-bar">
      <div class="side-title-row">
        <div class="side-title">EXPLORER</div>
      </div>
      <div class="side-section">
        <button class="section-header">${escapeHtml(project.name)}</button>
        <div class="file-tree">${project.files.map(renderFileNode).join("")}</div>
      </div>
    </aside>
  `;
}

function renderFolderContextMenu(): string {
  if (!state.contextMenu) {
    return "";
  }

  const isProtectedDirectory = state.contextMenu.targetKind === "directory" && isProtectedProjectDirectory(state.contextMenu.targetPath);
  const isProtectedFile = state.contextMenu.targetKind === "file" && isProtectedProjectFile(state.contextMenu.targetPath);

  return `
    <div class="context-menu" style="left: ${state.contextMenu.x}px; top: ${state.contextMenu.y}px;">
      ${state.contextMenu.targetKind === "directory" ? `
        <button data-action="context-new-file">New File</button>
        <button data-action="context-new-folder">New Folder</button>
        <button data-action="context-rename-file" ${isProtectedDirectory ? "disabled" : ""}>Rename</button>
        <button data-action="context-open-explorer">Open in File Explorer</button>
        <div class="context-separator"></div>
        <button data-action="context-delete" ${isProtectedDirectory ? "disabled" : ""}>Delete</button>
      ` : ""}
      ${state.contextMenu.targetKind === "file" ? `
        <button data-action="context-rename-file" ${isProtectedFile ? "disabled" : ""}>Rename</button>
        <div class="context-separator"></div>
        <button data-action="context-delete" ${isProtectedFile ? "disabled" : ""}>Delete</button>
      ` : ""}
    </div>
  `;
}

function renderProjectContextMenu(): string {
  if (!state.projectContextMenu) {
    return "";
  }

  return `
    <div class="context-menu project-context-menu" style="left: ${state.projectContextMenu.x}px; top: ${state.projectContextMenu.y}px;">
      <button data-action="project-settings">Project Settings</button>
    </div>
  `;
}

function renderTabContextMenu(): string {
  if (!state.tabContextMenu) {
    return "";
  }

  return `
    <div class="context-menu tab-context-menu" style="left: ${state.tabContextMenu.x}px; top: ${state.tabContextMenu.y}px;">
      <button data-action="tab-context-close">Close</button>
      <button data-action="tab-context-close-others">Close Others</button>
      <button data-action="tab-context-close-all">Close All</button>
      <div class="context-separator"></div>
      <button data-action="tab-context-reveal">Reveal in File Explorer</button>
    </div>
  `;
}

function renderFileNode(node: ProjectFileNode): string {
  const isDirectory = node.kind === "directory";
  const isCollapsed = state.collapsedPaths.has(node.path);
  const children = !isCollapsed ? node.children?.map(renderFileNode).join("") ?? "" : "";
  const icon = isDirectory ? (isCollapsed ? ">" : "v") : "";
  const active = node.path === state.activeFilePath ? " active" : "";
  const selected = node.path === state.selectedExplorerNode?.path ? " selected" : "";
  const draggable = isDirectory ? "" : ' draggable="true"';

  return `
    <div class="file-node">
      <button class="file-row${active}${selected}" data-path="${escapeAttribute(node.path)}" data-name="${escapeAttribute(node.name)}" data-kind="${node.kind}"${draggable}>
        <span class="file-icon">${icon}</span>
        <span class="file-name">${escapeHtml(node.name)}</span>
      </button>
      ${children ? `<div class="file-children">${children}</div>` : ""}
    </div>
  `;
}

function renderEditor(): string {
  const hasActiveFile = Boolean(getActiveTab());

  return `
    <section class="editor-group">
      <div class="tabs">
        ${state.openTabs.map(renderEditorTab).join("")}
        <div class="editor-actions">
          <button data-action="run">Run</button>
          <button data-action="release-build">Release Build</button>
          <button data-action="check">Check</button>
        </div>
      </div>
      <div class="breadcrumb">${escapeHtml(state.project.name)}${hasActiveFile ? ` / ${escapeHtml(state.activeFilePath)}` : ""}</div>
      <div class="editor-wrap ${hasActiveFile ? "" : "empty"}">
        ${state.findOpen ? renderFindWidget() : ""}
        ${hasActiveFile ? `<pre class="line-numbers" aria-hidden="true">${renderLineNumbers(state.editorText)}</pre>` : ""}
        <textarea class="editor" data-editor-path="${escapeAttribute(state.activeFilePath)}" spellcheck="false" wrap="off" ${hasActiveFile ? "" : "disabled"}>${escapeHtml(state.editorText)}</textarea>
      </div>
    </section>
  `;
}

function renderFindWidget(): string {
  return `
    <form class="find-widget">
      <input class="find-input" value="${escapeAttribute(state.findQuery)}" placeholder="Find" autocomplete="off" spellcheck="false" />
      <span class="find-count">${state.findQuery ? `${Math.max(state.findMatchIndex + 1, 0)} / ${state.findMatchCount}` : "0 / 0"}</span>
      <button type="button" data-action="find-prev" aria-label="Previous match">Prev</button>
      <button type="button" data-action="find-next" aria-label="Next match">Next</button>
      <button type="button" data-action="find-close" aria-label="Close search"></button>
    </form>
  `;
}

function renderEditorTab(tab: EditorTab): string {
  const active = tab.path === state.activeFilePath ? " active" : "";

  return `
    <div class="tab${active}" data-path="${escapeAttribute(tab.path)}">
      <button class="tab-main" data-action="switch-tab" data-path="${escapeAttribute(tab.path)}" draggable="true">
        <span class="tab-label">
          <span>${escapeHtml(tab.name)}</span>
          <span class="tab-dirty ${tab.dirty ? "visible" : ""}">*</span>
        </span>
      </button>
      <button class="tab-close" data-action="close-tab" data-path="${escapeAttribute(tab.path)}" aria-label="Close ${escapeAttribute(tab.name)}"></button>
    </div>
  `;
}

function renderLineNumbers(text: string): string {
  const lineCount = Math.max(1, text.split("\n").length);
  return Array.from({ length: lineCount }, (_value, index) => String(index + 1)).join("\n");
}

function renderPanel(diagnostics: Diagnostic[]): string {
  return `
    <section class="bottom-panel">
      <div class="panel-tabs">
        <button class="${state.activePanel === "problems" ? "active" : ""}" data-panel="problems">PROBLEMS</button>
        <button class="${state.activePanel === "output" ? "active" : ""}" data-panel="output">OUTPUT</button>
        <button class="${state.activePanel === "terminal" ? "active" : ""}" data-panel="terminal">TERMINAL</button>
      </div>
      ${renderPanelContent(diagnostics)}
    </section>
  `;
}

function renderPanelContent(diagnostics: Diagnostic[]): string {
  if (state.activePanel === "output") {
    return `
      <div class="panel-content output-view">
        <pre>${escapeHtml(state.outputText)}</pre>
      </div>
    `;
  }

  if (state.activePanel === "terminal") {
    return `
      <div class="panel-content terminal-view">
        <pre>${escapeHtml(state.terminalOutput)}</pre>
        <form class="terminal-form">
          <span>PS ${escapeHtml(state.terminalCwd)}&gt;</span>
          <input class="terminal-input" value="${escapeAttribute(state.terminalCommand)}" autocomplete="off" spellcheck="false" />
        </form>
      </div>
    `;
  }

  return `
    <div class="panel-content problems">
      ${diagnostics.map(renderDiagnostic).join("")}
    </div>
  `;
}

function renderDiagnostic(diagnostic: Diagnostic): string {
  return `
    <div class="problem ${diagnostic.severity}">
      <span class="problem-level">${diagnostic.severity}</span>
      <span>${escapeHtml(diagnostic.message)}</span>
    </div>
  `;
}

function renderStatusBar(): string {
  return `
    <footer class="status-bar">
      <span>${escapeHtml(state.status)}</span>
      <span>${escapeHtml(state.project.name)}</span>
      <span>RNX ${escapeHtml(state.project.language.version)}</span>
      <span>${escapeHtml(state.project.target.id)} ${escapeHtml(state.project.target.version)}</span>
      <span class="status-right">TypeScript UI</span>
    </footer>
  `;
}

function bindEvents(): void {
  bindGlobalEvents();
  bindSplitters();

  document.querySelector<HTMLButtonElement>('[data-menu="file"]')?.addEventListener("click", (event) => {
    event.stopPropagation();
    state.openMenu = state.openMenu === "file" ? null : "file";
    render();
  });

  document.querySelector<HTMLElement>(".menu-dropdown")?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  document.querySelector<HTMLElement>(".context-menu")?.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  document.querySelector<HTMLElement>(".context-menu")?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  document.querySelector<HTMLElement>(".tab-context-menu")?.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  document.querySelector<HTMLElement>(".tab-context-menu")?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  document.querySelector<HTMLElement>(".project-context-menu")?.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  document.querySelector<HTMLElement>(".project-context-menu")?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  document.querySelector<HTMLButtonElement>(".section-header")?.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    state.projectContextMenu = {
      x: event.clientX,
      y: event.clientY
    };
    state.contextMenu = null;
    state.tabContextMenu = null;
    render();
  });

  document.querySelector<HTMLButtonElement>('[data-action="project-settings"]')?.addEventListener("click", () => {
    state.projectContextMenu = null;
    state.projectSettingsDialog = true;
    render();
  });

  document.querySelector<HTMLButtonElement>('[data-action="context-new-file"]')?.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const folderPath = state.contextMenu?.targetPath;
    state.contextMenu = null;
    if (folderPath !== undefined) {
      state.newFileDialog = { folderPath, fileName: "new-file.rnx" };
      render();
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="context-new-folder"]')?.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const folderPath = state.contextMenu?.targetPath;
    state.contextMenu = null;
    if (folderPath !== undefined) {
      state.newFolderDialog = { folderPath, folderName: "NewFolder" };
      render();
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="context-rename-file"]')?.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const path = state.contextMenu?.targetPath;
    const name = state.contextMenu?.targetName;
    const kind = state.contextMenu?.targetKind;
    state.contextMenu = null;
    if (path && name && kind) {
      state.renameDialog = { path, name, kind };
      render();
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="context-delete"]')?.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const target = state.contextMenu;
    state.contextMenu = null;
    if (target) {
      state.deleteDialog = { path: target.targetPath, name: target.targetName, kind: target.targetKind };
      render();
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="context-open-explorer"]')?.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const path = state.contextMenu?.targetPath;
    const name = state.contextMenu?.targetName;
    state.contextMenu = null;
    if (path && name) {
      void openFolderInExplorer(path, name);
    }
  });

  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  editor?.addEventListener("input", (event) => {
    const target = event.target as HTMLTextAreaElement;
    const hadEnterScrollGuard = Boolean(pendingEnterScrollGuard);
    invalidateEditorLayoutSync();
    state.explorerKeyboardMode = false;
    state.editorText = target.value;
    rememberEditorSelection(target);
    rememberEditorScroll(target);
    syncActiveTabFromState();
    markActiveFileDirty();
    refreshFindMatches();
    updateLineNumbers();
    stabilizeEnterScrollAfterInput(target);
    requestAnimationFrame(() => {
      stabilizeEnterScrollAfterInput(target);
      if (hadEnterScrollGuard) {
        pendingEnterScrollGuard = null;
      }
      rememberEditorScroll(target);
      syncEditorScroll();
    });
  });
  editor?.addEventListener("pointerdown", () => {
    state.explorerKeyboardMode = false;
  });
  editor?.addEventListener("pointerdown", handleEditorBlankSpacePointerDown);
  editor?.addEventListener("keydown", handleEditorKeydown);
  editor?.addEventListener("scroll", () => {
    invalidateEditorLayoutSync();
    rememberEditorScroll(editor);
    syncEditorScroll();
  });
  editor?.addEventListener("click", () => rememberEditorSelection(editor));
  editor?.addEventListener("keyup", () => rememberEditorSelection(editor));
  editor?.addEventListener("select", () => rememberEditorSelection(editor));

  document.querySelector<HTMLButtonElement>('[data-window-action="minimize"]')?.addEventListener("click", () => {
    void window.rennix?.minimizeWindow();
  });

  document.querySelector<HTMLButtonElement>('[data-window-action="maximize"]')?.addEventListener("click", () => {
    void window.rennix?.toggleMaximizeWindow();
  });

  document.querySelector<HTMLButtonElement>('[data-window-action="close"]')?.addEventListener("click", () => {
    void handleAppCloseRequest();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="open-project"]').forEach((button) => {
    button.addEventListener("click", () => {
      state.openMenu = null;
      void openProjectFolder();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="new-project"]').forEach((button) => {
    button.addEventListener("click", () => {
      state.openMenu = null;
      void openNewProjectDialog();
    });
  });

  document.querySelector<HTMLButtonElement>('[data-action="save-file"]')?.addEventListener("click", () => {
    state.openMenu = null;
    void saveActiveFile();
  });

  document.querySelector<HTMLButtonElement>('[data-action="save-all"]')?.addEventListener("click", () => {
    state.openMenu = null;
    void saveAllFiles();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="switch-tab"]').forEach((button) => {
    button.addEventListener("click", () => {
      const path = button.dataset.path;
      if (path) {
        switchToTab(path);
      }
    });
  });

  document.querySelectorAll<HTMLElement>(".tab").forEach((tabElement) => {
    tabElement.addEventListener("contextmenu", (event) => {
      const path = tabElement.dataset.path;
      const tab = state.openTabs.find((openTab) => openTab.path === path);
      if (!tab) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      state.tabContextMenu = {
        x: event.clientX,
        y: event.clientY,
        path: tab.path,
        name: tab.name
      };
      state.contextMenu = null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action="close-tab"]').forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const path = button.dataset.path;
      if (path) {
        void closeFileTab(path);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".tab-main").forEach((button) => {
    button.addEventListener("dragstart", (event) => {
      const path = button.dataset.path;
      if (!path || !event.dataTransfer) {
        event.preventDefault();
        return;
      }

      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-rennix-tab-path", path);
      event.dataTransfer.setData("text/plain", path);
    });

    button.addEventListener("dragend", () => {
      document.querySelector<HTMLElement>(".tabs")?.classList.remove("drag-over");
    });
  });

  document.querySelector<HTMLElement>(".tabs")?.addEventListener("dragover", (event) => {
    const tabPath = event.dataTransfer?.getData("application/x-rennix-tab-path");
    if (tabPath && event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }

    event.preventDefault();
    document.querySelector<HTMLElement>(".tabs")?.classList.add("drag-over");
  });

  document.querySelector<HTMLElement>(".tabs")?.addEventListener("dragleave", () => {
    document.querySelector<HTMLElement>(".tabs")?.classList.remove("drag-over");
  });

  document.querySelector<HTMLElement>(".tabs")?.addEventListener("drop", (event) => {
    event.preventDefault();
    document.querySelector<HTMLElement>(".tabs")?.classList.remove("drag-over");
    const tabPath = event.dataTransfer?.getData("application/x-rennix-tab-path");
    if (tabPath) {
      reorderEditorTab(tabPath, getTabDropIndex(event));
      return;
    }

    const path = event.dataTransfer?.getData("application/x-rennix-file-path");
    const name = event.dataTransfer?.getData("application/x-rennix-file-name");
    if (path && name) {
      void openFile(path, name);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-panel]").forEach((button) => {
    button.addEventListener("click", () => {
      const panel = button.dataset.panel;
      if (panel === "problems" || panel === "output" || panel === "terminal") {
        state.activePanel = panel;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".file-row").forEach((button) => {
    button.addEventListener("contextmenu", (event) => {
      const path = button.dataset.path;
      const name = button.dataset.name;
      const kind = button.dataset.kind;
      if ((kind !== "directory" && kind !== "file") || !path || !name) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      state.contextMenu = {
        x: event.clientX,
        y: event.clientY,
        targetPath: path,
        targetName: name,
        targetKind: kind
      };
      state.tabContextMenu = null;
      state.selectedExplorerNode = { path, name, kind };
      state.explorerKeyboardMode = true;
      render();
    });

    button.addEventListener("dragstart", (event) => {
      const path = button.dataset.path;
      const name = button.dataset.name;
      const kind = button.dataset.kind;
      if (kind !== "file" || !path || !name || !event.dataTransfer) {
        event.preventDefault();
        return;
      }

      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-rennix-file-path", path);
      event.dataTransfer.setData("application/x-rennix-file-name", name);
      event.dataTransfer.setData("text/plain", path);
    });

    button.addEventListener("click", () => {
      const path = button.dataset.path;
      const name = button.dataset.name;
      const kind = button.dataset.kind;
      if ((kind === "directory" || kind === "file") && path && name) {
        state.selectedExplorerNode = { path, name, kind };
        state.explorerKeyboardMode = true;
      }

      if (kind === "directory" && path) {
        toggleDirectory(path);
        return;
      }

      if (!name || !path) {
        return;
      }

      void openFile(path, name);
    });
  });

  document.querySelector<HTMLButtonElement>('[data-action="tab-context-close"]')?.addEventListener("click", () => {
    const path = state.tabContextMenu?.path;
    state.tabContextMenu = null;
    if (path) {
      void closeFileTab(path);
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="tab-context-close-others"]')?.addEventListener("click", () => {
    const path = state.tabContextMenu?.path;
    state.tabContextMenu = null;
    if (path) {
      void closeOtherTabs(path);
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="tab-context-close-all"]')?.addEventListener("click", () => {
    state.tabContextMenu = null;
    void closeAllTabs();
  });

  document.querySelector<HTMLButtonElement>('[data-action="tab-context-reveal"]')?.addEventListener("click", () => {
    const tab = state.tabContextMenu;
    state.tabContextMenu = null;
    if (tab) {
      void revealFileInExplorer(tab.path, tab.name);
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="run"]')?.addEventListener("click", () => {
    void runTerminalCommand("npm run dev", "Run command started.");
  });

  document.querySelector<HTMLButtonElement>('[data-action="release-build"]')?.addEventListener("click", () => {
    void runTerminalCommand("npm run build", "Release build finished.");
  });

  document.querySelector<HTMLButtonElement>('[data-action="check"]')?.addEventListener("click", () => {
    state.status = "Checks finished.";
    state.diagnostics = checkerService.check(state.project);
    render();
  });

  document.querySelector<HTMLFormElement>(".terminal-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.querySelector<HTMLInputElement>(".terminal-input");
    const command = input?.value.trim() ?? "";
    if (!command) {
      return;
    }

    state.terminalCommand = "";
    void runTerminalCommand(command, "Terminal command finished.");
  });

  document.querySelector<HTMLElement>(".terminal-view")?.addEventListener("click", () => {
    document.querySelector<HTMLInputElement>(".terminal-input")?.focus();
  });

  document.querySelector<HTMLFormElement>(".start-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = document.querySelector<HTMLInputElement>(".start-project-name")?.value.trim();
    void createProject(name || undefined);
  });

  document.querySelector<HTMLButtonElement>('[data-action="start-open-project"]')?.addEventListener("click", () => {
    void openProjectFolder();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-unsaved-choice]").forEach((button) => {
    button.addEventListener("click", () => {
      const choice = button.dataset.unsavedChoice;
      if (choice === "save" || choice === "discard" || choice === "cancel") {
        resolveUnsavedDialog(choice);
      }
    });
  });

  const newProjectInput = document.querySelector<HTMLInputElement>(".new-project-name");
  if (newProjectInput) {
    requestAnimationFrame(() => {
      newProjectInput.focus();
      newProjectInput.select();
    });
  }

  document.querySelector<HTMLFormElement>(".new-project-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const projectName = document.querySelector<HTMLInputElement>(".new-project-name")?.value.trim();
    if (!projectName) {
      return;
    }

    state.newProjectDialog = null;
    void createProject(projectName, { confirmUnsaved: false });
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-new-project"]')?.addEventListener("click", () => {
    state.newProjectDialog = null;
    render();
  });

  const newFileInput = document.querySelector<HTMLInputElement>(".new-file-name");
  if (newFileInput) {
    requestAnimationFrame(() => {
      newFileInput.focus();
      newFileInput.select();
    });
  }

  document.querySelector<HTMLFormElement>(".new-file-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const dialog = state.newFileDialog;
    const fileName = document.querySelector<HTMLInputElement>(".new-file-name")?.value.trim();
    if (!dialog || !fileName) {
      return;
    }

    state.newFileDialog = null;
    void createFileInFolder(dialog.folderPath, fileName);
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-new-file"]')?.addEventListener("click", () => {
    state.newFileDialog = null;
    render();
  });

  const newFolderInput = document.querySelector<HTMLInputElement>(".new-folder-name");
  if (newFolderInput) {
    requestAnimationFrame(() => {
      newFolderInput.focus();
      newFolderInput.select();
    });
  }

  document.querySelector<HTMLFormElement>(".new-folder-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const dialog = state.newFolderDialog;
    const folderName = document.querySelector<HTMLInputElement>(".new-folder-name")?.value.trim();
    if (!dialog || !folderName) {
      return;
    }

    state.newFolderDialog = null;
    void createFolderInFolder(dialog.folderPath, folderName);
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-new-folder"]')?.addEventListener("click", () => {
    state.newFolderDialog = null;
    render();
  });

  const renameInput = document.querySelector<HTMLInputElement>(".rename-file-name");
  if (renameInput) {
    requestAnimationFrame(() => {
      renameInput.focus();
      renameInput.select();
    });
  }

  document.querySelector<HTMLFormElement>(".rename-file-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const dialog = state.renameDialog;
    const newName = document.querySelector<HTMLInputElement>(".rename-file-name")?.value.trim();
    if (!dialog || !newName) {
      return;
    }

    state.renameDialog = null;
    void renameFile(dialog.path, newName, dialog.kind);
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-rename"]')?.addEventListener("click", () => {
    state.renameDialog = null;
    render();
  });

  document.querySelector<HTMLButtonElement>('[data-action="confirm-delete"]')?.addEventListener("click", () => {
    const dialog = state.deleteDialog;
    state.deleteDialog = null;
    if (dialog) {
      void deleteProjectPath(dialog.path, dialog.name, dialog.kind);
    }
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-delete"]')?.addEventListener("click", () => {
    state.deleteDialog = null;
    render();
  });

  const projectNameInput = document.querySelector<HTMLInputElement>(".project-setting-name");
  if (projectNameInput) {
    requestAnimationFrame(() => {
      projectNameInput.focus();
      projectNameInput.select();
    });
  }

  document.querySelector<HTMLFormElement>(".project-settings-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveProjectSettingsFromDialog();
  });

  document.querySelector<HTMLButtonElement>('[data-action="cancel-project-settings"]')?.addEventListener("click", () => {
    state.projectSettingsDialog = false;
    render();
  });

  bindFindWidgetEvents();
}

function bindFindWidgetEvents(): void {
  const input = document.querySelector<HTMLInputElement>(".find-input");
  if (input) {
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });

    input.addEventListener("input", () => {
      state.findQuery = input.value;
      updateFindSelection(0, { focusEditor: false });
      updateFindCount();
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        updateFindSelection(event.shiftKey ? -1 : 1, { focusEditor: true });
        updateFindCount();
      }

      if (event.key === "Escape") {
        event.preventDefault();
        closeFindWidget();
      }
    });
  }

  document.querySelector<HTMLButtonElement>('[data-action="find-prev"]')?.addEventListener("click", () => {
    updateFindSelection(-1, { focusEditor: true });
    updateFindCount();
  });

  document.querySelector<HTMLButtonElement>('[data-action="find-next"]')?.addEventListener("click", () => {
    updateFindSelection(1, { focusEditor: true });
    updateFindCount();
  });

  document.querySelector<HTMLButtonElement>('[data-action="find-close"]')?.addEventListener("click", () => {
    closeFindWidget();
  });
}

function bindGlobalEvents(): void {
  if (globalEventsBound) {
    return;
  }

  globalEventsBound = true;
  void window.rennix?.isWindowMaximized().then((isMaximized) => {
    if (state.isWindowMaximized !== isMaximized) {
      state.isWindowMaximized = isMaximized;
      render();
    }
  });
  window.rennix?.onWindowStateChange((windowState) => {
    state.isWindowMaximized = windowState.isMaximized;
    render();
  });
  window.rennix?.onAppZoomShortcut((direction) => {
    applyZoomShortcut(direction);
  });
  window.rennix?.onCloseRequest(() => {
    void handleAppCloseRequest();
  });
  window.rennix?.onProjectFileChanged((path) => {
    void handleProjectFileChanged(path);
  });

  document.addEventListener("click", () => {
    if (state.openMenu !== null || state.contextMenu !== null || state.tabContextMenu !== null || state.projectContextMenu !== null) {
      state.openMenu = null;
      state.contextMenu = null;
      state.tabContextMenu = null;
      state.projectContextMenu = null;
      render();
    }
  });

  document.addEventListener("contextmenu", (event) => {
    if (
      (state.contextMenu !== null || state.tabContextMenu !== null || state.projectContextMenu !== null) &&
      !(event.target as HTMLElement).closest(".context-menu")
    ) {
      state.contextMenu = null;
      state.tabContextMenu = null;
      state.projectContextMenu = null;
      render();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (handleZoomKeyboardEvent(event)) {
      return;
    }

    if (handleGlobalShortcut(event)) {
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void saveActiveFile();
    }
  }, true);
}

function handleGlobalShortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  const isCommand = event.ctrlKey || event.metaKey;

  if (isCommand && event.shiftKey && key === "s") {
    event.preventDefault();
    void saveAllFiles();
    return true;
  }

  if (isCommand && key === "s") {
    event.preventDefault();
    void saveActiveFile();
    return true;
  }

  if (isCommand && key === "o") {
    event.preventDefault();
    void openProjectFolder();
    return true;
  }

  if (isCommand && key === "n") {
    event.preventDefault();
    openNewFileDialogFromShortcut();
    return true;
  }

  if (isCommand && key === "f") {
    event.preventDefault();
    openFindWidget();
    return true;
  }

  if (event.key === "F2" && (!isEditableEventTarget(event.target) || state.explorerKeyboardMode)) {
    event.preventDefault();
    event.stopPropagation();
    openRenameDialogForSelectedNode();
    return true;
  }

  if (event.key === "Delete" && (!isEditableEventTarget(event.target) || state.explorerKeyboardMode)) {
    event.preventDefault();
    event.stopPropagation();
    openDeleteDialogForSelectedNode();
    return true;
  }

  return false;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  const element = target instanceof HTMLElement ? target : null;
  return Boolean(element?.closest("input, textarea, select, [contenteditable='true']"));
}

function restoreFocus(): void {
  if (state.activePanel !== "terminal") {
    return;
  }

  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>(".terminal-input");
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  });
}

async function openProjectFolder(): Promise<void> {
  if (!(await confirmDiscardUnsavedChanges())) {
    focusEditorSoon();
    return;
  }

  if (!window.rennix) {
    state.status = "Open Folder requires the desktop app.";
    render();
    return;
  }

  const project = await window.rennix.openProjectFolder();
  if (!project) {
    return;
  }

  state.project = project;
  state.terminalCwd = project.rootPath || project.name;
  state.collapsedPaths.clear();
  state.selectedExplorerNode = null;
  state.openTabs = [];
  state.hasProject = true;
  state.showStartDialog = false;
  state.status = `Opened ${project.name}`;
  const firstFile = findFirstFile(project.files);
  if (firstFile) {
    await openFile(firstFile.path, firstFile.name);
    return;
  }

  render();
}

async function saveProjectSettingsFromDialog(): Promise<void> {
  if (!window.rennix) {
    state.status = "Project Settings requires the desktop app.";
    render();
    return;
  }

  const settings: ProjectSettingsUpdate = {
    name: getInputValue(".project-setting-name", state.project.name),
    languageVersion: getInputValue(".project-setting-language-version", state.project.language.version),
    targetVersion: getInputValue(".project-setting-target-version", state.project.target.version),
    startLabel: getInputValue(".project-setting-start-label", state.project.game.startLabel),
    resolutionWidth: getInputNumber(".project-setting-width", state.project.game.resolution.width),
    resolutionHeight: getInputNumber(".project-setting-height", state.project.game.resolution.height),
    debugOutputPath: getInputValue(".project-setting-debug-output", state.project.buildProfiles.find((profile) => profile.id === "debug")?.outputPath ?? "build/debug"),
    releaseOutputPath: getInputValue(".project-setting-release-output", state.project.buildProfiles.find((profile) => profile.id === "release")?.outputPath ?? "build/release")
  };

  try {
    state.project = await window.rennix.updateProjectSettings(settings);
    state.projectSettingsDialog = false;
    state.status = "Project settings saved.";
    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function handleProjectFileChanged(path: string): Promise<void> {
  if (!window.rennix || !state.hasProject) {
    return;
  }

  const normalizedPath = normalizeProjectPath(path);
  const tab = state.openTabs.find((openTab) => openTab.path === normalizedPath);
  if (!tab) {
    return;
  }

  if (tab.dirty) {
    state.status = `${tab.name} changed on disk. Save or reload manually.`;
    document.querySelector<HTMLElement>(".status-bar span")?.replaceChildren(state.status);
    return;
  }

  try {
    const text = await window.rennix.readFile(normalizedPath);
    tab.text = text;
    tab.dirty = false;
    if (tab.path === state.activeFilePath) {
      const previousSelectionStart = state.editorSelectionStart;
      const previousSelectionEnd = state.editorSelectionEnd;
      setActiveTab(tab);
      state.editorSelectionStart = clamp(previousSelectionStart, 0, text.length);
      state.editorSelectionEnd = clamp(previousSelectionEnd, 0, text.length);
      state.status = `Updated ${tab.name} from disk`;
      state.focusEditorAfterRender = true;
      render();
      return;
    }

    state.status = `Updated ${tab.name} from disk`;
    document.querySelector<HTMLElement>(".status-bar span")?.replaceChildren(state.status);
  } catch {
    return;
  }
}

function normalizeProjectPath(path: string): string {
  return path.replaceAll("\\", "/");
}

function getInputValue(selector: string, fallback: string): string {
  return document.querySelector<HTMLInputElement>(selector)?.value.trim() || fallback;
}

function getInputNumber(selector: string, fallback: number): number {
  const value = Number(document.querySelector<HTMLInputElement>(selector)?.value);
  return Number.isFinite(value) ? value : fallback;
}

async function handleAppCloseRequest(): Promise<void> {
  if (!(await confirmDiscardUnsavedChanges())) {
    focusEditorSoon();
    return;
  }

  await window.rennix?.forceCloseWindow();
}

async function openNewProjectDialog(): Promise<void> {
  if (!(await confirmDiscardUnsavedChanges())) {
    focusEditorSoon();
    return;
  }

  state.newProjectDialog = { projectName: "MyGame" };
  render();
}

async function createProject(projectName?: string, options: { confirmUnsaved?: boolean } = {}): Promise<void> {
  if (options.confirmUnsaved !== false && !(await confirmDiscardUnsavedChanges())) {
    focusEditorSoon();
    return;
  }

  if (!window.rennix) {
    state.status = "New Project requires the desktop app.";
    render();
    return;
  }

  const name = projectName ?? window.prompt(`Project name\nDefault location: ${state.defaultProjectRoot}`, "MyGame");
  if (!name) {
    return;
  }

  try {
    const project = await window.rennix.createProject(name);
    state.project = project;
    state.terminalCwd = project.rootPath || project.name;
    state.collapsedPaths.clear();
    state.selectedExplorerNode = null;
    state.openTabs = [];
    state.hasProject = true;
    state.showStartDialog = false;
    state.status = `Created ${project.name}`;
    const firstFile = findFirstFile(project.files);
    if (firstFile) {
      await openFile(firstFile.path, firstFile.name);
      return;
    }

    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function loadStartupSettings(): Promise<void> {
  if (!window.rennix || state.defaultProjectRootLoaded) {
    return;
  }

  state.defaultProjectRootLoaded = true;
  state.defaultProjectRoot = await window.rennix.getDefaultProjectRoot();
  if (state.showStartDialog && !state.hasProject) {
    render();
  }
}

async function openFile(path: string, name: string): Promise<void> {
  const existingTab = state.openTabs.find((tab) => tab.path === path);
  if (existingTab) {
    setActiveTab(existingTab);
    state.status = `Opened ${name}`;
    state.focusEditorAfterRender = true;
    render();
    return;
  }

  let text = "";

  if (window.rennix) {
    text = await window.rennix.readFile(path);
  }

  const tab: EditorTab = {
    path,
    name,
    text,
    dirty: false,
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0
  };
  state.openTabs.push(tab);
  setActiveTab(tab);
  refreshFindMatches();
  state.status = `Opened ${name}`;
  state.focusEditorAfterRender = true;
  render();
}

function openNewFileDialogFromShortcut(): void {
  if (!state.hasProject) {
    state.status = "Open or create a project before creating files.";
    render();
    return;
  }

  const folderPath = getPreferredNewFileFolderPath();
  state.newFileDialog = { folderPath, fileName: "new-file.rnx" };
  render();
}

function getPreferredNewFileFolderPath(): string {
  if (state.selectedExplorerNode?.kind === "directory") {
    return state.selectedExplorerNode.path;
  }

  if (state.selectedExplorerNode?.kind === "file") {
    return getParentPath(state.selectedExplorerNode.path);
  }

  if (state.activeFilePath) {
    return getParentPath(state.activeFilePath);
  }

  if (findProjectNode("game")?.kind === "directory") {
    return "game";
  }

  const firstDirectory = findFirstDirectory(state.project.files);
  return firstDirectory?.path ?? ".";
}

function openRenameDialogForSelectedNode(): void {
  const node = getKeyboardTargetNode();
  if (!node) {
    state.status = "Select a file or folder to rename.";
    render();
    return;
  }

  if (isProtectedProjectPath(node.path, node.kind)) {
    state.status = `${node.name} cannot be renamed.`;
    render();
    return;
  }

  state.renameDialog = { path: node.path, name: node.name, kind: node.kind };
  render();
}

function openDeleteDialogForSelectedNode(): void {
  const node = getKeyboardTargetNode();
  if (!node) {
    state.status = "Select a file or folder to delete.";
    render();
    return;
  }

  if (isProtectedProjectPath(node.path, node.kind)) {
    state.status = `${node.name} cannot be deleted.`;
    render();
    return;
  }

  state.deleteDialog = { path: node.path, name: node.name, kind: node.kind };
  render();
}

function getKeyboardTargetNode(): { path: string; name: string; kind: ProjectFileNode["kind"] } | null {
  if (state.selectedExplorerNode) {
    return state.selectedExplorerNode;
  }

  const activeNode = state.activeFilePath ? findProjectNode(state.activeFilePath) : null;
  if (!activeNode) {
    return null;
  }

  return { path: activeNode.path, name: activeNode.name, kind: activeNode.kind };
}

async function closeFileTab(path: string): Promise<void> {
  const tabIndex = state.openTabs.findIndex((tab) => tab.path === path);
  if (tabIndex < 0) {
    return;
  }

  const tab = state.openTabs[tabIndex];
  const previousActivePath = state.activeFilePath;
  const closedWasActive = tab.path === previousActivePath;
  if (tab.dirty) {
    setActiveTab(tab);
    if (!(await confirmDiscardUnsavedChanges())) {
      focusEditorSoon();
      return;
    }
  }

  state.openTabs.splice(tabIndex, 1);
  const nextTab = closedWasActive
    ? state.openTabs[Math.min(tabIndex, state.openTabs.length - 1)]
    : state.openTabs.find((openTab) => openTab.path === previousActivePath);
  if (nextTab) {
    setActiveTab(nextTab);
  } else {
    clearActiveFile();
  }

  state.status = `Closed ${tab.name}`;
  render();
}

async function closeOtherTabs(path: string): Promise<void> {
  const tab = state.openTabs.find((openTab) => openTab.path === path);
  if (!tab) {
    return;
  }

  setActiveTab(tab);
  for (const openTab of [...state.openTabs]) {
    if (openTab.path !== path) {
      const previousCount = state.openTabs.length;
      await closeFileTab(openTab.path);
      if (state.openTabs.length === previousCount) {
        return;
      }
    }
  }

  setActiveTab(tab);
  state.status = `Closed other tabs`;
  render();
}

async function closeAllTabs(): Promise<void> {
  for (const tab of [...state.openTabs]) {
    const previousCount = state.openTabs.length;
    await closeFileTab(tab.path);
    if (state.openTabs.length === previousCount) {
      return;
    }
  }

  clearActiveFile();
  state.status = "Closed all tabs";
  render();
}

async function createFileInFolder(folderPath: string, fileName: string): Promise<void> {
  if (!window.rennix) {
    state.status = "New File requires the desktop app.";
    render();
    return;
  }

  if (/[<>:"/\\|?*]/.test(fileName)) {
    state.status = "File name contains invalid characters.";
    render();
    return;
  }

  const relativePath = `${folderPath}/${fileName}`;
  try {
    const project = await window.rennix.createFile(relativePath, "");
    state.project = project;
    state.collapsedPaths.delete(folderPath);
    state.selectedExplorerNode = { path: relativePath, name: fileName, kind: "file" };
    state.status = `Created ${fileName}`;
    await openFile(relativePath, fileName);
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function createFolderInFolder(folderPath: string, folderName: string): Promise<void> {
  if (!window.rennix) {
    state.status = "New Folder requires the desktop app.";
    render();
    return;
  }

  if (/[<>:"/\\|?*]/.test(folderName)) {
    state.status = "Folder name contains invalid characters.";
    render();
    return;
  }

  const relativePath = `${folderPath}/${folderName}`;
  try {
    state.project = await window.rennix.createFolder(relativePath);
    state.collapsedPaths.delete(folderPath);
    state.selectedExplorerNode = { path: relativePath, name: folderName, kind: "directory" };
    state.status = `Created ${folderName}`;
    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function renameFile(path: string, newName: string, kind: ProjectFileNode["kind"]): Promise<void> {
  if (!window.rennix) {
    state.status = "Rename requires the desktop app.";
    render();
    return;
  }

  if (isProtectedProjectPath(path, kind)) {
    state.status = `${path} cannot be renamed.`;
    render();
    return;
  }

  if (/[<>:"/\\|?*]/.test(newName)) {
    state.status = "File name contains invalid characters.";
    render();
    return;
  }

  try {
    const result = await window.rennix.renameFile(path, newName);
    state.project = result.project;
    state.selectedExplorerNode = { path: result.path, name: result.name, kind };
    let nextActivePath = state.activeFilePath;
    for (const tab of state.openTabs) {
      if (tab.path === path) {
        tab.path = result.path;
        tab.name = result.name;
      } else if (kind === "directory" && tab.path.startsWith(`${path}/`)) {
        tab.path = `${result.path}/${tab.path.slice(path.length + 1)}`;
      }

      if (state.activeFilePath === path) {
        nextActivePath = result.path;
      } else if (kind === "directory" && state.activeFilePath.startsWith(`${path}/`)) {
        nextActivePath = `${result.path}/${state.activeFilePath.slice(path.length + 1)}`;
      }
    }

    const activeTab = state.openTabs.find((openTab) => openTab.path === nextActivePath);
    if (activeTab) {
      setActiveTab(activeTab);
    }

    state.status = `Renamed to ${result.name}`;
    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function deleteProjectPath(path: string, name: string, kind: ProjectFileNode["kind"]): Promise<void> {
  if (!window.rennix) {
    state.status = "Delete requires the desktop app.";
    render();
    return;
  }

  if (isProtectedProjectPath(path, kind)) {
    state.status = `${name} cannot be deleted.`;
    render();
    return;
  }

  try {
    state.project = await window.rennix.deletePath(path);
    for (const collapsedPath of Array.from(state.collapsedPaths)) {
      if (isDeletedByPath(collapsedPath, path, kind)) {
        state.collapsedPaths.delete(collapsedPath);
      }
    }

    const activeWasDeleted = state.activeFilePath ? isDeletedByPath(state.activeFilePath, path, kind) : false;
    if (state.selectedExplorerNode && isDeletedByPath(state.selectedExplorerNode.path, path, kind)) {
      state.selectedExplorerNode = null;
    }

    state.openTabs = state.openTabs.filter((tab) => !isDeletedByPath(tab.path, path, kind));
    if (activeWasDeleted) {
      const nextTab = state.openTabs[0];
      if (nextTab) {
        setActiveTab(nextTab);
      } else {
        clearActiveFile();
      }
    } else {
      const activeTab = getActiveTab();
      if (activeTab) {
        setActiveTab(activeTab);
      }
    }

    state.status = `Deleted ${name}`;
    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function openFolderInExplorer(path: string, name: string): Promise<void> {
  if (!window.rennix) {
    state.status = "Open in File Explorer requires the desktop app.";
    render();
    return;
  }

  try {
    await window.rennix.openFolderExternal(path);
    state.status = `Opened ${name} in File Explorer`;
    render();
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
  }
}

async function revealFileInExplorer(path: string, name: string): Promise<void> {
  await openFolderInExplorer(getParentPath(path), name);
}

function isDeletedByPath(targetPath: string, deletedPath: string, deletedKind: ProjectFileNode["kind"]): boolean {
  return targetPath === deletedPath || (deletedKind === "directory" && targetPath.startsWith(`${deletedPath}/`));
}

function isProtectedProjectDirectory(path: string): boolean {
  return path === "game" || path === "assets";
}

function isProtectedProjectFile(path: string): boolean {
  return path === "project.rnx.json";
}

function isProtectedProjectPath(path: string, kind: ProjectFileNode["kind"]): boolean {
  return (kind === "directory" && isProtectedProjectDirectory(path)) || (kind === "file" && isProtectedProjectFile(path));
}

function getActiveTab(): EditorTab | undefined {
  return state.openTabs.find((tab) => tab.path === state.activeFilePath);
}

function setActiveTab(tab: EditorTab): void {
  state.activeFile = tab.name;
  state.activeFilePath = tab.path;
  state.editorText = tab.text;
  state.dirty = tab.dirty;
  state.editorSelectionStart = tab.selectionStart;
  state.editorSelectionEnd = tab.selectionEnd;
  state.editorScrollTop = tab.scrollTop;
}

function clearActiveFile(): void {
  state.activeFile = "";
  state.activeFilePath = "";
  state.editorText = "";
  state.dirty = false;
  state.editorSelectionStart = 0;
  state.editorSelectionEnd = 0;
  state.editorScrollTop = 0;
}

function switchToTab(path: string): void {
  const tab = state.openTabs.find((openTab) => openTab.path === path);
  if (!tab) {
    return;
  }

  syncActiveTabFromState();
  setActiveTab(tab);
  refreshFindMatches();
  state.status = `Opened ${tab.name}`;
  state.focusEditorAfterRender = true;
  render();
}

function reorderEditorTab(path: string, dropIndex: number): void {
  const fromIndex = state.openTabs.findIndex((tab) => tab.path === path);
  if (fromIndex < 0) {
    return;
  }

  syncActiveTabFromState();
  const [tab] = state.openTabs.splice(fromIndex, 1);
  const targetIndex = clamp(dropIndex > fromIndex ? dropIndex - 1 : dropIndex, 0, state.openTabs.length);
  state.openTabs.splice(targetIndex, 0, tab);
  state.status = `Moved ${tab.name}`;
  render();
}

function getTabDropIndex(event: DragEvent): number {
  const tabs = Array.from(document.querySelectorAll<HTMLElement>(".tab"));
  for (const [index, tab] of tabs.entries()) {
    const rect = tab.getBoundingClientRect();
    if (event.clientX < rect.left + rect.width / 2) {
      return index;
    }
  }

  return tabs.length;
}

function syncActiveTabFromState(): void {
  const tab = getActiveTab();
  if (!tab) {
    return;
  }

  tab.text = state.editorText;
  tab.dirty = state.dirty;
  tab.selectionStart = state.editorSelectionStart;
  tab.selectionEnd = state.editorSelectionEnd;
  tab.scrollTop = state.editorScrollTop;
}

function setActiveTabDirty(dirty: boolean): void {
  const tab = getActiveTab();
  if (tab) {
    tab.dirty = dirty;
  }
}

async function saveActiveFile(options: { renderAfterSave?: boolean } = {}): Promise<boolean> {
  if (!state.activeFilePath) {
    state.status = "No file is open.";
    render();
    return false;
  }

  if (!state.hasProject) {
    state.status = "Open or create a project before saving.";
    render();
    return false;
  }

  if (isProtectedProjectFile(state.activeFilePath)) {
    state.status = "Use Project Settings to edit project.rnx.json.";
    render();
    return false;
  }

  if (!window.rennix) {
    state.status = "Save requires the desktop app.";
    render();
    return false;
  }

  syncEditorDomState();
  await window.rennix.writeFile(state.activeFilePath, state.editorText);
  state.dirty = false;
  setActiveTabDirty(false);
  state.status = `Saved ${state.activeFile}`;
  state.focusEditorAfterRender = true;
  if (options.renderAfterSave !== false) {
    render();
  }

  return true;
}

async function saveAllFiles(): Promise<boolean> {
  if (!state.hasProject) {
    state.status = "Open or create a project before saving.";
    render();
    return false;
  }

  if (!window.rennix) {
    state.status = "Save All requires the desktop app.";
    render();
    return false;
  }

  syncActiveTabFromState();
  const protectedDirtyTabs = state.openTabs.filter((tab) => tab.dirty && isProtectedProjectFile(tab.path));
  const dirtyTabs = state.openTabs.filter((tab) => tab.dirty && !isProtectedProjectFile(tab.path));
  if (dirtyTabs.length === 0) {
    state.status = protectedDirtyTabs.length > 0 ? "Use Project Settings to edit project.rnx.json." : "All files already saved.";
    render();
    return true;
  }

  try {
    for (const tab of dirtyTabs) {
      await window.rennix.writeFile(tab.path, tab.text);
      tab.dirty = false;
    }

    state.dirty = getActiveTab()?.dirty ?? false;
    state.status = `Saved ${dirtyTabs.length} file${dirtyTabs.length === 1 ? "" : "s"}`;
    state.focusEditorAfterRender = true;
    render();
    return true;
  } catch (error) {
    state.status = error instanceof Error ? error.message : String(error);
    render();
    return false;
  }
}

function markActiveFileDirty(): void {
  if (state.dirty) {
    return;
  }

  state.dirty = true;
  setActiveTabDirty(true);
  state.status = `Modified ${state.activeFile}`;
  document.querySelector<HTMLElement>(`.tab[data-path="${cssEscape(state.activeFilePath)}"] .tab-dirty`)?.classList.add("visible");
  document.querySelector<HTMLElement>(".status-bar span")?.replaceChildren(state.status);
}

function openFindWidget(): void {
  if (!getActiveTab()) {
    state.status = "Open a file before searching.";
    render();
    return;
  }

  state.findOpen = true;
  if (!state.findQuery) {
    const selectedText = getSelectedEditorText();
    if (selectedText && !selectedText.includes("\n")) {
      state.findQuery = selectedText;
    }
  }

  refreshFindMatches();
  render();
}

function closeFindWidget(): void {
  state.findOpen = false;
  state.findQuery = "";
  state.findMatchIndex = -1;
  state.findMatchCount = 0;
  state.focusEditorAfterRender = true;
  render();
}

function getSelectedEditorText(): string {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  if (!editor || editor.selectionStart === editor.selectionEnd) {
    return "";
  }

  return editor.value.slice(editor.selectionStart, editor.selectionEnd);
}

function refreshFindMatches(): void {
  if (!state.findOpen || !state.findQuery) {
    state.findMatchIndex = -1;
    state.findMatchCount = 0;
    return;
  }

  const matches = getFindMatches();
  state.findMatchCount = matches.length;
  if (matches.length === 0) {
    state.findMatchIndex = -1;
    return;
  }

  state.findMatchIndex = clamp(state.findMatchIndex, 0, matches.length - 1);
}

function updateFindSelection(direction: number, options: { focusEditor: boolean }): void {
  if (!state.findQuery) {
    state.findMatchIndex = -1;
    state.findMatchCount = 0;
    updateFindCount();
    return;
  }

  syncActiveTabFromState();
  const matches = getFindMatches();
  state.findMatchCount = matches.length;
  if (matches.length === 0) {
    state.findMatchIndex = -1;
    state.status = "No matches.";
    updateFindCount();
    return;
  }

  if (state.findMatchIndex < 0 || direction === 0) {
    const cursor = state.editorSelectionEnd;
    state.findMatchIndex = Math.max(0, matches.findIndex((match) => match.start >= cursor));
  } else {
    state.findMatchIndex = (state.findMatchIndex + direction + matches.length) % matches.length;
  }

  const match = matches[state.findMatchIndex];
  state.editorSelectionStart = match.start;
  state.editorSelectionEnd = match.end;
  selectEditorRange(match.start, match.end, options.focusEditor);
  state.status = `Found ${state.findMatchIndex + 1} of ${matches.length}`;
}

function getFindMatches(): Array<{ start: number; end: number }> {
  const query = state.findQuery.toLowerCase();
  const text = state.editorText.toLowerCase();
  const matches: Array<{ start: number; end: number }> = [];
  if (!query) {
    return matches;
  }

  let index = text.indexOf(query);
  while (index !== -1) {
    matches.push({ start: index, end: index + query.length });
    index = text.indexOf(query, index + Math.max(query.length, 1));
  }

  return matches;
}

function selectEditorRange(start: number, end: number, focusEditor: boolean): void {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  if (!editor) {
    return;
  }

  if (focusEditor) {
    editor.focus();
  }

  editor.setSelectionRange(start, end);
  scrollEditorRangeIntoView(editor, start);
  rememberEditorSelection(editor);
}

function scrollEditorRangeIntoView(editor: HTMLTextAreaElement, index: number): void {
  const styles = window.getComputedStyle(editor);
  const lineHeight = parseFloat(styles.lineHeight) || parseFloat(styles.fontSize) * 1.6 || 22;
  const paddingTop = parseFloat(styles.paddingTop) || 0;
  const lineIndex = editor.value.slice(0, index).split("\n").length - 1;
  const lineTop = paddingTop + lineIndex * lineHeight;
  const lineBottom = lineTop + lineHeight;
  const visibleTop = editor.scrollTop;
  const visibleBottom = editor.scrollTop + editor.clientHeight;

  if (lineTop < visibleTop) {
    editor.scrollTop = Math.max(0, lineTop - lineHeight * 2);
  } else if (lineBottom > visibleBottom) {
    editor.scrollTop = Math.max(0, lineBottom - editor.clientHeight + lineHeight * 2);
  }

  syncEditorScroll();
}

function updateFindCount(): void {
  const count = document.querySelector<HTMLElement>(".find-count");
  if (count) {
    count.textContent = state.findQuery ? `${Math.max(state.findMatchIndex + 1, 0)} / ${state.findMatchCount}` : "0 / 0";
  }

  document.querySelector<HTMLElement>(".status-bar span")?.replaceChildren(state.status);
}

function updateLineNumbers(): void {
  const lineNumbers = document.querySelector<HTMLElement>(".line-numbers");
  if (!lineNumbers) {
    return;
  }

  lineNumbers.textContent = renderLineNumbers(state.editorText);
  syncEditorScroll();
}

function syncEditorScroll(): void {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  const lineNumbers = document.querySelector<HTMLElement>(".line-numbers");
  if (!editor || !lineNumbers) {
    return;
  }

  lineNumbers.scrollTop = editor.scrollTop;
}

async function confirmDiscardUnsavedChanges(): Promise<boolean> {
  const dirtyTab = getActiveTab()?.dirty ? getActiveTab() : state.openTabs.find((tab) => tab.dirty);
  if (!dirtyTab) {
    return true;
  }

  if (dirtyTab.path !== state.activeFilePath) {
    setActiveTab(dirtyTab);
  }

  const choice = await askUnsavedDialog();
  if (choice === "cancel") {
    return false;
  }

  if (choice === "save") {
    return saveActiveFile({ renderAfterSave: false });
  }

  state.dirty = false;
  setActiveTabDirty(false);
  return true;
}

function askUnsavedDialog(): Promise<"save" | "discard" | "cancel"> {
  state.showUnsavedDialog = true;
  render();

  return new Promise((resolve) => {
    unsavedDialogResolver = resolve;
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>('[data-unsaved-choice="save"]')?.focus();
    });
  });
}

function resolveUnsavedDialog(choice: "save" | "discard" | "cancel"): void {
  const resolver = unsavedDialogResolver;
  unsavedDialogResolver = null;
  state.showUnsavedDialog = false;
  render();
  resolver?.(choice);
}

function focusEditorSoon(): void {
  state.focusEditorAfterRender = true;
  focusEditorAtStoredSelection();
  requestAnimationFrame(focusEditorAtStoredSelection);
  window.setTimeout(focusEditorAtStoredSelection, 0);
  window.setTimeout(focusEditorAtStoredSelection, 80);
}

function captureEditorStateBeforeRender(): void {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  if (!editor) {
    return;
  }

  if (editor.dataset.editorPath !== state.activeFilePath) {
    return;
  }

  const editorWasFocused = document.activeElement === editor;
  state.editorText = editor.value;
  rememberEditorSelection(editor);
  rememberEditorScroll(editor);
  syncActiveTabFromState();
  if (editorWasFocused) {
    state.focusEditorAfterRender = true;
  }
}

function restoreEditorScroll(): void {
  syncEditorLayoutSoon();
}

function invalidateEditorLayoutSync(): void {
  editorLayoutSyncToken += 1;
}

function syncEditorLayoutSoon(): void {
  const token = ++editorLayoutSyncToken;
  const sync = () => {
    if (token !== editorLayoutSyncToken) {
      return;
    }

    const editor = document.querySelector<HTMLTextAreaElement>(".editor");
    if (!editor) {
      return;
    }

    editor.scrollTop = state.editorScrollTop;
    syncEditorScroll();
  };

  requestAnimationFrame(() => {
    sync();
    requestAnimationFrame(sync);
  });
  window.setTimeout(sync, 80);
  void document.fonts?.ready.then(sync);
}

function restoreEditorFocus(): void {
  if (!state.focusEditorAfterRender) {
    return;
  }

  state.focusEditorAfterRender = false;
  requestAnimationFrame(focusEditorAtStoredSelection);
}

function rememberEditorSelection(editor: HTMLTextAreaElement): void {
  state.editorSelectionStart = editor.selectionStart;
  state.editorSelectionEnd = editor.selectionEnd;
  const tab = getActiveTab();
  if (tab) {
    tab.selectionStart = editor.selectionStart;
    tab.selectionEnd = editor.selectionEnd;
  }
}

function rememberEditorScroll(editor: HTMLTextAreaElement): void {
  state.editorScrollTop = editor.scrollTop;
  const tab = getActiveTab();
  if (tab) {
    tab.scrollTop = editor.scrollTop;
  }
}

function syncEditorDomState(): void {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  if (!editor) {
    return;
  }

  state.editorText = editor.value;
  rememberEditorSelection(editor);
  rememberEditorScroll(editor);
  syncActiveTabFromState();
}

function handleEditorBlankSpacePointerDown(event: PointerEvent): void {
  if (event.button !== 0) {
    return;
  }

  const editor = event.currentTarget as HTMLTextAreaElement;
  if (editor.disabled || !isPointerBelowLastEditorLine(editor, event)) {
    return;
  }

  event.preventDefault();
  const end = editor.value.length;
  editor.focus();
  editor.setSelectionRange(end, end);
  rememberEditorSelection(editor);

  const anchor = end;
  editor.setPointerCapture(event.pointerId);

  const selectFromBlankSpace = (moveEvent: PointerEvent) => {
    moveEvent.preventDefault();
    const focus = getEditorPointerTextIndex(editor, moveEvent);
    editor.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? "backward" : "forward");
    rememberEditorSelection(editor);
  };

  const stopBlankSpaceSelection = (upEvent: PointerEvent) => {
    editor.releasePointerCapture(upEvent.pointerId);
    editor.removeEventListener("pointermove", selectFromBlankSpace);
    editor.removeEventListener("pointerup", stopBlankSpaceSelection);
    editor.removeEventListener("pointercancel", stopBlankSpaceSelection);
    rememberEditorSelection(editor);
  };

  editor.addEventListener("pointermove", selectFromBlankSpace);
  editor.addEventListener("pointerup", stopBlankSpaceSelection);
  editor.addEventListener("pointercancel", stopBlankSpaceSelection);
}

function handleEditorKeydown(event: KeyboardEvent): void {
  const editor = event.currentTarget as HTMLTextAreaElement;

  if (event.key === "Enter") {
    prepareEnterScrollGuard(editor, event);
    return;
  }

  if (event.key !== "Tab") {
    return;
  }

  event.preventDefault();
  if (event.shiftKey) {
    outdentEditorSelection(editor);
  } else {
    indentEditorSelection(editor);
  }
}

function prepareEnterScrollGuard(editor: HTMLTextAreaElement, event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) {
    pendingEnterScrollGuard = null;
    return;
  }

  pendingEnterScrollGuard = {
    scrollTop: editor.scrollTop,
    visibleTop: editor.scrollTop,
    visibleBottom: editor.scrollTop + editor.clientHeight
  };
}

function stabilizeEnterScrollAfterInput(editor: HTMLTextAreaElement): void {
  const guard = pendingEnterScrollGuard;
  if (!guard) {
    return;
  }

  const metrics = getEditorLineMetrics(editor);
  const lineIndex = getTextLineIndex(editor.value, editor.selectionEnd);
  const lineTop = metrics.paddingTop + lineIndex * metrics.lineHeight;
  const lineBottom = lineTop + metrics.lineHeight;
  const visibleTop = guard.visibleTop + metrics.paddingTop;
  const visibleBottom = guard.visibleBottom - metrics.paddingBottom;

  if (lineTop >= visibleTop && lineBottom <= visibleBottom) {
    editor.scrollTop = guard.scrollTop;
    rememberEditorScroll(editor);
    syncEditorScroll();
  }
}

function indentEditorSelection(editor: HTMLTextAreaElement): void {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const value = editor.value;
  const lineStart = value.lastIndexOf("\n", Math.max(start - 1, 0)) + 1;

  if (start === end) {
    replaceEditorText(editor, value.slice(0, start) + editorIndent + value.slice(end), start + editorIndent.length, start + editorIndent.length);
    return;
  }

  const selectedText = value.slice(lineStart, end);
  const lineCount = selectedText.split("\n").length;
  const indented = selectedText.replace(/^/gm, editorIndent);
  replaceEditorText(editor, value.slice(0, lineStart) + indented + value.slice(end), start + editorIndent.length, end + lineCount * editorIndent.length);
}

function outdentEditorSelection(editor: HTMLTextAreaElement): void {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const value = editor.value;
  const lineStart = value.lastIndexOf("\n", Math.max(start - 1, 0)) + 1;
  const selectionEnd = start === end ? getLineEnd(value, start) : end;
  const selectedText = value.slice(lineStart, selectionEnd);
  let removedBeforeStart = 0;
  let removedTotal = 0;

  const outdented = selectedText.replace(/^( {1,4}|\t)/gm, (match, _indent, offset) => {
    const absoluteOffset = lineStart + offset;
    const removed = match.length;
    if (absoluteOffset < start) {
      removedBeforeStart += Math.min(removed, start - absoluteOffset);
    }

    removedTotal += removed;
    return "";
  });

  replaceEditorText(
    editor,
    value.slice(0, lineStart) + outdented + value.slice(selectionEnd),
    Math.max(lineStart, start - removedBeforeStart),
    Math.max(lineStart, end - removedTotal)
  );
}

function replaceEditorText(editor: HTMLTextAreaElement, text: string, selectionStart: number, selectionEnd: number): void {
  editor.value = text;
  state.editorText = text;
  editor.setSelectionRange(selectionStart, selectionEnd);
  rememberEditorSelection(editor);
  syncActiveTabFromState();
  markActiveFileDirty();
  refreshFindMatches();
  updateLineNumbers();
}

function getLineEnd(value: string, index: number): number {
  const lineEnd = value.indexOf("\n", index);
  return lineEnd === -1 ? value.length : lineEnd;
}

function getTextLineIndex(value: string, index: number): number {
  return value.slice(0, clamp(index, 0, value.length)).split("\n").length - 1;
}

function getEditorLineMetrics(editor: HTMLTextAreaElement): { paddingTop: number; paddingBottom: number; lineHeight: number } {
  const styles = window.getComputedStyle(editor);
  const fontSize = parseFloat(styles.fontSize) || 14;
  return {
    paddingTop: parseFloat(styles.paddingTop) || 0,
    paddingBottom: parseFloat(styles.paddingBottom) || 0,
    lineHeight: parseFloat(styles.lineHeight) || fontSize * 1.6 || 22
  };
}

function isPointerBelowLastEditorLine(editor: HTMLTextAreaElement, event: PointerEvent): boolean {
  const { paddingTop, paddingBottom, lineHeight } = getEditorLineMetrics(editor);
  const lineCount = Math.max(1, editor.value.split("\n").length);
  const rect = editor.getBoundingClientRect();
  const maxScrollTop = Math.max(0, editor.scrollHeight - editor.clientHeight);
  const scrollTop = Math.min(editor.scrollTop, maxScrollTop);
  const contentHeight = paddingTop + lineCount * lineHeight + paddingBottom;
  const clickY = event.clientY - rect.top;
  const lastLineBottom = paddingTop + lineCount * lineHeight - scrollTop;

  if (contentHeight >= editor.clientHeight - 1) {
    return false;
  }

  return clickY > lastLineBottom && clickY < editor.clientHeight - paddingBottom;
}

function getEditorPointerTextIndex(editor: HTMLTextAreaElement, event: PointerEvent): number {
  const styles = window.getComputedStyle(editor);
  const paddingLeft = parseFloat(styles.paddingLeft) || 0;
  const { paddingTop, lineHeight } = getEditorLineMetrics(editor);
  const characterWidth = getEditorCharacterWidth(styles);
  const rect = editor.getBoundingClientRect();
  const lines = editor.value.split("\n");
  const maxScrollTop = Math.max(0, editor.scrollHeight - editor.clientHeight);
  const scrollTop = Math.min(editor.scrollTop, maxScrollTop);
  const y = event.clientY - rect.top + scrollTop - paddingTop;
  const x = event.clientX - rect.left + editor.scrollLeft - paddingLeft;
  const lineIndex = clamp(Math.floor(y / lineHeight), 0, lines.length - 1);
  const column = clamp(Math.round(x / characterWidth), 0, lines[lineIndex].length);
  let index = column;

  for (let i = 0; i < lineIndex; i += 1) {
    index += lines[i].length + 1;
  }

  return clamp(index, 0, editor.value.length);
}

function getEditorCharacterWidth(styles: CSSStyleDeclaration): number {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    return parseFloat(styles.fontSize) * 0.6 || 8;
  }

  context.font = `${styles.fontSize} ${styles.fontFamily}`;
  return context.measureText("M").width || parseFloat(styles.fontSize) * 0.6 || 8;
}

function focusEditorAtStoredSelection(): void {
  const editor = document.querySelector<HTMLTextAreaElement>(".editor");
  if (!editor) {
    return;
  }

  editor.focus();
  const start = clamp(state.editorSelectionStart, 0, editor.value.length);
  const end = clamp(state.editorSelectionEnd, 0, editor.value.length);
  editor.setSelectionRange(start, end);
  editor.scrollTop = state.editorScrollTop;
  syncEditorScroll();
}

async function runTerminalCommand(command: string, doneStatus: string): Promise<void> {
  if (isClearCommand(command)) {
    state.activePanel = "terminal";
    state.terminalOutput = `PowerShell\nPS ${state.terminalCwd}>`;
    state.outputText = "";
    state.status = "Terminal cleared.";
    render();
    return;
  }

  if (await handleChangeDirectory(command)) {
    return;
  }

  state.activePanel = "terminal";
  state.status = `Running ${command}`;
  state.terminalOutput += `\nPS ${state.terminalCwd}> ${command}\n`;
  render();

  if (!window.rennix) {
    state.terminalOutput += "Terminal requires the desktop app.\n";
    state.status = "Terminal unavailable in browser mode.";
    render();
    return;
  }

  const result: TerminalResult = await window.rennix.runTerminal(command);
  state.terminalOutput += result.output;
  if (result.code !== 0) {
    state.terminalOutput += `\n[exit ${result.code}]`;
  }
  state.terminalOutput += "\n";
  state.outputText = state.terminalOutput;
  state.status = doneStatus;
  render();
}

async function handleChangeDirectory(command: string): Promise<boolean> {
  const targetPath = parseChangeDirectoryCommand(command);
  if (targetPath === null) {
    return false;
  }

  state.activePanel = "terminal";
  state.terminalOutput += `\nPS ${state.terminalCwd}> ${command}\n`;

  if (!window.rennix) {
    state.terminalOutput += "cd requires the desktop app.\n";
    state.status = "Terminal unavailable in browser mode.";
    render();
    return true;
  }

  try {
    state.terminalCwd = await window.rennix.setTerminalCwd(targetPath);
    state.status = `Changed directory to ${state.terminalCwd}`;
  } catch (error) {
    state.terminalOutput += `${error instanceof Error ? error.message : String(error)}\n`;
    state.status = "cd failed.";
  }

  render();
  return true;
}

function parseChangeDirectoryCommand(command: string): string | null {
  const trimmed = command.trim();
  const match = /^(?:cd|chdir|set-location|sl)(?:\s+(.+))?$/i.exec(trimmed);
  if (!match) {
    return null;
  }

  return stripQuotes(match[1]?.trim() || ".");
}

function stripQuotes(value: string): string {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }

  return value;
}

async function refreshTerminalCwd(): Promise<void> {
  if (!window.rennix) {
    return;
  }

  const cwd = await window.rennix.getTerminalCwd();
  if (cwd === state.terminalCwd) {
    return;
  }

  const wasInitialPrompt = state.terminalOutput === `PowerShell\nPS ${state.terminalCwd}>`;
  state.terminalCwd = cwd;
  if (wasInitialPrompt) {
    state.terminalOutput = `PowerShell\nPS ${state.terminalCwd}>`;
    render();
  }
}

function isClearCommand(command: string): boolean {
  const normalized = command.trim().toLowerCase();
  return normalized === "cls" || normalized === "clear";
}

function findFirstFile(nodes: ProjectFileNode[]): ProjectFileNode | null {
  for (const node of nodes) {
    if (node.kind === "file") {
      return node;
    }

    const child = findFirstFile(node.children ?? []);
    if (child) {
      return child;
    }
  }

  return null;
}

function findFirstDirectory(nodes: ProjectFileNode[]): ProjectFileNode | null {
  for (const node of nodes) {
    if (node.kind === "directory") {
      return node;
    }

    const child = findFirstDirectory(node.children ?? []);
    if (child) {
      return child;
    }
  }

  return null;
}

function findProjectNode(path: string): ProjectFileNode | null {
  return findNodeInTree(state.project.files, path);
}

function findNodeInTree(nodes: ProjectFileNode[], path: string): ProjectFileNode | null {
  for (const node of nodes) {
    if (node.path === path) {
      return node;
    }

    const child = findNodeInTree(node.children ?? [], path);
    if (child) {
      return child;
    }
  }

  return null;
}

function getParentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : ".";
}

function toggleDirectory(path: string): void {
  if (state.collapsedPaths.has(path)) {
    state.collapsedPaths.delete(path);
  } else {
    state.collapsedPaths.add(path);
  }

  render();
}

function bindSplitters(): void {
  document.querySelector<HTMLElement>('[data-resize="explorer"]')?.addEventListener("pointerdown", (event) => {
    const startX = event.clientX;
    const startWidth = state.explorerWidth;
    startResize(event, (moveEvent) => {
      state.explorerWidth = clamp(startWidth + moveEvent.clientX - startX, 180, 480);
      applyLayoutSizes();
    });
  });

  document.querySelector<HTMLElement>('[data-resize="panel"]')?.addEventListener("pointerdown", (event) => {
    const startY = event.clientY;
    const startHeight = state.panelHeight;
    startResize(event, (moveEvent) => {
      state.panelHeight = clamp(startHeight - (moveEvent.clientY - startY), 90, 420);
      applyLayoutSizes();
    });
  });
}

function startResize(event: PointerEvent, onMove: (event: PointerEvent) => void): void {
  event.preventDefault();
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);
  document.body.classList.add("is-resizing");

  const stop = (upEvent: PointerEvent) => {
    target.releasePointerCapture(upEvent.pointerId);
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", stop);
    target.removeEventListener("pointercancel", stop);
    document.body.classList.remove("is-resizing");
  };

  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", stop);
  target.addEventListener("pointercancel", stop);
}

function applyLayoutSizes(): void {
  document.querySelector<HTMLElement>(".workbench")?.style.setProperty("--explorer-width", `${state.explorerWidth}px`);
  document.querySelector<HTMLElement>(".main-column")?.style.setProperty("--panel-height", `${state.panelHeight}px`);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function handleZoomKeyboardEvent(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) {
    return false;
  }

  if (event.key === "-" || event.key === "_") {
    event.preventDefault();
    applyZoomShortcut("out");
    return true;
  }

  if (event.key === "+" || event.key === "=") {
    event.preventDefault();
    applyZoomShortcut("in");
    return true;
  }

  if (event.key === "0") {
    event.preventDefault();
    applyZoomShortcut("reset");
    return true;
  }

  return false;
}

function applyZoomShortcut(direction: ZoomDirection): void {
  if (direction === "in") {
    setUiScale(state.uiScale + uiScaleStep);
    return;
  }

  if (direction === "out") {
    setUiScale(state.uiScale - uiScaleStep);
    return;
  }

  setUiScale(defaultUiScale);
}

function setUiScale(value: number): void {
  state.uiScale = Math.round(clamp(value, 0.75, 1.75) * 100) / 100;
  state.status = `Zoom ${Math.round((state.uiScale / defaultUiScale) * 100)}%`;
  applyUiScale();
  document.querySelector<HTMLElement>(".status-bar span")?.replaceChildren(state.status);
}

function applyUiScale(): void {
  document.documentElement.style.setProperty("--ui-scale", "1");
  void window.rennix?.setAppZoom(state.uiScale);
  syncEditorLayoutSoon();
}

function cssEscape(value: string): string {
  return window.CSS?.escape ? window.CSS.escape(value) : value.replaceAll('"', '\\"');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value: string): string {
  return escapeHtml(value);
}

render();
