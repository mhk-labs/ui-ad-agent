"use client";

import dynamic from "next/dynamic";

// The video player only makes sense in the browser, so skip server rendering.
const Studio = dynamic(() => import("./Studio"), {
  ssr: false,
  loading: () => <p style={{ padding: 32 }}>Loading studio…</p>,
});

export default function StudioLoader() {
  return <Studio />;
}
