import { ProjectSchema, type Project } from "./template";

/**
 * Sample project using an invented marketplace app ("Loop") so the repo
 * ships with no third-party screenshots. Swap in real uploads on day 2.
 */
export const sampleProject: Project = ProjectSchema.parse({
  id: "sample",
  name: "Loop - buy in 3 taps",
  template: "walkthrough",
  format: { width: 1080, height: 1920, fps: 30 },
  motion: "snappy",
  brand: {
    name: "Loop",
    primary: "#0B7A75",
    onPrimary: "#FFFFFF",
    background: "#F3EFE7",
    text: "#14201F",
  },
  assets: [
    { id: "home", src: "/sample/01-home.svg", width: 390, height: 844, label: "Home feed" },
    {
      id: "item",
      src: "/sample/02-item.svg",
      width: 390,
      height: 844,
      label: "Item page",
      elements: [
        { id: "price", kind: "price", label: "Price", text: "£18.00", box: { x: 0.06, y: 0.6, w: 0.3, h: 0.05 } },
        { id: "buy", kind: "button", label: "Buy now", text: "Buy now", box: { x: 0.06, y: 0.86, w: 0.88, h: 0.065 } },
      ],
    },
    { id: "checkout", src: "/sample/03-checkout.svg", width: 390, height: 844, label: "Checkout" },
    { id: "sold", src: "/sample/04-sold.svg", width: 390, height: 844, label: "Sold confirmation" },
  ],
  scenes: [
    { id: "s1", type: "hook", durationSec: 2.5, headline: "Love a bargain?", subline: "Find it pre-loved" },
    { id: "s2", type: "step", durationSec: 3, assetId: "home", caption: "Browse thousands of finds", tap: { x: 0.27, y: 0.42, atSec: 2.1 }, transition: "rise" },
    { id: "s3", type: "step", durationSec: 3.5, assetId: "item", caption: "Spot the one you love", focus: { x: 0.25, y: 0.62, scale: 1.5 }, tap: { x: 0.5, y: 0.89, atSec: 2.7 }, transition: "slide" },
    { id: "s4", type: "step", durationSec: 3, assetId: "checkout", caption: "Pay in one tap", tap: { x: 0.5, y: 0.89, atSec: 2.1 }, transition: "slide" },
    { id: "s5", type: "reward", durationSec: 3, assetId: "sold", headline: "It's yours!", style: "confetti" },
    { id: "s6", type: "cta", durationSec: 3, headline: "Find your next favourite", buttonLabel: "Get the app", subline: "Free to download" },
  ],
});
