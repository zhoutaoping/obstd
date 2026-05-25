import {
	App,
	ItemView,
	Plugin,
	TFile,
	WorkspaceLeaf,
	MarkdownView,
} from "obsidian";

// ============================================================
// Constants
// ============================================================

const VIEW_TYPE_OBSTD = "obstd-view";

type FilterMode = "all" | "pending" | "completed";

// ============================================================
// TodoItem interface
// ============================================================

interface TodoItem {
	text: string;        // The display text of the todo
	completed: boolean;  // Whether the todo is completed
	file: TFile;         // The source file
	line: number;        // Line number in the file (0-indexed)
}

// ============================================================
// ObstdView - Sidebar panel view
// ============================================================

class ObstdView extends ItemView {
	private filterMode: FilterMode = "all";
	private todos: TodoItem[] = [];
	private containerEl_content: HTMLElement | null = null;

	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_OBSTD;
	}

	getDisplayText(): string {
		return "Obstd - Todos";
	}

	getIcon(): string {
		return "check-square";
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1];
		container.empty();
		container.addClass("obstd-container");

		// Build filter bar
		const filterBar = container.createDiv({ cls: "obstd-filter-bar" });

		const filters: { mode: FilterMode; label: string }[] = [
			{ mode: "all", label: "所有" },
			{ mode: "pending", label: "未完成" },
			{ mode: "completed", label: "已完成" },
		];

		for (const f of filters) {
			const btn = filterBar.createEl("button", {
				text: f.label,
				cls: "obstd-filter-btn",
			});
			if (f.mode === this.filterMode) {
				btn.addClass("is-active");
			}
			btn.addEventListener("click", () => {
				this.filterMode = f.mode;
				this.renderTodos();
			});
		}

		// Build todo list container
		this.containerEl_content = container.createDiv({ cls: "obstd-list" });

		// Initial load
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.containerEl_content = null;
	}

	/**
	 * Scan all markdown files and collect todos
	 */
	async refresh(): Promise<void> {
		this.todos = [];
		const files = this.app.vault.getMarkdownFiles();

		for (const file of files) {
			const cache = this.app.metadataCache.getFileCache(file);
			if (!cache || !cache.listItems) continue;

			// Filter items that are tasks (task field is defined)
			const taskItems = cache.listItems.filter(
				(item) => item.task !== undefined
			);

			if (taskItems.length === 0) continue;

			// Read file content to extract task text
			const content = await this.app.vault.cachedRead(file);
			const lines = content.split("\n");

			for (const item of taskItems) {
				const lineNum = item.position.start.line;
				const lineText = lines[lineNum] || "";

				// Extract the text after the checkbox pattern `- [ ] ` or `- [x] `
				const match = lineText.match(
					/^[\s]*[-*+]\s*\[.\]\s*(.*)/
				);
				const text = match ? match[1] : lineText.trim();

				this.todos.push({
					text: text,
					completed: item.task !== " ",
					file: file,
					line: lineNum,
				});
			}
		}

		this.renderTodos();
	}

	/**
	 * Render the todo list based on current filter
	 */
	private renderTodos(): void {
		if (!this.containerEl_content) return;

		const container = this.containerEl;
		const filterBar = container.querySelector(".obstd-filter-bar");

		// Update filter button active states
		if (filterBar) {
			const buttons = filterBar.querySelectorAll(".obstd-filter-btn");
			const modes: FilterMode[] = ["all", "pending", "completed"];
			buttons.forEach((btn, i) => {
				if (modes[i] === this.filterMode) {
					btn.addClass("is-active");
				} else {
					btn.removeClass("is-active");
				}
			});
		}

		// Filter todos
		let filtered: TodoItem[];
		switch (this.filterMode) {
			case "pending":
				filtered = this.todos.filter((t) => !t.completed);
				break;
			case "completed":
				filtered = this.todos.filter((t) => t.completed);
				break;
			default:
				filtered = this.todos;
		}

		// Render
		this.containerEl_content.empty();

		if (filtered.length === 0) {
			this.containerEl_content.createDiv({
				cls: "obstd-empty",
				text: this.filterMode === "pending"
					? "没有未完成的待办事项 🎉"
					: this.filterMode === "completed"
					? "没有已完成的待办事项"
					: "没有待办事项",
			});
			return;
		}

		// Stats bar
		const statsBar = this.containerEl_content.createDiv({ cls: "obstd-stats" });
		const totalCount = this.todos.length;
		const pendingCount = this.todos.filter((t) => !t.completed).length;
		const completedCount = this.todos.filter((t) => t.completed).length;
		statsBar.setText(
			`共 ${totalCount} 项 | 未完成 ${pendingCount} | 已完成 ${completedCount}`
		);

		// Todo items
		for (const todo of filtered) {
			const itemEl = this.containerEl_content.createDiv({
				cls: `obstd-item ${todo.completed ? "is-completed" : ""}`,
			});

			// Checkbox
			const checkbox = itemEl.createEl("input", {
				type: "checkbox",
				cls: "obstd-checkbox",
			});
			checkbox.checked = todo.completed;
			checkbox.addEventListener("click", async (e) => {
				e.stopPropagation();
				await this.toggleTodo(todo);
			});

			// Text
			const textEl = itemEl.createSpan({
				cls: "obstd-item-text",
				text: todo.text,
			});

			// File source link
			const sourceEl = itemEl.createSpan({
				cls: "obstd-item-source",
				text: todo.file.basename,
			});
			sourceEl.addEventListener("click", async (e) => {
				e.stopPropagation();
				await this.navigateToTodo(todo);
			});
		}
	}

	/**
	 * Toggle a todo's completion status in the source file
	 */
	private async toggleTodo(todo: TodoItem): Promise<void> {
		const content = await this.app.vault.read(todo.file);
		const lines = content.split("\n");
		const line = lines[todo.line];

		if (!line) return;

		let newLine: string;
		if (todo.completed) {
			// Mark as incomplete: [x] -> [ ]
			newLine = line.replace(/\[.\]/, "[ ]");
		} else {
			// Mark as complete: [ ] -> [x]
			newLine = line.replace(/\[ \]/, "[x]");
		}

		lines[todo.line] = newLine;
		await this.app.vault.modify(todo.file, lines.join("\n"));

		// The metadataCache 'changed' event will trigger a refresh
	}

	/**
	 * Navigate to the todo's source file and line
	 */
	private async navigateToTodo(todo: TodoItem): Promise<void> {
		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(todo.file);

		// Scroll to line
		const view = leaf.view;
		if (view instanceof MarkdownView) {
			const editor = view.editor;
			editor.setCursor({ line: todo.line, ch: 0 });
			editor.scrollIntoView(
				{
					from: { line: todo.line, ch: 0 },
					to: { line: todo.line, ch: 0 },
				},
				true
			);
		}
	}
}

// ============================================================
// ObstdPlugin - Main plugin class
// ============================================================

export default class ObstdPlugin extends Plugin {
	async onload(): Promise<void> {
		// Register the custom view
		this.registerView(VIEW_TYPE_OBSTD, (leaf) => new ObstdView(leaf));

		// Add ribbon icon to open the view
		this.addRibbonIcon("check-square", "Obstd: 打开待办面板", () => {
			this.activateView();
		});

		// Register command
		this.addCommand({
			id: "open-obstd-panel",
			name: "打开待办面板",
			callback: () => {
				this.activateView();
			},
		});

		// Listen for metadata cache changes to refresh the view
		this.registerEvent(
			this.app.metadataCache.on("changed", () => {
				this.refreshView();
			})
		);

		// Listen for file deletions
		this.registerEvent(
			this.app.vault.on("delete", () => {
				this.refreshView();
			})
		);

		// Listen for file renames
		this.registerEvent(
			this.app.vault.on("rename", () => {
				this.refreshView();
			})
		);
	}

	onunload(): void {
		// Detach all leaves of our view type
		this.app.workspace.detachLeavesOfType(VIEW_TYPE_OBSTD);
	}

	/**
	 * Activate the Obstd sidebar view
	 */
	async activateView(): Promise<void> {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_OBSTD);

		if (leaves.length > 0) {
			// View already exists, reveal it
			leaf = leaves[0];
		} else {
			// Create a new leaf in the right sidebar
			leaf = workspace.getRightLeaf(false);
			if (leaf) {
				await leaf.setViewState({
					type: VIEW_TYPE_OBSTD,
					active: true,
				});
			}
		}

		if (leaf) {
			workspace.revealLeaf(leaf);
		}
	}

	/**
	 * Refresh the view if it's open
	 */
	private refreshView(): void {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_OBSTD);
		for (const leaf of leaves) {
			const view = leaf.view;
			if (view instanceof ObstdView) {
				view.refresh();
			}
		}
	}
}
