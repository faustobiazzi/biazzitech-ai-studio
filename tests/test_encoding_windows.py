import os, re, unittest
from _env import ROOT
class EncodingWindowsTests(unittest.TestCase):
 def test_text_subprocess_utf8(self):
  bad=[]
  for base,dirs,files in os.walk(ROOT):
   dirs[:]=[d for d in dirs if d not in ('__pycache__','android','.git')]
   for fn in files:
    if fn.endswith('.py'):
     p=os.path.join(base,fn)
     with open(p,encoding='utf-8') as f: s=f.read()
     for m in re.finditer(r'text=True(?!\s*,\s*encoding=)',s):
      if 'encoding="utf-8"' not in s[m.start():m.start()+120]: bad.append(os.path.relpath(p,ROOT))
  self.assertEqual(bad,[])
 def test_publicar_forca_utf8(self):
  script=os.path.join(ROOT,'publicar.ps1')
  if not os.path.isfile(script):
   self.skipTest('publicar.ps1 is intentionally excluded from the public copy')
  with open(script,encoding='utf-8') as f: s=f.read()
  self.assertIn('$env:PYTHONUTF8 = "1"',s); self.assertIn('python -X utf8 -m unittest',s)
if __name__=='__main__': unittest.main()
