"""ui/mesh_tools.js (simplificar/suavizar/estatísticas da malha) rodando no Node, se instalado."""
import json
import os
import shutil
import subprocess
import unittest

import _env  # noqa: F401

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SCRIPT = r"""
const M = require(process.env.BT_MESH_JS);
function sphere(lat, lon) {
  const v = [], f = [];
  v.push([0, 1, 0]);
  for (let y = 1; y < lat; y++) {
    const th = y / lat * Math.PI;
    for (let x = 0; x < lon; x++) {
      const ph = x / lon * Math.PI * 2;
      v.push([Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)]);
    }
  }
  v.push([0, -1, 0]);
  const S = v.length - 1, idx = (y, x) => 1 + (y - 1) * lon + ((x + lon) % lon);
  for (let x = 0; x < lon; x++) f.push([0, idx(1, x + 1), idx(1, x)]);
  for (let y = 1; y < lat - 1; y++) for (let x = 0; x < lon; x++) {
    const a = idx(y, x), b = idx(y, x + 1), c = idx(y + 1, x), d = idx(y + 1, x + 1);
    f.push([a, b, c], [b, d, c]);
  }
  for (let x = 0; x < lon; x++) f.push([S, idx(lat - 1, x), idx(lat - 1, x + 1)]);
  return { v, f };
}
(async () => {
  const s = sphere(120, 240);
  const st = M.stats(s.v, s.f);
  const t0 = Date.now();
  let calls = 0;
  const dec = await M.decimate(s.v, s.f, 5000, { onProgress: () => calls++ });
  const tDec = Date.now() - t0;
  const decValid = dec.faces.every(t => t.every(i => i >= 0 && i < dec.verts.length) && t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]);
  // bolinha serrilhada: suavizar deve aproximar os raios (menor desvio) sem encolher muito
  const bumpy = s.v.map((p, i) => { const k = 1 + (i % 2 ? 0.08 : -0.08); return [p[0] * k, p[1] * k, p[2] * k]; });
  const r = vs => vs.map(p => Math.hypot(...p));
  const dev = vs => { const rs = r(vs), m = rs.reduce((a, b) => a + b, 0) / rs.length; return [m, Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / rs.length)]; };
  const sm = await M.smooth(bumpy, s.f, 3);
  const noop = await M.decimate(s.v, s.f.slice(0, 10), 100);
  console.log(JSON.stringify({
    faces: st.faces, verts: st.verts, closed: st.closed, border: st.borderEdges, size: st.size,
    decFaces: dec.faces.length, decVerts: dec.verts.length, decValid, tDec, decClosed: M.stats(dec.verts, dec.faces).borderEdges,
    before: dev(bumpy), after: dev(sm.verts), noopFaces: noop.faces.length,
  }));
})().catch(e => { console.error(e); process.exit(1); });
"""


@unittest.skipUnless(shutil.which("node"), "Node.js não instalado")
class MeshToolsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = dict(os.environ, BT_MESH_JS=os.path.join(ROOT, "ui", "mesh_tools.js"))
        res = subprocess.run(["node", "-e", SCRIPT], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120, env=env)
        if res.returncode != 0:
            raise AssertionError(res.stderr)
        cls.r = json.loads(res.stdout.strip().splitlines()[-1])

    def test_stats(self):
        r = self.r
        self.assertEqual(r["faces"], 2 * 240 * 119)
        self.assertTrue(r["closed"])
        self.assertEqual(r["border"], 0)
        self.assertAlmostEqual(r["size"][1], 2.0, places=5)

    def test_decimate_hits_target_and_stays_valid(self):
        r = self.r
        self.assertLessEqual(r["decFaces"], 5000)
        self.assertGreater(r["decFaces"], 2500, "simplificou demais")
        self.assertTrue(r["decValid"])
        self.assertLess(r["tDec"], 15000)
        self.assertEqual(r["noopFaces"], 10, "abaixo do alvo não deve mexer")

    def test_smooth_reduces_noise_without_shrinking(self):
        (m0, d0), (m1, d1) = self.r["before"], self.r["after"]
        self.assertLess(d1, d0 * 0.5)
        self.assertGreater(m1, m0 * 0.9)


if __name__ == "__main__":
    unittest.main()
