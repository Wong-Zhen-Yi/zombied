# Remote-desktop mouse spikes under pointer lock

Investigation of the camera spinning when Zombied is played over a remote-desktop or streaming link
(Computer Link over Tailscale), and of the mitigation from commit 4867c01. Written 2026-12-12.

Labels used below: **[source]** means a primary source says it. **[inference]** means it follows from those sources but none states it for this case. **[untested]** means it still needs a real remote session.

## 1. Why remote links produce big or runaway `movementX/Y`

### How browsers implement pointer lock

On Windows, Chromium keeps the hidden cursor inside the window by warping it back to the centre
(`SetCursorPos`) and subtracting the warp from the next delta. A 2015 HiDPI fix shows the failure
mode. When the warp event came back "off by 1 or 2 px", the renderer missed it and
"bounces the cursor back to the center leading to erratic behavior"
([Chromium CL 1005213003](https://codereview.chromium.org/1005213003)). **[source]**

Firefox does the same and has open bugs for the side effects:

- [Bug 1505115](https://bugzilla.mozilla.org/show_bug.cgi?id=1505115) (open): "extremely large movementX/movementY values … might be a race condition related to warping of the pointer to the center of the screen." **[source]**
- [Bug 1254044](https://bugzilla.mozilla.org/show_bug.cgi?id=1254044) (open): back-to-back deltas of `(1215, 618)` then `(-1217, -618)` around a lock transition. The first jump is the warp and the second is the snap-back. **[source]**
- [Bug 2055058](https://bugzilla.mozilla.org/show_bug.cgi?id=2055058) (fixed in 154): Windows "cursor reset correction events" leaked into `pointerrawupdate` and piled up at high polling rates. A maintainer: "this is an existing issue, `unadjustedMovement` just make it more obvious." **[source]**

The spec forbids this ("Large movement values must not appear in situations when mouse input is
interrupted"; [Pointer Lock 2.0](https://www.w3.org/TR/pointerlock-2/)), but browsers do not fully
meet it. **[source]**

### What remote links add

Most remote-desktop and streaming clients send **absolute** cursor positions by default. Relative
mode is a separate opt-in. AWS AppStream, for example, says relative mode "uses relative
coordinates, which represent how far the mouse moved since the last frame" and has to be toggled on
([AppStream docs](https://docs.aws.amazon.com/appstream2/latest/developerguide/web-browser-relative-mouse-offset-web-access-user.html)).
**[source]** Absolute input also stops at the client's screen edge. Unity has an open issue titled
"'Mouse.delta' returns zero when moving the cursor against the screen edge when using a Remote
Desktop Connection on Windows"
([Unity issue](https://issuetracker.unity3d.com/issues/mouse-dot-delta-returns-zero-when-moving-the-cursor-against-the-screen-edge-when-using-a-remote-desktop-connection)).
**[source]**

Combining the two gives a feedback loop. **[inference]**

1. The host browser warps the cursor to the window centre.
2. The remote client never sees that warp: its local cursor has not moved. The next packet re-sends the client's absolute position, so the host cursor jumps from the centre back to where the client cursor is.
3. The browser reports that jump as `movementX/Y`, warps to the centre again, and the cycle repeats.

The result is a stream of deltas roughly equal to "client cursor position minus window centre",
repeated every event with the same sign. To the game that looks like the mouse is always moving,
so the camera spins. It also explains why the bogus deltas are usually *medium*-sized (up to half
the window) and steady rather than single huge spikes.

On Windows, raw input (`WM_INPUT`, which `unadjustedMovement` uses) can carry absolute
`MOUSE_MOVE_ABSOLUTE` packets with coordinates from 0 to 65,535
([RAWMOUSE](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-rawmouse)). **[source]**
Whether Chromium and Firefox turn those into sensible deltas while locked is not documented. **[untested]**

## 2. Is a fixed 180 px drop threshold right?

No. It fails in both directions:

- **It eats real flicks.** Chrome coalesces `mousemove` to about one event per frame. With `unadjustedMovement`, deltas are raw device counts, so a fast flick on a 1600+ DPI mouse easily goes past 180 counts per frame. Every such event was dropped, so fast turns stalled.
- **It misses the remote failure.** The feedback loop above produces steady deltas under half the window. Anything under 180 px gets through untouched, so the spin continues.

No per-event rule can tell "user is turning steadily at 120 px/frame" from "remote link injects
120 px/frame". The two look the same in `movementX`.

### Alternatives compared

| Option | Catches warp spikes | Catches steady bogus stream | Cost to real aim |
| --- | --- | --- | --- |
| Fixed per-event drop (old, 180 px) | Yes | No (if < 180) | Drops fast flicks entirely |
| Per-frame clamp on total turn | Limits size only | Slows the spin, doesn't stop it | Caps max turn speed |
| Outlier vs recent motion (implemented) | Yes, including the warp-back pair | No | At most the first event of a flick that starts from rest |
| Ignore events just after lock (implemented) | Lock-transition spikes | No | ~100 ms of look after a click-to-capture |
| Detect `unadjustedMovement` support | No: tells you the browser, not the link | No | — |
| Raw-input on/off setting (implemented) | Indirect: lets you A/B the browser path | Maybe **[untested]** | None, it is opt-out |
| Lock-free look (controller or keys) | Avoids pointer lock entirely | Yes | Needs a controller or a keyboard look scheme |
| Use the remote tool's relative-mouse mode | Fixes the cause | Yes | Depends on the tool supporting it |

Detecting `unadjustedMovement` support is useful for choosing the request, but it does not detect a
remote session. Support is a browser/OS property and the remote link is invisible to the page.

## 3. Does `unadjustedMovement` help or hurt over remote links?

**Support** ([caniuse](https://caniuse.com/mdn-api_element_requestpointerlock_options_unadjustedmovement_parameter), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestPointerLock)): **[source]**

- Chrome and Edge 88+, Opera 74+ ([web.dev](https://web.dev/articles/disable-mouse-acceleration) lists ChromeOS, macOS 10.15.1+ and Windows; Linux was "to follow").
- Firefox 152+, on macOS ([bug 1829401](https://bugzilla.mozilla.org/show_bug.cgi?id=1829401)) and Windows ([bug 2036904](https://bugzilla.mozilla.org/show_bug.cgi?id=2036904)) only.
- Safari 18.4+.
- Not supported on Firefox for Android or iOS Safari.
- When the platform cannot honour it, the spec says `requestPointerLock` rejects with `NotSupportedError` and fires `pointerlockerror` ([spec](https://www.w3.org/TR/pointerlock-2/)). The game already catches that and retries a plain lock.

**Over a remote link** there is no primary source either way. The reasoning: **[inference]**

- **It can't help with the root cause.** The host OS only receives what the client injects. If the client sends absolute positions, there is no raw relative motion for the browser to read.
- **It could hurt.** It switches the browser to a different input path (raw input on Windows), and that path is where the high-polling-rate correction leak in Firefox bug 2055058 lived. How that path handles absolute-flagged raw packets from a remote injector is undocumented.
- **Locally it is a clear win** (no OS acceleration), so it should stay the default.

So the right move is to keep it on by default and make it switchable, so it can be measured over
the real link.

## Recommended change (implemented in `src/input.ts`)

1. **Lock-settle window.** Ignore `mousemove` for 100 ms after the lock is gained. This removes the transition spikes from Firefox bugs 1254044 and 1505115.
2. **Relative outlier filter in place of the fixed 180 px drop.** An event is dropped only if it is over 200 px *and* more than 4× the previous event (within 50 ms). If the next event goes the opposite way, it is the warp snapping back and is dropped too. If it goes the same way, it is a fast flick and is kept.
3. **"Raw mouse input" setting** on the title screen (default on, saved in localStorage). Off requests a plain lock without `unadjustedMovement`.
4. **`?mouselog`** in the URL logs every locked `mousemove` (`dx`, `dy`, time since the previous event, and any drop reason) to the console. This is for the remote test, and it is off unless asked for.

A simulation of the filter on synthetic sequences gave these results:

| Sequence | Result |
| --- | --- |
| Warp pair `+1215 / -1217` mid-motion | Both dropped, net turn ≈ 0 |
| Ramping fast flick (20 → 420 → 30 px) | Nothing dropped (old rule dropped 260, 420, 380) |
| Flick from rest with a 300 px first event | Only the first event dropped |
| Steady 150 px/frame turn | Nothing dropped |
| Steady 120 px bogus stream | **Nothing dropped**: the filter cannot see it |

### Trade-offs

- A fast flick that starts from rest with a first event over 200 px loses that one event, about one frame of turning.
- A steady bogus stream from an absolute-mode remote link is **not** fixed by any filter. The real fixes for that case are:
  - turn on the remote tool's relative-mouse / game mode, if Computer Link has one; or
  - use the controller, since look works without pointer lock while a gamepad is active.
- A keyboard look mode was not added. Arrow keys already move the player (`src/game.ts:299`), so it needs a binding decision first.

### Follow-ups worth doing

- If the remote test shows a steady stream, add a "Mouse look off" setting, plus a keyboard look scheme on keys that don't clash with movement.
- If Computer Link has no relative-mouse mode, that is the place to fix the root cause. The game cannot.

## Still needs a real remote-session test

Run `npm run dev`, open `http://localhost:5173/?mouselog` on the remote host through Computer
Link, capture the mouse, and record the console output for each case:

1. Mouse still. Are bogus deltas arriving at all? A steady same-sign stream confirms the absolute-injection loop.
2. Slow turn, then fast flick. Check for `DROP(spike)` / `DROP(warp-back)` lines, and whether real motion is being dropped.
3. Repeat with "Raw mouse input" off. Does the spin change?
4. Do 1–3 in both Chrome and Firefox if available, and note the host OS.
5. Check whether the remote tool has a relative-mouse or "game" mode, and repeat with it on.
