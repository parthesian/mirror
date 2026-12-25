# Image loading: grid and viewer

How thumbnails and the full-screen viewer load, and why they work this way.

## Grid: thumbnails that stopped loading on desktop

**Symptom.** At 5–6 columns on a laptop or monitor, tiles stopped filling in
until you scrolled, clicked, or refreshed. Phones were mostly fine.

**Cause.** `ImageLoadQueue` limits how many thumbnails load at once (8). It
counted a slot as busy until the `<img>` fired `load` or `error`. Two code paths
removed the `src` of an image that was still downloading, and removing `src`
fires neither event:

- The 1.6s "stuck tile" watchdog removed `src` and assigned it again. That
  restarted the download and leaked one slot.
- Unmounting a tile while scrolling removed `src` before the queue released
  the slot.

Six columns means many more tiles in view and larger Cloudflare transforms.
That meant more loads outlived the 1.6s watchdog, so all 8 slots leaked within
seconds and the queue stopped. Phones show fewer, smaller tiles, which usually
finish in time. Scrolling seemed to help only because the separate prefetcher
filled some tiles without going through the queue.

**Decisions.**

- **One owner per slot.** Each load gets a single release function. It runs on
  load, error, cancel, reassignment, or a 4s timeout, and running it twice does
  nothing. `cancel()` now frees the slot before the gallery removes `src`.
- **A timeout frees the slot, not the download.** A slow thumbnail keeps
  downloading after 4s; it just stops blocking the tiles queued behind it.
- **The watchdog only restarts idle tiles.** These are tiles that never started
  or that ended in an error. It never tears down a download in progress.
  Errored tiles now really do get retried; before, the "already has a src"
  check skipped them.
- **Visible tiles get `fetchpriority="high"`; overscan tiles get `auto`.** The
  browser fetches what you can see first.

## Viewer: white icon, then a small thumbnail, then a size jump

**Symptom.** Clicking a photo sometimes showed an empty white "broken image"
icon, then the photo at thumbnail size, then a jump to full size.

**Cause.**

1. On close the viewer set `src = ''`, which paints the broken-image icon, and
   the icon showed on the next open.
2. The viewer waited for a metadata request before it even opened.
3. The image had no fixed size, so the 320–480px thumbnail rendered at its own
   pixel size, and the box grew when the full image arrived.
4. Metadata returns a 640px thumbnail URL while the grid loads 320/480px. After
   metadata arrived, the viewer pointed at a thumbnail the browser had never
   downloaded.

**Preferred behaviour** (the pattern used by Google Photos and Apple Photos):
the viewer opens on the click, the photo appears at its final size straight
away, and it only gets sharper after that. It never changes size or blinks.

**Decisions.**

- **Open immediately; show metadata in one piece.** The photo opens on the
  click, but list rows only carry the date. Painting that date first and the
  place and camera later made the panel build up line by line. The facts panel now
  stays hidden (its box kept, so nothing shifts) until the detail record
  arrives, then everything renders in one pass. A response for a photo you have
  already left is ignored. If the lookup fails, the panel shows the date from
  the list row. The gallery prefetches details on hover
  (the same 250ms hover that prefetches the full image), and the viewer
  prefetches details for its neighbours, so the panel is usually ready at once.
- **Reserve the final frame first.** The `<img>` gets an explicit pixel width
  and height from the photo's aspect ratio and the space available. This is
  done on desktop as well as mobile, and photos are never enlarged past their
  stored size.
- **Progressive sources in a fixed box.** The grid's already-decoded thumbnail
  fills the frame at once, stretched and slightly soft. The full image replaces
  it only after `decode()` finishes, so the swap reads as the photo sharpening.
  If the full image is already cached (hover or neighbour prefetch), it is used
  directly.
- **Never an empty `src`.** Before any pixels are ready, the image shows a
  transparent 1×1 GIF over a soft tinted frame. It never shows the browser's
  broken-image icon.
- **Keep the grid's thumbnail URL** when metadata merges. A known aspect ratio
  is also kept, rather than being reset to 4:3 for older photos with no stored
  size.
- **Stale loads are ignored.** Each photo shown gets a token, so fast arrow-key
  navigation never swaps in an image that finishes late for a photo you have
  already left.

## Viewer gestures

The viewer scales the photo. A pinch, double-tap, double-click, or mouse-wheel
notch changes that photo's transform. The page stays at its normal size, and
the globe explorer's altitude controller is not involved.

- **Direct while the fingers or the wheel are moving.** Pinch and a mouse
  notch apply on the event, anchored at the fingers or the pointer. There is
  no trailing zoom. Double-tap, double-click, and the +/−/0 keys ease over
  160ms, and snap instead when reduced motion is requested.
- **Hard stops.** Scale stays between 1 and 4. Panning stops at the edges of
  the magnified photo. Fit is scale 1 with no leftover translation.
- **Scroll stays scroll.** A trackpad two-finger slide is a small or fractional
  wheel delta. Sliding down raises the globe. Sliding up lowers it, and then
  puts the photo back.
  Only a ctrl/cmd pinch, a line/page wheel, or a large integer notch zooms.
- **The browser does not zoom or scroll the page.** The viewer fits the
  screen, so `touch-action` is `none` throughout and every one-finger drag
  belongs to the viewer. While the photo is magnified, one finger pans it.
- **A gesture lasts from the first finger down to the last finger up.** A
  second finger makes the whole gesture a pinch. It never navigates or
  dismisses, whichever order the fingers lift in. One finger is tracked, by
  its identifier.
- **A drag picks one axis and keeps it.** Sideways changes photos, up raises
  the globe, down puts the photo back. The photo and the globe follow the
  finger, and the release speed carries into the spring that finishes the move.
  The prototype compares two globes. With `?globe=under` it stops halfway and
  the photo slides up at full size. With `?globe=pin` it goes straight to full
  screen and the photo becomes a print on its place (`js/globePrint.js`).
  `?rest=hidden` and `?rest=horizon` choose what shows before the swipe.
- **The gallery uses the same globe, from the same edge.** Up scrolls there, so
  a swipe to the left raises it, and so does the handle at the bottom. Halfway,
  the photos keep their size and still scroll, and the globe turns to the photo
  nearest the middle. With `?globe=pin` the photos on screen shrink to prints on
  their places, and a print opens its photo. With `?rest=hidden` the handle is a
  pill with the name of the place on screen.
- **Two frames, not a resized photo.** During a swipe the leaving and entering
  photos are separate frames, each laid out at its own resting box. A tall
  photo and a wide one trade places without the page reflowing. The next photo
  becomes current on release, so another swipe never waits for the first.
  `js/photoStyles.js` decides how the frames look at each point.
- **No photo change while magnified.** Swipes work again at fit.
- **The next photo starts at fit.** Changing photos or closing the viewer
  clears the scale. A page-level pinch (`visualViewport.scale > 1`) still
  suppresses swipes, the same as a magnified photo.
