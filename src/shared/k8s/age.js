// kubectl-style age: 45s, 12m, 5h22m, 30h, 134d.
export function age(createdIso, nowMs) {
  const t = Date.parse(createdIso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.floor((nowMs - t) / 1000));
  if (s < 60) return s + "s";
  const m = Math.floor(s / 60);
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 10) return m % 60 ? h + "h" + (m % 60) + "m" : h + "h";
  if (h < 48) return h + "h";
  return Math.floor(h / 24) + "d";
}
