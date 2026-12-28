/**
 * Plain-text lines and 2-line chunks of a code block, for line numbers
 * (P3-35). Pure and React-free: the caller passes the platform
 * (`Platform.OS === 'web'`), so this runs in Node tests.
 *
 * - A line is the text between `\n`s, without the `\n`. A final `\n` ends the
 *   last line and opens no new numbered line, so `'a\n'` and `'a'` both hold
 *   one line, and `''` holds none. Input is expected with `\n` line endings
 *   (the parser normalises CRLF and CR); a stray `\r` stays in its line's text.
 * - Chunks group lines as the highlighted layout does (P3-30): 2 complete
 *   lines, extended line by line while the last one is blank (empty or
 *   whitespace only), so a chunk other than the last never ends in a blank
 *   line. The last chunk holds the rest: an incomplete line, or a trailing
 *   run of blank lines.
 * - Chunk text follows the platform rule of the highlighted block: on native
 *   each chunk but the last drops its final `\n` (the next chunk's `Text`
 *   starts the next line); on web every chunk keeps its text whole, so the
 *   chunks concatenate back to `code`.
 */

/** Least lines per chunk (P3-30), as in the highlight chunker. */
const LINES_PER_CHUNK = 2;

export interface CodeChunk {
  /** The chunk's code, per the platform rule above. */
  readonly text: string;
  /** 1-based number of the chunk's first line. */
  readonly firstLine: number;
  /** Logical lines in the chunk (at least 1). */
  readonly lineCount: number;
}

/** The logical lines of `code`, without their `\n`. */
export function codeLines(code: string): string[] {
  if (code === '') return [];
  const lines = code.split('\n');
  if (code.endsWith('\n')) lines.pop();
  return lines;
}

/** Number of logical lines in `code`: the last line number (gutter width). */
export function codeLineCount(code: string): number {
  if (code === '') return 0;
  let count = 0;
  let at = code.indexOf('\n');
  while (at !== -1) {
    count++;
    at = code.indexOf('\n', at + 1);
  }
  return code.endsWith('\n') ? count : count + 1;
}

/**
 * `code` in chunks of `minLines` or more lines (P3-30: 2); `web` picks the
 * text rule.
 */
export function codeChunks(
  code: string,
  web: boolean,
  minLines = LINES_PER_CHUNK
): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  let from = 0;
  let firstLine = 1;
  while (from < code.length) {
    const { end, lines } = chunkEnd(code, from, minLines);
    const last = end === code.length;
    const text =
      !web && !last && code.charCodeAt(end - 1) === 10
        ? code.slice(from, end - 1)
        : code.slice(from, end);
    chunks.push({ text, firstLine, lineCount: lines });
    firstLine += lines;
    from = end;
  }
  return chunks;
}

/** Advance of one monospace character, as a fraction of the font size. */
export const CHAR_WIDTH = 0.62;

/**
 * Largest area, in device pixels, planned for one plain code `Text`. iOS
 * draws a `Text` blank past about 2^28 (bench/results/REPORT.md); half of that
 * leaves room for the estimate.
 */
const MAX_TEXT_PIXELS = 2 ** 27;

/**
 * Lines per chunk for a plain block too large to draw as one `Text` on iOS,
 * or `null` when one `Text` is safe. The area is estimated from the longest
 * line, so it errs towards smaller chunks.
 * shortcut: chunks split between lines only, so one enormous line can still
 * exceed the limit; split inside lines if that is ever reported.
 */
export function plainChunkLines(
  code: string,
  {
    fontSize,
    lineHeight,
    fontScale,
    pixelRatio,
    width,
    wrap,
  }: {
    readonly fontSize: number;
    readonly lineHeight: number;
    readonly fontScale: number;
    readonly pixelRatio: number;
    /** Window width in points: the least (`wrap`: the only) `Text` width. */
    readonly width: number;
    readonly wrap: boolean;
  }
): number | null {
  let longest = 0;
  let from = 0;
  while (from < code.length) {
    const nl = code.indexOf('\n', from);
    const end = nl === -1 ? code.length : nl;
    longest = Math.max(longest, end - from);
    from = end + 1;
  }
  const lineWidth = longest * fontSize * CHAR_WIDTH * fontScale;
  const rows = wrap ? Math.max(1, Math.ceil(lineWidth / width)) : 1;
  const textWidth = wrap ? width : Math.max(width, lineWidth);
  const perLine =
    rows * lineHeight * fontScale * textWidth * pixelRatio * pixelRatio;
  if (codeLineCount(code) * perLine <= MAX_TEXT_PIXELS) return null;
  return Math.max(2, Math.floor(MAX_TEXT_PIXELS / perLine));
}

/** The gutter text of a chunk: its line numbers, one per line. */
export function gutterText(chunk: CodeChunk): string {
  const numbers: number[] = [];
  for (let n = 0; n < chunk.lineCount; n++) numbers.push(chunk.firstLine + n);
  return numbers.join('\n');
}

/**
 * The gutter of a code block drawn as one code `Text`, shared by the plain
 * gutter layout and the small highlighted block: its numbers, one per line,
 * plus a bare `\n` when the code ends in one, so it draws as many lines as
 * the code `Text` (native draws an empty last line after a final `\n`, web
 * draws none in both). An empty block shows line 1.
 */
export function singleGutterText(code: string): string {
  const lineCount = Math.max(1, codeLineCount(code));
  const numbers = gutterText({ text: code, firstLine: 1, lineCount });
  return code.endsWith('\n') ? `${numbers}\n` : numbers;
}

/**
 * End offset and line count of the chunk starting at `from`: just after the
 * first complete line that is at least the `minLines`th and not blank, or the
 * end of `code`.
 */
function chunkEnd(
  code: string,
  from: number,
  minLines: number
): { end: number; lines: number } {
  let at = from;
  let lines = 0;
  for (;;) {
    const nl = code.indexOf('\n', at);
    // An incomplete final line counts as a line.
    if (nl === -1) {
      return { end: code.length, lines: at < code.length ? lines + 1 : lines };
    }
    lines++;
    const blank = code.slice(at, nl).trim() === '';
    at = nl + 1;
    if (lines >= minLines && !blank) return { end: at, lines };
  }
}

/**
 * The code text of one row in the numbered wrap layout (P3-35): `line`
 * without its `\n`; `newline` says the code has a `\n` after it.
 *
 * - Native: the line as is; a blank (empty) line holds `' '`, because an
 *   empty `Text` is about 2 px short on Android at font scale 2.0.
 * - Web: the line plus its own `\n` when the code has one, so the rows
 *   concatenate back to the code and selection keeps blank lines (a `' '`
 *   would leak spaces into a copy).
 */
export function rowText(line: string, newline: boolean, web: boolean): string {
  if (web) return newline ? `${line}\n` : line;
  return line === '' ? ' ' : line;
}
