// Obsidian's vault list (pure: the caller reads the file).
import { slashPath } from "../path.js";

export function obsidianConfigPaths(platform, home) {
  const h = slashPath(home);
  if (platform === "macos") return [`${h}/Library/Application Support/obsidian/obsidian.json`];
  if (platform === "windows") return [`${h}/AppData/Roaming/obsidian/obsidian.json`];
  return [`${h}/.config/obsidian/obsidian.json`, `${h}/.var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json`];
}

export function parseVaultList(text) {
  let data;
  try {
    data = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {
    return [];
  }
  const vaults = data && typeof data === "object" ? data.vaults : null;
  if (!vaults || typeof vaults !== "object") return [];
  return Object.values(vaults)
    .filter((v) => v && typeof v.path === "string" && v.path !== "")
    .map((v) => {
      const path = slashPath(v.path);
      return { path, name: path.split("/").pop() || path, open: v.open === true, ts: Number(v.ts) || 0 };
    })
    .sort((a, b) => Number(b.open) - Number(a.open) || b.ts - a.ts)
    .map(({ path, name, open }) => ({ path, name, open }));
}

export function obsidianOpenUrl(absPath) {
  return "obsidian://open?path=" + encodeURIComponent(absPath);
}
