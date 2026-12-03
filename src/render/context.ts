import {
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getDefaultTheme, type ResolvedTheme } from '../theme';
import type { Components } from './elements';
import type { FootnoteFocusConfig } from './footnoteFocus';
import type { ImagesPolicy } from './imagePolicy';
import type { ImageSize } from './imageSize';
import { createTaskStore, type TaskStore } from './taskStore';

/** How soft line breaks render (P1-2). */
export type SoftBreak = 'space' | 'newline';

/**
 * Superscript/subscript content with no Unicode form (P1-17): `'smaller'`
 * renders smaller text on the baseline; `'raised'` an inline view raised or
 * lowered from the baseline (accessibility, copy and style inheritance
 * costs, see P1-17).
 */
export type ScriptFallback = 'smaller' | 'raised';

export interface LinkPressInfo {
  readonly title: string | null;
}
/** What `onMentionPress` receives: a mention link `[label](scheme://id)`. */
export interface MentionPressInfo {
  readonly scheme: string;
  readonly id: string;
  /** The raw link destination. */
  readonly url: string;
  readonly label: string;
}
export interface ImagePressInfo {
  readonly alt: string;
  readonly title: string | null;
}
/** What `onImageError` receives (P3-36). */
export interface ImageErrorInfo {
  readonly src: string;
  readonly alt: string;
  readonly title: string | null;
}
/** What `onTaskToggle` receives (P3-16). */
export interface TaskToggleInfo {
  /** Global, 0-based position of the task item in the document (P3-17). */
  readonly index: number;
  /** The new state of the box. */
  readonly checked: boolean;
  /** The item's own text, formatting flattened, nested lists excluded. */
  readonly text: string;
}
/** What `onCopyPress` receives: the code block's Copy button (P3-35). */
export interface CodeCopyInfo {
  /** The block's code, as rendered. */
  readonly code: string;
  /** The fence's language, or `null`. */
  readonly language: string | null;
  /** The rest of the fence info after the language, or `null`. */
  readonly meta: string | null;
}

/** The `codeBlock` prop: parts of the code block (P3-35). All default `false`. */
export interface CodeBlockOptions {
  /** A bar above the code: the fence tag, a Wrap toggle and Copy (with `onCopyPress`). */
  readonly header?: boolean;
  /** A line number gutter. */
  readonly lineNumbers?: boolean;
  /** Wrap long lines instead of scrolling horizontally. */
  readonly wrap?: boolean;
  /** Accessibility label of the Copy button, e.g. to translate it. Default `'Copy code'`. */
  readonly copyLabel?: string;
  /** Accessibility label of the Wrap button. Default `'Wrap lines'`. */
  readonly wrapLabel?: string;
  /**
   * Accessibility label prefix of a block with a fence language; `{language}`
   * is replaced by it. The block reads `<prefix>: <code>`. Default
   * `'{language} code'`. A block without a language reads just the code, as
   * does every block with `header` on.
   */
  readonly languageLabel?: string;
}

/**
 * Where a footnote press should go (P1-15). The app scrolls; the renderer
 * doesn't own the scroll view.
 */
export interface FootnotePressInfo {
  /** The footnote's number (as shown). */
  readonly index: number;
  /**
   * `'definition'`: a reference was pressed, go to the definition.
   * `'reference'`: a back-link was pressed, go back to a reference.
   */
  readonly direction: 'reference' | 'definition';
  /** Which reference to the footnote, 1-based (matches the back-link marks). */
  readonly reference: number;
}

/**
 * Accessibility labels of footnote references and back-links (P3-11).
 * Keep the functions stable (module level): they are part of `ctx` identity.
 */
export interface FootnoteA11yLabels {
  /** A reference `[n]`; `index` is the footnote's number. */
  readonly reference: (index: number) => string;
  /**
   * A back-link; `reference` is which reference it returns to, 1-based
   * (the marks `↩`, `↩²`, ...).
   */
  readonly backLink: (index: number, reference: number) => string;
  /** The footnote section. Default `'Footnotes'`. */
  readonly section?: string;
}

/** English labels, used unless `footnoteLabels` is set. */
export const DEFAULT_FOOTNOTE_LABELS: FootnoteA11yLabels = Object.freeze({
  reference: (index: number) => `Footnote ${index}`,
  section: 'Footnotes',
  backLink: (index: number, reference: number) =>
    reference > 1
      ? `Back to reference ${index} (${reference})`
      : `Back to reference ${index}`,
});

/**
 * The visible text of a footnote back-link (P3-13): `reference` is which
 * reference it returns to (1-based), `total` how many the footnote has.
 * Keep the function stable (module level): it is part of `ctx` identity.
 */
export type FootnoteBackLinkMark = (reference: number, total: number) => string;

const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/**
 * The default text, GitHub's: "↩", then "↩²", "↩³"... for the next
 * references. U+FE0E asks for text presentation: iOS draws an emoji button
 * without it.
 */
export const DEFAULT_FOOTNOTE_BACK_LINK_MARK: FootnoteBackLinkMark = (
  reference
) =>
  reference > 1
    ? `↩\uFE0E${String(reference)
        .split('')
        .map((d) => SUPERSCRIPT_DIGITS[Number(d)])
        .join('')}`
    : '↩\uFE0E';

/** Event handlers. */
export interface RenderHandlers {
  /** Return `false` to cancel the default handling. */
  readonly onLinkPress?: (href: string, info: LinkPressInfo) => boolean | void;
  readonly onImagePress?: (src: string, info: ImagePressInfo) => void;
  /** An image failed to load (P3-36). */
  readonly onImageError?: (info: ImageErrorInfo) => void;
  /**
   * A press on a mention. When set it handles the press alone; when absent
   * the press goes through `onLinkPress` with the raw url.
   */
  readonly onMentionPress?: (info: MentionPressInfo) => void;
  /** Called after a task checkbox is toggled by a tap (P3-16). */
  readonly onTaskToggle?: (info: TaskToggleInfo) => void;
  /** A press on a code block's Copy button; the button shows only when set (P3-35). */
  readonly onCopyPress?: (info: CodeCopyInfo) => void;
  /**
   * Makes footnote references and back-links pressable. Return `false` to
   * skip the built-in jump of an owned container (P3-9).
   */
  readonly onFootnotePress?: (
    label: string,
    info: FootnotePressInfo
  ) => void | false;
}

/** Options that change what blocks render. Part of `ctx` identity. */
export interface RenderOptions {
  readonly softBreak: SoftBreak;
  readonly selectable: boolean;
  readonly maxFontSizeMultiplier: number | null;
  /**
   * Task checkboxes are pressable: `enableTaskListItemToggle` and no stream
   * running (P3-18). Independent of `onTaskToggle`.
   */
  readonly interactiveTasks: boolean;
  /** True when `onImagePress` is set: block images are pressable. */
  readonly interactiveImages: boolean;
  /**
   * True when `onFootnotePress` is set (or an owned container jumps) and no
   * stream is running (P3-12): references and back-links are pressable.
   */
  readonly interactiveFootnotes: boolean;
  readonly footnoteLabels: FootnoteA11yLabels;
  readonly footnoteBackLinkMark: FootnoteBackLinkMark;
  /** P3-15; `null` unless `footnotes.target` or `highlight` is set. */
  readonly footnoteFocus: FootnoteFocusConfig | null;
  readonly scriptFallback: ScriptFallback;
  /** Which images load; the rest render as their alt text. */
  readonly images: ImagesPolicy;
  /** Known image sizes by src, read before the cache (P3-36). */
  readonly imageSizes: Readonly<Record<string, ImageSize>> | undefined;
  /** The `codeBlock` prop resolved; `copyable` is true when `onCopyPress` is set (P3-35). */
  readonly codeBlock: {
    readonly header: boolean;
    readonly lineNumbers: boolean;
    readonly wrap: boolean;
    readonly copyable: boolean;
    readonly copyLabel: string;
    readonly wrapLabel: string;
    readonly languageLabel: string;
  };
}

const NO_HANDLERS: RenderHandlers = Object.freeze({});

const DEFAULT_RENDER_OPTIONS: RenderOptions = Object.freeze({
  softBreak: 'space',
  selectable: false,
  maxFontSizeMultiplier: null,
  interactiveTasks: true,
  interactiveImages: false,
  interactiveFootnotes: false,
  footnoteLabels: DEFAULT_FOOTNOTE_LABELS,
  footnoteBackLinkMark: DEFAULT_FOOTNOTE_BACK_LINK_MARK,
  footnoteFocus: null,
  scriptFallback: 'smaller',
  images: 'allow',
  imageSizes: undefined,
  codeBlock: Object.freeze({
    header: false,
    lineNumbers: false,
    wrap: false,
    copyable: false,
    copyLabel: 'Copy code',
    wrapLabel: 'Wrap lines',
    languageLabel: '{language} code',
  }),
});

/**
 * Handlers behind a stable reference. Elements call through `current`, so
 * passing a new inline handler on every render doesn't change `ctx` and
 * doesn't re-render any block.
 */
export interface HandlersRef {
  readonly current: RenderHandlers;
}

/**
 * Everything a block needs besides its own node table rows.
 * Spec: docs/rewrite/03-architecture.md#block-memoized
 *
 * `Block`'s memo comparator checks `ctx` by identity, so a new `ctx` means
 * every block re-renders: it must only change when the theme, the component
 * map or a render option changes.
 */
export interface RenderCtx {
  readonly theme: ResolvedTheme;
  readonly components: Components;
  readonly handlers: HandlersRef;
  readonly options: RenderOptions;
  /**
   * Task toggle overrides (P3-19). A stable object that is never part of
   * `ctx` identity: a tap changes the store, not `ctx`.
   */
  readonly tasks: TaskStore;
}

export interface RenderCtxInput {
  /** Default: the built-in light theme. */
  readonly theme?: ResolvedTheme;
  /** Already merged (defaults → plugins → `components` prop, M5). */
  readonly components: Components;
  readonly handlers?: RenderHandlers;
  readonly softBreak?: SoftBreak;
  readonly selectable?: boolean;
  readonly maxFontSizeMultiplier?: number | null;
  readonly scriptFallback?: ScriptFallback;
  /** Default `'allow'`. Keep the reference stable: it is part of `ctx` identity. */
  readonly images?: ImagesPolicy;
  /** P3-36. Keep the reference stable: it is part of `ctx` identity. */
  readonly imageSizes?: Readonly<Record<string, ImageSize>>;
  /** Default English. Keep the reference stable: it is part of `ctx` identity. */
  readonly footnoteLabels?: FootnoteA11yLabels;
  /** Default `↩`, `↩²`... Keep the reference stable: it is part of `ctx` identity. */
  readonly footnoteBackLinkMark?: FootnoteBackLinkMark;
  /** P3-15. Keep the reference stable: it is part of `ctx` identity. */
  readonly footnoteFocus?: FootnoteFocusConfig | null;
  /** P3-35. Compared by its values: an inline object keeps `ctx`. */
  readonly codeBlock?: CodeBlockOptions;
  /** A stream is running: footnote links are inert (P3-12). Default `false`. */
  readonly footnotesInert?: boolean;
  /**
   * Task checkboxes are pressable (P3-18): `enableTaskListItemToggle` and no
   * stream running. Default `true`.
   */
  readonly interactiveTasks?: boolean;
  /**
   * `useRenderCtx` only. The task overrides are dropped when this changes
   * (P3-19): the source string, or a stream's `prefixId`. `ctx` identity
   * does not change with it.
   */
  readonly taskResetKey?: unknown;
}

function optionsOf(input: RenderCtxInput): RenderOptions {
  return Object.freeze({
    softBreak: input.softBreak ?? DEFAULT_RENDER_OPTIONS.softBreak,
    selectable: input.selectable ?? DEFAULT_RENDER_OPTIONS.selectable,
    maxFontSizeMultiplier:
      input.maxFontSizeMultiplier ??
      DEFAULT_RENDER_OPTIONS.maxFontSizeMultiplier,
    interactiveTasks:
      input.interactiveTasks ?? DEFAULT_RENDER_OPTIONS.interactiveTasks,
    interactiveImages: input.handlers?.onImagePress !== undefined,
    interactiveFootnotes:
      input.handlers?.onFootnotePress !== undefined &&
      input.footnotesInert !== true,
    footnoteLabels:
      input.footnoteLabels ?? DEFAULT_RENDER_OPTIONS.footnoteLabels,
    footnoteBackLinkMark:
      input.footnoteBackLinkMark ?? DEFAULT_RENDER_OPTIONS.footnoteBackLinkMark,
    footnoteFocus: input.footnoteFocus ?? null,
    scriptFallback:
      input.scriptFallback ?? DEFAULT_RENDER_OPTIONS.scriptFallback,
    images: input.images ?? DEFAULT_RENDER_OPTIONS.images,
    imageSizes: input.imageSizes,
    codeBlock: Object.freeze({
      header: input.codeBlock?.header ?? false,
      lineNumbers: input.codeBlock?.lineNumbers ?? false,
      wrap: input.codeBlock?.wrap ?? false,
      copyable: input.handlers?.onCopyPress !== undefined,
      copyLabel: input.codeBlock?.copyLabel ?? 'Copy code',
      wrapLabel: input.codeBlock?.wrapLabel ?? 'Wrap lines',
      languageLabel: input.codeBlock?.languageLabel ?? '{language} code',
    }),
  });
}

/** Builds a frozen `ctx` (outside React: tests, `visit`, benchmarks). */
export function createRenderCtx(input: RenderCtxInput): RenderCtx {
  return Object.freeze({
    theme: input.theme ?? getDefaultTheme(),
    components: input.components,
    handlers: Object.freeze({ current: input.handlers ?? {} }),
    options: optionsOf(input),
    tasks: createTaskStore(),
  });
}

/**
 * `ctx` for a render. Its identity changes only when the theme, the
 * component map or an option changes; handlers are read through a ref.
 */
export function useRenderCtx(input: RenderCtxInput): RenderCtx {
  // Latest handlers, read by elements on press (always after commit).
  // Updated in an effect, not during render (rules of React).
  const handlers = useRef<RenderHandlers>(NO_HANDLERS);
  const latest = input.handlers ?? NO_HANDLERS;
  useInsertionEffect(() => {
    handlers.current = latest;
  });

  const theme = input.theme ?? getDefaultTheme();
  const softBreak = input.softBreak ?? DEFAULT_RENDER_OPTIONS.softBreak;
  const selectable = input.selectable ?? DEFAULT_RENDER_OPTIONS.selectable;
  const maxFontSizeMultiplier =
    input.maxFontSizeMultiplier ?? DEFAULT_RENDER_OPTIONS.maxFontSizeMultiplier;
  const interactiveTasks =
    input.interactiveTasks ?? DEFAULT_RENDER_OPTIONS.interactiveTasks;
  const interactiveImages = latest.onImagePress !== undefined;
  const interactiveFootnotes =
    latest.onFootnotePress !== undefined && input.footnotesInert !== true;
  const footnoteLabels =
    input.footnoteLabels ?? DEFAULT_RENDER_OPTIONS.footnoteLabels;
  const footnoteBackLinkMark =
    input.footnoteBackLinkMark ?? DEFAULT_RENDER_OPTIONS.footnoteBackLinkMark;
  const footnoteFocus = input.footnoteFocus ?? null;
  const scriptFallback =
    input.scriptFallback ?? DEFAULT_RENDER_OPTIONS.scriptFallback;
  const images = input.images ?? DEFAULT_RENDER_OPTIONS.images;
  const imageSizes = input.imageSizes;
  const header = input.codeBlock?.header ?? false;
  const lineNumbers = input.codeBlock?.lineNumbers ?? false;
  const wrap = input.codeBlock?.wrap ?? false;
  const copyable = latest.onCopyPress !== undefined;
  const copyLabel = input.codeBlock?.copyLabel ?? 'Copy code';
  const wrapLabel = input.codeBlock?.wrapLabel ?? 'Wrap lines';
  const languageLabel = input.codeBlock?.languageLabel ?? '{language} code';

  const options = useMemo<RenderOptions>(
    () =>
      Object.freeze({
        softBreak,
        selectable,
        maxFontSizeMultiplier,
        interactiveTasks,
        interactiveImages,
        interactiveFootnotes,
        footnoteLabels,
        footnoteBackLinkMark,
        footnoteFocus,
        scriptFallback,
        images,
        imageSizes,
        codeBlock: Object.freeze({
          header,
          lineNumbers,
          wrap,
          copyable,
          copyLabel,
          wrapLabel,
          languageLabel,
        }),
      }),
    [
      softBreak,
      selectable,
      maxFontSizeMultiplier,
      interactiveTasks,
      interactiveImages,
      interactiveFootnotes,
      footnoteLabels,
      footnoteBackLinkMark,
      footnoteFocus,
      scriptFallback,
      images,
      imageSizes,
      header,
      lineNumbers,
      wrap,
      copyable,
      copyLabel,
      wrapLabel,
      languageLabel,
    ]
  );

  // One stable store per `<Markdown>`, above every row, so an override
  // survives a virtualized row unmounting and `ctx` never changes with the
  // source (that would re-render every block on each edit). The reset key
  // is assigned during render: it is a plain, idempotent field write, done
  // before any child renders, so an item mounted by a source change never
  // reads an override of the old key (no stale frame). A discarded
  // concurrent render can only hide overrides for a moment: render never
  // deletes them. After commit, the layout effect purges the old-key
  // overrides and notifies the mounted items that held one.
  const [tasks] = useState(createTaskStore);
  tasks.expect(input.taskResetKey);
  useLayoutEffect(() => {
    tasks.purge();
  }, [tasks, input.taskResetKey]);

  const { components } = input;
  // Not frozen: passing the ref into a call during render counts as reading
  // it for the React Compiler. The object is internal (reached through
  // context only) and never mutated.
  return useMemo(
    () => ({ theme, components, handlers, options, tasks }),
    [theme, components, options, tasks]
  );
}
