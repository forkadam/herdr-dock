// Parse deployments (jsonpath, tab separated) and namespaces (whitespace separated names).
const n = (s) => Number(s) || 0;

export const deploymentProblem = (d) => d.ready < d.desired;

export function parseDeployments(stdout) {
  const out = [];
  for (const raw of String(stdout || "").replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) continue;
    const f = raw.split("\t");
    if (f.length < 6) continue;
    out.push({ name: f[0], desired: n(f[1]), ready: n(f[2]), updated: n(f[3]), available: n(f[4]), created: f[5] });
  }
  return out.sort((a, b) => Number(deploymentProblem(b)) - Number(deploymentProblem(a)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export const parseNamespaces = (stdout) => String(stdout || "").split(/\s+/).filter(Boolean).sort();
