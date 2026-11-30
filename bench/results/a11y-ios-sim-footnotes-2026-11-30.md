# iOS simulator: footnote links and Lists `End` (2026-11-30)

iPhone 18 Pro sim, Expo Go, example on Metro 8082, Lists tab, Document mode (`virtualize`, 661 blocks, `FOOTNOTES = {target:'definition', highlight:true}`).

## A. Interactive footnotes (ax-service tree + screenshots)

- Layout fact: the 12 copies share ONE footnote section, the last block of the whole doc (not one per copy). Definition 1 has 24 back-links, definition 2 has 12. Reference `[1]`/`[2]` links exist in each copy's "Footnotes" block.
- (1) References are AXLink, but the tree label is the visible text `[1]` / `[2]`, not `Footnote 1` (DEFAULT_FOOTNOTE_LABELS.reference). FAIL/unverified: ax-service may only show nested-link text, `accessibilityLabel` on a nested Text link is not exposed on iOS. Needs VoiceOver or a native check.
- (2) Back-links are AXLink labelled by the mark (`↩︎`, `↩︎²`, ...), not `Back to reference 1 (2)`. Same caveat as (1).
- (3a) Tapping back-link `↩︎` (def 1, at the end) scrolled to the first reference in copy 1 and flashed it (grey highlight on `[1]`). PASS.
- (3b) Tapping that `[1]` scrolled from 6% to 100% in one tap (far, mostly unmeasured jump) and the definition-1 block flashed (yellow). PASS. While flashing, definition 1 became a single AXGroup `1., Referenced twice...` (its inner links vanished from the tree), so the focus/highlight wrapper changes accessibility structure. Matches a VoiceOver-focus move, but the focus itself is not shown by the tool: UNVERIFIED.
- Not tested: back-links beyond the first, `Middle`, `[2]`.

## B. `End` stops short

Repro (cold, app restarted): Lists, tap End, wait 10 s: scrollbar 96% / "52 pages" (page count was 8 before), doc at start of Copy 7, last block not reached. Second End tap: 100% / 104 pages, footnote section visible. Earlier session: tap 1 stalled at Syntax highlighting (88%), tap 2 at Admonitions (92%), tap 3 reached the end. Warm list (already measured): First then End reaches the end in one tap. `Last` equals End here: the last block is the footnote section.

Code: `src/api/scrollControl.ts` `scrollToEnd` on a list sets a `scrollToIndex(last)` request with `end:true`; `onScrollToIndexFailed` scrolls to `averageItemLength*index` and retries every `SCROLL_RETRY_MS`=100 ms. Retries continue while `highestMeasuredFrameIndex` grows; after `SCROLL_RETRY_LIMIT`=3 retries with no progress (or 100 total) it gives up and calls native `scrollToEnd(false)`, which goes to the currently known content end. This is the same mechanism P3-5 already tuned (3 fixed retries stalled at 480 blocks, then "retry while measuring further"). No decisions.md entry covers a remaining stall.

Ranked hypotheses:
1. (Most likely, library) Stall guard gives up too early: 3 x 100 ms with no new `highestMeasuredFrameIndex` while the sim's JS thread is busy rendering heavy blocks (code, images, 24 back-links), so no measure lands inside 300 ms. The fallback native `scrollToEnd` then stops at the known end. Fits: converges on repeat taps (each tap restarts the budget, list is more measured), instant when warm, page count grows 8 to 52 to 104.
2. Estimate error: `averageItemLength*index` is computed from the few measured items (short paragraphs) and the offset landing is wrong for tall blocks, so each round measures a small batch. Slows convergence, contributes to 1.
3. (Unlikely) example bug: End calls `ref.current?.scrollToEnd()` directly, no wrapper. The example is not at fault.
4. A scroll event during the retries (momentum/drag) calling `cancel()`: none was done in the repro.

Fix would touch: `src/api/scrollControl.ts` (stall limit by time instead of count, e.g. keep retrying while content size or measured index changes, or until ~1-2 s without any change; after giving up, re-arm via `onContentSizeChange` while the request is `end`). Optionally `getItemLayout`-free estimate. Cheap repro: restart app, Lists, End, wait 10 s, describe (stalls at about 96%), then End again (finishes). Not verified: logs of `highestMeasuredFrameIndex` per failure; add a temporary console.log in `onScrollToIndexFailed` to confirm hypothesis 1.
