# scrollToEnd on a cold virtualized list, Samsung S25 FE (2026-11-30)

Device: S25 FE (R5CY83QNZ1Y, SDK 37), Expo Go (SDK 58, dev JS), example Lists tab, Document mode, 661 blocks, `SCROLL_RETRY_MS` 100 / `SCROLL_STALL_MS` 1000 / `SCROLL_RETRY_TIMEOUT_MS` 15000. Temporary `console.log` in `onScrollToIndexFailed` (reverted), read from logcat.

| Run | Setup | Retries | Time to end | Max gap between progress events | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | cold restart, End once | 31 | 3.70 s | 138 ms | pass |
| 2 | cold restart, End once | 30 | 3.64 s | 189 ms | pass |
| 3 | cold restart, End once | 31 | 3.75 s | 146 ms | pass |
| 4 | cold restart, End the moment the button exists (before blocks render) | 33 | 4.07 s | 153 ms | pass |

- Every retry measured further blocks (a progress event each time); the largest gap was 189 ms, about 5x under the 1000 ms stall window. No stall, `giveup` never fired, the 15 s deadline was never near.
- End on a measured list (after First): scrolled to the end at once (0 retries), one tap.
- Drag 1.2 s into a cold End: retries stopped (last at 1192 ms), no snap back, list stayed where dragged.
- Middle tapped 1.2 s into a cold End: End retries stopped, Middle started a new request (tries reset) and reached the middle in 470 ms (4 retries).
- Not a scroll case: tapping End 64 ms after the Lists tab, before the screen mounted, hit nothing; retried with End as soon as it existed (run 4).
