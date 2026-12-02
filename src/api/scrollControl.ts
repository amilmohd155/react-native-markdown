import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import type {
  MarkdownListRef,
  MarkdownScrollToBlockOptions,
  MarkdownScrollToOptions,
  ScrollOptions,
} from './scrollOptions';

/**
 * Scroll control of the owned containers (#50, P3-5): the `MarkdownListRef`
 * handle and follow-tail (`autoScroll`). All state lives in this object,
 * mutated from scroll callbacks, never in React state: follow-tail causes no
 * re-render.
 *
 * Follow-tail state: `pinned` (the user is at the bottom; starts true) and
 * whether the user is touching (`dragging`) or flinging (`momentum`).
 * - While touching or flinging, nothing scrolls by itself; when the fling
 *   ends, a pinned view catches up with what grew meanwhile.
 * - A scroll event within `threshold` of the end pins. Only an upward move
 *   with no shrink of the content unpins: that is the user (a drag, a
 *   fling, a web wheel) or the app's own `scrollTo`, never us, since
 *   `scrollToEnd` only moves down. Falling behind because the content grew
 *   does not unpin (seen on iOS: content streamed in during a fling's
 *   deceleration left the view more than `threshold` short, and following
 *   never resumed).
 * - Content growth (`onContentSizeChange`) or a viewport resize
 *   (`onLayout`) while pinned and untouched: one non-animated
 *   `scrollToEnd`, unless the offset is already within 1 px of the end.
 * Spec: docs/rewrite/phase-3/virtualization.md#design
 */

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** Pixels from the end that still count as "at the bottom". */
const AUTO_SCROLL_THRESHOLD = 40;
/** Milliseconds between scroll events while `autoScroll` is on (iOS). */
export const AUTO_SCROLL_THROTTLE = 16;
/**
 * `scrollToBlock` on a list: the wait before each retry, how long the list
 * may measure no further block before the jump gives up, and the hard
 * deadline. A list measures unmeasured blocks in batches, so a long jump takes
 * many rounds (seen on a device: 3 fixed retries stalled part-way through a
 * 480-block jump; on the iOS simulator a cold list needed 35-39 retries).
 */
export const SCROLL_RETRY_MS = 100;
export const SCROLL_STALL_MS = 1000;
export const SCROLL_RETRY_TIMEOUT_MS = 15000;

/** The pixel threshold of an `autoScroll` option, or `null` when off. */
export function autoScrollThreshold(
  value: ScrollOptions['autoScroll']
): number | null {
  if (value === undefined || value === false) return null;
  return value === true ? AUTO_SCROLL_THRESHOLD : value.threshold;
}

/**
 * Whether `onScroll` can be wrapped: a plain function. `Animated.event` on
 * the native driver is an object, and Reanimated's handlers carry a
 * `workletEventHandler`: both must reach the scroll component untouched.
 */
export function isPlainHandler(
  handler: unknown
): handler is (event: ScrollEvent) => void {
  return typeof handler === 'function' && !('workletEventHandler' in handler);
}

/** Sets the user's `componentRef`, an object or a callback. */
export function assignRef(
  ref: ScrollOptions['componentRef'],
  instance: unknown
) {
  if (typeof ref === 'function') ref(instance);
  else if (ref) ref.current = instance;
}

const methodOf = (target: unknown, method: string): unknown =>
  target !== null && typeof target === 'object'
    ? (target as Record<string, unknown>)[method]
    : undefined;

const hasMethod = (target: unknown, method: string) =>
  typeof methodOf(target, method) === 'function';

/**
 * `target[method](...args)` if it is a method, else nothing: the instance
 * may be missing (not mounted, a wrapper that drops `ref`) or lack a
 * method (react-native-web, a custom list).
 */
function invoke(target: unknown, method: string, ...args: unknown[]): unknown {
  const fn = methodOf(target, method);
  if (typeof fn !== 'function') return undefined;
  return (fn as (...a: unknown[]) => unknown).apply(target, args);
}

interface IndexRequest {
  readonly index: number;
  readonly animated: boolean;
  readonly viewPosition: number;
  readonly viewOffset: number;
  /** When the request began (`Date.now()`). */
  readonly started: number;
  /** When the list last measured a further block. */
  progressAt: number;
  /** Failed attempts so far. */
  tries: number;
  /** The highest block the list had measured at the last failure. */
  measured: number;
  /** `scrollToEnd`: once the last block is reached, scroll to the end. */
  readonly end: boolean;
}

interface IndexFailure {
  readonly index: number;
  readonly averageItemLength: number;
  readonly highestMeasuredFrameIndex?: number;
}

export class ScrollController {
  /** The scroll component's instance. */
  private instance: unknown = null;
  private readonly list: boolean;
  /** `null`: `autoScroll` off. */
  private threshold: number | null = null;
  private blockCount = 0;

  // Follow-tail.
  private pinned = true;
  private dragging = false;
  private momentum = false;
  private offset = 0;
  private content = 0;
  /** Content height at the last scroll event. */
  private seen = 0;
  /** Height from the last `onContentSizeChange`, to detect growth. */
  private sized = 0;
  private viewport = 0;
  /**
   * Height from the last `onLayout`, apart from `viewport`: on web the
   * browser's scroll event can report the new height first, and the resize
   * must still follow.
   */
  private laidOut = 0;

  // `scroll`: offsets of laid-out blocks, by index.
  private readonly blockY: number[] = [];
  private readonly blockHeight: number[] = [];

  // `virtualize`: the pending `scrollToBlock`.
  private request: IndexRequest | null = null;
  private failed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly handle: MarkdownListRef;

  constructor(list: boolean) {
    this.list = list;
    this.handle = Object.freeze({
      scrollToEnd: (options?: MarkdownScrollToOptions) => {
        this.pinned = true;
        this.momentum = false;
        const animated = options?.animated !== false;
        if (this.list && this.blockCount > 0) {
          // A list only knows the size of the blocks it has measured, so its
          // end moves as it renders (seen on a device: the native
          // `scrollToEnd` of a fresh 480-block list stopped part-way). Reach
          // the last block through the index retries, then the true end.
          clearTimeout(this.timer);
          this.request = {
            index: this.blockCount - 1,
            animated,
            viewPosition: 1,
            viewOffset: 0,
            started: Date.now(),
            progressAt: Date.now(),
            tries: 0,
            measured: -1,
            end: true,
          };
          this.toIndex(this.request);
          return;
        }
        this.toEnd(animated);
      },
      scrollToOffset: (offset: number, options?: MarkdownScrollToOptions) => {
        if (!Number.isFinite(offset)) return;
        this.scrollTo(Math.max(0, offset), options?.animated !== false);
      },
      scrollToBlock: (index: number, options?: MarkdownScrollToBlockOptions) =>
        this.scrollToBlock(index, options),
    });
  }

  configure(threshold: number | null, blockCount: number) {
    this.threshold = threshold;
    this.blockCount = blockCount;
  }

  dispose() {
    this.cancel();
  }

  /**
   * Drops a pending `scrollToBlock` / `scrollToEnd` on a list: its retries
   * must not pull the view back once the user drags or the app scrolls
   * somewhere else.
   */
  readonly cancel = () => {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.request = null;
  };

  /**
   * Web `End` key, heard on the window (the scroller gets no key event
   * unless it has focus). The browser's jump is smooth and aims at the end as
   * it was at the key press, so it lands short of a growing tail, and a
   * downward scroll alone never re-pins. Resume following instead.
   * shortcut: any scroller of the page, not only this one; fine while a
   * paused follow-tail list is the one the user was just scrolling.
   */
  readonly onEndKey = (event: { key?: string }) => {
    if (event.key !== 'End' || this.threshold === null || this.pinned) return;
    this.cancel();
    this.pinned = true;
    this.follow();
  };

  readonly setInstance = (instance: unknown) => {
    this.instance = instance;
  };

  // -- Events ------------------------------------------------------------------

  readonly onScroll = (event: ScrollEvent) => this.observe(event);

  readonly onScrollBeginDrag = (event: ScrollEvent) => {
    this.cancel();
    this.dragging = true;
    this.momentum = false;
    this.observe(event);
  };

  readonly onScrollEndDrag = (event: ScrollEvent) => {
    this.observe(event);
    this.dragging = false;
  };

  readonly onMomentumScrollBegin = () => {
    this.momentum = true;
  };

  // Also fires after an animated programmatic scroll (iOS), without a
  // begin: that end is judged as a non-user event.
  readonly onMomentumScrollEnd = (event: ScrollEvent) => {
    this.observe(event);
    this.momentum = false;
    // Catch up with what streamed in while the fling ran.
    this.follow();
  };

  readonly onContentSizeChange = (_width: number, height: number) => {
    const grew = height > this.sized;
    this.sized = height;
    this.content = height;
    if (grew) this.follow();
  };

  readonly onLayout = (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    if (height === this.laidOut) return;
    this.laidOut = height;
    this.viewport = height;
    this.follow();
  };

  readonly onBlockLayout = (index: number, y: number, height: number) => {
    this.blockY[index] = y;
    this.blockHeight[index] = height;
  };

  /**
   * The block's measuring view unmounted (the document shrank, or `ref`
   * was removed): its offset is stale until a new view lays out.
   */
  readonly forgetBlock = (index: number) => {
    this.blockY.length = Math.min(this.blockY.length, index);
    this.blockHeight.length = Math.min(this.blockHeight.length, index);
  };

  readonly onScrollToIndexFailed = (info: IndexFailure) => {
    this.failed = true;
    invoke(this.instance, 'scrollToOffset', {
      offset: Math.max(0, info.averageItemLength * info.index),
      animated: false,
    });
    const request = this.request;
    if (request === null || request.index !== info.index) {
      this.request = null;
      return;
    }
    // Progress (the list measured further since the last failure) earns
    // more retries: only a stalled list, or the deadline, ends them.
    const now = Date.now();
    const measured = info.highestMeasuredFrameIndex ?? -1;
    if (measured > request.measured) {
      request.measured = measured;
      request.progressAt = now;
    }
    if (
      now - request.progressAt >= SCROLL_STALL_MS ||
      now - request.started >= SCROLL_RETRY_TIMEOUT_MS
    ) {
      this.request = null;
      if (request.end) this.toEnd(false);
      return;
    }
    request.tries++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.request === request) this.toIndex(request);
    }, SCROLL_RETRY_MS);
  };

  // -- Follow-tail -------------------------------------------------------------

  private atBottom(offset: number, content: number, viewport: number) {
    const threshold = this.threshold ?? AUTO_SCROLL_THRESHOLD;
    return content - viewport - offset <= threshold;
  }

  private observe({ nativeEvent }: ScrollEvent) {
    const offset = nativeEvent.contentOffset.y;
    const content = nativeEvent.contentSize.height;
    const viewport = nativeEvent.layoutMeasurement.height;
    const lastOffset = this.offset;
    // The content at the previous scroll event, not `this.content`: that may
    // already hold a shrink reported by `onContentSizeChange`, and the
    // browser then moves the offset up with it (seen on web `virtualize`: a
    // re-estimated height unpinned following for good).
    const lastContent = this.seen;
    this.offset = offset;
    this.content = content;
    this.seen = content;
    if (viewport > 0) this.viewport = viewport;
    if (this.threshold === null) return;
    const bottom = this.atBottom(offset, content, this.viewport);
    if (bottom) this.pinned = true;
    else if (offset < lastOffset - 1 && content >= lastContent) {
      this.pinned = false;
    }
  }

  /** While pinned and untouched, keep the end in view. */
  private follow() {
    if (this.threshold === null) return;
    if (!this.pinned || this.dragging || this.momentum) return;
    if (this.viewport > 0) {
      if (this.content <= this.viewport) return;
      // Already there, within rounding. iOS snaps the offset to device pixels,
      // so `scrollToEnd` here would never be a native no-op: it emits another
      // momentum end, which calls us again, forever.
      // shortcut: ignores a bottom `contentInset` (only a custom `component`
      // can set one); add it to the gap if such a view loops.
      if (Math.abs(this.content - this.viewport - this.offset) < 1) return;
    }
    this.toEnd(false);
  }

  // -- Scrolling ---------------------------------------------------------------

  private toEnd(animated: boolean) {
    // On a list, the scroll view's `scrollToEnd` (native content size): the
    // list's own computes the end from cell metrics, which can lag the
    // growing tail.
    const native = this.list
      ? invoke(this.instance, 'getNativeScrollRef')
      : undefined;
    const target = hasMethod(native, 'scrollToEnd') ? native : this.instance;
    invoke(target, 'scrollToEnd', { animated });
  }

  /** Scrolls to `offset`; follows the tail only if that is the end. */
  private scrollTo(offset: number, animated: boolean) {
    this.cancel();
    this.pinned =
      this.viewport > 0 &&
      this.content > 0 &&
      this.atBottom(offset, this.content, this.viewport);
    this.momentum = false;
    if (this.list) {
      invoke(this.instance, 'scrollToOffset', { offset, animated });
    } else {
      invoke(this.instance, 'scrollTo', { y: offset, animated });
    }
  }

  scrollToBlock(index: number, options?: MarkdownScrollToBlockOptions) {
    if (!Number.isFinite(index) || this.blockCount === 0) return;
    const i = Math.min(Math.max(Math.trunc(index), 0), this.blockCount - 1);
    const animated = options?.animated !== false;
    const viewPosition = options?.viewPosition ?? 0;
    const viewOffset = options?.viewOffset ?? 0;
    if (this.list) {
      this.pinned = false;
      this.momentum = false;
      clearTimeout(this.timer);
      this.request = {
        index: i,
        animated,
        viewPosition,
        viewOffset,
        started: Date.now(),
        progressAt: Date.now(),
        tries: 0,
        measured: -1,
        end: false,
      };
      this.toIndex(this.request);
      return;
    }
    const y = this.blockY[i];
    if (y === undefined) return;
    const height = this.blockHeight[i] ?? 0;
    let target = y - viewPosition * (this.viewport - height) - viewOffset;
    if (this.viewport > 0 && this.content > this.viewport) {
      target = Math.min(target, this.content - this.viewport);
    }
    this.scrollTo(Math.max(0, target), animated);
  }

  private toIndex(request: IndexRequest) {
    if (this.blockCount === 0) {
      this.request = null;
      return;
    }
    this.failed = false;
    invoke(this.instance, 'scrollToIndex', {
      index: Math.min(request.index, this.blockCount - 1),
      animated: request.animated,
      viewPosition: request.viewPosition,
      viewOffset: request.viewOffset,
    });
    if (this.failed) {
      // `scrollToEnd`, first failure: move to the end as known now, at
      // once; the retries carry it to the true end.
      if (request.end && request.tries === 1) this.toEnd(request.animated);
      return;
    }
    if (this.request === request) this.request = null;
    if (request.end) this.toEnd(request.animated);
  }
}
