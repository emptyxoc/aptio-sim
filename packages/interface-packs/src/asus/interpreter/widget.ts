import type { LayoutNode, LayoutPage, Origin, Rect, SceneRegion } from '@aptio/contracts';
import type { Painter, RegionHandlers } from '@aptio/renderer';
import { EMPTY_STYLE, Style } from './style.ts';
import type { Numbering, WidgetState } from './style.ts';

/**
 * What a widget does. The class numbers stored in the image are mapped to these by the vendor
 * profile. 'panel' places children at their own x/y, 'row' side by side, 'column' below each
 * other, 'flow' side by side with line breaks.
 */
export type WidgetKind =
  | 'panel' | 'row' | 'column' | 'flow'
  | 'label' | 'picture' | 'button' | 'control' | 'unknown';

/** A node to draw: read from the image, or made at run time from one of its styles. */
export interface Widget {
  kind: WidgetKind;
  style: Style;
  children: Widget[];
  /** Stored ids, 0 for widgets made at run time. */
  widgetId: number;
  widgetClass: number;
  text?: string;
  state?: WidgetState;
  /** Values that replace the stored ones. Each use needs a reason, because the image wins otherwise. */
  set?: { x?: number; y?: number; width?: number; height?: number; colour?: number };
  region?: Omit<SceneRegion, 'rect'>;
  handlers?: RegionHandlers;
  /** Draws a control the interpreter has no drawing for, or something on top. */
  paint?: (p: Painter, rect: Rect) => void;
  /** Content is cut at the widget's edges and moved up by this many pixels. */
  scroll?: number;
  origin?: Origin;
}

const MAX_NODES = 4096;
const MAX_DEPTH = 24;

export interface TreeOptions {
  numbering: Numbering;
  kindOf(widgetClass: number | string): WidgetKind;
  text(node: LayoutNode): string | null;
}

/** Builds the tree of one stored page. Nodes with an impossible parent become roots. */
export function buildTree(page: LayoutPage, options: TreeOptions): Widget[] {
  const roots: Widget[] = [];
  const made: Widget[] = [];
  const depth: number[] = [];
  for (const node of page.nodes.slice(0, MAX_NODES)) {
    const at = made.length;
    const text = options.text(node);
    const widget: Widget = {
      kind: options.kindOf(node.widgetClass),
      style: node.styles.length > 0 ? new Style(node.styles, node.styleId, options.numbering) : EMPTY_STYLE,
      children: [],
      widgetId: node.widgetId,
      widgetClass: typeof node.widgetClass === 'number' ? node.widgetClass : 0,
      origin: node.origin,
      ...(text === null ? {} : { text }),
    };
    made.push(widget);
    const p = node.parentIndex;
    if (p !== null && p >= 0 && p < at && depth[p]! < MAX_DEPTH) {
      depth.push(depth[p]! + 1);
      made[p]!.children.push(widget);
    } else {
      depth.push(0);
      roots.push(widget);
    }
  }
  return roots;
}

export function* walk(widgets: readonly Widget[]): Generator<Widget> {
  for (const w of widgets) {
    yield w;
    yield* walk(w.children);
  }
}

export function make(kind: WidgetKind, style: Style, more: Partial<Widget> = {}): Widget {
  return { kind, style, children: [], widgetId: 0, widgetClass: 0, ...more };
}

/** Styles by number, from one page or template list. */
export class StyleSheet {
  readonly id: string;
  readonly #styles = new Map<number, Style>();

  constructor(page: LayoutPage, numbering: Numbering) {
    this.id = page.id;
    for (const n of page.nodes.slice(0, MAX_NODES)) {
      const id = n.styleId ?? n.widgetId;
      if (n.styles.length > 0 && !this.#styles.has(id)) this.#styles.set(id, new Style(n.styles, id, numbering));
    }
  }

  get size(): number { return this.#styles.size; }
  get(id: number): Style | null { return this.#styles.get(id) ?? null; }
  /** In ascending order of the style numbers. */
  all(): Style[] { return [...this.#styles.values()].sort((a, b) => a.id - b.id); }
}
