"use client";

import { useState } from "react";
import { AUTO_STRUCTURE, OPENING_TEXT, PACES, PACE_TEXT, PRESETS, REWARD_TEXT, StructureSchema, forMode, slotSeconds, type Structure } from "@/lib/structure";
import { MAX_SECONDS, MIN_SECONDS } from "@/lib/template";

export type Slot = { kind: "hook" | "step" | "reward" | "cta"; label: string; sec: number };

/** The ad as a row of slots, each as wide as it is long, with the total. */
export function StructureBar({ slots }: { slots: Slot[] }) {
  const total = slots.reduce((t, s) => t + s.sec, 0);
  const ok = total >= MIN_SECONDS && total <= MAX_SECONDS;
  return (
    <div className="structbar" aria-label={`Ad structure, ${total.toFixed(1)} seconds`}>
      <div className="slots">
        {slots.map((s, i) => (
          <div key={i} className={`slot ${s.kind}`} style={{ flexGrow: s.sec }} title={`${s.label}: ${s.sec}s`}>
            <span>{s.label}</span>
            <small>{s.sec}s</small>
          </div>
        ))}
      </div>
      <span className={ok ? "total ok" : "total bad"}>
        {ok ? "✓" : "!"} {total.toFixed(1)}s
      </span>
    </div>
  );
}

/** Slots for a structure that is not built yet. */
export function structureSlots(s: Structure): Slot[] {
  const t = slotSeconds(s);
  return [
    { kind: "hook", label: OPENING_TEXT[s.opening], sec: t.hook },
    ...Array.from({ length: s.steps }, (_, i): Slot => ({ kind: "step", label: `Step ${i + 1}`, sec: t.step })),
    { kind: "reward", label: REWARD_TEXT[s.reward], sec: t.reward },
    { kind: "cta", label: "End card", sec: t.cta },
  ];
}

const STORE = "uiad.structures";
function loadSaved(): Structure[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(raw) ? raw.flatMap((r) => (StructureSchema.safeParse(r).success ? [r as Structure] : [])).slice(0, 8) : [];
  } catch {
    return [];
  }
}
function storeSaved(list: Structure[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(list));
  } catch {
    // Private windows may block storage; saving then only lasts for this visit.
  }
}

const same = (a: Structure, b: Structure) => a.angle === b.angle && a.opening === b.opening && a.steps === b.steps && a.reward === b.reward && a.pace === b.pace;

/**
 * Choose a ready-made structure, or define one: opening, steps, reward and pace.
 * Saved structures stay in this browser.
 */
export default function StructurePicker(props: { value: Structure; onChange: (s: Structure) => void; film: boolean; hasMedia: boolean; disabled?: boolean }) {
  const { value, onChange, film, disabled } = props;
  const [saved, setSaved] = useState<Structure[]>(loadSaved);
  const [naming, setNaming] = useState("");
  const shown = forMode(value, film);
  const set = (change: Partial<Structure>) => {
    const next = { ...value, ...change };
    // A changed preset is the user's own structure now.
    const match = [...PRESETS, ...saved].find((p) => same(p, next));
    onChange({ ...next, name: match?.name ?? "Custom" });
  };
  const save = () => {
    const name = naming.trim().slice(0, 40);
    if (!name) return;
    const next = [{ ...value, name }, ...saved.filter((s) => s.name !== name)].slice(0, 8);
    setSaved(next);
    storeSaved(next);
    onChange({ ...value, name });
    setNaming("");
  };
  const remove = (name: string) => {
    const next = saved.filter((s) => s.name !== name);
    setSaved(next);
    storeSaved(next);
  };
  const preset = PRESETS.find((p) => p.name === value.name);

  return (
    <div className="structpick">
      <div className="modes wrap" role="radiogroup" aria-label="Template structure">
        <button type="button" role="radio" aria-checked={!!value.auto} className={`aipick${value.auto ? " on" : ""}`} disabled={disabled} onClick={() => onChange(AUTO_STRUCTURE)}>
          ✦ AI picks
        </button>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={value.name === p.name} className={value.name === p.name ? "on" : ""} disabled={disabled} onClick={() => onChange(p)}>
            {p.name}
          </button>
        ))}
        {saved.map((s) => (
          <span key={s.name} className="savedchip">
            <button type="button" role="radio" aria-checked={value.name === s.name} className={value.name === s.name ? "on" : ""} disabled={disabled} onClick={() => onChange(s)}>
              ★ {s.name}
            </button>
            <button type="button" className="x" aria-label={`Delete ${s.name}`} disabled={disabled} onClick={() => remove(s.name)}>
              ✕
            </button>
          </span>
        ))}
        {value.name === "Custom" && (
          <button type="button" role="radio" aria-checked className="on">
            Custom
          </button>
        )}
      </div>
      <p className="hint">
        {value.auto
          ? `The AI reads your screens, brief and assets and picks ${PRESETS.map((p) => p.name).join(", ").replace(/, ([^,]*)$/, " or $1")}. You can switch after.`
          : preset
            ? preset.blurb
            : "Your own structure. Save it to use it again."}
      </p>

      {!value.auto && <StructureBar slots={structureSlots(shown)} />}

      <div className="structfields" hidden={!!value.auto}>
        <label className="field">
          <span>Opening</span>
          <select value={shown.opening} disabled={disabled || film} onChange={(e) => set({ opening: e.target.value as Structure["opening"] })}>
            {film ? <option value="film">{OPENING_TEXT.film}</option> : (["text", "asset"] as const).map((o) => <option key={o} value={o}>{OPENING_TEXT[o]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>App steps</span>
          <select value={value.steps} disabled={disabled} onChange={(e) => set({ steps: Number(e.target.value) === 4 ? 4 : 3 })}>
            <option value={3}>3 steps</option>
            <option value={4}>4 steps</option>
          </select>
        </label>
        <label className="field">
          <span>Reward shows</span>
          <select value={shown.reward} disabled={disabled || film} onChange={(e) => set({ reward: e.target.value as Structure["reward"] })}>
            {film ? <option value="film">{REWARD_TEXT.film}</option> : (["screen", "product", "celebration"] as const).map((r) => <option key={r} value={r}>{REWARD_TEXT[r]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Pace</span>
          <select value={value.pace} disabled={disabled} onChange={(e) => set({ pace: e.target.value as Structure["pace"] })}>
            {PACES.map((p) => (
              <option key={p} value={p}>
                {PACE_TEXT[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!film && !props.hasMedia && (shown.opening === "asset" || shown.reward === "product") && (
        <p className="hint warnText">This structure uses a product update asset. Add one above, or it falls back to {shown.opening === "asset" ? "a bold line" : "the result screen"}.</p>
      )}
      {!film && !value.auto && props.hasMedia && shown.opening !== "asset" && shown.reward !== "product" && (
        <p className="hint warnText">Your product assets will not appear in this structure. Set Opening to &quot;Your banner or clip&quot; or Reward to &quot;Your product&quot; to use them.</p>
      )}
      {film && <p className="hint">In AI film the opening and the payoff are filmed; you choose the steps and the pace.</p>}

      <div className="savestruct" hidden={!!value.auto}>
        <input value={naming} maxLength={40} placeholder="Name this structure to reuse it" aria-label="Name for this structure" disabled={disabled} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
        <button type="button" className="secondary small" disabled={disabled || !naming.trim()} onClick={save}>
          Save as my template
        </button>
      </div>
    </div>
  );
}
