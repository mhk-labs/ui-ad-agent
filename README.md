# UI Ad Agent

Turn app screenshots and a short brief into a 15 to 20 second playable-style video ad, **without the AI ever redrawing the app's UI.**

**[Try the live demo](https://ui-ad-agent.vercel.app/)** → click **Explore a sample ad for an invented app** (Chrome recommended). No uploads needed to play the 18-second sample.

Built solo in one week by [Karim Kilani](https://github.com/karim8932). The bundled sample uses a fictional marketplace app.

---

## The problem

App advertisers want ads that walk through their app: tap the listing, make an offer, get the sale. Generative AI can make those ads quickly, but it redraws the UI as it goes. Buttons move, text turns to gibberish, prices change (£80 becomes £08) and the screens look fake. An ad that misrepresents the product can't be used.

## The core idea

**Claude chooses the words and which element to show. Code places every pixel.**

The screenshots are locked layers. They are placed whole, at one uniform scale, and can be moved and zoomed, but never cropped to fit, stretched, redrawn or regenerated. AI plans the ad and makes the things around the UI (captions, hook, reward moment), and then QA checks that the UI in the video still matches the original.

## How it works

| Step | Who | Takes in | Gives back |
|---|---|---|---|
| 1. Read screens | Claude (vision) | A small copy of each screenshot | Key elements per screen: type, exact text and a box (e.g. price `"£80.00"`) |
| 2. Plan the ad | Claude | The brief, the chosen story and the element list **as text**. It never sees the screenshots | Copy, screen order, which element to tap or zoom on. **No coordinates** |
| 3. Assemble | Code | The plan and the boxes from step 1 | One ad JSON. Element ids become tap and zoom points; the 15 to 20s structure is enforced |
| 4. Render | Code ([Remotion](https://www.remotion.dev)) | The ad JSON and the original screenshots | Preview and MP4. Each screenshot drawn whole inside a phone, with captions and taps on top |
| 5. QA | Code, with Claude reading text | Frames from the render and the original screenshots | A report flagging any UI that changed |

Because the planner only ever sees text, it cannot redraw the UI, and because it picks elements from a list instead of writing coordinates, taps always land on real buttons.

### What the ad JSON looks like

Every ad is one JSON object, validated by a [zod](https://zod.dev) schema (`lib/template.ts`). A simplified step:

```json
{
  "type": "step",
  "assetId": "offer",
  "durationSec": 2.75,
  "caption": "Listed at £80? Make an offer",
  "focus": { "x": 0.29, "y": 0.145, "scale": 1.9 },
  "tap": { "x": 0.50, "y": 0.47, "atSec": 1.85 }
}
```

Claude wrote the caption and chose the screen. Code worked out the rest: the focus point is the centre of the tagged price box, the tap is the centre of the Offer button, and the timing comes from the template.

### How QA works

The renderer places each screenshot with known maths (one scale and one centre point per frame), so QA knows exactly where the screenshot should be in any frame. For a sample of frames it:

1. takes the **actual frame** from the same renderer used for export,
2. builds the **expected frame** by placing the original screenshot at the same spot and zoom,
3. compares them:
   - **Pixels:** in small cells; a cell fails if 30% of it changes or its colour shifts by more than 14 levels.
   - **Text:** Claude reads each tagged label without being told the answer, and code compares it with the tagged text. If the pixels are identical, the pixels win, so a misread never causes a false alarm.
   - **Rules:** a zoom cutting a price in half, a tap off its button, text too small to read, a CTA colour that doesn't match.

**Try to break it** damages a screen on purpose (stretch it, shift its colours, change a price, or let an image model redraw it) so you can watch QA catch it.

## Features

- **Inputs:** up to 8 app screenshots, a campaign brief (optional) and up to 4 product update assets (images or short clips)
- **Stories:** AI picks (default), Buy it fast, Sell it fast, Price drop, Product launch, or define and save your own (opening, 3 or 4 steps, reward, pace). Every ad follows hook, 3 to 4 app steps, reward, CTA, 15 to 20 seconds
- **Two modes:**
  - **Studio:** the screenshots in a phone with captions, taps and camera moves. Fast, and no AI video
  - **AI film:** one AI-generated person filmed holding a phone with a green screen; the browser tracks the screen in every frame and places the untouched screenshot onto it
- **Iterate:** click text in the preview to edit it, drag tap and zoom points, reorder or swap steps, change motion and brand colour, get alternative wordings for a scene, or ask the AI for a change in plain words. Up to 12 versions kept
- **Export:** MP4 rendered in the browser

## Tech stack

- [Next.js](https://nextjs.org) 16, React 19, TypeScript
- [Remotion](https://www.remotion.dev): player for preview, web renderer for MP4 export
- [Anthropic Claude](https://www.anthropic.com) for tagging, planning, copy suggestions and QA text read-back
- [fal.ai](https://fal.ai) for AI film only: Nano Banana (stills) and Kling 2.5 Turbo (video)
- [zod](https://zod.dev) for the ad schema, [mediabunny](https://mediabunny.dev) for in-browser video encoding
- Deployed on Vercel

## Run it locally

Requires Node.js 20 or later.

```bash
npm install
```

Create `.env.local` in the project root:

```bash
ANTHROPIC_API_KEY=your-key   # tagging, planning and QA text checks
FAL_KEY=your-key             # optional: AI film and the "AI redraw" stress test
```

```bash
npm run dev    # http://localhost:3000
```

Every AI call has a fallback. Without an Anthropic key, you place tap points yourself and a default plan builds the ad. Without a fal key, Studio mode works fully and AI film is switched off. Keys stay on the server and uploads stay in the browser; only a downsized copy of each screenshot is sent to Claude.

## Project structure

```
app/api/            thin server routes that hold the API keys (tag, plan, qa-text, suggest, footage, ...)
components/         Studio workspace, scene editor, QA panel, export
lib/template.ts     the ad schema and structure rules
lib/structure.ts    stories and pacing
lib/plan.ts         plan -> ad JSON (taps and zooms from tagged boxes) and the no-AI fallback
lib/ai.ts           Claude calls
lib/qa.ts           fidelity QA
lib/tamper.ts       "Try to break it" stress tests
lib/screen-track.ts green-screen tracking and compositing for AI film
remotion/           the renderer and the layout maths it shares with QA
```

## Known limitations

- The ads are silent: no music or voiceover yet
- QA checks a sample of frames, not every frame
- Everything runs in one browser session; nothing is saved after a refresh
- QA thresholds were calibrated on clean renders and need testing across more apps (dark mode, tablets)

## A note on screenshots

The repo ships with a sample ad for an invented app, "Loop". No third-party app screenshots are included. Use your own screenshots when trying the tool.
